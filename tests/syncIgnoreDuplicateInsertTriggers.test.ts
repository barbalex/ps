import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { shapeDefinitions } from '../backend/auth/shapeDefinitions.mjs'
import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'

// The sync's guard against a replayed insert: on every table a sync delivers
// a row to, on none of the five a sync leaves alone — and off again where an
// earlier run of the file put it. Electric keeps a shape's whole log, and a
// new client replays it: a row deleted since then comes as an old insert.

const file = '08_syncIgnoreDuplicateInsertTriggers.sql'
const sql = () =>
  readFileSync(new URL(`../backend/db/init/${file}`, import.meta.url), 'utf8')
// what the file leaves out: the login tables the auth server alone writes —
// auth_sessions and auth_accounts are delivered, so not here — and the error
// reports, which the browsers send through the api
const tablesNoSyncDelivers = [
  'auth_passkeys',
  'auth_two_factors',
  'auth_verifications',
  'auth_desktop_devices',
  'error_report',
]

let fixture: TestFixture

beforeAll(async () => {
  fixture = await createTestDb([file])
})
afterAll(async () => {
  await fixture.db.close()
})

// the tables that carry the guard
const guarded = async () => {
  const { rows } = await fixture.db.query<{ table_name: string }>(
    `SELECT c.relname AS table_name
     FROM pg_trigger t
     JOIN pg_class c ON c.oid = t.tgrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND NOT t.tgisinternal
       AND t.tgname = c.relname || '_sync_ignore_duplicate_insert_trigger'`,
  )
  return new Set(rows.map((row) => row.table_name))
}

// what the file's loop selects before its list: one table of public with a
// single-column key, the history tables and an extension's apart
const singleKeyTables = async () => {
  const { rows } = await fixture.db.query<{ table_name: string }>(
    `SELECT c.relname AS table_name
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     JOIN pg_constraint con ON con.conrelid = c.oid AND con.contype = 'p'
     WHERE n.nspname = 'public' AND c.relkind = 'r'
       AND array_length(con.conkey, 1) = 1 AND c.relname NOT LIKE '%_history'
       AND NOT EXISTS (
         SELECT 1 FROM pg_depend d
         WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid
           AND d.deptype = 'e'
       )`,
  )
  return new Set(rows.map((row) => row.table_name))
}

describe('the sync’s guard against a replayed insert', () => {
  it('sits on every table a sync delivers', async () => {
    const guards = await guarded()
    const tables = await singleKeyTables()
    const delivered = Object.keys(shapeDefinitions).filter((table) =>
      tables.has(table),
    )
    expect(delivered.length).toBeGreaterThan(10)
    for (const table of delivered) {
      expect(guards.has(table), table).toBe(true)
    }
  })

  it('and on none of the tables no sync delivers', async () => {
    const guards = await guarded()
    for (const table of tablesNoSyncDelivers) {
      expect(guards.has(table), table).toBe(false)
      // left out only as long as no sync delivers it
      expect(shapeDefinitions[table], table).toBeUndefined()
    }
  })

  it('and the list is the whole difference', async () => {
    // the login tables exist, with a key the loop would take
    const tables = await singleKeyTables()
    for (const table of tablesNoSyncDelivers.slice(0, 4)) {
      expect(tables.has(table), table).toBe(true)
    }
    // a table with a key that no sync delivers is on the list, and only such
    // a table is — a new one is left out on purpose, not by the order of the
    // files
    const leftOut = [...tables].filter((table) => !shapeDefinitions[table])
    expect(leftOut.sort()).toEqual(
      tablesNoSyncDelivers.filter((table) => tables.has(table)).sort(),
    )
  })

  it('stays on the login tables a sync does deliver', async () => {
    const guards = await guarded()
    const delivered = Object.keys(shapeDefinitions).filter((table) =>
      table.startsWith('auth_'),
    )
    expect(delivered.sort()).toEqual(['auth_accounts', 'auth_sessions'])
    for (const table of delivered) {
      expect(guards.has(table), table).toBe(true)
    }
  })

  it('comes off a table an earlier run gave it', async () => {
    const { db } = fixture
    // a database from before 17 December 2026: the guard on a login table
    await db.exec(
      `CREATE TRIGGER auth_desktop_devices_sync_ignore_duplicate_insert_trigger
       BEFORE INSERT ON auth_desktop_devices FOR EACH ROW
       EXECUTE PROCEDURE sync_ignore_duplicate_insert_single_pk_trigger('device_id')`,
    )
    expect((await guarded()).has('auth_desktop_devices')).toBe(true)
    await db.exec(sql())
    const guards = await guarded()
    expect(guards.has('auth_desktop_devices')).toBe(false)
    // and a table a sync delivers has it still, once
    const { rows } = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_trigger
       WHERE tgname = 'auth_sessions_sync_ignore_duplicate_insert_trigger'`,
    )
    expect(rows[0]!.n).toBe(1)
    expect(guards.has('auth_sessions')).toBe(true)
  })

  it('stays off a table that exists only at a later run', async () => {
    const { db } = fixture
    // error_report comes with a file after this one: a fresh build's run of
    // this file never sees it — a later run finds it and leaves it alone
    await db.exec('CREATE TABLE error_report (id uuid PRIMARY KEY)')
    await db.exec(sql())
    expect((await guarded()).has('error_report')).toBe(false)
  })

  it('skips a replayed insert only while a sync applies it', async () => {
    const { db } = fixture
    // a new table with a single-column key gets the guard at the next run
    await db.exec('CREATE TABLE guard_probe (id int PRIMARY KEY, label text)')
    await db.exec(sql())
    expect((await guarded()).has('guard_probe')).toBe(true)
    await db.exec('INSERT INTO guard_probe (id) VALUES (1)')
    // written by hand, a duplicate is an error as anywhere
    await expect(
      db.query('INSERT INTO guard_probe (id) VALUES (1)'),
    ).rejects.toThrow(/duplicate key/)
    await db.exec(`SET electric.syncing TO 'true'`)
    await db.query("INSERT INTO guard_probe (id, label) VALUES (1, 'replayed')")
    await db.exec(`SET electric.syncing TO 'false'`)
    const { rows } = await db.query<{ n: number; label: string | null }>(
      'SELECT count(*)::int AS n, min(label) AS label FROM guard_probe',
    )
    expect(rows[0]).toEqual({ n: 1, label: null })
  })
})
