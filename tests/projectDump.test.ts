import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import initSqlJs, { type Database } from 'sql.js'

import { projectTables } from '../scripts/project-dump-tables.mjs'
import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'
import { clientOnlyColumns } from '../src/modules/clientOnlyColumns.ts'
import {
  buildProjectDump,
  DUMP_FORMAT_LINE,
} from '../src/modules/projectDump/exportProjectDump.ts'
import { buildProjectSqlite } from '../src/modules/projectDump/exportProjectSqlite.ts'
import {
  parseProjectDump,
  ProjectDumpError,
} from '../src/modules/projectDump/parseProjectDump.ts'
import type { ExportedMapPreferences } from '../src/modules/mapPreferencesExport.ts'

// the snapshot locates sql.js' wasm through Vite's ?url import (a browser
// build); in Node that is the file's path
vi.mock('sql.js/dist/sql-wasm-browser.wasm?url', () => ({
  default: `${process.cwd()}/node_modules/sql.js/dist/sql-wasm-browser.wasm`,
}))

const openSnapshot = async (blob: Blob): Promise<Database> => {
  const SQL = await initSqlJs()
  return new SQL.Database(new Uint8Array(await blob.arrayBuffer()))
}

let source: TestFixture
let target: TestFixture
let exporterMembership: string

// what the simple fixture lacks: a table view with the field group it shows
// and its form design, its layer with presentation and publication, and a
// tile layer with its presentation
const id = {
  group: '70000000-0000-7000-8000-000000000011',
  view: '70000000-0000-7000-8000-000000000012',
  design: '70000000-0000-7000-8000-000000000013',
  tile: '70000000-0000-7000-8000-000000000014',
  tilePresentation: '70000000-0000-7000-8000-000000000015',
  viewLayer: '70000000-0000-7000-8000-000000000016',
  viewPresentation: '70000000-0000-7000-8000-000000000017',
  publication: '70000000-0000-7000-8000-000000000018',
}

const mapPreferences = (): ExportedMapPreferences[] => [
  {
    projectId: source.ids.project,
    current: {
      layers: [],
      filter: [{ name: "O'Brien" }],
      area: 'all',
      bounds: [45, 5, 48, 9],
    },
    initial: {
      layers: [],
      filter: [],
      area: 'inside',
      bounds: [45, 5, 48, 9],
    },
    membership: exporterMembership,
  },
]

beforeAll(async () => {
  source = await createTestDb()
  target = await createTestDb()
  exporterMembership = (
    await source.db.query<{ project_user_id: string }>(
      `SELECT project_user_id FROM project_users
       WHERE project_id = $1 AND email = 'writer@example.com'`,
      [source.ids.project],
    )
  ).rows[0]!.project_user_id
  // some data the simple fixture lacks: a geometry, jsonb data, a check
  await source.db.exec(`
    UPDATE places SET
      geometry = ST_GeomFromGeoJSON('{"type":"GeometryCollection","geometries":[{"type":"Point","coordinates":[8.5,47.4]}]}'),
      data = '{"nr": 3, "name": "O''Brien''s \\"meadow\\""}'::jsonb
    WHERE place_id = '${source.ids.place}';
    INSERT INTO checks (check_id, place_id, date, data) VALUES
      ('70000000-0000-7000-8000-000000000001', '${source.ids.place}', '2024-06-01', '{"typ":"Kontrolle"}');
    INSERT INTO field_groups (field_group_id, project_id, table_name, name, sorted_field_ids) VALUES
      ('${id.group}', '${source.ids.project}', 'places', 'Kern', '[]'::jsonb);
    INSERT INTO table_views (table_view_id, project_id, table_name, name_plural_de, field_group_id) VALUES
      ('${id.view}', '${source.ids.project}', 'places', 'Wiesen', '${id.group}');
    INSERT INTO form_designs (form_design_id, project_id, table_name, table_view_id, active, design) VALUES
      ('${id.design}', '${source.ids.project}', 'places', '${id.view}', true, '{"rows":[]}'::jsonb);
    INSERT INTO tile_layers (tile_layer_id, project_id, label, url_template) VALUES
      ('${id.tile}', '${source.ids.project}', 'OSM', 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png');
    INSERT INTO layer_presentations (layer_presentation_id, project_id, tile_layer_id, active) VALUES
      ('${id.tilePresentation}', '${source.ids.project}', '${id.tile}', true);
    INSERT INTO vector_layers (vector_layer_id, project_id, type, own_table, own_table_level, name, label_de, table_view_id) VALUES
      ('${id.viewLayer}', '${source.ids.project}', 'own', 'places', 1, 'Wiesen', 'Wiesen', '${id.view}');
    INSERT INTO layer_presentations (layer_presentation_id, vector_layer_id, project_id, active, cluster_markers) VALUES
      ('${id.viewPresentation}', '${id.viewLayer}', '${source.ids.project}', true, false);
    INSERT INTO vector_layer_publications (vector_layer_publication_id, vector_layer_id, label_de) VALUES
      ('${id.publication}', '${id.viewLayer}', 'Veröffentlicht');
  `)
}, 120_000)

afterAll(async () => {
  await source?.db.close()
  await target?.db.close()
})

describe('the tables a project consists of', () => {
  // every table with a project_id, and every table under one through a
  // single-column foreign key: history tables, partitions and the extensions'
  // tables apart
  const schemaTables = `
    WITH RECURSIVE project_tables AS (
      SELECT c.oid, c.relname
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
        AND c.relname NOT LIKE '%\\_history%'
        AND NOT EXISTS (SELECT 1 FROM pg_depend d
          WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
        AND EXISTS (SELECT 1 FROM pg_attribute a
          WHERE a.attrelid = c.oid AND a.attname = 'project_id' AND NOT a.attisdropped)
      UNION
      SELECT c.oid, c.relname
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_constraint k ON k.conrelid = c.oid
      JOIN project_tables p ON p.oid = k.confrelid
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
        AND k.contype = 'f' AND array_length(k.conkey, 1) = 1
        AND c.relname NOT LIKE '%\\_history%'
        AND NOT EXISTS (SELECT 1 FROM pg_depend d
          WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
    )`

  it('are the schema’s: each table with a project_id and each one under it, and no name it lacks', async () => {
    const { rows } = await source.db.query<{ relname: string }>(
      `${schemaTables} SELECT relname FROM project_tables ORDER BY relname`,
    )
    const inSchema = rows.map((r) => r.relname)
    const listed = projectTables.map(({ table }) => table)
    // a table added to the schema goes into scripts/project-dump-tables.mjs
    expect(inSchema.filter((table) => !listed.includes(table))).toEqual([])
    // a table the schema no longer has was renamed: the list with it
    expect(listed.filter((table) => !inSchema.includes(table))).toEqual([])
  })

  it('come parents before children — the import uploads a request per transaction', async () => {
    const { rows } = await source.db.query<{
      table: string
      ref: string
    }>(`
      SELECT c.conrelid::regclass::text AS table, c.confrelid::regclass::text AS ref
      FROM pg_constraint c
      WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
        AND array_length(c.conkey, 1) = 1
    `)
    const position = new Map(projectTables.map(({ table }, i) => [table, i]))
    const both = rows.filter(
      ({ table, ref }) =>
        table !== ref && position.has(table) && position.has(ref),
    )
    // a child before its parent is only right where the two refer to each
    // other: the import sets such a column at the end (projects ↔ units)
    const forward = both.filter(
      ({ table, ref }) => position.get(table)! < position.get(ref)!,
    )
    expect(
      forward.filter(
        ({ table, ref }) =>
          !both.some((back) => back.table === ref && back.ref === table),
      ),
    ).toEqual([])
    expect(forward.length).toBeGreaterThan(0)
  })
})

describe('project dump export', () => {
  it('writes one parseable INSERT per table chunk, generated columns left out', async () => {
    const { parts, rowCount, tableCount, projectName } = await buildProjectDump(
      source.db,
      source.ids.project,
    )
    const text = parts.join('')
    expect(text.startsWith(DUMP_FORMAT_LINE)).toBe(true)
    expect(projectName).toBe('Test Project')
    expect(tableCount).toBeGreaterThanOrEqual(7) // projects, users, roles, subprojects, places, actions, checks, …
    expect(rowCount).toBeGreaterThanOrEqual(10)

    const dump = parseProjectDump(text)
    expect(dump.projectId).toBe(source.ids.project)
    const tables = dump.statements.map((s) => s.table)
    expect(tables.indexOf('subprojects')).toBeLessThan(tables.indexOf('places'))
    expect(tables.indexOf('places')).toBeLessThan(tables.indexOf('checks'))

    const places = dump.statements.find((s) => s.table === 'places')!
    const place = places.rows.find((r) => r.place_id === source.ids.place)!
    expect(typeof place.geometry).toBe('string') // hex EWKB, not GeoJSON
    expect((place.data as { name: string }).name).toBe('O\'Brien\'s "meadow"')
    // label is a generated column on places in this schema version
    const generated = await source.db.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'places' AND is_generated <> 'NEVER'`,
    )
    for (const { column_name } of generated.rows) {
      expect(places.columns).not.toContain(column_name)
    }
    // the browser's own column is not written: the server has none, so a
    // restore through psql would fail on it
    for (const column of clientOnlyColumns) {
      expect(places.columns).not.toContain(column)
      expect(places.rows[0]).not.toHaveProperty(column)
    }
  })

  it('carries the views, their groups and designs, the tile layers and the publications', async () => {
    const { parts } = await buildProjectDump(source.db, source.ids.project)
    const dump = parseProjectDump(parts.join(''))
    const tables = dump.statements.map((s) => s.table)
    // parents before children
    expect(tables.indexOf('field_groups')).toBeLessThan(
      tables.indexOf('table_views'),
    )
    expect(tables.indexOf('table_views')).toBeLessThan(
      tables.indexOf('form_designs'),
    )
    expect(tables.indexOf('table_views')).toBeLessThan(
      tables.indexOf('vector_layers'),
    )
    expect(tables.indexOf('tile_layers')).toBeLessThan(
      tables.indexOf('layer_presentations'),
    )
    expect(tables.indexOf('vector_layers')).toBeLessThan(
      tables.indexOf('vector_layer_publications'),
    )
    expect(tables).not.toContain('filtered_views')

    const rowsOf = (table: string) =>
      dump.statements.find((s) => s.table === table)!.rows
    expect(rowsOf('field_groups')[0]).toMatchObject({
      field_group_id: id.group,
      name: 'Kern',
    })
    expect(rowsOf('table_views')[0]).toMatchObject({
      table_view_id: id.view,
      field_group_id: id.group,
      name_plural_de: 'Wiesen',
    })
    expect(rowsOf('form_designs')[0]).toMatchObject({
      form_design_id: id.design,
      table_view_id: id.view,
      active: true,
    })
    expect(rowsOf('tile_layers')[0]).toMatchObject({
      tile_layer_id: id.tile,
      label: 'OSM',
    })
    // the view's layer, with its presentation and its publication
    expect(
      rowsOf('vector_layers').some((row) => row.table_view_id === id.view),
    ).toBe(true)
    expect(
      rowsOf('layer_presentations').some(
        (row) => row.vector_layer_id === id.viewLayer,
      ),
    ).toBe(true)
    expect(
      rowsOf('layer_presentations').some(
        (row) => row.tile_layer_id === id.tile,
      ),
    ).toBe(true)
    expect(rowsOf('vector_layer_publications')[0]).toMatchObject({
      vector_layer_publication_id: id.publication,
      vector_layer_id: id.viewLayer,
      label_de: 'Veröffentlicht',
    })
    // generated labels are the schema's, not the file's
    expect(rowsOf('table_views')[0]).not.toHaveProperty('label')
    expect(rowsOf('vector_layer_publications')[0]).not.toHaveProperty('label')
  })

  it('reads a dump written before the table views were renamed', () => {
    const statement = (
      table: string,
      columns: string[],
      rows: Record<string, unknown>[],
    ) =>
      `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(', ')}) SELECT ${columns
        .map((c) => `"${c}"`)
        .join(
          ', ',
        )} FROM jsonb_populate_recordset(NULL::"${table}", $ps_dump$${JSON.stringify(
        rows,
      )}$ps_dump$::jsonb) ON CONFLICT DO NOTHING;`
    const text = [
      DUMP_FORMAT_LINE,
      statement(
        'projects',
        ['project_id', 'name'],
        [{ project_id: source.ids.project, name: 'Old' }],
      ),
      // as the app wrote it until 11 November 2026
      statement(
        'filtered_views',
        ['filtered_view_id', 'project_id', 'table_name'],
        [
          {
            filtered_view_id: id.view,
            project_id: source.ids.project,
            table_name: 'places',
          },
        ],
      ),
      statement(
        'place_levels',
        ['place_level_id', 'project_id', 'filtered_views'],
        [
          {
            place_level_id: '70000000-0000-7000-8000-000000000019',
            project_id: source.ids.project,
            filtered_views: { [id.view]: true },
          },
        ],
      ),
    ].join('\n')
    const dump = parseProjectDump(text)
    expect(dump.statements.map((s) => s.table)).toEqual([
      'projects',
      'table_views',
      'place_levels',
    ])
    expect(dump.statements[1]!.columns).toEqual([
      'table_view_id',
      'project_id',
      'table_name',
    ])
    expect(dump.statements[1]!.rows[0]).toEqual({
      table_view_id: id.view,
      project_id: source.ids.project,
      table_name: 'places',
    })
    expect(dump.statements[2]!.rows[0]!.table_views).toEqual({
      [id.view]: true,
    })
  })

  it('restores verbatim through psql-style execution (the SQL path)', async () => {
    const preferences = mapPreferences()
    const baseline = await buildProjectDump(source.db, source.ids.project)
    const { parts, rowCount, tableCount } = await buildProjectDump(
      source.db,
      source.ids.project,
      undefined,
      preferences,
    )
    expect(rowCount).toBe(baseline.rowCount + 2)
    expect(tableCount).toBe(baseline.tableCount + 2)
    await target.db.exec(`
      CREATE SCHEMA map_preferences;
      CREATE TABLE map_preferences.templates (
        project_id uuid PRIMARY KEY, view jsonb NOT NULL
      );
      CREATE TABLE map_preferences.starting_views (
        project_user_id uuid PRIMARY KEY, project_id uuid NOT NULL, view jsonb NOT NULL
      );
    `)
    // the same users exist in the target (global catalog); the project does not
    await target.db.exec(
      `DELETE FROM projects WHERE project_id = '${source.ids.project}'`,
    )
    await target.db.transaction(async (tx) => {
      await tx.exec(`SET LOCAL electric.syncing = 'true';`)
      await tx.exec(parts.join(''))
    })
    const counts = await target.db.query<{ t: string; n: number }>(`
      SELECT 'places' t, count(*)::int n FROM places WHERE subproject_id = '${source.ids.subproject}'
      UNION ALL SELECT 'checks', count(*)::int FROM checks WHERE place_id = '${source.ids.place}'
      UNION ALL SELECT 'roles', count(*)::int FROM project_roles WHERE project_id = '${source.ids.project}'
      UNION ALL SELECT 'groups', count(*)::int FROM field_groups WHERE project_id = '${source.ids.project}'
      UNION ALL SELECT 'views', count(*)::int FROM table_views WHERE project_id = '${source.ids.project}'
      UNION ALL SELECT 'designs', count(*)::int FROM form_designs WHERE project_id = '${source.ids.project}'
      UNION ALL SELECT 'tiles', count(*)::int FROM tile_layers WHERE project_id = '${source.ids.project}'
      UNION ALL SELECT 'publications', count(*)::int FROM vector_layer_publications p
        JOIN vector_layers l USING (vector_layer_id) WHERE l.project_id = '${source.ids.project}'
    `)
    const byTable = Object.fromEntries(counts.rows.map((r) => [r.t, r.n]))
    expect(byTable).toEqual({
      places: 2,
      checks: 1,
      roles: 3,
      groups: 1,
      views: 1,
      designs: 1,
      tiles: 1,
      publications: 1,
    })
    const savedMap = await target.db.query<{
      current: unknown
      initial: unknown
      membership: string
    }>(
      `SELECT t.view AS current, s.view AS initial, s.project_user_id AS membership
       FROM map_preferences.templates t
       JOIN map_preferences.starting_views s USING (project_id)
       WHERE t.project_id = $1`,
      [source.ids.project],
    )
    expect(savedMap.rows[0]).toEqual({
      current: preferences[0]!.current,
      initial: preferences[0]!.initial,
      membership: exporterMembership,
    })
    const geom = await target.db.query<{ srid: number; x: number }>(
      `SELECT ST_SRID(geometry) srid, ST_X(ST_GeometryN(geometry, 1)) x FROM places WHERE place_id = '${source.ids.place}'`,
    )
    expect(geom.rows[0]).toEqual({ srid: 4326, x: 8.5 })
  })

  it('rejects files that are not a dump of this app', () => {
    expect(() => parseProjectDump('DROP TABLE places;')).toThrow(
      ProjectDumpError,
    )
    expect(() => parseProjectDump('-- only comments\n')).toThrow(
      /exactly one project/,
    )
  })
})

describe('project SQLite snapshot', () => {
  it('is a SQLite database of the project: every table, foreign keys declared', async () => {
    const preferences = mapPreferences()
    const snapshot = await buildProjectSqlite(
      source.db,
      source.ids.project,
      'sqlite',
      preferences,
    )
    expect(snapshot.projectName).toBe('Test Project')
    expect(snapshot.missingReferences).toBe(0)
    expect(snapshot.blob.type).toBe('application/vnd.sqlite3')

    const sqlite = await openSnapshot(snapshot.blob)
    try {
      const tables = sqlite
        .exec(`SELECT name FROM sqlite_master WHERE type = 'table'`)[0]
        .values.map(([name]) => name as string)
      // empty tables included, nothing from outside the project
      for (const table of [
        'projects',
        'subprojects',
        'places',
        'checks',
        'field_groups',
        'table_views',
        'form_designs',
        'tile_layers',
        'vector_layer_publications',
      ]) {
        expect(tables).toContain(table)
      }
      expect(tables).toContain('map_preferences_templates')
      expect(tables).toContain('map_preferences_starting_views')
      expect(tables).not.toContain('users')
      expect(tables).not.toContain('accounts')

      const rows = (sql: string) => sqlite.exec(sql)[0]?.values ?? []
      expect(rows('SELECT count(*) FROM places')).toEqual([[2]])
      expect(rows('SELECT name FROM projects')).toEqual([['Test Project']])
      expect(rows('SELECT view FROM map_preferences_templates')).toEqual([
        [JSON.stringify(preferences[0]!.current)],
      ])
      expect(
        rows(
          'SELECT project_user_id, view FROM map_preferences_starting_views',
        ),
      ).toEqual([[exporterMembership, JSON.stringify(preferences[0]!.initial)]])
      expect(
        rows(`SELECT "table" FROM pragma_foreign_key_list('subprojects')`),
      ).toEqual([['projects']])
      // jsonb, geometry and the generated label as text
      const place = rows(
        `SELECT data, geometry, label FROM places WHERE place_id = '${source.ids.place}'`,
      )[0]
      expect(JSON.parse(place[0] as string)).toEqual({
        nr: 3,
        name: 'O\'Brien\'s "meadow"',
      })
      expect(JSON.parse(place[1] as string).type).toBe('GeometryCollection')
      expect(typeof place[2]).toBe('string')
    } finally {
      sqlite.close()
    }
  })

  it('is a GeoPackage when asked for one', async () => {
    const snapshot = await buildProjectSqlite(
      source.db,
      source.ids.project,
      'gpkg',
    )
    expect(snapshot.blob.type).toBe('application/geopackage+sqlite3')

    const sqlite = await openSnapshot(snapshot.blob)
    try {
      const rows = (sql: string) => sqlite.exec(sql)[0]?.values ?? []
      expect(rows('SELECT count(*) FROM places')).toEqual([[2]])
      // the only geometry is a collection of one point: places is the point layer
      expect(
        rows(
          `SELECT data_type, srs_id FROM gpkg_contents WHERE table_name = 'places'`,
        ),
      ).toEqual([['features', 4326]])
      expect(
        rows(
          `SELECT geometry_type_name FROM gpkg_geometry_columns WHERE table_name = 'places'`,
        ),
      ).toEqual([['POINT']])
    } finally {
      sqlite.close()
    }
  })
})
