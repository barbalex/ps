import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { bringKeptEdits, keptEditsOf } from '../src/agent/keptEdits.ts'
import type { KeptEdit } from '../src/agent/protocol.ts'
import { createAgentDb, ids, resetFixture, shownIn, views } from './helpers.ts'

// Waiting edits kept in a file, and brought back (src/agent/keptEdits.ts):
// the user's work survives the removal of the local data
// (local-postgis-sync-proposal.md, §10: "back up … pending or refused edits").
// There is no `workspace` in what the companion syncs — the outbox is the
// local work.

const MOVED = `ST_SetSRID(ST_MakePoint(8.6, 47.6), 4326)::geometry(MultiPoint, 4326)`
const MOVED_TEXT = 'MULTIPOINT((8.6 47.6))'
const MOVED_JSON = { type: 'MultiPoint', coordinates: [[8.6, 47.6]] }
const ELSEWHERE = `ST_SetSRID(ST_MakePoint(8.7, 47.7), 4326)::geometry(MultiPoint, 4326)`
const ELSEWHERE_TEXT = 'MULTIPOINT((8.7 47.7))'
/** a polygon's move, for the view of polygons */
const MOVED_POLYGON = `ST_MakeEnvelope(8, 47, 8.05, 47.05, 4326)::geometry(MultiPolygon, 4326)`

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

/** moves a place through its view: the edit waits in the outbox */
const move = (view: string, id: string, to = MOVED) =>
  db.exec(`UPDATE gis.${view} SET geometry = ${to} WHERE place_id = '${id}'`)

/** the document as the main process writes it (src/main/keptFile.ts) */
const wrapped = (edits: unknown[]) =>
  JSON.stringify({
    kind: 'ps-companion-edits',
    version: 1,
    keptAt: '2026-12-08T00:00:00.000Z',
    companion: '0.1.3',
    edits,
  })

const kept = async () => db.transaction((tx) => keptEditsOf(tx))

/** an edit as the file holds it, with what a test changes */
const anEdit = (changes: Partial<KeptEdit> = {}): KeptEdit => ({
  table: 'places',
  rowId: ids.point,
  label: 'A point',
  state: 'pending',
  message: null,
  createdAt: '2026-12-05T10:00:03.000Z',
  baseUpdatedAt: '2026-12-05T09:00:00.000Z',
  geojson: MOVED_JSON,
  ...changes,
})

/** what the outbox holds, by row */
const outbox = async () =>
  db
    .query<{
      row: string
      state: string
      message: string | null
      geometry: string
      base: string
    }>(
      `SELECT right(row_id::text, 4) AS row, state, message,
        ST_AsText(geometry)::text AS geometry,
        to_char(base_updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS base
      FROM ps_gis.geometry_edits ORDER BY row_id`,
    )
    .then(({ rows }) => rows)

describe('the edits a file keeps', () => {
  it('are every edit the server has not accepted yet — pending and rejected — with what tells the work apart', async () => {
    await move(views.placesPoints, ids.point)
    await move(views.childPoints, ids.child)
    await db.exec(`
      UPDATE ps_gis.geometry_edits SET state = 'rejected', message = 'not yours'
      WHERE row_id = '${ids.child}';
    `)
    // a sent edit is the server's already
    await db.exec(`
      UPDATE gis.${views.placesPolygons} SET geometry = ${MOVED_POLYGON}
      WHERE place_id = '${ids.polygon}';
    `)
    await db.exec(
      `UPDATE ps_gis.geometry_edits SET state = 'sent' WHERE row_id = '${ids.polygon}'`,
    )

    expect(await kept()).toEqual([
      {
        table: 'places',
        rowId: ids.point,
        label: 'A point',
        state: 'pending',
        message: null,
        createdAt: expect.stringMatching(/^2026-12-\d\dT/),
        // the synced row's updated_at the edit was made over
        baseUpdatedAt: expect.stringMatching(/^2026-12-\d\dT/),
        geojson: MOVED_JSON,
      },
      {
        table: 'places',
        rowId: ids.child,
        label: 'The child',
        state: 'rejected',
        message: 'not yours',
        createdAt: expect.stringMatching(/^2026-12-\d\dT/),
        baseUpdatedAt: expect.stringMatching(/^2026-12-\d\dT/),
        geojson: MOVED_JSON,
      },
    ])
  })

  it('are none where no edit waits', async () => {
    expect(await kept()).toEqual([])
  })
})

describe('edits brought back from a file', () => {
  it('wait again as they did — the same geometry, over the same base — and a refused one is asked anew', async () => {
    await move(views.placesPoints, ids.point)
    await move(views.childPoints, ids.child)
    await db.exec(
      `UPDATE ps_gis.geometry_edits SET state = 'rejected', message = 'not yours' WHERE row_id = '${ids.child}'`,
    )
    const document = wrapped(await kept())

    // the local data was removed and downloaded anew: nothing waits
    await resetFixture(db)
    expect(await outbox()).toEqual([])
    expect(
      (await shownIn(db, views.placesPoints, 'place_id', ids.point))?.geometry,
    ).not.toBe(MOVED_TEXT)

    expect(await bringKeptEdits(db, document)).toEqual({ kept: 2, broken: 0 })
    const waiting = await outbox()
    expect(
      waiting.map(({ row, state, message }) => ({ row, state, message })),
    ).toEqual([
      { row: '0001', state: 'pending', message: null },
      { row: '0003', state: 'pending', message: null },
    ])
    // the geometry as it was drawn, and the base the edit was made over
    for (const { geometry } of waiting) expect(geometry).toBe(MOVED_TEXT)
    expect(waiting.map(({ base }) => base)).toEqual(
      (JSON.parse(document) as { edits: KeptEdit[] }).edits.map(
        (edit) => edit.baseUpdatedAt,
      ),
    )
    // what a GIS sees: the user's geometry, pending
    expect(
      await shownIn(db, views.placesPoints, 'place_id', ids.point),
    ).toEqual({
      geometry: MOVED_TEXT,
      edit_state: 'pending',
    })
  })

  it('say nothing kept where the file holds none', async () => {
    expect(await bringKeptEdits(db, wrapped([]))).toEqual({
      kept: 0,
      broken: 0,
    })
    expect(await outbox()).toEqual([])
  })

  it('count what they cannot read — an edit whole or not at all — and bring back the rest all the same', async () => {
    const document = wrapped([
      anEdit(),
      // no uuid
      anEdit({ rowId: 'no-uuid' }),
      // a table no edit is of
      anEdit({ rowId: ids.child, table: 'users' as KeptEdit['table'] }),
      // letters for coordinates — PostGIS would read them as a point at 0 0
      anEdit({
        rowId: ids.child,
        geojson: { type: 'Point', coordinates: ['a', 'b'] },
      }),
      // out of this world
      anEdit({
        rowId: ids.polygon,
        geojson: { type: 'Point', coordinates: [850, 475] },
      }),
      // a line of one point
      anEdit({
        rowId: ids.bare,
        geojson: { type: 'LineString', coordinates: [[1, 2]] },
      }),
      // a type no file of ours holds
      anEdit({
        rowId: ids.action,
        geojson: { type: 'Blob', coordinates: [1, 2] },
      }),
      // no coordinates
      anEdit({ rowId: ids.check, geojson: { type: 'Point' } }),
      // a third number — a height, which no edit of ours has
      anEdit({
        rowId: ids.check,
        geojson: { type: 'Point', coordinates: [8.5, 47.5, 0] },
      }),
      // no base
      anEdit({ rowId: ids.project, baseUpdatedAt: 'yesterday' }),
      // a base in another form than the database's
      anEdit({ rowId: ids.subproject, baseUpdatedAt: '2026' }),
      // no geometry at all
      anEdit({
        rowId: ids.otherProject,
        geojson: null as unknown as KeptEdit['geojson'],
      }),
      // no row
      { state: 'pending' },
    ])
    expect(await bringKeptEdits(db, document)).toEqual({ kept: 1, broken: 12 })
    expect((await outbox()).map(({ row }) => row)).toEqual(['0001'])
  })

  it('leave out the one the database cannot take, and bring back the rest all the same', async () => {
    // a database that refuses one row: a trigger of this test's own
    await db.exec(`
      CREATE OR REPLACE FUNCTION ps_gis.refuse_one_for_a_test() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused for the test'; END $$;
      CREATE TRIGGER refuse_one_for_a_test BEFORE INSERT ON ps_gis.geometry_edits
        FOR EACH ROW WHEN (NEW.row_id = '${ids.child}')
        EXECUTE FUNCTION ps_gis.refuse_one_for_a_test();
    `)
    try {
      expect(
        await bringKeptEdits(
          db,
          wrapped([
            anEdit(),
            anEdit({ rowId: ids.child }),
            anEdit({ rowId: ids.polygon }),
          ]),
        ),
      ).toEqual({ kept: 2, broken: 1 })
      expect((await outbox()).map(({ row }) => row)).toEqual(['0001', '0002'])
    } finally {
      await db.exec(`
        DROP TRIGGER IF EXISTS refuse_one_for_a_test ON ps_gis.geometry_edits;
        DROP FUNCTION IF EXISTS ps_gis.refuse_one_for_a_test();
      `)
    }
  })

  it('take a geometry of every form a GIS draws', async () => {
    expect(
      await bringKeptEdits(
        db,
        wrapped([
          anEdit({
            rowId: ids.point,
            geojson: { type: 'Point', coordinates: [8.5, 47.5] },
          }),
          anEdit({
            rowId: ids.child,
            geojson: {
              type: 'MultiPoint',
              coordinates: [
                [8.6, 47.6],
                [8.7, 47.7],
              ],
            },
          }),
          anEdit({
            rowId: ids.polygon,
            geojson: {
              type: 'LineString',
              coordinates: [
                [1, 2],
                [3, 4],
              ],
            },
          }),
          anEdit({
            rowId: ids.bare,
            geojson: {
              type: 'Polygon',
              coordinates: [
                [
                  [8, 47],
                  [8.1, 47],
                  [8.1, 47.1],
                  [8, 47],
                  [8, 47],
                ],
              ],
            },
          }),
          anEdit({
            rowId: ids.action,
            table: 'actions',
            geojson: {
              type: 'MultiPolygon',
              coordinates: [
                [
                  [
                    [8, 47],
                    [8.1, 47],
                    [8.1, 47.1],
                    [8, 47],
                    [8, 47],
                  ],
                ],
              ],
            },
          }),
        ]),
      ),
    ).toEqual({ kept: 5, broken: 0 })
    // by row, as the outbox lists them
    expect((await outbox()).map(({ geometry }) => geometry)).toEqual([
      'POINT(8.5 47.5)',
      'LINESTRING(1 2,3 4)',
      'MULTIPOINT((8.6 47.6),(8.7 47.7))',
      'POLYGON((8 47,8.1 47,8.1 47.1,8 47,8 47))',
      'MULTIPOLYGON(((8 47,8.1 47,8.1 47.1,8 47,8 47)))',
    ])
    // the edge of the world is in it
    expect(
      await bringKeptEdits(
        db,
        wrapped([
          anEdit({
            rowId: ids.check,
            table: 'checks',
            geojson: { type: 'Point', coordinates: [-180, -90] },
          }),
        ]),
      ),
    ).toEqual({ kept: 1, broken: 0 })
  })

  it('replace the edit of a row that waits already', async () => {
    await move(views.placesPoints, ids.point, ELSEWHERE)
    expect((await outbox()).map(({ geometry }) => geometry)).toEqual([
      ELSEWHERE_TEXT,
    ])

    expect(await bringKeptEdits(db, wrapped([anEdit()]))).toEqual({
      kept: 1,
      broken: 0,
    })
    // one edit for the row, the file's
    const waiting = await outbox()
    expect(waiting).toHaveLength(1)
    expect(waiting[0]).toMatchObject({ state: 'pending', geometry: MOVED_TEXT })
  })
})

describe('a file that is no kept-edits file', () => {
  it.each([
    ['not JSON', 'the edit of the point'],
    ['JSON, and no object', '[1, 2, 3]'],
    [
      'another kind',
      JSON.stringify({ kind: 'something-else', version: 1, edits: [] }),
    ],
    [
      'another version',
      JSON.stringify({ kind: 'ps-companion-edits', version: 2, edits: [] }),
    ],
    [
      'no list of edits',
      JSON.stringify({ kind: 'ps-companion-edits', version: 1 }),
    ],
  ])('is refused whole — %s', async (__, text) => {
    await expect(bringKeptEdits(db, text)).rejects.toThrow(
      'this is not a file of kept edits',
    )
    expect(await outbox()).toEqual([])
  })
})
