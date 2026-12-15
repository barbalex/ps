import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestDb } from './helpers/createTestDb.ts'
import { createExport, createQc } from '../src/modules/createRows.ts'
import { checkWritePermission } from '../src/modules/checkWritePermission.ts'
import {
  operationsQueueAtom,
  pgliteDbAtom,
  store,
  userIdAtom,
} from '../src/store.ts'

/**
 * A root quality control or export made through the API belongs to an account
 * (enforce_account_owned_definition, 12_writePermissionTriggers.sql): it is
 * exported with that account and goes when it goes. One without an account is
 * the installation's. The write path is apply_operations with the writer
 * identified by the JWT claims GUC, as PostgREST does.
 */

const WRITER = '00000000-0000-7000-8000-000000000002' // owns the fixture account
const DESIGNER = '00000000-0000-7000-8000-000000000003'
const OUTSIDER = '00000000-0000-7000-8000-000000000004' // has no account
const OWN_ACCOUNT = '60000000-0000-7000-8000-000000000001'
const FOREIGN_ACCOUNT = '60000000-0000-7000-8000-000000000002'
const time = '2026-12-12T10:00:00Z'

const definitions = [
  { table: 'qcs', idName: 'qcs_id' },
  { table: 'exports', idName: 'exports_id' },
] as const

type Result = { op_index: number; status: string; detail: string | null }
type Db = Awaited<ReturnType<typeof createTestDb>>['db']

const claimsOf = (userId: string) =>
  `SET request.jwt.claims = '{"role":"app_user","user_id":"${userId}"}';`

const apply = async (db: Db, ops: object[]) =>
  (
    await db.query<Result>(`SELECT * FROM apply_operations($1::jsonb)`, [
      JSON.stringify(ops),
    ])
  ).rows

const setup = async () => {
  const ctx = await createTestDb([
    '12_writePermissionTriggers.sql',
    '14_applyOperations.sql',
  ])
  // an account that is not the writer's
  await ctx.db.exec(`
    INSERT INTO accounts (account_id, user_id, email, type)
      VALUES ('${FOREIGN_ACCOUNT}', '${ctx.ids.designer}', 'designer@example.com', 'free');
  `)
  return ctx
}

describe.each(definitions)(
  'a $table row made through the API',
  ({ table, idName }) => {
    let db: Db
    // one row per test, so that the tests leave each other alone
    const rows = Array.from(
      { length: 7 },
      (_, i) => `71000000-0000-7000-8000-00000000000${i + 1}`,
    )

    const insert = async (row: string, draft: object, userId = WRITER) => {
      await db.exec(claimsOf(userId))
      return (
        await apply(db, [
          {
            table,
            operation: 'insert',
            rowIdName: idName,
            rowId: row,
            draft,
            time,
          },
        ])
      )[0]
    }
    const accountOf = async (row: string) => {
      const res = await db.query<{ account_id: string | null }>(
        `SELECT account_id FROM ${table} WHERE ${idName} = $1`,
        [row],
      )
      return res.rows[0]?.account_id ?? null
    }
    const nameOf = async (row: string) => {
      const res = await db.query<{ name_de: string }>(
        `SELECT name_de FROM ${table} WHERE ${idName} = $1`,
        [row],
      )
      return res.rows[0]?.name_de
    }
    const changeAndDelete = (row: string) =>
      apply(db, [
        {
          table,
          operation: 'update',
          rowIdName: idName,
          rowId: row,
          draft: { name_de: 'Taken over' },
          time,
        },
        { table, operation: 'delete', rowIdName: idName, rowId: row, time },
      ])

    beforeAll(async () => {
      db = (await setup()).db
    })

    afterAll(async () => {
      await db.close()
    })

    it("gets the caller's first account when it names none", async () => {
      expect(
        (await insert(rows[0]!, { name_de: 'No account named' }))?.status,
      ).toBe('applied')
      expect(await accountOf(rows[0]!)).toBe(OWN_ACCOUNT)
    })

    it('is refused in an account the caller does not own — and made by its owner', async () => {
      const draft = { name_de: 'Other account', account_id: FOREIGN_ACCOUNT }
      const refused = await insert(rows[1]!, draft)
      expect(refused?.status).toBe('permission')
      expect(refused?.detail).toContain('account')
      expect(await nameOf(rows[1]!)).toBeUndefined()
      expect((await insert(rows[1]!, draft, DESIGNER))?.status).toBe('applied')
      expect(await accountOf(rows[1]!)).toBe(FOREIGN_ACCOUNT)
    })

    it('is changed and deleted by the owner', async () => {
      await insert(rows[2]!, { name_de: 'Own row 2' })
      const results = await changeAndDelete(rows[2]!)
      expect(results.map((r) => r.status)).toEqual(['applied', 'applied'])
      expect(await nameOf(rows[2]!)).toBeUndefined()
    })

    it("is not another user's to change or delete", async () => {
      await insert(rows[3]!, { name_de: 'Own row 3' })
      for (const userId of [DESIGNER, OUTSIDER]) {
        await db.exec(claimsOf(userId))
        const results = await changeAndDelete(rows[3]!)
        expect(results.map((r) => r.status)).toEqual([
          'permission',
          'permission',
        ])
      }
      expect(await nameOf(rows[3]!)).toBe('Own row 3')
    })

    it('keeps its account', async () => {
      await insert(rows[4]!, { name_de: 'Own row 4' })
      for (const account_id of [null, FOREIGN_ACCOUNT]) {
        const [result] = await apply(db, [
          {
            table,
            operation: 'update',
            rowIdName: idName,
            rowId: rows[4]!,
            draft: { account_id },
            time,
          },
        ])
        expect(result?.status).toBe('permission')
      }
      expect(await accountOf(rows[4]!)).toBe(OWN_ACCOUNT)
    })

    it("is the installation's when the caller has no account — and everybody's then", async () => {
      expect(
        (await insert(rows[5]!, { name_de: 'Installation row' }, OUTSIDER))
          ?.status,
      ).toBe('applied')
      expect(await accountOf(rows[5]!)).toBeNull()
      const results = await changeAndDelete(rows[5]!)
      expect(results.map((r) => r.status)).toEqual(['applied', 'applied'])
    })

    it('goes when its account goes', async () => {
      await insert(rows[6]!, { name_de: 'Own row 6' })
      // the cascade is the account's deleting, not a user's write: the rule
      // stands back for it
      await db.exec(`DELETE FROM accounts WHERE account_id = '${OWN_ACCOUNT}'`)
      expect(await nameOf(rows[6]!)).toBeUndefined()
    })
  },
)

describe("the installation's root quality controls and exports", () => {
  it('are seeded without an account, past the write-permission triggers', async () => {
    // the seed files are applied after the triggers, with no signed-in user
    const { db } = await createTestDb([
      '12_writePermissionTriggers.sql',
      '14_applyOperations.sql',
      '09_seedQcs.sql',
      '13_seedExports.sql',
    ])
    try {
      for (const table of ['qcs', 'exports']) {
        const { rows } = await db.query<{ n: number; owned: number }>(
          `SELECT count(*)::int AS n, count(account_id)::int AS owned FROM ${table}`,
        )
        expect(rows[0]?.n).toBeGreaterThan(0)
        expect(rows[0]?.owned).toBe(0)
      }
    } finally {
      await db.close()
    }
  })

  it('are repaired by 37 without a session, as on an existing server', async () => {
    // on a fresh database the repair matches nothing and no trigger fires:
    // rows as an existing server has them, with the queries the old seeds
    // wrote, are what it changes
    const { db } = await createTestDb(['12_writePermissionTriggers.sql'])
    const repair = readFileSync(
      new URL(
        '../backend/db/init/37_fixSeededUserQueries.sql',
        import.meta.url,
      ),
      'utf8',
    )
    try {
      await db.exec(`
        SET electric.syncing TO 'true';
        INSERT INTO exports (exports_id, name_de, sql) VALUES
          ('74000000-0000-7000-8000-000000000001', 'Old export',
           'SELECT (SELECT count(*) FROM subproject_users su WHERE su.subproject_id = s.subproject_id) AS users');
        INSERT INTO qcs (qcs_id, name_de, sql) VALUES
          ('74000000-0000-7000-8000-000000000002', 'Projekt-Benutzer ohne Benutzer',
           'SELECT pu.email FROM project_users pu
              AND pu.user_id IS NULL');
        SET electric.syncing TO DEFAULT;
      `)
      // applied by hand as the database owner: no signed-in user
      await db.exec(repair)
      const { rows } = await db.query<{ name_de: string; sql: string }>(
        `SELECT name_de, sql FROM exports WHERE exports_id = '74000000-0000-7000-8000-000000000001'
         UNION ALL
         SELECT name_de, sql FROM qcs WHERE qcs_id = '74000000-0000-7000-8000-000000000002'`,
      )
      expect(rows[0]?.sql).toBe(
        'SELECT (SELECT count(*) FROM subproject_roles sr WHERE sr.subproject_id = s.subproject_id) AS users',
      )
      expect(rows[1]).toMatchObject({
        name_de: 'Projekt-Benutzer ohne Anmeldung',
      })
      expect(rows[1]?.sql).toContain('pu.auth_user_id IS NULL')
    } finally {
      await db.close()
    }
  })
})

describe('the browser side of the rule', () => {
  let ctx: Awaited<ReturnType<typeof createTestDb>>
  const installationQc = '71000000-0000-7000-8000-000000000001'
  const ownQc = '71000000-0000-7000-8000-000000000002'
  const foreignQc = '71000000-0000-7000-8000-000000000003'

  beforeAll(async () => {
    ctx = await createTestDb()
    store.set(pgliteDbAtom, ctx.db)
  })

  afterAll(async () => {
    await ctx.db.close()
  })

  beforeEach(() => {
    store.set(operationsQueueAtom, [])
  })

  it("a new root quality control or export carries the user's first account, on the row and in the queued insert", async () => {
    store.set(userIdAtom, ctx.ids.writer)
    const qcsId = await createQc()
    const exportsId = await createExport()

    for (const [table, idName, id] of [
      ['qcs', 'qcs_id', qcsId],
      ['exports', 'exports_id', exportsId],
    ] as const) {
      const res = await ctx.db.query<{ account_id: string }>(
        `SELECT account_id FROM ${table} WHERE ${idName} = $1`,
        [id],
      )
      expect(res.rows[0]?.account_id).toBe(ctx.ids.account)
    }
    // the queue is prepended to: the export was queued last
    expect(
      store
        .get(operationsQueueAtom)
        .filter((op) => op.table === 'qcs' || op.table === 'exports')
        .map((op) => [op.table, op.draft]),
    ).toEqual([
      ['exports', { exports_id: exportsId, account_id: ctx.ids.account }],
      ['qcs', { qcs_id: qcsId, account_id: ctx.ids.account }],
    ])
  })

  it('a new row of a user without an account stays without one', async () => {
    store.set(userIdAtom, ctx.ids.outsider)
    const qcsId = await createQc()
    const res = await ctx.db.query<{ account_id: string | null }>(
      `SELECT account_id FROM qcs WHERE qcs_id = $1`,
      [qcsId],
    )
    expect(res.rows[0]?.account_id).toBeNull()
  })

  it('the write check says what the server says', async () => {
    await ctx.db.exec(`
      INSERT INTO accounts (account_id, user_id, email, type)
        VALUES ('${FOREIGN_ACCOUNT}', '${ctx.ids.designer}', 'designer@example.com', 'free');
      INSERT INTO qcs (qcs_id, name_de, account_id) VALUES
        ('${installationQc}', 'Installation QC', NULL),
        ('${ownQc}', 'Owned QC', '${OWN_ACCOUNT}'),
        ('${foreignQc}', 'Foreign QC', '${FOREIGN_ACCOUNT}');
    `)
    const allowed = (userId: string, row: Record<string, unknown>) =>
      checkWritePermission(ctx.db, userId, 'qcs', row, 'update').then(
        (res) => res.allowed,
      )

    // the account is read when the row does not carry it (an edit's columns)
    expect(await allowed(ctx.ids.writer, { qcs_id: ownQc })).toBe(true)
    expect(await allowed(ctx.ids.designer, { qcs_id: ownQc })).toBe(false)
    expect(await allowed(ctx.ids.designer, { qcs_id: foreignQc })).toBe(true)
    expect(await allowed(ctx.ids.writer, { qcs_id: foreignQc })).toBe(false)
    // a delete hands the whole row
    expect(
      await allowed(ctx.ids.outsider, {
        qcs_id: ownQc,
        account_id: OWN_ACCOUNT,
      }),
    ).toBe(false)
    // the installation's is everybody's
    expect(await allowed(ctx.ids.outsider, { qcs_id: installationQc })).toBe(
      true,
    )
    // a row that names neither its account nor its id is left to the backend
    expect(await allowed(ctx.ids.outsider, { name_de: 'Owned QC' })).toBe(true)
  })
})
