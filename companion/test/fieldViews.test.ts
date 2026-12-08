import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { syncFieldViews } from '../src/agent/fieldViews.ts'
import { applyGisSchema } from '../src/agent/gis.ts'
import {
  POINT,
  POLYGON,
  addAnotherSubproject,
  anotherSubproject,
  asSync,
  collection,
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

/** what the database has, by name — with the project, subproject and level each holds */
const registered = async () => {
  const { rows } = await db.query<{
    view: string
    table: string
    project_id: string | null
    subproject_id: string | null
    level: number | null
    shape: string
  }>(
    `SELECT view_name AS view, table_name AS table, project_id::text AS project_id,
       subproject_id::text AS subproject_id, level, shape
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

/** the second subproject of the fixture's project (helpers.ts) */
const ANOTHER = anotherSubproject

describe('the layers', () => {
  it('are one per project, subproject and place level, for the shapes the rows have — and nothing else', async () => {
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
          subproject_id: ids.subproject,
          level: 1,
          shape: 'points',
        },
        {
          view: views.childPoints,
          table: 'places',
          project_id: ids.project,
          subproject_id: ids.subproject,
          level: 2,
          shape: 'points',
        },
        {
          view: views.actionsPoints,
          table: 'actions',
          project_id: ids.project,
          subproject_id: ids.subproject,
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

  it('are one per subproject: each shows its subproject’s rows only — a child in its parent’s', async () => {
    await addAnotherSubproject(db)
    expect((await sync()).created).toEqual([
      'test_project_b_populations_points',
    ])
    const count = async (view: string) =>
      (
        await db.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM gis.${view}`,
        )
      ).rows[0]!.n
    // a point and a polygon in the fixture's subproject; B's point in B's layer
    expect(await count(views.placesPoints)).toBe(1)
    expect(await count(views.placesPolygons)).toBe(1)
    expect(await count('test_project_b_populations_points')).toBe(1)
    // the child has a parent and no subproject of its own: it is in its
    // parent's
    const child = await db.query<{ subproject: string }>(
      `SELECT subproject FROM gis.${views.childPoints}`,
    )
    expect(child.rows).toEqual([{ subproject: 'A subproject' }])
    // B has no place of the second level, and so no layer of it
    expect(
      (await registered()).filter((row) => row.subproject_id === ANOTHER),
    ).toEqual([
      {
        view: 'test_project_b_populations_points',
        table: 'places',
        project_id: ids.project,
        subproject_id: ANOTHER,
        level: 1,
        shape: 'points',
      },
    ])
    expect(await sync()).toEqual(NOTHING)
  })

  it('go with their subproject: one the sync takes away takes its layers, though the level stays configured', async () => {
    await addAnotherSubproject(db)
    await sync()
    // as the sync brings it: the subproject's rows go, and the subproject
    await asSync(
      db,
      `DELETE FROM places WHERE subproject_id = '${ANOTHER}';
       DELETE FROM subprojects WHERE subproject_id = '${ANOTHER}';`,
    )
    expect((await sync()).dropped).toEqual([
      'test_project_b_populations_points',
    ])
    expect(await inGis()).toEqual(FIXTURE)
    expect(
      (await registered()).filter((row) => row.subproject_id === ANOTHER),
    ).toEqual([])
  })

  it('are named as the app names them — the project, the subproject, the level in English, the shape', async () => {
    const names = await db.query<{
      project: string
      subproject: string
      layer: string
    }>(
      `SELECT pr.name AS project, s.name AS subproject,
         ps_gis.layer(s.project_id, s.subproject_id, 1, true, 53) AS layer
       FROM projects pr JOIN subprojects s ON s.project_id = pr.project_id
       WHERE pr.project_id = $1`,
      [ids.project],
    )
    // 53: what a view ending in "_points" has for the three parts of a
    // layer's name (fieldViews.ts, layerFit)
    expect(names.rows).toEqual([
      {
        project: 'Test Project',
        subproject: 'A subproject',
        layer: 'test_project_a_subproject_populations',
      },
    ])
    // places by the plural, actions and checks by the singular
    expect(views.placesPoints).toBe(
      'test_project_a_subproject_populations_points',
    )
    expect(views.placesPolygons).toBe(
      'test_project_a_subproject_populations_polygons',
    )
    expect(views.childPoints).toBe(
      'test_project_a_subproject_subpopulations_points',
    )
    expect(views.actionsPoints).toBe(
      'test_project_a_subproject_population_actions_points',
    )
    expect(views.checksPolygons).toBe(
      'test_project_a_subproject_population_checks_polygons',
    )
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
    const other = '20000000-0000-7000-8000-000000000002'
    await asSync(
      db,
      `UPDATE projects SET name = 'Ökologie Nord' WHERE project_id = '${ids.otherProject}';
       INSERT INTO subprojects (subproject_id, project_id, name)
         VALUES ('${other}', '${ids.otherProject}', 'S');
       INSERT INTO place_levels (project_id, level, name_singular_en, name_plural_en,
         name_singular_de, name_plural_de) VALUES
         ('${ids.otherProject}', 1, '', NULL, 'Gebiet', 'Gebiete'),
         ('${ids.otherProject}', 2, NULL, NULL, NULL, NULL);
       INSERT INTO places (place_id, subproject_id, level, name, geometry) VALUES
         ('30000000-0000-7000-8000-000000000011', '${other}', 1, 'Ein Gebiet', ${collection(POINT)}),
         ('30000000-0000-7000-8000-000000000012', '${other}', 2, 'Ohne Namen', ${collection(POINT)});`,
    )
    const change = await sync()
    // umlauts as oe; the German plural where the English one is empty; a
    // level without a name yet by its number
    expect(change.created.sort()).toEqual([
      'oekologie_nord_s_gebiete_points',
      'oekologie_nord_s_level_2_points',
    ])
  })

  it('give the second of two subprojects that read alike a number — the same one on every round', async () => {
    const twin = '10000000-0000-7000-8000-000000000003'
    const one = '20000000-0000-7000-8000-000000000003'
    const other = '20000000-0000-7000-8000-000000000004'
    await asSync(
      db,
      `INSERT INTO projects (project_id, name) VALUES ('${twin}', 'Zwilling');
       INSERT INTO subprojects (subproject_id, project_id, name) VALUES
         ('${one}', '${twin}', 'S'), ('${other}', '${twin}', 'S');
       INSERT INTO place_levels (project_id, level, name_singular_en, name_plural_en) VALUES
         ('${twin}', 1, 'Population', 'Populations');
       INSERT INTO places (place_id, subproject_id, level, name, geometry) VALUES
         ('30000000-0000-7000-8000-000000000021', '${one}', 1, 'A', ${collection(POINT)}),
         ('30000000-0000-7000-8000-000000000022', '${other}', 1, 'B', ${collection(POINT)});`,
    )
    const change = await sync()
    expect(change.created.sort()).toEqual([
      'zwilling_s_populations_points',
      'zwilling_s_populations_points_2',
    ])
    // which is which is written down
    const twins = (await registered())
      .filter((row) => row.view.startsWith('zwilling'))
      .map(({ view, subproject_id }) => [view, subproject_id])
      .sort()
    expect(twins).toEqual([
      ['zwilling_s_populations_points', one],
      ['zwilling_s_populations_points_2', other],
    ])
    // and stays so
    expect(await sync()).toEqual(NOTHING)
    expect(await inGis()).toEqual(
      [
        ...FIXTURE,
        'zwilling_s_populations_points',
        'zwilling_s_populations_points_2',
      ].sort(),
    )
  })

  it('keep the numbers of many that read alike — the tenth, and the twentieth — the same on every round', async () => {
    // as a genus with many species, cut alike
    const twin = '10000000-0000-7000-8000-000000000004'
    const many = Array.from({ length: 23 }, (_, at) => at + 1)
    const id = (at: number) => String(at).padStart(12, '0')
    const subproject = (at: number) => `20000000-0000-7000-8001-${id(at)}`
    const named = (at: number) =>
      `zwilling_s_populations_points${at === 1 ? '' : `_${at}`}`
    await asSync(
      db,
      `INSERT INTO projects (project_id, name) VALUES ('${twin}', 'Zwilling');
       INSERT INTO place_levels (project_id, level, name_singular_en, name_plural_en) VALUES
         ('${twin}', 1, 'Population', 'Populations');
       INSERT INTO subprojects (subproject_id, project_id, name) VALUES
         ${many.map((at) => `('${subproject(at)}', '${twin}', 'S')`).join(', ')};
       INSERT INTO places (place_id, subproject_id, level, name, geometry) VALUES
         ${many
           .map(
             (at) =>
               `('30000000-0000-7000-8001-${id(at)}', '${subproject(at)}', 1, '${at}', ${collection(POINT)})`,
           )
           .join(', ')};`,
    )
    expect((await sync()).created.sort()).toEqual(many.map(named).sort())
    // each keeps its number, of more than one digit too: a view is known for
    // its layer's by it
    expect(await sync()).toEqual(NOTHING)
    expect(await sync()).toEqual(NOTHING)
    expect(
      (await registered())
        .filter((row) => row.view.startsWith('zwilling'))
        .map(({ view, subproject_id }) => [view, subproject_id])
        .sort(),
    ).toEqual(many.map((at) => [named(at), subproject(at)]).sort())
    // one more takes the next number; the others keep theirs
    await asSync(
      db,
      `INSERT INTO subprojects (subproject_id, project_id, name) VALUES
         ('${subproject(24)}', '${twin}', 'S');
       INSERT INTO places (place_id, subproject_id, level, name, geometry) VALUES
         ('30000000-0000-7000-8001-${id(24)}', '${subproject(24)}', 1, '24', ${collection(POINT)});`,
    )
    expect(await sync()).toEqual({
      ...NOTHING,
      created: ['zwilling_s_populations_points_24'],
    })
  })

  it('make a name fit what PostgreSQL takes — 63 characters — cut to what a view’s ending leaves', async () => {
    // the dev stack's apflora: species with their authors, the levels
    // "Populations" and "Sub-Populations"
    const apflora = '10000000-0000-7000-8000-000000000005'
    const species = '20000000-0000-7000-8000-000000000005'
    const sister = '20000000-0000-7000-8000-000000000006'
    await asSync(
      db,
      `INSERT INTO projects (project_id, name) VALUES ('${apflora}', 'apflora_migrated');
       INSERT INTO subprojects (subproject_id, project_id, name) VALUES
         ('${species}', '${apflora}', 'Pulsatilla vulgaris Mill.'),
         ('${sister}', '${apflora}', 'Pulsatilla alpina Delarande');
       INSERT INTO place_levels (project_id, level, name_singular_en, name_plural_en) VALUES
         ('${apflora}', 1, 'Population', 'Populations'),
         ('${apflora}', 2, 'Sub-Population', 'Sub-Populations');
       INSERT INTO places (place_id, subproject_id, level, name, geometry) VALUES
         ('30000000-0000-7000-8000-000000000051', '${species}', 1, 'A', ${collection(POINT)}),
         ('30000000-0000-7000-8000-000000000052', '${species}', 2, 'B', ${collection(POINT)}),
         ('30000000-0000-7000-8000-000000000053', '${sister}', 1, 'C', ${collection(POINT)}),
         ('30000000-0000-7000-8000-000000000054', '${sister}', 2, 'D', ${collection(POINT)});
       INSERT INTO checks (check_id, place_id, date, geometry) VALUES
         ('40000000-0000-7000-8000-000000000051', '30000000-0000-7000-8000-000000000051',
           '2026-05-02', ${collection(POLYGON)}),
         ('40000000-0000-7000-8000-000000000053', '30000000-0000-7000-8000-000000000053',
           '2026-05-03', ${collection(POLYGON)});`,
    )
    expect((await sync()).created.sort()).toEqual([
      // beside "_checks_polygons" there are 44 for the three parts: the
      // species' is cut in the middle of its word, where a word's end would
      // make both "pulsatilla"
      'apflora_migrated_pulsatilla_alpi_population_checks_polygons',
      // beside "_points" 53: the names as far as they go
      'apflora_migrated_pulsatilla_alpina_populations_points',
      'apflora_migrated_pulsatilla_alpina_sub_populations_points',
      'apflora_migrated_pulsatilla_vulg_population_checks_polygons',
      'apflora_migrated_pulsatilla_vulgaris_mill_populations_points',
      // the longer level's name leaves less: the author goes, at a word's end
      'apflora_migrated_pulsatilla_vulgaris_sub_populations_points',
    ])

    /** the name the rule gives a subproject's level beside a view of that fit */
    const named = async (
      project: string | null,
      subproject: string | null,
      lvl: number | null,
      plural: boolean,
      fit: number,
    ) =>
      (
        await db.query<{ layer: string }>(
          `SELECT ps_gis.layer($1::uuid, $2::uuid, $3, $4, $5) AS layer`,
          [project, subproject, lvl, plural, fit],
        )
      ).rows[0]!.layer
    // the cuts are the rule's own, for each kind of view
    expect(await named(apflora, species, 1, true, 53)).toBe(
      'apflora_migrated_pulsatilla_vulgaris_mill_populations',
    )
    expect(await named(apflora, species, 1, false, 44)).toBe(
      'apflora_migrated_pulsatilla_vulg_population',
    )
    expect(await named(apflora, species, 2, true, 53)).toBe(
      'apflora_migrated_pulsatilla_vulgaris_sub_populations',
    )
    // no view's name is longer than PostgreSQL takes
    for (const { view } of await registered()) {
      expect(view.length, view).toBeLessThanOrEqual(63)
    }

    // a long project's part is cut at 24, at a word's end where that leaves
    // 12 — the same for every layer of the project
    const long = '10000000-0000-7000-8000-000000000007'
    const there = '20000000-0000-7000-8000-000000000007'
    const big = '20000000-0000-7000-8000-000000000008'
    await asSync(
      db,
      `INSERT INTO projects (project_id, name) VALUES
         ('${long}', 'Ein sehr langer Projektname mit vielen Worten und noch einem Wort dazu');
       INSERT INTO subprojects (subproject_id, project_id, name) VALUES
         ('${there}', '${long}', 'S'),
         ('${big}', '${long}', 'Pulsatilla vulgaris subsp. grandis Wenderoth');
       INSERT INTO place_levels (project_id, level, name_singular_en, name_plural_en) VALUES
         ('${long}', 1, 'Population', 'Populations'),
         ('${long}', 2, 'Teilpopulationen und ihre weiteren Angaben',
           'Teilpopulationen und ihre weiteren Angaben');`,
    )
    // beside "_points": the subproject's part as far as it goes, the level's
    // to what is left
    expect(await named(long, there, 2, true, 53)).toBe(
      'ein_sehr_langer_s_teilpopulationen_und',
    )
    expect(await named(long, big, 2, true, 53)).toBe(
      'ein_sehr_langer_pulsatilla_vulga_teilpopulationen_und',
    )
    // beside "_checks_polygons" a long level's name gives way where the
    // subproject's would have less than 8 — at a word's end, where that
    // leaves 12
    expect(await named(long, big, 2, false, 44)).toBe(
      'ein_sehr_langer_pulsatil_teilpopulationen',
    )
    // where nothing is named: "project", "subproject" and "level"
    expect(await named(null, null, null, true, 53)).toBe(
      'project_subproject_level',
    )
  })

  it('come with the first row of a shape', async () => {
    await asSync(
      db,
      `INSERT INTO places (place_id, subproject_id, level, name, geometry) VALUES
        ('30000000-0000-7000-8000-000000000041', '${ids.subproject}', 1, 'A line',
          ${collection('MULTILINESTRING((8 47, 8.1 47))')});`,
    )
    const change = await sync()
    expect(change.created).toEqual([
      'test_project_a_subproject_populations_lines',
    ])
    expect(await inGis()).toEqual(
      [...FIXTURE, 'test_project_a_subproject_populations_lines'].sort(),
    )

    // and stays after its last row left, while the level and the subproject are
    await asSync(
      db,
      `DELETE FROM places WHERE place_id = '30000000-0000-7000-8000-000000000041';`,
    )
    expect(await sync()).toEqual(NOTHING)
    expect(await inGis()).toContain(
      'test_project_a_subproject_populations_lines',
    )
  })

  it('follow a level renamed in the app, a subproject, and a project — and stay while a row carries them', async () => {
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
        'test_project_a_subproject_occurrences_points',
        'test_project_a_subproject_occurrences_polygons',
        'test_project_a_subproject_occurrence_actions_points',
        'test_project_a_subproject_occurrence_checks_polygons',
      ].sort(),
    )
    // another view under the new name: a GIS project saved with the old one
    // shows its layer as missing
    expect(
      await oidOf('test_project_a_subproject_occurrences_points'),
    ).not.toBe(before)
    expect(await inGis()).toEqual(
      [
        'projects',
        views.childPoints,
        'test_project_a_subproject_occurrences_points',
        'test_project_a_subproject_occurrences_polygons',
        'test_project_a_subproject_occurrence_actions_points',
        'test_project_a_subproject_occurrence_checks_polygons',
      ].sort(),
    )

    // the subproject renamed
    await asSync(
      db,
      `UPDATE subprojects SET name = 'South' WHERE subproject_id = '${ids.subproject}';`,
    )
    const subproject = await sync()
    expect(subproject.dropped).toHaveLength(5)
    expect(subproject.created.sort()).toEqual(
      [
        'test_project_south_occurrences_points',
        'test_project_south_occurrences_polygons',
        'test_project_south_occurrence_actions_points',
        'test_project_south_occurrence_checks_polygons',
        'test_project_south_subpopulations_points',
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
        'renamed_south_occurrences_points',
        'renamed_south_occurrences_polygons',
        'renamed_south_occurrence_actions_points',
        'renamed_south_occurrence_checks_polygons',
        'renamed_south_subpopulations_points',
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
      'renamed_south_occurrence_checks_polygons',
    ])

    // until the last row of the level left: then they go — here with the
    // child, which went with its parent
    await asSync(db, `DELETE FROM places WHERE place_id = '${ids.point}';`)
    const gone = await sync()
    expect(gone.dropped.sort()).toEqual(
      [
        'renamed_south_occurrences_points',
        'renamed_south_occurrences_polygons',
        'renamed_south_occurrence_actions_points',
        'renamed_south_subpopulations_points',
      ].sort(),
    )
    expect(await inGis()).toEqual(['projects'])
  })

  it('stay after their last row left, while their level is configured and their subproject is there — and go when nothing names it', async () => {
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
      created: ['test_project_a_subproject_subpopulation_actions_points'],
    })
    expect(await shown(views.placesPoints)).toEqual([])
    // the edit is the row's, wherever the row is
    expect(await shown(views.childPoints)).toEqual([
      { geometry: 'MULTIPOINT((8.6 47.6))', edit_state: 'pending' },
    ])
  })

  it('take the layers of an earlier companion — one for a project’s level, over all its subprojects — for its own, once', async () => {
    // as companion 0.1.1 left them: written down by project and level, and no subproject
    await db.exec(`
      CREATE VIEW gis.test_project_populations_points AS
        SELECT c.* FROM ps_gis.places_current c
        WHERE c.project_id = '${ids.project}'::uuid AND c.level = 1
          AND NOT ST_IsEmpty(ST_CollectionExtract(c.geometry, 1));
      CREATE TRIGGER edit_update INSTEAD OF UPDATE ON gis.test_project_populations_points
        FOR EACH ROW EXECUTE FUNCTION ps_gis.geometry_edit('places', 'place_id');
      INSERT INTO ps_gis.gis_layers (view_name, table_name, project_id, level, shape, layer)
        VALUES ('test_project_populations_points', 'places', '${ids.project}', 1, 'points',
          'test_project_populations');
    `)
    // the registry of that time knows no subproject: the fixture's own rows read as its
    await db.exec(`UPDATE ps_gis.gis_layers SET subproject_id = NULL`)
    const change = await sync()
    // its view goes; the layers of the fixture are made anew as a subproject's
    expect(change.dropped).toEqual(
      [
        ...FIXTURE.filter((view) => view !== 'projects'),
        'test_project_populations_points',
      ].sort(),
    )
    expect(change.created.sort()).toEqual(
      FIXTURE.filter((view) => view !== 'projects').sort(),
    )
    expect(await inGis()).toEqual(FIXTURE)
    expect(
      (await registered()).filter((row) => row.subproject_id === null),
    ).toEqual([])
    // once: nothing is left to do
    expect(await sync()).toEqual(NOTHING)
  })

  it('ask first whether anything changed — and where nothing did, do nothing, in two statements', async () => {
    // the agent asks on every round, every two seconds; with a layer per
    // subproject there are many views, and a round that looked at each of
    // them took seconds of the gate's time
    const statements: string[] = []
    const counted = async () =>
      db.transaction((tx) => {
        const spy = tx as unknown as {
          query(...args: unknown[]): Promise<unknown>
          exec(...args: unknown[]): Promise<unknown>
        }
        const { query, exec } = spy
        spy.query = (...args) => {
          statements.push(String(args[0]))
          return query(...args)
        }
        spy.exec = (...args) => {
          statements.push(String(args[0]))
          return exec(...args)
        }
        return syncFieldViews(tx)
      })
    // what the views depend on, and what the round before wrote of it
    expect(await counted()).toEqual(NOTHING)
    expect(statements).toHaveLength(2)
    expect(statements[0]).toContain('FROM public.places')
    expect(statements[1]).toContain('ps_gis.field_views_state')
    const { rows } = await db.query<{ names: string; rest: string }>(
      `SELECT names, rest FROM ps_gis.field_views_state`,
    )
    // a word for the names, a word for the rest. Each table's word is its
    // rows and the transaction that last wrote one: the fixture has two
    // projects, a subproject, two levels, four places, one action, one check;
    // the rule's functions are a word too, and this file's part of the rule.
    // The working set's two tables are in it, empty here
    const [names, rest] = [rows[0]!.names.split(' '), rows[0]!.rest.split(' ')]
    expect(names).toHaveLength(5)
    expect(names.slice(0, 3)).toEqual([
      expect.stringMatching(/^2:\d+$/),
      expect.stringMatching(/^1:\d+$/),
      expect.stringMatching(/^2:\d+$/),
    ])
    expect(names[3]).toMatch(/^[0-9a-f]{32}$/)
    expect(names[4]).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(rest.map((word) => word.split(':')[0])).toEqual([
      '4',
      '1',
      '1',
      '23',
      '7',
      '4',
      '2',
      '0',
      '5',
      '7',
      '0',
      '0',
    ])

    // a row that arrives is seen, and looked after
    await addAnotherSubproject(db)
    statements.length = 0
    expect((await counted()).created).toEqual([
      'test_project_b_populations_points',
    ])
    expect(statements.length).toBeGreaterThan(2)
    statements.length = 0
    expect(await counted()).toEqual(NOTHING)
    expect(statements).toHaveLength(2)
  })

  it('make a view that was dropped by hand again, under the name it had', async () => {
    await db.exec(`DROP VIEW gis.${views.placesPoints}`)
    // the view is gone: the round looks, and finds the layer written down
    expect(await sync()).toEqual({ ...NOTHING, created: [views.placesPoints] })
    expect(await inGis()).toEqual(FIXTURE)
    expect(await sync()).toEqual(NOTHING)
  })

  it('name as the rule does, layer by layer — what is made for all at once is the rule’s own', async () => {
    // two species of a genus, the second level, a check with its polygon:
    // every kind of cut
    const apflora = '10000000-0000-7000-8000-000000000006'
    const vulgaris = '20000000-0000-7000-8000-000000000011'
    const alpina = '20000000-0000-7000-8000-000000000012'
    await asSync(
      db,
      `INSERT INTO projects (project_id, name) VALUES ('${apflora}', 'apflora_migrated');
       INSERT INTO subprojects (subproject_id, project_id, name) VALUES
         ('${vulgaris}', '${apflora}', 'Pulsatilla vulgaris Mill.'),
         ('${alpina}', '${apflora}', 'Pulsatilla alpina Delarande');
       INSERT INTO place_levels (project_id, level, name_singular_en, name_plural_en) VALUES
         ('${apflora}', 1, 'Population', 'Populations'),
         ('${apflora}', 2, 'Sub-Population', 'Sub-Populations');
       INSERT INTO places (place_id, subproject_id, level, name, geometry) VALUES
         ('30000000-0000-7000-8000-000000000061', '${vulgaris}', 1, 'A', ${collection(POINT)}),
         ('30000000-0000-7000-8000-000000000062', '${vulgaris}', 2, 'B', ${collection(POINT)}),
         ('30000000-0000-7000-8000-000000000063', '${alpina}', 1, 'C', ${collection(POINT)}),
         ('30000000-0000-7000-8000-000000000064', '${alpina}', 2, 'D', ${collection(POINT)});
       INSERT INTO checks (check_id, place_id, date, geometry) VALUES
         ('40000000-0000-7000-8000-000000000061', '30000000-0000-7000-8000-000000000061',
           '2026-05-02', ${collection(POLYGON)});`,
    )
    expect((await sync()).created).toHaveLength(5)
    expect(
      (await registered()).filter((it) => it.project_id === apflora),
    ).toHaveLength(5)
    const ending = { places: '', actions: '_actions', checks: '_checks' }
    for (const row of (await registered()).filter(
      (it) => it.project_id === apflora,
    )) {
      // the same as ps_gis.layer says, looked up for this one layer
      const { rows } = await db.query<{ layer: string }>(
        `SELECT ps_gis.layer($1::uuid, $2::uuid, $3, $4, $5) AS layer`,
        [
          row.project_id,
          row.subproject_id,
          row.level,
          row.table === 'places',
          60 -
            ending[row.table as keyof typeof ending].length -
            1 -
            row.shape.length,
        ],
      )
      expect(
        `${rows[0]!.layer}${ending[row.table as keyof typeof ending]}_${row.shape}`,
        row.view,
      ).toBe(row.view)
    }
  })

  it('name every layer anew when the rule that names them changed', async () => {
    // another rule: every part cut to 8 characters
    const other = `CREATE OR REPLACE FUNCTION ps_gis.cut(name text, fit integer)
      RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT left(name, 8) $$`
    await db.exec(other)
    try {
      const change = await sync()
      expect(change.dropped).toHaveLength(5)
      expect(change.created.sort()).toEqual(
        [
          'test_pro_a_subpro_populati_points',
          'test_pro_a_subpro_populati_polygons',
          'test_pro_a_subpro_populati_actions_points',
          'test_pro_a_subpro_populati_checks_polygons',
          'test_pro_a_subpro_subpopul_points',
        ].sort(),
      )
    } finally {
      // the rule as it is
      await applyGisSchema(db)
    }
    const back = await sync()
    expect(back.dropped).toHaveLength(5)
    expect(back.created.sort()).toEqual(
      FIXTURE.filter((view) => view !== 'projects').sort(),
    )
    expect(await inGis()).toEqual(FIXTURE)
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

/** the fixture's five layers, without the project areas */
const OURS = FIXTURE.filter((view) => view !== 'projects')

/** the fixture's project, reduced to these subprojects — written as the agent writes it (workingSet.ts) */
const reduceTo = (...subprojects: string[]) =>
  db.exec(`
    INSERT INTO ps_gis.reduced_projects (project_id) VALUES ('${ids.project}');
    INSERT INTO ps_gis.chosen_subprojects (project_id, subproject_id)
      SELECT '${ids.project}', unnest(ARRAY[${uuids(subprojects)}]::uuid[]);
  `)

/** subprojects chosen in the fixture's project, which stays reduced as it is */
const choose = (...subprojects: string[]) =>
  db.exec(`
    INSERT INTO ps_gis.chosen_subprojects (project_id, subproject_id)
      SELECT '${ids.project}', unnest(ARRAY[${uuids(subprojects)}]::uuid[])
      ON CONFLICT DO NOTHING
  `)

/** subprojects no longer chosen in the fixture's project */
const unchoose = (...subprojects: string[]) =>
  db.exec(`
    DELETE FROM ps_gis.chosen_subprojects
     WHERE project_id = '${ids.project}' AND subproject_id = ANY(ARRAY[${uuids(subprojects)}]::uuid[])
  `)

const uuids = (idsOf: string[]) => idsOf.map((id) => `'${id}'::uuid`).join(', ')

/** the fixture's project whole again: every subproject offered */
const makeWhole = () =>
  db.exec(`
    DELETE FROM ps_gis.chosen_subprojects WHERE project_id = '${ids.project}';
    DELETE FROM ps_gis.reduced_projects WHERE project_id = '${ids.project}';
  `)

/** how many rows the column list (gis.field_columns) holds of these views */
const lookupRowsOf = async (viewsOf: string[]) =>
  (
    await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM gis.field_columns
       WHERE view_name = ANY($1::text[])`,
      [viewsOf.map((view) => `gis.${view}`)],
    )
  ).rows[0]!.n

const placesIn = async () =>
  (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM places`))
    .rows[0]!.n

const restWord = async () =>
  (
    await db.query<{ rest: string }>(
      `SELECT rest FROM ps_gis.field_views_state`,
    )
  ).rows[0]!.rest

describe('the working set — the subprojects the GIS is offered', () => {
  const B = 'test_project_b_populations_points'

  it('offers every subproject while the project is not reduced', async () => {
    await addAnotherSubproject(db)
    expect((await sync()).created).toEqual([B])
    expect(await inGis()).toEqual([...FIXTURE, B].sort())
  })

  it('offers the chosen ones alone once the project is reduced: their layers go, though their level is configured and their subproject is there', async () => {
    await addAnotherSubproject(db)
    await sync()
    await reduceTo(ANOTHER)
    expect((await sync()).dropped).toEqual([...OURS].sort())
    // B’s layer stays — and the project areas: no subproject carries them,
    // they are nobody’s to choose
    expect(await inGis()).toEqual(['projects', B])
    expect((await registered()).map((row) => row.subproject_id)).toEqual([
      ANOTHER,
    ])
    // nothing is left of a view that went, not in the list a GIS reads
    expect(await lookupRowsOf(OURS)).toBe(0)
    expect(await lookupRowsOf([B])).toBeGreaterThan(0)
    // the rows are all there: nothing is downloaded less
    expect(await placesIn()).toBe(5)
    // once
    expect(await sync()).toEqual(NOTHING)
  })

  it('make a layer again where its subproject is chosen, and take it where one is not', async () => {
    // reduced to a subproject that has no rows yet: everything of the fixture goes
    await reduceTo(ANOTHER)
    expect((await sync()).dropped).toEqual([...OURS].sort())
    expect(await inGis()).toEqual(['projects'])
    // chosen: the five views come back under their names — the rows were
    // there all along, nothing is waited for
    await choose(ids.subproject)
    expect([...(await sync()).created].sort()).toEqual([...OURS].sort())
    expect(await inGis()).toEqual(FIXTURE)
    expect(await lookupRowsOf(OURS)).toBeGreaterThan(0)
    // out again
    await unchoose(ids.subproject)
    expect((await sync()).dropped).toEqual([...OURS].sort())
    expect(await inGis()).toEqual(['projects'])
    expect(await sync()).toEqual(NOTHING)
  })

  it('give a subproject new in a reduced project no layer, until it is chosen', async () => {
    await reduceTo(ids.subproject)
    await sync()
    await addAnotherSubproject(db)
    expect(await sync()).toEqual(NOTHING)
    expect(await inGis()).toEqual(FIXTURE)
    await choose(ANOTHER)
    expect((await sync()).created).toEqual([B])
    expect(await inGis()).toEqual([...FIXTURE, B].sort())
  })

  it('offer every subproject again where the project is made whole', async () => {
    await addAnotherSubproject(db)
    await sync()
    await reduceTo(ids.subproject)
    expect((await sync()).dropped).toEqual([B])
    expect(await inGis()).toEqual(FIXTURE)
    await makeWhole()
    expect((await sync()).created).toEqual([B])
    expect(await inGis()).toEqual([...FIXTURE, B].sort())
  })

  it('are in the word a round compares first — a round never depends on who wrote the choice', async () => {
    const before = await restWord()
    // reduced to a subproject that is not there: every layer of the fixture goes
    await reduceTo(ANOTHER)
    // the word is as the last round wrote it until a round ran
    expect(await restWord()).toBe(before)
    expect((await sync()).dropped).toEqual([...OURS].sort())
    const reduced = await restWord()
    expect(reduced).not.toBe(before)
    // made whole: the word again is another, and the views come back
    await makeWhole()
    expect(await restWord()).toBe(reduced)
    expect((await sync()).created.sort()).toEqual([...OURS].sort())
    expect(await restWord()).not.toBe(reduced)
    // nothing else moved: one round, and the next has nothing to do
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
