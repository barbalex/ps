import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { postgis } from '@electric-sql/pglite-postgis'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import initSqlJs, { type Database } from 'sql.js'

import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'
import { firstRunFiles } from './helpers/sqlInitializerSource.ts'
import { pruneToOwnedData } from '../src/modules/userDump/ownedData.ts'
import { buildUserSqlite } from '../src/modules/userDump/exportUserSqlite.ts'
import {
  DUMP_FORMAT_LINE,
  dumpOwnedDataSql,
  ownedDataDump,
  schemaSources,
} from '../src/modules/userDump/exportUserSql.ts'

// the export locates sql.js' wasm through Vite's ?url import (a browser
// build); in Node that is the file's path
vi.mock('sql.js/dist/sql-wasm-browser.wasm?url', () => ({
  default: `${process.cwd()}/node_modules/sql.js/dist/sql-wasm-browser.wasm`,
}))

const own = {
  project: '10000000-0000-7000-8000-000000000002',
  subproject: '20000000-0000-7000-8000-000000000002',
  place: '30000000-0000-7000-8000-000000000004',
}
const foreign = {
  account: '60000000-0000-7000-8000-000000000002',
  project: '10000000-0000-7000-8000-000000000003',
  subproject: '20000000-0000-7000-8000-000000000003',
  place: '30000000-0000-7000-8000-000000000005',
}
let ownMembership: string

const ownMapPreferences = () => [
  {
    projectId: own.project,
    current: {
      layers: [],
      filter: [{ name: "O'Brien" }],
      area: 'all' as const,
      bounds: [45, 5, 48, 9] as [number, number, number, number],
    },
    initial: {
      layers: [],
      filter: [],
      area: 'inside' as const,
      bounds: [45, 5, 48, 9] as [number, number, number, number],
    },
    membership: ownMembership,
  },
]

let source: TestFixture
let me: string

type Queryable = {
  query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>
}

const column = async (db: Queryable, sql: string) =>
  (await db.query(sql)).rows.map((r) => r.v)

/** what the local database holds, table by table */
const rowCounts = (db: Queryable) =>
  column(
    db,
    `SELECT (SELECT count(*) FROM users) || ':' ||
            (SELECT count(*) FROM accounts) || ':' ||
            (SELECT count(*) FROM projects) || ':' ||
            (SELECT count(*) FROM places) || ':' ||
            (SELECT count(*) FROM project_users) || ':' ||
            (SELECT count(*) FROM project_roles) AS v`,
  ).then((v) => v[0])

const openSnapshot = async (blob: Blob): Promise<Database> => {
  const SQL = await initSqlJs()
  return new SQL.Database(new Uint8Array(await blob.arrayBuffer()))
}

beforeAll(async () => {
  source = await createTestDb()
  me = source.ids.writer
  // the fixture project has no account; add the writer's own project, a
  // project of another user that the writer only reads, and a login session
  await source.db.exec(`
    CREATE TABLE _ps_local_meta(key text PRIMARY KEY, value text);
    INSERT INTO _ps_local_meta VALUES ('sql_init_sources_hash', 'abc');

    INSERT INTO auth_sessions (user_id, token) VALUES ('${me}', 'session-token');
    INSERT INTO auth_accounts (user_id, provider_id, password)
      VALUES ('${me}', 'credential', 'secret-hash');

    INSERT INTO projects (project_id, name, account_id)
      VALUES ('${own.project}', 'Owned Project', '${source.ids.account}');
    INSERT INTO project_users (project_id, email)
      VALUES ('${own.project}', 'reader@example.com');
    INSERT INTO project_roles (project_id, project_user_id, role)
      SELECT '${own.project}', project_user_id, 'read-all'
      FROM project_users WHERE project_id = '${own.project}' AND email = 'reader@example.com';
    INSERT INTO subprojects (subproject_id, project_id, name)
      VALUES ('${own.subproject}', '${own.project}', 'Owned Subproject');
    INSERT INTO places (place_id, subproject_id, level, data, geometry, sys_period) VALUES
      ('${own.place}', '${own.subproject}', 1, '{"nr": 3}',
       ST_SetSRID(ST_GeomFromGeoJSON('{"type":"GeometryCollection","geometries":[{"type":"Point","coordinates":[8.5,47.4]}]}'), 4326),
       tstzrange('2024-06-01 00:00+00', NULL, '[)'));

    INSERT INTO accounts (account_id, user_id, email, type)
      VALUES ('${foreign.account}', '${source.ids.designer}', 'designer@example.com', 'free');
    INSERT INTO projects (project_id, name, account_id)
      VALUES ('${foreign.project}', 'Foreign Project', '${foreign.account}');
    INSERT INTO project_users (project_id, email)
      VALUES ('${foreign.project}', 'writer@example.com');
    INSERT INTO project_roles (project_id, project_user_id, role)
      SELECT '${foreign.project}', project_user_id, 'read-all'
      FROM project_users WHERE project_id = '${foreign.project}' AND email = 'writer@example.com';
    INSERT INTO subprojects (subproject_id, project_id, name)
      VALUES ('${foreign.subproject}', '${foreign.project}', 'Foreign Subproject');
    INSERT INTO places (place_id, subproject_id, level)
      VALUES ('${foreign.place}', '${foreign.subproject}', 1);

    -- root quality controls and exports: the installation's (no account), the
    -- writer's own and the other account's, each activated at the root level
    INSERT INTO qcs (qcs_id, name_de, account_id) VALUES
      ('71000000-0000-7000-8000-000000000001', 'Installation QC', NULL),
      ('71000000-0000-7000-8000-000000000002', 'Owned QC', '${source.ids.account}'),
      ('71000000-0000-7000-8000-000000000003', 'Foreign QC', '${foreign.account}');
    INSERT INTO qc_assignments (qc_assignment_id, qc_id) VALUES
      ('73000000-0000-7000-8000-000000000001', '71000000-0000-7000-8000-000000000001'),
      ('73000000-0000-7000-8000-000000000002', '71000000-0000-7000-8000-000000000002'),
      ('73000000-0000-7000-8000-000000000003', '71000000-0000-7000-8000-000000000003');
    INSERT INTO exports (exports_id, name_de, account_id) VALUES
      ('72000000-0000-7000-8000-000000000001', 'Installation export', NULL),
      ('72000000-0000-7000-8000-000000000002', 'Owned export', '${source.ids.account}'),
      ('72000000-0000-7000-8000-000000000003', 'Foreign export', '${foreign.account}');
  `)
  ownMembership = (
    await source.db.query<{ project_user_id: string }>(
      `SELECT project_user_id FROM project_users
       WHERE project_id = $1 AND email = 'writer@example.com'`,
      [own.project],
    )
  ).rows[0]!.project_user_id
}, 120_000)

afterAll(async () => {
  await source?.db.close()
})

describe('owned data of a user', () => {
  it('is the user, their accounts and the projects of those accounts — without login internals', async () => {
    const fieldTypes = await column(
      source.db,
      'SELECT count(*)::int AS v FROM field_types',
    )
    await source.db.transaction(async (tx) => {
      await pruneToOwnedData(tx, me)
      expect(await column(tx, 'SELECT email AS v FROM users')).toEqual([
        'writer@example.com',
      ])
      expect(await column(tx, 'SELECT account_id AS v FROM accounts')).toEqual([
        source.ids.account,
      ])
      expect(await column(tx, 'SELECT project_id AS v FROM projects')).toEqual([
        own.project,
      ])
      expect(await column(tx, 'SELECT place_id AS v FROM places')).toEqual([
        own.place,
      ])
      // the collaborator's directory row and, by cascade, the roles are gone
      expect(await column(tx, `SELECT email AS v FROM project_users`)).toEqual([
        'writer@example.com',
      ])
      expect(
        await column(tx, 'SELECT role::text AS v FROM project_roles'),
      ).toEqual(['own'])
      expect(
        await column(
          tx,
          `SELECT count(*)::int AS v FROM subproject_roles WHERE project_user_id NOT IN (SELECT project_user_id FROM project_users)`,
        ),
      ).toEqual([0])
      // global catalogs are not anybody's data
      expect(
        await column(tx, 'SELECT count(*)::int AS v FROM field_types'),
      ).toEqual(fieldTypes)
      for (const table of [
        'auth_sessions',
        'auth_accounts',
        'auth_two_factors',
        'auth_desktop_devices',
      ]) {
        expect(
          await column(tx, `SELECT count(*)::int AS v FROM ${table}`),
        ).toEqual([0])
      }
      await tx.rollback()
    })
  })

  it("keeps the installation's and the user's own root quality controls and exports, not another account's", async () => {
    await source.db.transaction(async (tx) => {
      await pruneToOwnedData(tx, me)
      // the other account's went with the account, as its projects and fields
      // do; their root activations went with them
      for (const [table, kind] of [
        ['qcs', 'QC'],
        ['exports', 'export'],
      ] as const) {
        expect(
          await column(
            tx,
            `SELECT name_de AS v FROM ${table} ORDER BY name_de`,
          ),
        ).toEqual([`Installation ${kind}`, `Owned ${kind}`])
      }
      expect(
        await column(
          tx,
          `SELECT q.name_de AS v FROM qc_assignments a JOIN qcs q ON q.qcs_id = a.qc_id ORDER BY q.name_de`,
        ),
      ).toEqual(['Installation QC', 'Owned QC'])
      await tx.rollback()
    })
  })

  it('leaves the local database as it was', async () => {
    const before = await rowCounts(source.db)
    await source.db.transaction(async (tx) => {
      await pruneToOwnedData(tx, me)
      await tx.rollback()
    })
    expect(await rowCounts(source.db)).toBe(before)
  })
})

describe('user data export', () => {
  it('is a SQLite database of the owned data, parents before children', async () => {
    const before = await rowCounts(source.db)
    const preferences = ownMapPreferences()
    const snapshot = await buildUserSqlite(source.db, me, preferences)
    expect(await rowCounts(source.db)).toBe(before)
    expect(snapshot.missingReferences).toBe(0)

    const sqlite = await openSnapshot(snapshot.blob)
    try {
      const tables = sqlite
        .exec(
          `SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY rowid`,
        )[0]
        .values.map(([name]) => name as string)
      for (const table of [
        'users',
        'accounts',
        'projects',
        'places',
        'map_preferences_templates',
        'map_preferences_starting_views',
      ]) {
        expect(tables).toContain(table)
      }
      // parents before children
      expect(tables.indexOf('accounts')).toBeLessThan(
        tables.indexOf('projects'),
      )
      expect(tables.indexOf('projects')).toBeLessThan(
        tables.indexOf('subprojects'),
      )
      expect(tables.indexOf('subprojects')).toBeLessThan(
        tables.indexOf('places'),
      )
      // neither local bookkeeping nor an extension's table, nor a login
      // table — the signed-in companions' among them
      expect(tables).not.toContain('_ps_local_meta')
      expect(tables).not.toContain('spatial_ref_sys')
      expect(tables).not.toContain('auth_sessions')
      expect(tables).not.toContain('auth_desktop_devices')

      const rows = (sql: string) => sqlite.exec(sql)[0]?.values ?? []
      expect(rows('SELECT email FROM users')).toEqual([['writer@example.com']])
      expect(rows('SELECT project_id, name FROM projects')).toEqual([
        [own.project, 'Owned Project'],
      ])
      expect(rows('SELECT email FROM project_users')).toEqual([
        ['writer@example.com'],
      ])
      expect(rows('SELECT place_id FROM places')).toEqual([[own.place]])
      expect(
        rows('SELECT project_id, view FROM map_preferences_templates'),
      ).toEqual([[own.project, JSON.stringify(preferences[0]!.current)]])
      expect(
        rows(
          'SELECT project_user_id, project_id, view FROM map_preferences_starting_views',
        ),
      ).toEqual([
        [ownMembership, own.project, JSON.stringify(preferences[0]!.initial)],
      ])
      // a root quality control keeps the account that made it; the other
      // account's is not in the file
      expect(
        rows('SELECT name_de, account_id FROM qcs ORDER BY name_de'),
      ).toEqual([
        ['Installation QC', null],
        ['Owned QC', source.ids.account],
      ])
      // foreign keys between the tables are declared
      expect(
        rows(`SELECT "table" FROM pragma_foreign_key_list('places')`),
      ).toContainEqual(['subprojects'])
      // values keep their PostgreSQL text; geometry is GeoJSON
      const place = rows(
        `SELECT data, geometry, sys_period FROM places WHERE place_id = '${own.place}'`,
      )[0]
      expect(JSON.parse(place[0] as string)).toEqual({ nr: 3 })
      expect(JSON.parse(place[1] as string)).toMatchObject({
        type: 'GeometryCollection',
        geometries: [{ type: 'Point', coordinates: [8.5, 47.4] }],
      })
      // ranges are text too
      expect(place[2]).toContain('2024-06-01')
    } finally {
      sqlite.close()
    }
  })

  it('is an SQL file: the schema of a new database, then the owned rows', async () => {
    const before = await rowCounts(source.db)
    const preferences = ownMapPreferences()
    const sql = await dumpOwnedDataSql(source.db, me, preferences)
    expect(await rowCounts(source.db)).toBe(before)

    expect(sql.startsWith(DUMP_FORMAT_LINE)).toBe(true)
    expect(sql).toContain('CREATE EXTENSION IF NOT EXISTS postgis;')
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS places(')
    // the rows in the project dump's format
    expect(sql).toContain('INSERT INTO "users" (')
    expect(sql).toContain('"email":"writer@example.com"')
    expect(sql).toContain('INSERT INTO "projects" (')
    expect(sql).toContain('Owned Project')
    expect(sql).toContain('CREATE SCHEMA IF NOT EXISTS map_preferences;')
    expect(sql).toContain('INSERT INTO map_preferences.templates')
    expect(sql).toContain('INSERT INTO map_preferences.starting_views')
    expect(sql).toContain("O''Brien")
    expect(sql).toContain('INSERT INTO "qcs" (')
    expect(sql).toContain('Owned QC')
    expect(sql).toContain('INSERT INTO "exports" (')
    expect(sql).toContain('Installation export')
    for (const other of [
      'reader@example.com',
      'designer@example.com',
      'Foreign Project',
      'Foreign QC',
      'Foreign export',
      'session-token',
      'secret-hash',
      'INSERT INTO "auth_sessions"',
      'INSERT INTO "spatial_ref_sys"',
    ]) {
      expect(sql).not.toContain(other)
    }
  })

  it('restores into an empty database with one run: the schema, then exactly the owned rows', async () => {
    const preferences = ownMapPreferences()
    const sql = await dumpOwnedDataSql(source.db, me, preferences)
    const target = await PGlite.create({
      extensions: { postgis, unaccent, pg_trgm },
    })
    try {
      // what the file's header says: psql -f (PGlite's exec stands in)
      await target.exec(sql)
      expect(await column(target, 'SELECT email AS v FROM users')).toEqual([
        'writer@example.com',
      ])
      expect(
        await column(target, 'SELECT project_id AS v FROM projects'),
      ).toEqual([own.project])
      expect(await column(target, 'SELECT place_id AS v FROM places')).toEqual([
        own.place,
      ])
      expect(
        await column(target, 'SELECT email AS v FROM project_users'),
      ).toEqual(['writer@example.com'])
      expect(
        (
          await target.query(
            'SELECT view FROM map_preferences.templates WHERE project_id = $1',
            [own.project],
          )
        ).rows[0]?.view,
      ).toEqual(preferences[0]!.current)
      expect(
        (
          await target.query(
            'SELECT project_user_id, view FROM map_preferences.starting_views WHERE project_id = $1',
            [own.project],
          )
        ).rows[0],
      ).toEqual({
        project_user_id: ownMembership,
        view: preferences[0]!.initial,
      })
      // the root quality controls came after the account they name
      expect(
        await column(target, 'SELECT name_de AS v FROM qcs ORDER BY 1'),
      ).toEqual(['Installation QC', 'Owned QC'])
      expect(
        await column(
          target,
          `SELECT account_id AS v FROM qcs WHERE name_de = 'Owned QC'`,
        ),
      ).toEqual([source.ids.account])
      // the geometry kept its SRID, the generated label is back
      const geom = await target.query(
        `SELECT ST_SRID(geometry)::int AS srid,
          ST_X(ST_GeometryN(geometry, 1)) AS x,
          label IS NOT NULL AS labeled
         FROM places WHERE place_id = '${own.place}'`,
      )
      expect(geom.rows[0]).toEqual({ srid: 4326, x: 8.5, labeled: true })
    } finally {
      await target.close()
    }
  }, 180_000)

  it("keeps other statements out of the dump's transaction until it is rolled back", async () => {
    // issued right after the dump starts: with a manual BEGIN this write would
    // commit the pruning, with the transaction lock it runs after the rollback
    const dump = ownedDataDump(source.db, me)
    const meanwhile = source.db.transaction(async (tx) => {
      await tx.exec(
        `UPDATE users SET name = 'meanwhile' WHERE user_id = '${source.ids.reader}'`,
      )
    })
    await Promise.all([dump, meanwhile])

    const { rows } = await source.db.query(
      'SELECT count(*)::int AS n FROM users',
    )
    expect(rows[0].n).toBe(5)
    const names = await column(
      source.db,
      `SELECT name AS v FROM users WHERE user_id = '${source.ids.reader}'`,
    )
    expect(names).toEqual(['meanwhile'])
  })

  it('rejects a user id that is no UUID', async () => {
    await expect(buildUserSqlite(source.db, 'nope')).rejects.toThrow(
      'Invalid user UUID',
    )
    await expect(dumpOwnedDataSql(source.db, 'nope')).rejects.toThrow(
      'Invalid user UUID',
    )
  })
})

// The import of such a file (importUserDump.ts) loads it into a database of
// its own and brings that up to date with the statements the initializer
// runs on a database that exists. That works only for a file whose schema is
// a first run's of its day: every table and column of it, in an order that
// builds.
describe('the schema an export embeds', () => {
  const extensions = { extensions: { postgis, unaccent, pg_trgm } }

  /** a database's tables and columns, with their types */
  const catalog = (db: PGlite) =>
    db
      .query(
        `SELECT c.relname AS table_name, a.attname AS column_name,
          format_type(a.atttypid, a.atttypmod) AS type
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0
           AND NOT a.attisdropped
         WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
         ORDER BY c.relname, a.attnum`,
      )
      .then(({ rows }) => rows)

  /** what SqlInitializer makes of an empty database: its first run */
  const firstRunDatabase = async () => {
    const db = await PGlite.create(extensions)
    for (const file of firstRunFiles()) {
      const sql =
        file === 'postgis extension' ?
          'CREATE EXTENSION IF NOT EXISTS postgis;'
        : readFileSync(new URL(`../src/sql/${file}`, import.meta.url), 'utf8')
      await db.exec(sql)
    }
    return db
  }

  it('is the first run, file by file, in its order', () => {
    // a source is named without its extension, and the postgis extension is
    // not a source: the file creates the extensions
    expect(schemaSources.map((source) => `${source}.sql`)).toEqual(
      firstRunFiles().filter((file) => file !== 'postgis extension'),
    )
  })

  it('builds what a first run builds', async () => {
    const sql = await dumpOwnedDataSql(source.db, me, ownMapPreferences())
    const [firstRun, restored] = await Promise.all([
      firstRunDatabase(),
      PGlite.create(extensions).then(async (db) => {
        await db.exec(sql)
        return db
      }),
    ])
    try {
      expect(await catalog(restored)).toEqual(await catalog(firstRun))
    } finally {
      await firstRun.close()
      await restored.close()
    }
  }, 180_000)
})
