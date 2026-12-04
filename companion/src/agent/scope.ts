import type { AgentDb } from './database.ts'
import { moveOutsOf } from '../shared/syncMoveOuts.ts'

/** what sync_scope() answers: the ids the user's shapes are scoped to */
type Scope = {
  project_ids: string[]
  subproject_ids: string[]
  place_ids: string[]
}

export type Pruned = {
  /** the rows gone from each table: those outside the scope, and what went with them */
  projects: number
  subprojects: number
  places: number
}

export type ReconcileOptions = {
  postgrestUrl: string
  token: () => Promise<string>
  /**
   * Every stage has applied and the sync is up to date — looked at before
   * and after the round trip. A re-snapshot may have the tables half filled.
   */
  ready: () => boolean
  fetch?: typeof fetch
}

const isIdArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((id) => typeof id === 'string')

/**
 * Drops the local projects, subprojects and places the user's shapes no
 * longer deliver — a role revoked, or a row deleted on the server — and what
 * goes with them through the local foreign keys' cascades. A safety net.
 *
 * The sync takes these rows itself (syncMoveOuts.ts): a row that leaves one
 * of the app's shapes goes with the event the service reports it by. This
 * asks the server which ids its shapes cover (sync_scope,
 * backend/db/init/17_syncScope.sql) and deletes the rest anyway, for a row
 * that stayed; the web app does the same (src/modules/reconcileSyncScope.ts).
 * The sync forgets what went, with the tags it keeps for it.
 *
 * Returns how many rows are gone from each table — those outside the scope,
 * and what went with them — or null when it was not safe to: the sync not
 * settled, or an edit waiting for the server — its row may be one that is
 * gone. Throws when the server could not be asked, or answered something
 * else: nothing is deleted then, and the next run asks again.
 */
export const reconcileScope = async (
  db: AgentDb,
  options: ReconcileOptions,
): Promise<Pruned | null> => {
  if (!options.ready()) return null

  const response = await (options.fetch ?? fetch)(
    `${options.postgrestUrl}/rpc/sync_scope`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${await options.token()}`,
      },
      signal: AbortSignal.timeout(60_000),
    },
  )
  if (!response.ok) throw new Error(`sync_scope answered ${response.status}`)
  const scope = (await response.json()) as Partial<Scope> | null
  if (
    !isIdArray(scope?.project_ids) ||
    !isIdArray(scope?.subproject_ids) ||
    !isIdArray(scope?.place_ids)
  ) {
    throw new Error('sync_scope returned an unexpected payload')
  }
  // looked at again after the round trip
  if (!options.ready()) return null

  return db.transaction(async (tx) => {
    const { rows } = await tx.query<{ waiting: number }>(
      `SELECT count(*)::int AS waiting FROM ps_gis.geometry_edits
       WHERE state IN ('pending', 'sent')`,
    )
    // an edit came in while the server was asked: its row waits
    if (rows[0]!.waiting > 0) return null

    /** how many rows the three tables hold: what went is the difference */
    const count = async () =>
      (
        await tx.query<Pruned>(`
          SELECT
            (SELECT count(*) FROM public.projects)::int AS projects,
            (SELECT count(*) FROM public.subprojects)::int AS subprojects,
            (SELECT count(*) FROM public.places)::int AS places
        `)
      ).rows[0]!
    const before = await count()

    // the sync's mark, as the web app's reconciliation sets it: past the
    // read-only guard, and no live notification per statement
    await tx.exec(`SET LOCAL electric.syncing = true;`)
    await tx.query(
      `DELETE FROM public.projects WHERE project_id <> ALL($1::uuid[])`,
      [scope.project_ids],
    )
    await tx.query(
      `DELETE FROM public.subprojects WHERE subproject_id <> ALL($1::uuid[])`,
      [scope.subproject_ids],
    )
    await tx.query(
      `DELETE FROM public.places WHERE place_id <> ALL($1::uuid[])`,
      [scope.place_ids],
    )
    const after = await count()
    const pruned = {
      projects: before.projects - after.projects,
      subprojects: before.subprojects - after.subprojects,
      places: before.places - after.places,
    }
    // the sync keeps what it needs to take a row that leaves: it goes with the rows
    if (pruned.projects + pruned.subprojects + pruned.places > 0) {
      await moveOutsOf(db)?.forget(tx)
    }
    return pruned
  })
}
