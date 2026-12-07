import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { applyGisSchema, editableTables } from '../src/agent/gis.ts'
import { shapeDefinitions } from '../src/shared/shapeDefinitions.mjs'
import {
  AREA,
  POINT_TEXT,
  POLYGON_TEXT,
  asSync,
  createAgentDb,
  ids,
  resetFixture,
  shownIn,
  views,
} from './helpers.ts'

const MOVED = `ST_SetSRID(ST_MakePoint(8.6, 47.6), 4326)::geometry(MultiPoint, 4326)`
const MOVED_TEXT = 'MULTIPOINT((8.6 47.6))'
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

type OutboxRow = {
  id: string
  table_name: string
  row_id: string
  state: string
  message: string | null
  base_updated_at: number
  created_at: number
  geometry: string
}

/** the outbox, timestamps as full-precision numbers */
const outbox = async (): Promise<OutboxRow[]> => {
  const { rows } = await db.query<OutboxRow>(`
    SELECT id, table_name, row_id, state, message,
      extract(epoch from base_updated_at)::float8 AS base_updated_at,
      extract(epoch from created_at)::float8 AS created_at,
      ST_AsText(geometry)::text AS geometry
    FROM ps_gis.geometry_edits ORDER BY row_id
  `)
  return rows
}

const syncedUpdatedAt = async (id: string) => {
  const { rows } = await db.query<{ updated_at: number }>(
    `SELECT extract(epoch from updated_at)::float8 AS updated_at FROM public.places WHERE place_id = $1`,
    [id],
  )
  return rows[0]!.updated_at
}

describe('the gis views', () => {
  it('have typed geometries', async () => {
    const { rows } = await db.query<{ view: string; type: string }>(`
      SELECT c.relname AS view, format_type(a.atttypid, a.atttypmod) AS type
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'gis' AND c.relkind = 'v'
        AND a.attname = 'geometry' AND NOT a.attisdropped
      ORDER BY c.relname
    `)
    // one layer per project, subproject and level, for the shapes the rows
    // have — and the project areas
    expect(Object.fromEntries(rows.map((row) => [row.view, row.type]))).toEqual(
      {
        [views.placesPoints]: 'geometry(MultiPoint,4326)',
        [views.placesPolygons]: 'geometry(MultiPolygon,4326)',
        [views.childPoints]: 'geometry(MultiPoint,4326)',
        [views.actionsPoints]: 'geometry(MultiPoint,4326)',
        [views.checksPolygons]: 'geometry(MultiPolygon,4326)',
        projects: 'geometry(MultiPolygon,4326)',
      },
    )
  })

  it('show each row in the view of its geometry type, with its labels', async () => {
    const points = await db.query<{
      place_id: string
      geometry: string
      edit_state: string | null
      project: string | null
      subproject: string | null
      parent: string | null
    }>(`
      SELECT place_id, ST_AsText(geometry)::text AS geometry, edit_state,
        project, subproject, parent
      FROM gis.${views.placesPoints} ORDER BY place_id
    `)
    // the point — neither the polygon nor the place without a geometry, and
    // not the child: a place of the second level has a layer of its own
    expect(points.rows).toEqual([
      {
        place_id: ids.point,
        geometry: POINT_TEXT,
        edit_state: null,
        project: 'Test Project',
        subproject: 'A subproject',
        parent: null,
      },
    ])
    const child = await db.query(
      `SELECT place_id, ST_AsText(geometry)::text AS geometry, edit_state,
        project, subproject, parent
       FROM gis.${views.childPoints}`,
    )
    // of the second level: its labels come through its parent
    expect(child.rows).toEqual([
      {
        place_id: ids.child,
        geometry: POINT_TEXT,
        edit_state: null,
        project: 'Test Project',
        subproject: 'A subproject',
        parent: 'A point',
      },
    ])
    const polygons = await db.query<{ place_id: string }>(
      `SELECT place_id FROM gis.${views.placesPolygons}`,
    )
    expect(polygons.rows).toEqual([{ place_id: ids.polygon }])

    const checks = await db.query<{
      check_id: string
      place: string
      date: string
    }>(
      `SELECT check_id, place, date::text AS date FROM gis.${views.checksPolygons}`,
    )
    expect(checks.rows).toEqual([
      { check_id: ids.check, place: 'A polygon', date: '2026-05-02' },
    ])
    const projects = await db.query<{ project_id: string; geometry: string }>(
      `SELECT project_id, ST_AsText(geometry)::text AS geometry FROM gis.projects`,
    )
    expect(projects.rows).toEqual([
      { project_id: ids.project, geometry: AREA.slice(10) },
    ])
  })

  it('can be applied anew on every start, with edits waiting', async () => {
    await db.exec(
      `UPDATE gis.${views.placesPoints} SET geometry = ${MOVED} WHERE place_id = '${ids.point}'`,
    )
    await applyGisSchema(db)
    expect(
      await shownIn(db, `${views.placesPoints}`, 'place_id', ids.point),
    ).toEqual({
      geometry: MOVED_TEXT,
      edit_state: 'pending',
    })
  })
})

describe('editing a geometry through a view', () => {
  it('writes the edit to the outbox and shows it at once', async () => {
    const before = await syncedUpdatedAt(ids.point)
    await db.exec(
      `UPDATE gis.${views.placesPoints} SET geometry = ${MOVED} WHERE place_id = '${ids.point}'`,
    )

    const [edit, ...rest] = await outbox()
    expect(rest).toEqual([])
    expect(edit).toMatchObject({
      table_name: 'places',
      row_id: ids.point,
      state: 'pending',
      message: null,
      geometry: MOVED_TEXT,
    })
    // the base version: the synced row's updated_at when the edit was made
    expect(edit!.base_updated_at).toBe(before)
    expect(
      await shownIn(db, `${views.placesPoints}`, 'place_id', ids.point),
    ).toEqual({
      geometry: MOVED_TEXT,
      edit_state: 'pending',
    })
    // the synced row is not touched: only the server changes it
    const synced = await db.query<{ geometry: string }>(
      `SELECT ST_AsText(geometry)::text AS geometry FROM public.places WHERE place_id = $1`,
      [ids.point],
    )
    expect(synced.rows[0]!.geometry).toBe('GEOMETRYCOLLECTION(POINT(8.5 47.5))')
  })

  it('works for every table the geometry import accepts', async () => {
    const cases = [
      [`gis.${views.actionsPoints}`, 'action_id', ids.action, 'actions', MOVED],
      [
        `gis.${views.checksPolygons}`,
        'check_id',
        ids.check,
        'checks',
        MOVED_POLYGON,
      ],
      ['gis.projects', 'project_id', ids.project, 'projects', MOVED_POLYGON],
      [
        `gis.${views.placesPolygons}`,
        'place_id',
        ids.polygon,
        'places',
        MOVED_POLYGON,
      ],
    ] as const
    for (const [view, key, id, table, geometry] of cases) {
      await db.exec(
        `UPDATE ${view} SET geometry = ${geometry} WHERE ${key} = '${id}'`,
      )
      expect((await outbox()).map((edit) => edit.table_name)).toContain(table)
    }
    expect((await outbox()).map((edit) => edit.table_name).sort()).toEqual(
      editableTables.map(({ table }) => table).sort(),
    )
  })

  it('replaces a pending edit of the same row', async () => {
    await db.exec(
      `UPDATE gis.${views.placesPoints} SET geometry = ${MOVED} WHERE place_id = '${ids.point}'`,
    )
    const first = (await outbox())[0]!
    await db.exec(`
      UPDATE gis.${views.placesPoints}
      SET geometry = ST_SetSRID(ST_MakePoint(8.7, 47.7), 4326)::geometry(MultiPoint, 4326)
      WHERE place_id = '${ids.point}'
    `)
    const edits = await outbox()
    expect(edits).toHaveLength(1)
    // the same row of the outbox, as a new edit: an outcome meant for the
    // first (which tells them apart by created_at) must not reach it
    expect(edits[0]!.id).toBe(first.id)
    expect(edits[0]!.geometry).toBe('MULTIPOINT((8.7 47.7))')
    expect(edits[0]!.created_at).toBeGreaterThan(first.created_at)
  })

  it('refuses a change to another column, with the columns named', async () => {
    await expect(
      db.exec(
        `UPDATE gis.${views.placesPoints} SET name = 'renamed', level = 5 WHERE place_id = '${ids.point}'`,
      ),
    ).rejects.toThrow(
      'From a GIS only the geometry is edited: change other attributes in promote-species.app. Changed here: level, name',
    )
    await expect(
      db.exec(`UPDATE gis.projects SET name = 'renamed'`),
    ).rejects.toThrow(
      'From a GIS only the geometry is edited: change other attributes in promote-species.app. Changed here: name',
    )
    expect(await outbox()).toEqual([])
  })

  it('refuses inserts and deletes', async () => {
    await expect(
      db.exec(
        `DELETE FROM gis.${views.placesPoints} WHERE place_id = '${ids.point}'`,
      ),
    ).rejects.toThrow(
      'Places are not deleted from a GIS: delete them in promote-species.app.',
    )
    await expect(
      db.exec(`
        INSERT INTO gis.${views.placesPolygons} (place_id, geometry)
        VALUES ('30000000-0000-7000-8000-000000000009', ST_GeomFromText('${POLYGON_TEXT}', 4326))
      `),
    ).rejects.toThrow(
      'Places are not created from a GIS: create them in promote-species.app.',
    )
    await expect(db.exec(`DELETE FROM gis.projects`)).rejects.toThrow(
      'Projects are not deleted from a GIS: delete them in promote-species.app.',
    )
    const count = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.places`,
    )
    expect(count.rows[0]!.n).toBe(4)
  })

  it('is no edit when the geometry did not change', async () => {
    await db.exec(`
      UPDATE gis.${views.placesPoints}
      SET geometry = ST_GeomFromText('${POINT_TEXT}', 4326)
      WHERE place_id = '${ids.point}'
    `)
    expect(await outbox()).toEqual([])
  })
})

describe('the edit state a view shows', () => {
  const editThenMark = async (state: string) => {
    await db.exec(
      `UPDATE gis.${views.placesPoints} SET geometry = ${MOVED} WHERE place_id = '${ids.point}'`,
    )
    await db.query(
      `UPDATE ps_gis.geometry_edits SET state = $1, message = $2`,
      [state, state === 'rejected' ? 'Missing or non-writable object' : null],
    )
  }

  it('keeps showing a sent edit until the server’s row arrives', async () => {
    await editThenMark('sent')
    expect(
      await shownIn(db, `${views.placesPoints}`, 'place_id', ids.point),
    ).toEqual({
      geometry: MOVED_TEXT,
      edit_state: 'sent',
    })
  })

  it('shows the synced row again after a refusal, and the refusal', async () => {
    await editThenMark('rejected')
    expect(
      await shownIn(db, `${views.placesPoints}`, 'place_id', ids.point),
    ).toEqual({
      geometry: POINT_TEXT,
      edit_state: 'rejected',
    })
    const { rows } = await db.query<{ message: string }>(
      `SELECT message FROM ps_gis.geometry_edits WHERE row_id = $1`,
      [ids.point],
    )
    expect(rows[0]!.message).toBe('Missing or non-writable object')
  })

  it('takes a new edit over a refused one', async () => {
    await editThenMark('rejected')
    await db.exec(`
      UPDATE gis.${views.placesPoints}
      SET geometry = ST_SetSRID(ST_MakePoint(8.8, 47.8), 4326)::geometry(MultiPoint, 4326)
      WHERE place_id = '${ids.point}'
    `)
    expect(
      await shownIn(db, `${views.placesPoints}`, 'place_id', ids.point),
    ).toEqual({
      geometry: 'MULTIPOINT((8.8 47.8))',
      edit_state: 'pending',
    })
    expect(await outbox()).toHaveLength(1)
  })
})

describe('the synced tables', () => {
  it('are read-only for everything but the sync, and say where a change is made', async () => {
    const refused = (sql: string, table: string) =>
      expect(db.exec(sql)).rejects.toThrow(
        `${table} is a synced copy that only the sync writes. Edit geometries through the gis views; change anything else in promote-species.app.`,
      )
    await refused(
      `UPDATE public.places SET name = 'changed' WHERE place_id = '${ids.point}'`,
      'places',
    )
    await refused(
      `DELETE FROM public.places WHERE place_id = '${ids.point}'`,
      'places',
    )
    await refused(
      `INSERT INTO public.projects (project_id, name) VALUES ('10000000-0000-7000-8000-000000000009', 'x')`,
      'projects',
    )

    // what arrives from the server passes: the sync announces itself
    await asSync(
      db,
      `UPDATE public.places SET name = 'from the server' WHERE place_id = '${ids.point}';`,
    )
    const { rows } = await db.query<{ name: string }>(
      `SELECT name FROM gis.${views.placesPoints} WHERE place_id = '${ids.point}'`,
    )
    expect(rows).toEqual([{ name: 'from the server' }])
  })

  it('every table a shape delivers has the guard', async () => {
    const { rows: base } = await db.query<{ relname: string }>(`
      SELECT c.relname FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
    `)
    const expected = base
      .map((row) => row.relname)
      .filter((name) => shapeDefinitions[name])
      .sort()
    expect(expected.length).toBeGreaterThan(20)

    const { rows: guarded } = await db.query<{ table_name: string }>(`
      SELECT c.relname AS table_name
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE n.nspname = 'public' AND p.proname = 'refuse_direct_write' AND NOT t.tgisinternal
      GROUP BY c.relname
    `)
    expect(guarded.map((row) => row.table_name).sort()).toEqual(expected)
  })
})
