import type { Transaction } from '@electric-sql/pglite'

import type { AgentDb } from './database.ts'
import type { Diagnostics } from './protocol.ts'
import type { ErrorsByKind } from './sync.ts'
import { shapeDefinitions } from '../shared/shapeDefinitions.mjs'
import { chosenOfProject, hasWorkingSet } from './workingSet.ts'

/**
 * What the agent reads of its sync and its data for a diagnostics report
 * when the window asks for one — local-postgis-sync-proposal.md, §10:
 * "committed cursors, … dataset sizes, … categorized errors".
 *
 * Positions and counts, read in one transaction — so through the gate
 * (gate.ts), as the overview is — and no row: the cursors are where the sync
 * library keeps them (electric.subscriptions_metadata: a subscription per
 * stage, with the handle and the offset of each of its shapes), the rows are
 * counted for every table a shape delivers.
 */

/** what the sync knows of itself (sync.ts) */
export type SyncFacts = {
  readonly lastAppliedAt: number | null
  readonly errorsByKind: ErrorsByKind
}

type Kept = {
  subscription: string
  shape: string
  handle: string | null
  offset: string | null
  lastLsn: string
}

/** the library's bookkeeping, as it makes it */
const CURSORS = `
  SELECT s.key AS subscription, m.key AS shape,
    m.value->>'handle' AS handle, m.value->>'offset' AS offset,
    s.last_lsn AS "lastLsn"
  FROM electric.subscriptions_metadata s
  CROSS JOIN LATERAL jsonb_each(s.shape_metadata) AS m
  ORDER BY s.key, m.key
`

/** the positions the streams committed; none where the library keeps none yet — before the first sync ran */
const cursorsOf = async (tx: Transaction): Promise<Kept[]> => {
  const { rows: there } = await tx.query<{ there: boolean }>(
    `SELECT to_regclass('electric.subscriptions_metadata') IS NOT NULL AS there`,
  )
  if (there[0]?.there !== true) return []
  return (await tx.query<Kept>(CURSORS)).rows
}

/** how many rows every table a shape delivers holds */
const rowsOf = async (tx: Transaction): Promise<Diagnostics['rows']> => {
  const rows: Diagnostics['rows'] = []
  // the names are the shape definitions', none of a caller's
  for (const table of Object.keys(shapeDefinitions)) {
    const { rows: counted } = await tx.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public."${table}"`,
    )
    rows.push({ table, rows: counted[0]?.n ?? 0 })
  }
  return rows
}

/** the edits by their state — countEdits (edits.ts), for a transaction that is open */
const editsOf = async (tx: Transaction): Promise<Diagnostics['edits']> => {
  const { rows } = await tx.query<{
    state: keyof Diagnostics['edits']
    n: number
  }>(
    `SELECT state, count(*)::int AS n FROM ps_gis.geometry_edits GROUP BY state`,
  )
  const edits = { pending: 0, sent: 0, rejected: 0 }
  for (const row of rows) edits[row.state] = row.n
  return edits
}

/**
 * The projects of the working set that are reduced, each with how many of its
 * subprojects the GIS offers (workingSet.ts) — and no name: a report repeats
 * none. None where the tables are not there — in a directory an earlier
 * companion made.
 */
const workingSetOf = async (
  tx: Transaction,
): Promise<Diagnostics['workingSet']> => {
  if (!(await hasWorkingSet(tx))) return []
  const { rows } = await tx.query<{
    chosen: number | null
    subprojects: number
  }>(
    `
    SELECT (${chosenOfProject(true)})::int AS chosen,
      (SELECT count(*)::int FROM public.subprojects s
        WHERE s.project_id = p.project_id) AS subprojects
    FROM public.projects p
    ORDER BY p.project_id
  `,
  )
  return rows.flatMap(({ chosen, subprojects }) =>
    chosen === null ? [] : [{ chosen, subprojects }],
  )
}

export const diagnosticsOf = async (
  db: AgentDb,
  sync: SyncFacts,
): Promise<Diagnostics> => {
  const [cursors, rows, edits, workingSet] = await db.transaction(
    async (tx) => [
      await cursorsOf(tx),
      await rowsOf(tx),
      await editsOf(tx),
      await workingSetOf(tx),
    ],
  )
  return {
    cursors,
    lastAppliedAt:
      sync.lastAppliedAt === null ?
        null
      : new Date(sync.lastAppliedAt).toISOString(),
    errors: sync.errorsByKind,
    rows,
    edits,
    workingSet,
  }
}
