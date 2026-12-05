import type { PGlite } from '@electric-sql/pglite'
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import { reconcileScope, type ReconcileOptions } from '../src/agent/scope.ts'
import { moveOutsOf, startMoveOuts } from '../src/shared/syncMoveOuts.ts'
import { createAgentDb, ids, resetFixture, shownIn, views } from './helpers.ts'

let db: PGlite

// the schema is set up once per file: it takes seconds, the reset does not
beforeAll(async () => {
  db = await createAgentDb()
})

beforeEach(async () => {
  await resetFixture(db)
})

afterAll(async () => {
  await db.close()
})

type Fetch = typeof globalThis.fetch

/** a server that answers this scope */
const answering = (scope: Record<string, unknown>, status = 200): Fetch =>
  vi.fn(
    async () => new Response(JSON.stringify(scope), { status }),
  ) as unknown as Fetch

/** everything in the fixture: both projects, the subproject, all four places */
const EVERYTHING = {
  project_ids: [ids.project, ids.otherProject],
  subproject_ids: [ids.subproject],
  place_ids: [ids.point, ids.polygon, ids.bare, ids.child],
}

/** the first project with the point and its child — not the other project, the polygon and the place without a geometry */
const NARROWED = {
  project_ids: [ids.project],
  subproject_ids: [ids.subproject],
  place_ids: [ids.point, ids.child],
}

const options = (
  fetch: Fetch,
  ready: () => boolean = () => true,
): ReconcileOptions => ({
  postgrestUrl: 'http://postgrest.test',
  token: async () => 'a-token',
  ready,
  fetch,
})

/** how many rows the fixture's tables hold */
const counts = async () => {
  const { rows } = await db.query<Record<string, number>>(
    `SELECT
       (SELECT count(*) FROM public.projects)::int AS projects,
       (SELECT count(*) FROM public.subprojects)::int AS subprojects,
       (SELECT count(*) FROM public.places)::int AS places,
       (SELECT count(*) FROM public.actions)::int AS actions,
       (SELECT count(*) FROM public.checks)::int AS checks`,
  )
  return rows[0]!
}

describe('reconciling the sync scope', () => {
  it('drops the projects, subprojects and places the shapes no longer deliver, and what refers to them', async () => {
    const pruned = await reconcileScope(db, options(answering(NARROWED)))

    expect(pruned).toEqual({ projects: 1, subprojects: 0, places: 2 })
    // the other project, the polygon and the place without a geometry are
    // gone; the check of the polygon went with it; the action of the point stays
    expect(await counts()).toEqual({
      projects: 1,
      subprojects: 1,
      places: 2,
      actions: 1,
      checks: 0,
    })
    // the views follow
    expect(
      await shownIn(db, `${views.placesPoints}`, 'place_id', ids.point),
    ).not.toBeNull()
    expect(
      await shownIn(db, `${views.childPoints}`, 'place_id', ids.child),
    ).not.toBeNull()
    expect(
      await shownIn(db, `${views.placesPolygons}`, 'place_id', ids.polygon),
    ).toBeNull()
    expect(
      await shownIn(db, `${views.checksPolygons}`, 'check_id', ids.check),
    ).toBeNull()
  })

  it('asks the server for the scope, with the user, as the web app does', async () => {
    const fetch = answering(EVERYTHING)
    await reconcileScope(db, options(fetch))

    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = vi.mocked(fetch).mock.calls[0]!
    expect(url).toBe('http://postgrest.test/rpc/sync_scope')
    expect(init?.method).toBe('POST')
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      'Bearer a-token',
    )
    // nothing to drop: everything is in scope
    expect(await counts()).toEqual({
      projects: 2,
      subprojects: 1,
      places: 4,
      actions: 1,
      checks: 1,
    })
  })

  it("drops everything when nothing is the user's any more", async () => {
    const pruned = await reconcileScope(
      db,
      options(
        answering({ project_ids: [], subproject_ids: [], place_ids: [] }),
      ),
    )

    expect(pruned).toEqual({ projects: 2, subprojects: 1, places: 4 })
    expect(await counts()).toEqual({
      projects: 0,
      subprojects: 0,
      places: 0,
      actions: 0,
      checks: 0,
    })
  })

  it('has the sync forget what it pruned, with the tags it keeps to take a row that leaves', async () => {
    // syncMoveOuts.ts: an entry must not outlive its row, or a row that
    // returns would take its old tags back
    const moveOuts = await startMoveOuts(db, {
      places: { table: 'places', primaryKey: ['place_id'] },
    })
    expect(moveOutsOf(db)).toBe(moveOuts)
    // the first start reads the table anew, as it does a database from before the tags
    await resetFixture(db)
    await db.exec(`
      INSERT INTO ps_sync.shape_tags (shape, key, tags)
      SELECT 'places', '"public"."places"/"' || place_id::text || '"', '{t}'
      FROM public.places
    `)
    const entries = async () =>
      (
        await db.query<{ key: string }>(
          `SELECT key FROM ps_sync.shape_tags ORDER BY key`,
        )
      ).rows.map((row) => row.key.slice(-5, -1))
    expect(await entries()).toEqual(['0001', '0002', '0003', '0004'])

    await reconcileScope(db, options(answering(NARROWED)))

    // the point and its child stay, with their entries; the other two are gone with theirs
    expect(await entries()).toEqual(['0001', '0003'])
  })

  it('asks nothing while the sync is not settled', async () => {
    const fetch = answering({
      project_ids: [],
      subproject_ids: [],
      place_ids: [],
    })

    expect(
      await reconcileScope(
        db,
        options(fetch, () => false),
      ),
    ).toBeNull()

    expect(fetch).not.toHaveBeenCalled()
    expect((await counts()).places).toBe(4)
  })

  it('deletes nothing when the sync stopped being settled during the round trip', async () => {
    let ready = true
    const fetch = vi.fn(async () => {
      ready = false
      return new Response(
        JSON.stringify({ project_ids: [], subproject_ids: [], place_ids: [] }),
        { status: 200 },
      )
    }) as unknown as Fetch

    expect(
      await reconcileScope(
        db,
        options(fetch, () => ready),
      ),
    ).toBeNull()

    expect((await counts()).places).toBe(4)
  })

  it('deletes nothing while an edit waits for the server — one made during the round trip too', async () => {
    const edit = `UPDATE gis.${views.placesPoints} SET geometry =
      ST_SetSRID(ST_MakePoint(8.6, 47.6), 4326)::geometry(MultiPoint, 4326)
      WHERE place_id = '${ids.point}'`
    const scope = { project_ids: [], subproject_ids: [], place_ids: [] }

    // an edit that waited before
    await db.exec(edit)
    expect(await reconcileScope(db, options(answering(scope)))).toBeNull()
    // an edit made while the server was asked
    await db.exec(`DELETE FROM ps_gis.geometry_edits`)
    const fetch = vi.fn(async () => {
      await db.exec(edit)
      return new Response(JSON.stringify(scope), { status: 200 })
    }) as unknown as Fetch
    expect(await reconcileScope(db, options(fetch))).toBeNull()

    expect((await counts()).places).toBe(4)
    const { rows } = await db.query(
      `SELECT state FROM ps_gis.geometry_edits WHERE row_id = $1`,
      [ids.point],
    )
    expect(rows).toEqual([{ state: 'pending' }])
  })

  it('throws, and deletes nothing, when the answer is not a scope', async () => {
    const empty = { project_ids: [], subproject_ids: [], place_ids: [] }
    const refused = answering({ message: 'permission denied' }, 401)
    const malformed = answering({ project_ids: 'not a list' })
    const offline = vi.fn(async () => {
      throw new TypeError('fetch failed')
    }) as unknown as Fetch

    await expect(reconcileScope(db, options(refused))).rejects.toThrow(
      'sync_scope answered 401',
    )
    for (const fetch of [malformed, offline]) {
      await expect(reconcileScope(db, options(fetch))).rejects.toThrow()
    }
    // a server that answers, but with lists of something else than ids
    const notIds = answering({ ...empty, place_ids: [ids.point, 5] })
    await expect(reconcileScope(db, options(notIds))).rejects.toThrow(
      'sync_scope returned an unexpected payload',
    )
    // none of them deleted a row
    expect((await counts()).places).toBe(4)
  })
})
