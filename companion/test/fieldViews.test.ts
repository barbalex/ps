import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { syncFieldViews } from '../src/agent/fieldViews.ts'
import {
  POINT,
  asSync,
  createAgentDb,
  ids,
  resetFixture,
  seedFields,
  seedFieldValues,
  views,
} from './helpers.ts'

let db: PGlite

// the schema is set up once per file: it takes seconds, the reset does not
beforeAll(async () => {
  db = await createAgentDb()
})

beforeEach(async () => {
  await resetFixture(db)
  await seedFields(db)
  await sync()
})

afterAll(async () => {
  await db.close()
})

type CatalogColumn = { column_name: string; data_type: string }

const columnsOf = async (view: string): Promise<CatalogColumn[]> => {
  const { rows } = await db.query<CatalogColumn>(
    `SELECT column_name, data_type FROM information_schema.columns
     WHERE table_schema = 'gis' AND table_name = $1
     ORDER BY ordinal_position`,
    [view],
  )
  return rows
}

const namesOf = async (view: string) =>
  (await columnsOf(view)).map((column) => column.column_name)

/** which column of the view is which field */
const lookupOf = async (view: string) => {
  const { rows } = await db.query<{
    column_name: string
    field: string
    label: string
    kind: string
    data_type: string
  }>(
    `SELECT column_name, field, label, kind, data_type FROM gis.field_columns
     WHERE view_name = $1 ORDER BY column_name`,
    [`gis.${view}`],
  )
  return rows
}

const oidOf = async (view: string) => {
  const { rows } = await db.query<{ oid: number }>(
    `SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'gis' AND c.relname = $1`,
    [view],
  )
  return rows[0]!.oid
}

const triggersOn = async (view: string) => {
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM pg_trigger t
     JOIN pg_class c ON c.oid = t.tgrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'gis' AND c.relname = $1 AND NOT t.tgisinternal`,
    [view],
  )
  return rows[0]!.n
}

/** the views of the gis schema a GIS lists: every one with a geometry */
const inGis = async () => {
  const { rows } = await db.query<{ view: string }>(
    `SELECT c.relname AS view FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'gis' AND c.relkind = 'v' AND c.relname <> 'field_columns'
     ORDER BY 1`,
  )
  return rows.map((row) => row.view)
}

/** what the database has, by name — with the project and level each holds */
const registered = async () => {
  const { rows } = await db.query<{
    view: string
    table: string
    project_id: string | null
    level: number | null
    shape: string
  }>(
    `SELECT view_name AS view, table_name AS table, project_id::text AS project_id,
       level, shape
     FROM ps_gis.gis_layers ORDER BY view_name`,
  )
  return rows
}

const NOTHING = { created: [], extended: [], recreated: [], dropped: [] }

const sync = () => db.transaction((tx) => syncFieldViews(tx))

/** the five layers of the fixture, with the project areas — as the catalog lists them */
const FIXTURE = [
  'projects',
  views.actionsPoints,
  views.checksPolygons,
  views.placesPoints,
  views.placesPolygons,
  views.childPoints,
]

/** a place as the app stores it: a geometry collection of one part */
const collection = (geometry: string) =>
  `ST_ForceCollection(ST_SetSRID(ST_GeomFromText('${geometry}'), 4326))`

describe('the layers', () => {
  it('are one per project and place level, for the shapes the rows have — and nothing else', async () => {
    expect(await inGis()).toEqual(FIXTURE)
    expect((await registered()).map((row) => row.view)).toEqual(
      FIXTURE.filter((view) => view !== 'projects'),
    )
    // what each holds
    expect(await registered()).toEqual(
      expect.arrayContaining([
        {
          view: views.placesPoints,
          table: 'places',
          project_id: ids.project,
          level: 1,
          shape: 'points',
        },
        {
          view: views.childPoints,
          table: 'places',
          project_id: ids.project,
          level: 2,
          shape: 'points',
        },
        {
          view: views.actionsPoints,
          table: 'actions',
          project_id: ids.project,
          level: 1,
          shape: 'points',
        },
      ]),
    )
    // the other project has no rows, and so no layer
    expect(
      (await registered()).filter((row) => row.project_id === ids.otherProject),
    ).toEqual([])
    // nothing to do on a round where nothing changed
    expect(await sync()).toEqual(NOTHING)
  })

  it('are named as the app names them — the project, the level in English, the shape', async () => {
    const names = await db.query<{ name: string; layer: string }>(
      `SELECT name, ps_gis.layer(project_id, 1, true) AS layer FROM projects
       WHERE project_id = $1`,
      [ids.project],
    )
    expect(names.rows).toEqual([
      { name: 'Test Project', layer: 'test_project_populations' },
    ])
    // places by the plural, actions and checks by the singular
    expect(views.placesPoints).toBe('test_project_populations_points')
    expect(views.placesPolygons).toBe('test_project_populations_polygons')
    expect(views.childPoints).toBe('test_project_subpopulations_points')
    expect(views.actionsPoints).toBe('test_project_population_actions_points')
    expect(views.checksPolygons).toBe('test_project_population_checks_polygons')
  })

  it('turn a name into a plain identifier', async () => {
    const { rows } = await db.query<{ id: string }>(
      `SELECT ps_gis.identifier($1) AS id`,
      ['  Århus Øko Łódź Đế Ünitæd Straße École, x!!y 日本 '],
    )
    // lower case, ASCII; umlauts as ae, oe, ue; ß as ss; other accents
    // dropped with their letter kept; the rest "_", trimmed
    expect(rows[0]!.id).toBe('arhus_oko_lodz_de_uenitaed_strasse_ecole_x_y')
    for (const [name, id] of [
      ['Apflora', 'apflora'],
      ['Teil-Population', 'teil_population'],
      ['Grünfläche 2', 'gruenflaeche_2'],
      ['!!!', ''],
      ['', ''],
    ] as const) {
      const made = await db.query<{ id: string }>(
        `SELECT ps_gis.identifier($1) AS id`,
        [name],
      )
      expect(made.rows[0]!.id, name).toBe(id)
    }
  })

  it('name a level by its number until it has one, and take the name that is there', async () => {
    await asSync(
      db,
      `UPDATE projects SET name = 'Ökologie Nord' WHERE project_id = '${ids.otherProject}';
       INSERT INTO subprojects (subproject_id, project_id, name)
         VALUES ('20000000-0000-7000-8000-000000000002', '${ids.otherProject}', 'S');
       INSERT INTO place_levels (project_id, level, name_singular_en, name_plural_en,
         name_singular_de, name_plural_de) VALUES
         ('${ids.otherProject}', 1, '', NULL, 'Gebiet', 'Gebiete'),
         ('${ids.otherProject}', 2, NULL, NULL, NULL, NULL);
       INSERT INTO places (place_id, subproject_id, level, name, geometry) VALUES
         ('30000000-0000-7000-8000-000000000011', '20000000-0000-7000-8000-000000000002', 1,
           'Ein Gebiet', ${collection(POINT)}),
         ('30000000-0000-7000-8000-000000000012', '20000000-0000-7000-8000-000000000002', 2,
           'Ohne Namen', ${collection(POINT)});`,
    )
    const change = await sync()
    // umlauts as oe; the German plural where the English one is empty; a
    // level without a name yet by its number
    expect(change.created.sort()).toEqual([
      'oekologie_nord_gebiete_points',
      'oekologie_nord_level_2_points',
    ])
  })

  it('give the second of two projects that read alike a number — the same one on every round', async () => {
    const twin = '10000000-0000-7000-8000-000000000003'
    const otherTwin = '10000000-0000-7000-8000-000000000004'
    await asSync(
      db,
      `INSERT INTO projects (project_id, name) VALUES
         ('${twin}', 'Zwilling'), ('${otherTwin}', 'Zwilling');
       INSERT INTO subprojects (subproject_id, project_id, name) VALUES
         ('20000000-0000-7000-8000-000000000003', '${twin}', 'S'),
         ('20000000-0000-7000-8000-000000000004', '${otherTwin}', 'S');
       INSERT INTO place_levels (project_id, level, name_singular_en, name_plural_en) VALUES
         ('${twin}', 1, 'Population', 'Populations'),
         ('${otherTwin}', 1, 'Population', 'Populations');
       INSERT INTO places (place_id, subproject_id, level, name, geometry) VALUES
         ('30000000-0000-7000-8000-000000000021', '20000000-0000-7000-8000-000000000003', 1,
           'A', ${collection(POINT)}),
         ('30000000-0000-7000-8000-000000000022', '20000000-0000-7000-8000-000000000004', 1,
           'B', ${collection(POINT)});`,
    )
    const change = await sync()
    expect(change.created.sort()).toEqual([
      'zwilling_populations_points',
      'zwilling_populations_points_2',
    ])
    // which is which is written down
    const twins = (await registered())
      .filter((row) => row.view.startsWith('zwilling'))
      .map(({ view, project_id }) => [view, project_id])
      .sort()
    expect(twins).toEqual([
      ['zwilling_populations_points', twin],
      ['zwilling_populations_points_2', otherTwin],
    ])
    // and stays so
    expect(await sync()).toEqual(NOTHING)
    expect(await inGis()).toEqual(
      [
        ...FIXTURE,
        'zwilling_populations_points',
        'zwilling_populations_points_2',
      ].sort(),
    )
  })

  it('make a name fit what PostgreSQL takes — 63 characters — cutting at a word’s end', async () => {
    const long = '10000000-0000-7000-8000-000000000005'
    const name =
      'Ein sehr langer Projektname mit vielen Worten und noch einem Wort dazu'
    await asSync(
      db,
      `INSERT INTO projects (project_id, name) VALUES ('${long}', '${name}');
       INSERT INTO subprojects (subproject_id, project_id, name)
         VALUES ('20000000-0000-7000-8000-000000000005', '${long}', 'S');
       INSERT INTO place_levels (project_id, level, name_singular_en, name_plural_en) VALUES
         ('${long}', 1, 'Population', 'Populations');
       INSERT INTO places (place_id, subproject_id, level, name, geometry) VALUES
         ('30000000-0000-7000-8000-000000000031', '20000000-0000-7000-8000-000000000005', 1,
           'A', ${collection(POINT)});
       INSERT INTO checks (check_id, place_id, date, geometry) VALUES
         ('40000000-0000-7000-8000-000000000031', '30000000-0000-7000-8000-000000000031',
           '2026-05-02', ${collection(POINT)});`,
    )
    await sync()
    const made = (await registered())
      .filter((row) => row.project_id === long)
      .map((row) => row.view)
      .sort()
    // the project's part gives way to the level's, and ends at a word's end
    expect(made).toEqual([
      'ein_sehr_langer_projektname_mit_population_checks_points',
      'ein_sehr_langer_projektname_mit_populations_points',
    ])
    for (const view of made) expect(view.length, view).toBeLessThanOrEqual(63)
    // a long level's name is cut at 24, and the project's to what is left —
    // each at a word's end
    await asSync(
      db,
      `UPDATE place_levels SET name_singular_en = 'Teilpopulationen und ihre weiteren Angaben',
         name_plural_en = 'Teilpopulationen und ihre weiteren Angaben'
       WHERE project_id = '${long}';`,
    )
    const longest = await db.query<{ layer: string; places: string }>(
      `SELECT ps_gis.layer($1::uuid, 1, false) AS layer,
         ps_gis.layer($1::uuid, 1, true) AS places`,
      [long],
    )
    expect(longest.rows[0]).toEqual({
      layer: 'ein_sehr_langer_teilpopulationen_und',
      places: 'ein_sehr_langer_teilpopulationen_und',
    })
    // where nothing is named: "project" and "level"
    const bare = await db.query<{ layer: string }>(
      `SELECT ps_gis.layer(NULL, NULL, true) AS layer`,
    )
    expect(bare.rows[0]!.layer).toBe('project_level')
  })

  it('come with the first row of a shape', async () => {
    await asSync(
      db,
      `INSERT INTO places (place_id, subproject_id, level, name, geometry) VALUES
        ('30000000-0000-7000-8000-000000000041', '${ids.subproject}', 1, 'A line',
          ${collection('MULTILINESTRING((8 47, 8.1 47))')});`,
    )
    const change = await sync()
    expect(change.created).toEqual(['test_project_populations_lines'])
    expect(await inGis()).toEqual(
      [...FIXTURE, 'test_project_populations_lines'].sort(),
    )

    // and stays after its last row left, while the level is there
    await asSync(
      db,
      `DELETE FROM places WHERE place_id = '30000000-0000-7000-8000-000000000041';`,
    )
    expect(await sync()).toEqual(NOTHING)
    expect(await inGis()).toContain('test_project_populations_lines')
  })

  it('follow a level renamed in the app, and a project — and stay while a row carries them', async () => {
    const before = await oidOf(views.placesPoints)

    // the level renamed
    await asSync(
      db,
      `UPDATE place_levels SET name_singular_en = 'Occurrence', name_plural_en = 'Occurrences'
       WHERE project_id = '${ids.project}' AND level = 1;`,
    )
    const renamed = await sync()
    expect(renamed.dropped.sort()).toEqual(
      [
        views.actionsPoints,
        views.checksPolygons,
        views.placesPoints,
        views.placesPolygons,
      ].sort(),
    )
    expect(renamed.created.sort()).toEqual(
      [
        'test_project_occurrences_points',
        'test_project_occurrences_polygons',
        'test_project_occurrence_actions_points',
        'test_project_occurrence_checks_polygons',
      ].sort(),
    )
    // another view under the new name: a GIS project saved with the old one
    // shows its layer as missing
    expect(await oidOf('test_project_occurrences_points')).not.toBe(before)
    expect(await inGis()).toEqual(
      [
        'projects',
        views.childPoints,
        'test_project_occurrences_points',
        'test_project_occurrences_polygons',
        'test_project_occurrence_actions_points',
        'test_project_occurrence_checks_polygons',
      ].sort(),
    )

    // the project renamed
    await asSync(
      db,
      `UPDATE projects SET name = 'Renamed' WHERE project_id = '${ids.project}';`,
    )
    const again = await sync()
    expect(again.dropped).toHaveLength(5)
    expect(again.created.sort()).toEqual(
      [
        'renamed_occurrences_points',
        'renamed_occurrences_polygons',
        'renamed_occurrence_actions_points',
        'renamed_occurrence_checks_polygons',
        'renamed_subpopulations_points',
      ].sort(),
    )

    // the level's configuration gone: the layers stay, for rows carry the level
    await asSync(
      db,
      `DELETE FROM place_levels WHERE project_id = '${ids.project}';`,
    )
    expect(await sync()).toEqual(NOTHING)

    // a place without a geometry carries the level too; the check went with
    // its place, and nothing else carries or names the level for the checks
    await asSync(
      db,
      `DELETE FROM places WHERE place_id IN ('${ids.polygon}', '${ids.bare}');`,
    )
    expect((await sync()).dropped).toEqual([
      'renamed_occurrence_checks_polygons',
    ])

    // until the last row of the level left: then they go — here with the
    // child, which went with its parent
    await asSync(db, `DELETE FROM places WHERE place_id = '${ids.point}';`)
    const gone = await sync()
    expect(gone.dropped.sort()).toEqual(
      [
        'renamed_occurrences_points',
        'renamed_occurrences_polygons',
        'renamed_occurrence_actions_points',
        'renamed_subpopulations_points',
      ].sort(),
    )
    expect(await inGis()).toEqual(['projects'])
  })

  it('stay after their last row left, while their level is configured — and go when nothing names it', async () => {
    // the one check deleted in the app, and brought by the sync
    await asSync(db, `DELETE FROM checks WHERE check_id = '${ids.check}';`)
    expect(await sync()).toEqual(NOTHING)
    expect(await inGis()).toContain(views.checksPolygons)

    // the level's configuration gone too: no check carries it, nothing names it
    await asSync(
      db,
      `DELETE FROM place_levels WHERE project_id = '${ids.project}' AND level = 1;`,
    )
    const change = await sync()
    expect(change.dropped).toEqual([views.checksPolygons])
    // the places of the level still do
    expect(await inGis()).toEqual(
      FIXTURE.filter((view) => view !== views.checksPolygons),
    )
  })

  it('show a place in the layer of the level it is on now — with the edit that waits for it', async () => {
    const MOVED = `ST_SetSRID(ST_MakePoint(8.6, 47.6), 4326)::geometry(MultiPoint, 4326)`
    await db.exec(
      `UPDATE gis.${views.placesPoints} SET geometry = ${MOVED} WHERE place_id = '${ids.point}'`,
    )
    const shown = async (view: string) =>
      (
        await db.query(
          `SELECT ST_AsText(geometry)::text AS geometry, edit_state FROM gis.${view}
           WHERE place_id = '${ids.point}'`,
        )
      ).rows
    expect(await shown(views.placesPoints)).toEqual([
      { geometry: 'MULTIPOINT((8.6 47.6))', edit_state: 'pending' },
    ])

    // the app moves the place to the second level: the sync brings it
    await asSync(
      db,
      `UPDATE places SET level = 2, parent_id = '${ids.polygon}'
       WHERE place_id = '${ids.point}';`,
    )
    // the action follows its place: the second level's layer for actions begins
    expect(await sync()).toEqual({
      ...NOTHING,
      created: ['test_project_subpopulation_actions_points'],
    })
    expect(await shown(views.placesPoints)).toEqual([])
    // the edit is the row's, wherever the row is
    expect(await shown(views.childPoints)).toEqual([
      { geometry: 'MULTIPOINT((8.6 47.6))', edit_state: 'pending' },
    ])
  })

  it('drop the views of an earlier companion — one layer for every project and level together — once', async () => {
    await db.exec(`
      CREATE VIEW gis.places_points AS
        SELECT c.* FROM ps_gis.places_current c
        WHERE NOT ST_IsEmpty(ST_CollectionExtract(c.geometry, 1));
      CREATE TRIGGER edit_update INSTEAD OF UPDATE ON gis.places_points
        FOR EACH ROW EXECUTE FUNCTION ps_gis.geometry_edit('places', 'place_id');
      CREATE VIEW gis.actions_polygons AS
        SELECT c.* FROM ps_gis.actions_current c WHERE false;
      CREATE TRIGGER edit_update INSTEAD OF UPDATE ON gis.actions_polygons
        FOR EACH ROW EXECUTE FUNCTION ps_gis.geometry_edit('actions', 'action_id');
    `)
    const change = await sync()
    expect(change.dropped).toEqual(['actions_polygons', 'places_points'])
    expect(await inGis()).toEqual(FIXTURE)
    // once: nothing is left to do
    expect(await sync()).toEqual(NOTHING)
  })
})

describe('the typed views', () => {
  it('have their fixed columns, with no fields', async () => {
    await resetFixture(db)

    // the reset brought them in line with the fields that are gone: nothing to do
    expect(await sync()).toEqual(NOTHING)
    expect(await namesOf(views.placesPoints)).toEqual([
      'place_id',
      'name',
      'label',
      'level',
      'project',
      'subproject',
      'parent',
      'updated_at',
      'edit_state',
      'geometry',
    ])
    expect(await lookupOf(views.placesPoints)).toEqual([])
  })

  it('have a typed column per field of the app, appended to the fixed ones', async () => {
    // from views without field columns
    await resetFixture(db)
    await seedFields(db)
    const change = await sync()

    expect(change.extended.sort()).toEqual(
      FIXTURE.filter((view) => view !== 'projects').sort(),
    )
    expect(await namesOf(views.placesPoints)).toEqual([
      'place_id',
      'name',
      'label',
      'level',
      'project',
      'subproject',
      'parent',
      'updated_at',
      'edit_state',
      'geometry',
      'f_field_2x',
      'f_a_b',
      'f_a_b_2',
      'f_bemerkung_de',
      'f_conflict',
      'f_detail',
      'f_hoehe',
      'f_mystery',
      'f_nr',
      'f_nr_bad',
      'f_rank',
      'f_scores',
      'f_seen_at',
      'f_start',
      'f_status',
      'f_status_unklar',
      'f_tags',
      'f_visited',
    ])
    expect(
      Object.fromEntries(
        (await columnsOf(views.placesPoints)).map((column) => [
          column.column_name,
          column.data_type,
        ]),
      ),
    ).toMatchObject({
      f_nr: 'integer',
      f_status_unklar: 'boolean',
      f_hoehe: 'numeric',
      f_visited: 'date',
      f_seen_at: 'timestamp with time zone',
      f_start: 'time without time zone',
      // a choice from a list: the list's own value
      f_status: 'text',
      f_rank: 'integer',
      // a multi-select: its values as text
      f_tags: 'text',
      f_scores: 'text',
      // no type to go by, and fields of one name that differ: text
      f_mystery: 'text',
      f_conflict: 'text',
    })
    // the other tables get theirs
    expect((await namesOf(views.actionsPoints)).slice(-2)).toEqual([
      'geometry',
      'f_aktion',
    ])
    expect((await namesOf(views.checksPolygons)).slice(-2)).toEqual([
      'geometry',
      'f_kontrolle',
    ])
    // and every view says which column is which field
    expect(await lookupOf(views.placesPoints)).toEqual(
      expect.arrayContaining([
        {
          column_name: 'f_nr',
          field: 'nr',
          label: 'Nr',
          kind: 'integer',
          data_type: 'integer',
        },
        {
          column_name: 'f_status',
          field: 'status',
          label: 'Status',
          kind: 'text',
          data_type: 'text',
        },
        {
          column_name: 'f_tags',
          field: 'tags',
          label: 'Tags',
          kind: 'multi',
          data_type: 'text',
        },
        {
          column_name: 'f_bemerkung_de',
          field: 'Bemerkung (de)',
          label: 'Bemerkung',
          kind: 'text',
          data_type: 'text',
        },
      ]),
    )
    for (const view of FIXTURE) {
      if (view === 'projects') continue
      // the places' views list the fields of both levels; the others one
      const places = !view.includes('_population_')
      expect((await lookupOf(view)).length, view).toBe(places ? 18 : 1)
      expect(await triggersOn(view), view).toBe(3)
    }
    // no view of the old names is looked up
    expect(
      (await db.query(`SELECT DISTINCT view_name FROM gis.field_columns`)).rows,
    ).toHaveLength(FIXTURE.length - 1)
  })

  it('read their columns without a function call per field and row — and their rows without one per row', async () => {
    await sync()

    // field_text is inlined into the view's query, folded down to the one
    // branch a column's kind takes. As a call per field per row it made
    // reading 1,455 places with 43 fields take 700 ms through the socket;
    // inlined, 31 (sql/gis-schema.sql).
    const { rows } = await db.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN (VERBOSE, COSTS OFF)
       SELECT f_nr, f_status_unklar, f_hoehe, f_visited, f_seen_at, f_start,
         f_status, f_rank, f_tags, f_scores FROM gis.${views.placesPoints}`,
    )
    const plan = rows.map((row) => row['QUERY PLAN']).join(' ')
    // the view's own expression is there, and no call left in it
    expect(plan).toContain("p.data -> 'nr'")
    expect(plan).not.toContain('ps_gis.field_text(')
    // the layer's name is not made for every row: the view filters on the
    // project and the level, by a plain equality — one the planner can use,
    // where IS NOT DISTINCT FROM would read every row
    expect(plan).not.toContain('ps_gis.layer(')
    expect(plan).toContain(`= '${ids.project}'::uuid`)
    expect(plan).toContain('level = 1')
    expect(plan).not.toContain('IS NOT DISTINCT FROM')
  })

  it('show the values as the app does, and NULL where a value is absent or of another kind', async () => {
    await sync()
    await seedFieldValues(db)

    const { rows } = await db.query<Record<string, unknown>>(
      `SELECT f_nr, f_nr_bad, f_status_unklar, f_hoehe::text AS f_hoehe,
         f_visited::text AS f_visited, f_seen_at::text AS f_seen_at,
         f_start::text AS f_start, f_status, f_rank, f_tags, f_scores,
         f_mystery, f_conflict, f_field_2x, f_a_b, f_a_b_2, f_bemerkung_de,
         f_detail, name
       FROM gis.${views.placesPoints} WHERE place_id = $1`,
      [ids.point],
    )
    expect(rows[0]).toEqual({
      // the view's own name column, next to the field columns
      name: 'A point',
      f_nr: 503,
      // a text where the field is an integer: not shown, and no error
      f_nr_bad: null,
      f_status_unklar: true,
      f_hoehe: '486.5',
      f_visited: '2026-05-01',
      f_seen_at: '2026-05-01 08:30:00+00',
      f_start: '10:30:00',
      f_status: 'ursprünglich, aktuell',
      f_rank: 2,
      f_tags: 'A, B',
      f_scores: '2.5, 0',
      f_mystery: '?',
      f_conflict: '7',
      f_field_2x: 'zwei',
      f_a_b: 'mit Bindestrich',
      f_a_b_2: 'mit Unterstrich',
      f_bemerkung_de: 'hallo',
      // a field of the second place level
      f_detail: null,
    })

    // the place of the second level has that level's field — in its level's layer
    const child = await db.query(
      `SELECT f_nr, f_detail, f_status_unklar FROM gis.${views.childPoints}`,
    )
    expect(child.rows).toEqual([
      { f_nr: 7, f_detail: 'genau', f_status_unklar: null },
    ])
  })

  it('change nothing when the fields did not, and append the column of a field gained', async () => {
    // from views without field columns, whatever the tests before left
    await resetFixture(db)
    await seedFields(db)

    const first = await sync()
    first.extended.sort()
    expect(first).toEqual({
      created: [],
      extended: FIXTURE.filter((view) => view !== 'projects').sort(),
      recreated: [],
      dropped: [],
    })
    expect(await sync()).toEqual(NOTHING)

    const before = await oidOf(views.placesPoints)
    // sorts before every column there is — and still comes last
    await asSync(
      db,
      `INSERT INTO fields (project_id, table_name, level, field_type_id, name)
       VALUES ('${ids.project}', 'places', 1,
         (SELECT field_type_id FROM field_types WHERE name = 'text'), 'aaa');`,
    )
    const change = await sync()

    expect(change).toEqual({
      created: [],
      extended: [views.placesPoints, views.placesPolygons, views.childPoints],
      recreated: [],
      dropped: [],
    })
    expect((await namesOf(views.placesPoints)).slice(-2)).toEqual([
      'f_visited',
      'f_aaa',
    ])
    // the same view, not a new one under the old name: a GIS layer saved against it still fits
    expect(await oidOf(views.placesPoints)).toBe(before)
    expect(await triggersOn(views.placesPoints)).toBe(3)
  })

  it('rebuild the view when a field is gone, or changed its type', async () => {
    await sync()
    const before = await oidOf(views.placesPoints)

    await asSync(
      db,
      `UPDATE fields SET obsolete = true WHERE table_name = 'places' AND name = 'nr';`,
    )
    const gone = await sync()

    expect(gone.recreated.sort()).toEqual(
      [views.placesPoints, views.placesPolygons, views.childPoints].sort(),
    )
    expect(await namesOf(views.placesPoints)).not.toContain('f_nr')
    expect(await oidOf(views.placesPoints)).not.toBe(before)
    expect(await triggersOn(views.placesPoints)).toBe(3)

    await asSync(
      db,
      `UPDATE fields SET field_type_id = (SELECT field_type_id FROM field_types WHERE name = 'text')
       WHERE table_name = 'places' AND name = 'hoehe';`,
    )
    const retyped = await sync()

    expect(retyped.recreated.sort()).toEqual(
      [views.placesPoints, views.placesPolygons, views.childPoints].sort(),
    )
    expect(
      (await columnsOf(views.placesPoints)).find(
        (column) => column.column_name === 'f_hoehe',
      ),
    ).toEqual({ column_name: 'f_hoehe', data_type: 'text' })
  })
})

describe('editing through a typed view', () => {
  const MOVED = `ST_SetSRID(ST_MakePoint(8.6, 47.6), 4326)::geometry(MultiPoint, 4326)`

  beforeEach(async () => {
    await sync()
  })

  it('still takes a geometry, with the field columns there', async () => {
    await db.exec(
      `UPDATE gis.${views.placesPoints} SET geometry = ${MOVED} WHERE place_id = '${ids.point}'`,
    )
    const { rows } = await db.query(
      `SELECT state, ST_AsText(geometry)::text AS geometry FROM ps_gis.geometry_edits`,
    )
    expect(rows).toEqual([
      { state: 'pending', geometry: 'MULTIPOINT((8.6 47.6))' },
    ])
  })

  it('refuses a change to a field, and says where it is made', async () => {
    await expect(
      db.exec(
        `UPDATE gis.${views.placesPoints} SET f_nr = 5 WHERE place_id = '${ids.point}'`,
      ),
    ).rejects.toThrow(
      'From a GIS only the geometry is edited: change other attributes in promote-species.app. Changed here: f_nr',
    )
    const { rows } = await db.query(
      `SELECT count(*)::int AS n FROM ps_gis.geometry_edits`,
    )
    expect(rows).toEqual([{ n: 0 }])
  })
})
