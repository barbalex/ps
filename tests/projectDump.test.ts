import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import initSqlJs, { type Database } from 'sql.js'

import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'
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
  `)
}, 120_000)

afterAll(async () => {
  await source?.db.close()
  await target?.db.close()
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
    `)
    const byTable = Object.fromEntries(counts.rows.map((r) => [r.t, r.n]))
    expect(byTable.places).toBe(2)
    expect(byTable.checks).toBe(1)
    expect(byTable.roles).toBe(3)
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
      for (const table of ['projects', 'subprojects', 'places', 'checks']) {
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
