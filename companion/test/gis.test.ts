import type { PGlite } from '@electric-sql/pglite'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest'

import { syncFieldViews } from '../src/agent/fieldViews.ts'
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
  seed,
  seedFields,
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

const NOTHING = { created: [], extended: [], recreated: [], dropped: [] }

/** a view's oid: whether it is the same one as before */
const oidOf = async (database: PGlite, schema: string, view: string) => {
  const { rows } = await database.query<{ oid: number }>(
    `SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 AND c.relname = $2`,
    [schema, view],
  )
  return rows[0]?.oid ?? null
}

/** a view's columns, in their order */
const columnsOf = async (database: PGlite, view: string) => {
  const { rows } = await database.query<{ column: string }>(
    `SELECT a.attname AS column FROM pg_attribute a
     JOIN pg_class c ON c.oid = a.attrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'ps_gis' AND c.relname = $1
       AND a.attnum > 0 AND NOT a.attisdropped
     ORDER BY a.attnum`,
    [view],
  )
  return rows.map((row) => row.column)
}

/** the layers a GIS lists, and the project areas: every view of gis but the lookup */
const layersOf = async (database: PGlite) => {
  const { rows } = await database.query<{ view: string }>(
    `SELECT c.relname AS view FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'gis' AND c.relkind = 'v' AND c.relname <> 'field_columns'
     ORDER BY 1`,
  )
  return rows.map((row) => row.view)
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

  it('can be applied anew on every start, with edits waiting — and leaves every view as it is', async () => {
    const before = [
      await oidOf(db, 'ps_gis', 'places_current'),
      await oidOf(db, 'gis', views.placesPoints),
    ]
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
    // the same views, not ones made anew: a round finds nothing to do
    expect([
      await oidOf(db, 'ps_gis', 'places_current'),
      await oidOf(db, 'gis', views.placesPoints),
    ]).toEqual(before)
    expect(await db.transaction((tx) => syncFieldViews(tx))).toEqual(NOTHING)
  })

  it('adds the working set’s tables and its function over a database companion 0.1.4 made — and leaves every view as it is', async () => {
    // as 0.1.4 left it (companion-v0.1.4): no working set, every project whole
    await db.exec(`
      DROP FUNCTION ps_gis.in_working_set(uuid, uuid);
      DROP TABLE ps_gis.chosen_subprojects;
      DROP TABLE ps_gis.reduced_projects;
    `)
    const before = [
      await oidOf(db, 'ps_gis', 'places_current'),
      await oidOf(db, 'gis', views.placesPoints),
    ]
    await applyGisSchema(db)
    const { rows } = await db.query(
      `SELECT ps_gis.in_working_set('${ids.project}'::uuid, '${ids.subproject}'::uuid) AS offered,
         to_regclass('ps_gis.reduced_projects')::text IS NOT NULL AS reduced_there,
         to_regclass('ps_gis.chosen_subprojects')::text IS NOT NULL AS chosen_there`,
    )
    expect(rows).toEqual([
      { offered: true, reduced_there: true, chosen_there: true },
    ])
    // the same views, not ones made anew: a round finds nothing to do
    expect([
      await oidOf(db, 'ps_gis', 'places_current'),
      await oidOf(db, 'gis', views.placesPoints),
    ]).toEqual(before)
    expect(await db.transaction((tx) => syncFieldViews(tx))).toEqual(NOTHING)
  })
})

/**
 * The views the typed ones read, with the columns an earlier companion gave
 * them, in its order — and what read them gone. The view of now is kept
 * under another name, once, and the one the typed views read by is made of
 * its columns.
 */
const viewsAsOf = async (
  database: PGlite,
  columns: Record<'places' | 'actions' | 'checks', string[]>,
) => {
  for (const [table, listed] of Object.entries(columns)) {
    if ((await oidOf(database, 'ps_gis', `${table}_of_now`)) === null) {
      await database.exec(
        `ALTER VIEW ps_gis.${table}_current RENAME TO ${table}_of_now`,
      )
    }
    await database.exec(`
      DROP VIEW IF EXISTS ps_gis.${table}_current CASCADE;
      CREATE VIEW ps_gis.${table}_current AS
        SELECT ${listed.join(', ')} FROM ps_gis.${table}_of_now;
    `)
  }
}

/** the columns of the three views as companion 0.1.0 and 0.1.1 made them: no subproject */
const OF_011 = {
  places: [
    'place_id',
    'name',
    'label',
    'level',
    'data',
    'updated_at',
    'edit_state',
    'geometry',
    'project',
    'subproject',
    'parent',
    'project_id',
  ],
  actions: [
    'action_id',
    'date',
    'label',
    'data',
    'updated_at',
    'edit_state',
    'geometry',
    'place',
    'project',
    'subproject',
    'project_id',
    'level',
  ],
  checks: [
    'check_id',
    'date',
    'label',
    'data',
    'updated_at',
    'edit_state',
    'geometry',
    'place',
    'project',
    'subproject',
    'project_id',
    'level',
  ],
}

/**
 * The same as 0.1.2 made them on an empty data directory: the subproject
 * last in the places', as now — before the level's in the other two
 */
const OF_012 = {
  places: [...OF_011.places, 'subproject_id'],
  actions: [...OF_011.actions.slice(0, -1), 'subproject_id', 'level'],
  checks: [...OF_011.checks.slice(0, -1), 'subproject_id', 'level'],
}

describe('a database an earlier companion made', () => {
  // a database of its own for each: these take away the views the typed ones read
  let old: PGlite
  beforeEach(async () => {
    old = await createAgentDb()
    await seed(old)
    await seedFields(old)
  })
  afterEach(async () => {
    await old.close()
  })

  const round = () => old.transaction((tx) => syncFieldViews(tx))

  it('opens one companion 0.1.1 left: the schema is applied over it, and the round makes a subproject’s layers', async () => {
    // as 0.1.1 left it (companion-v0.1.1): what its views read had no
    // subproject; a layer was a project's level over all its subprojects,
    // written down without one; nothing was written down of what the views
    // were last brought in line with; a layer's name took three arguments
    await viewsAsOf(old, OF_011)
    const earlier = [
      {
        view: 'test_project_populations_points',
        table: 'places',
        level: 1,
        shape: 'points',
        part: 1,
      },
      {
        view: 'test_project_population_actions_points',
        table: 'actions',
        level: 1,
        shape: 'points',
        part: 1,
      },
      {
        view: 'test_project_population_checks_polygons',
        table: 'checks',
        level: 1,
        shape: 'polygons',
        part: 3,
      },
    ]
    await old.exec(`
      DROP TABLE ps_gis.field_views_state;
      ALTER TABLE ps_gis.gis_layers DROP COLUMN subproject_id;
      DELETE FROM ps_gis.gis_layers;
      DROP FUNCTION ps_gis.layer(uuid, uuid, integer, boolean, integer),
        ps_gis.layer_parts(text, text, text, text, integer, boolean),
        ps_gis.layer_named(text, text, text, integer, integer);
      CREATE FUNCTION ps_gis.layer(project uuid, lvl integer, plural boolean)
        RETURNS text LANGUAGE sql AS $$ SELECT ''::text $$;
      ${earlier
        .map(
          ({ view, table, level, part }) => `
      CREATE VIEW gis.${view} AS
        SELECT c.* FROM ps_gis.${table}_current c
        WHERE c.project_id = '${ids.project}'::uuid AND c.level = ${level}
          AND NOT ST_IsEmpty(ST_CollectionExtract(c.geometry, ${part}));
      CREATE TRIGGER edit_update INSTEAD OF UPDATE ON gis.${view}
        FOR EACH ROW EXECUTE FUNCTION ps_gis.geometry_edit('${table}', '${
          table === 'places' ? 'place_id'
          : table === 'actions' ? 'action_id'
          : 'check_id'
        }');`,
        )
        .join('')}
      INSERT INTO ps_gis.gis_layers (view_name, table_name, project_id, level, shape, layer)
        VALUES ${earlier
          .map(
            ({ view, table, level, shape }) =>
              `('${view}', '${table}', '${ids.project}', ${level}, '${shape}', '${view.slice(0, view.lastIndexOf('_'))}')`,
          )
          .join(', ')};
    `)

    // 0.1.2 did not start here: "cannot change name of view column "level"
    // to "subproject_id""
    const kept = await oidOf(old, 'gis', 'test_project_populations_points')
    await applyGisSchema(old)
    // the views gained their column, at the end — and are the same views:
    // what read them is left to the round
    for (const [table, listed] of Object.entries(OF_011)) {
      expect(await columnsOf(old, `${table}_current`)).toEqual([
        ...listed,
        'subproject_id',
      ])
    }
    expect(await oidOf(old, 'gis', 'test_project_populations_points')).toBe(
      kept,
    )
    const { rows: naming } = await old.query<{ args: number }>(
      `SELECT p.pronargs AS args FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'ps_gis' AND p.proname = 'layer'`,
    )
    expect(naming).toEqual([{ args: 5 }])

    // the round takes the layers of that time and makes a subproject's
    const change = await round()
    expect(change.dropped).toEqual(earlier.map(({ view }) => view).sort())
    expect([...change.created].sort()).toEqual(Object.values(views).sort())
    expect(await layersOf(old)).toEqual(
      ['projects', ...Object.values(views)].sort(),
    )
    expect(
      await shownIn(old, views.placesPoints, 'place_id', ids.point),
    ).toEqual({ geometry: POINT_TEXT, edit_state: null })
    // written down by subproject now — and once: nothing is left to do
    const { rows: written } = await old.query(
      `SELECT count(*)::int AS layers, count(subproject_id)::int AS by_subproject
       FROM ps_gis.gis_layers`,
    )
    expect(written).toEqual([{ layers: 5, by_subproject: 5 }])
    expect(await round()).toEqual(NOTHING)
  })

  it('opens one companion 0.1.2 made on empty data — its column before the level’s: what read the views is made again, under its names', async () => {
    await viewsAsOf(old, OF_012)
    expect((await round()).created).toHaveLength(5)
    // the sync took the action, and the first level's names, right before
    // the stop: no round saw it
    await asSync(
      old,
      `DELETE FROM actions;
       DELETE FROM place_levels WHERE project_id = '${ids.project}' AND level = 1;`,
    )
    await applyGisSchema(old)
    const change = await round()
    // made again where the view it reads went with the one that changed; the
    // action's layer is not wanted — and its view is gone already
    expect(change.created).toEqual([views.checksPolygons])
    expect(change.dropped).toEqual([views.actionsPoints])
    expect(await layersOf(old)).toEqual(
      [
        'projects',
        views.checksPolygons,
        views.childPoints,
        views.placesPoints,
        views.placesPolygons,
      ].sort(),
    )
    expect(await round()).toEqual(NOTHING)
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
