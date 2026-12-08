import type { PGlite } from '@electric-sql/pglite'

import { openDatabase, setupSchema } from '../src/agent/database.ts'
import { syncFieldViews } from '../src/agent/fieldViews.ts'
import { applyGisSchema } from '../src/agent/gis.ts'

/** an in-memory database set up as the agent sets one up */
export const createAgentDb = async (): Promise<PGlite> => {
  const db = await openDatabase()
  await setupSchema(db)
  await applyGisSchema(db)
  await syncFieldViews(db)
  return db
}

/**
 * Runs statements as the sync does: announcing itself with electric.syncing,
 * which is the only way past the read-only guard on the synced tables. What
 * arrives from the server is written to them like this in a test.
 */
export const asSync = (db: Pick<PGlite, 'exec'>, sql: string) =>
  db.exec(`BEGIN; SET LOCAL electric.syncing = true;\n${sql}\nCOMMIT;`)

export const ids = {
  project: '10000000-0000-7000-8000-000000000001',
  otherProject: '10000000-0000-7000-8000-000000000002',
  subproject: '20000000-0000-7000-8000-000000000001',
  point: '30000000-0000-7000-8000-000000000001',
  polygon: '30000000-0000-7000-8000-000000000002',
  /** a place of the second level: a parent, no subproject of its own */
  child: '30000000-0000-7000-8000-000000000003',
  /** a place without a geometry */
  bare: '30000000-0000-7000-8000-000000000004',
  action: '40000000-0000-7000-8000-000000000001',
  check: '40000000-0000-7000-8000-000000000002',
  statusList: 'a0000000-0000-7000-8000-000000000001',
  rankList: 'a0000000-0000-7000-8000-000000000002',
}

/** the geometries as the app stores them, and as ST_AsText shows them */
export const POINT = 'SRID=4326;MULTIPOINT((8.5 47.5))'
export const POINT_TEXT = 'MULTIPOINT((8.5 47.5))'
export const POLYGON =
  'SRID=4326;MULTIPOLYGON(((8 47,8.1 47,8.1 47.1,8 47,8 47)))'
export const POLYGON_TEXT = 'MULTIPOLYGON(((8 47,8.1 47,8.1 47.1,8 47,8 47)))'
export const AREA =
  'SRID=4326;MULTIPOLYGON(((7.9 46.9,8.2 46.9,8.2 47.2,7.9 47.2,7.9 46.9)))'

/**
 * The layers of the fixture, as their views are named (src/agent/fieldViews.ts):
 * the project "Test Project", its subproject "A subproject", with the
 * project's two levels, named in English — Populations and Subpopulations for
 * places, Population for actions and checks. Only the shapes the fixture has
 * rows for.
 */
export const views = {
  placesPoints: 'test_project_a_subproject_populations_points',
  placesPolygons: 'test_project_a_subproject_populations_polygons',
  /** the child, a place of the second level */
  childPoints: 'test_project_a_subproject_subpopulations_points',
  actionsPoints: 'test_project_a_subproject_population_actions_points',
  checksPolygons: 'test_project_a_subproject_population_checks_polygons',
} as const

/** a project with two place levels, a place of each kind, an action and a check */
export const seed = (db: Pick<PGlite, 'exec'>) =>
  asSync(
    db,
    `
    INSERT INTO projects (project_id, name, geometry) VALUES
      ('${ids.project}', 'Test Project', ST_GeomFromText('${AREA}')),
      ('${ids.otherProject}', 'Other Project', NULL);

    INSERT INTO place_levels (project_id, level, name_singular_en, name_plural_en) VALUES
      ('${ids.project}', 1, 'Population', 'Populations'),
      ('${ids.project}', 2, 'Subpopulation', 'Subpopulations');

    INSERT INTO subprojects (subproject_id, project_id, name)
      VALUES ('${ids.subproject}', '${ids.project}', 'A subproject');

    INSERT INTO places (place_id, subproject_id, level, name, geometry) VALUES
      ('${ids.point}', '${ids.subproject}', 1, 'A point',
        ST_ForceCollection(ST_SetSRID(ST_GeomFromText('${POINT}'), 4326))),
      ('${ids.polygon}', '${ids.subproject}', 1, 'A polygon',
        ST_ForceCollection(ST_SetSRID(ST_GeomFromText('${POLYGON}'), 4326))),
      ('${ids.bare}', '${ids.subproject}', 1, 'No geometry', NULL);

    INSERT INTO places (place_id, parent_id, level, name, geometry) VALUES
      ('${ids.child}', '${ids.point}', 2, 'The child',
        ST_ForceCollection(ST_SetSRID(ST_GeomFromText('${POINT}'), 4326)));

    INSERT INTO actions (action_id, place_id, date, geometry) VALUES
      ('${ids.action}', '${ids.point}', '2026-05-01',
        ST_ForceCollection(ST_SetSRID(ST_GeomFromText('${POINT}'), 4326)));

    INSERT INTO checks (check_id, place_id, date, geometry) VALUES
      ('${ids.check}', '${ids.polygon}', '2026-05-02',
        ST_ForceCollection(ST_SetSRID(ST_GeomFromText('${POLYGON}'), 4326)));
  `,
  )

/** a place as the app stores it: a geometry collection of one part */
export const collection = (geometry: string) =>
  `ST_ForceCollection(ST_SetSRID(ST_GeomFromText('${geometry}'), 4326))`

/** a second subproject of the fixture's project — with one place once it arrived: its own layer */
export const anotherSubproject = '20000000-0000-7000-8000-000000000002'

/** it arrives, as the sync brings it */
export const addAnotherSubproject = (db: Pick<PGlite, 'exec'>, name = 'B') =>
  asSync(
    db,
    `INSERT INTO subprojects (subproject_id, project_id, name)
       VALUES ('${anotherSubproject}', '${ids.project}', '${name}');
     INSERT INTO places (place_id, subproject_id, level, name, geometry) VALUES
       ('30000000-0000-7000-8000-000000000051', '${anotherSubproject}', 1, 'B’s point', ${collection(POINT)});`,
  )

/**
 * The configurable fields of two projects, as the sync delivers them: one of
 * each type, choices from lists, multi-selects, an obsolete one, one without
 * a type, one that differs between the projects, names that need care — and
 * a field of the second place level.
 */
export const seedFields = (db: Pick<PGlite, 'exec'>) =>
  asSync(
    db,
    `
    DELETE FROM fields;
    DELETE FROM lists;
    DELETE FROM widget_types;
    DELETE FROM field_types;

    INSERT INTO field_types (name) VALUES
      ('text'), ('boolean'), ('integer'), ('decimal'), ('date'), ('date-time'), ('time');
    INSERT INTO widget_types (name) VALUES
      ('options-few'), ('multiselect-few'), ('multiselect-many'), ('text');

    INSERT INTO lists (list_id, project_id, name, value_type) VALUES
      ('${ids.statusList}', '${ids.project}', 'Populationsstatus', 'text'),
      ('${ids.rankList}', '${ids.project}', 'Rang', 'integer');

    WITH definitions AS (
      SELECT * FROM (VALUES
        -- the first place level
        ('places', 1, 'nr', 'Nr', NULL::uuid, false, 'integer', NULL),
        ('places', 1, 'nr_bad', 'Nr, ungültig', NULL, false, 'integer', NULL),
        ('places', 1, 'status_unklar', 'Status unklar', NULL, false, 'boolean', NULL),
        ('places', 1, 'hoehe', 'Höhe', NULL, false, 'decimal', NULL),
        ('places', 1, 'visited', 'Besucht', NULL, false, 'date', NULL),
        ('places', 1, 'seen_at', 'Gesehen am', NULL, false, 'date-time', NULL),
        ('places', 1, 'start', 'Beginn', NULL, false, 'time', NULL),
        ('places', 1, 'status', 'Status', '${ids.statusList}', false, NULL, 'options-few'),
        ('places', 1, 'rank', 'Rang', '${ids.rankList}', false, NULL, 'options-few'),
        ('places', 1, 'tags', 'Tags', '${ids.statusList}', false, NULL, 'multiselect-few'),
        ('places', 1, 'scores', 'Scores', '${ids.rankList}', false, 'decimal', 'multiselect-many'),
        ('places', 1, 'legacy', 'Alt', NULL, true, 'text', NULL),
        ('places', 1, 'mystery', 'Rätsel', NULL, false, NULL, NULL),
        ('places', 1, 'conflict', 'Konflikt', NULL, false, 'integer', NULL),
        ('places', 1, 'Bemerkung (de)', 'Bemerkung', NULL, false, 'text', NULL),
        ('places', 1, '2x', 'Zwei', NULL, false, 'text', NULL),
        ('places', 1, 'a-b', 'Mit Bindestrich', NULL, false, 'text', NULL),
        ('places', 1, 'a_b', 'Mit Unterstrich', NULL, false, 'text', NULL),
        -- the second place level
        ('places', 2, 'nr', 'Nr', NULL, false, 'integer', NULL),
        ('places', 2, 'detail', 'Detail', NULL, false, 'text', NULL),
        -- the other project has the conflicting field as text
        ('places', 1, 'conflict', 'Konflikt', NULL, false, 'text', NULL),
        -- the other tables
        ('actions', 1, 'aktion', 'Aktion', NULL, false, 'text', NULL),
        ('checks', 1, 'kontrolle', 'Kontrolle', NULL, false, 'text', NULL)
      ) AS v(table_name, level, name, label, list_id, obsolete, type, widget)
    )
    INSERT INTO fields (project_id, table_name, level, field_type_id, widget_type_id,
      name, field_label, list_id, obsolete)
    SELECT
      CASE WHEN v.name = 'conflict' AND v.type = 'text' THEN '${ids.otherProject}'::uuid
           ELSE '${ids.project}'::uuid END,
      v.table_name, v.level, ft.field_type_id, wt.widget_type_id,
      v.name, v.label, v.list_id, v.obsolete
    FROM definitions v
    LEFT JOIN field_types ft ON ft.name = v.type
    LEFT JOIN widget_types wt ON wt.name = v.widget;
  `,
  )

/** what the places' fields hold */
export const seedFieldValues = (db: Pick<PGlite, 'exec'>) =>
  asSync(
    db,
    `
    UPDATE public.places SET data = '{
      "nr": 503,
      "nr_bad": "kein Zahl",
      "status_unklar": true,
      "hoehe": 486.5,
      "visited": "2026-05-01",
      "seen_at": "2026-05-01T10:30:00+02:00",
      "start": "10:30:00",
      "status": "ursprünglich, aktuell",
      "rank": 2,
      "tags": ["A", "B"],
      "scores": [2.5, 0],
      "legacy": "alt",
      "mystery": "?",
      "conflict": 7,
      "Bemerkung (de)": "hallo",
      "2x": "zwei",
      "a-b": "mit Bindestrich",
      "a_b": "mit Unterstrich"
    }'::jsonb
    WHERE place_id = '${ids.point}';

    UPDATE public.places SET data = '{"nr": 7, "detail": "genau"}'::jsonb
    WHERE place_id = '${ids.child}';
  `,
  )

/** every layer the database has — the fixture's, and whatever a test left */
const oursSql = `
  SELECT DISTINCT c.relname AS view FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_proc p ON p.oid = t.tgfoid
  WHERE n.nspname = 'gis' AND p.proname = 'geometry_edit' AND c.relname <> 'projects'
`

/**
 * Empties the tables the fixture uses — and what refers to them — fills them
 * anew, and brings the layers in line: the views of the fixture exist, and
 * no other. A layer stays while its level is configured and its subproject is
 * there (fieldViews.ts), so what a test added is dropped here first — and the
 * working set is emptied: every project is whole again.
 */
export const resetFixture = async (
  db: Pick<PGlite, 'query' | 'exec' | 'transaction'>,
) => {
  const { rows } = await db.query<{ view: string }>(oursSql)
  for (const { view } of rows) await db.exec(`DROP VIEW gis.${view}`)
  await db.exec(`DELETE FROM ps_gis.gis_layers`)
  await db.exec(`
    TRUNCATE public.projects, public.subprojects, public.places, public.actions,
      public.checks, ps_gis.geometry_edits CASCADE;
    DELETE FROM ps_gis.chosen_subprojects;
    DELETE FROM ps_gis.reduced_projects;
  `)
  await seed(db)
  await db.transaction((tx) => syncFieldViews(tx))
}

/** a place's geometry and edit state as the view shows it */
export const shownIn = async (
  db: Pick<PGlite, 'query'>,
  view: string,
  key: string,
  id: string,
) => {
  const { rows } = await db.query<{
    geometry: string
    edit_state: string | null
  }>(
    `SELECT ST_AsText(geometry) AS geometry, edit_state FROM gis.${view} WHERE ${key} = $1`,
    [id],
  )
  return rows[0] ?? null
}
