import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createTestDb } from './helpers/createTestDb.ts'

/**
 * users.email is the login identity. A request of the app never writes it:
 * the auth server changes it in two verified steps
 * (tests/authEmailChange.test.ts), on a connection of its own. When it does,
 * the project directory follows.
 */

const WRITER = '00000000-0000-7000-8000-000000000002'
const DESIGNER = '00000000-0000-7000-8000-000000000003'
const PROJECT = '10000000-0000-7000-8000-000000000001'
const TIME = '2026-12-02T10:00:00Z'

// the identity PostgREST gives a request of the app
const claimsOf = (userId: string | null) =>
  userId ?
    `SET request.jwt.claims = '{"role":"app_user","user_id":"${userId}"}';`
  : `SET request.jwt.claims TO DEFAULT;`

type TestDb = Awaited<ReturnType<typeof createTestDb>>
type Result = { op_index: number; status: string; detail: string | null }

const apply = async (db: TestDb['db'], ops: object[]) =>
  (
    await db.query<Result>(`SELECT * FROM apply_operations($1::jsonb)`, [
      JSON.stringify(ops),
    ])
  ).rows

const emailOf = async (db: TestDb['db'], userId: string) =>
  (
    await db.query<{ email: string | null }>(
      `SELECT email FROM users WHERE user_id = $1`,
      [userId],
    )
  ).rows[0]?.email

// a project's directory entries with the address and the role label they carry
const directoryOf = async (db: TestDb['db'], projectId: string) =>
  (
    await db.query<{
      email: string
      claimed_by: string | null
      label: string | null
    }>(
      `SELECT pu.email, pu.auth_user_id::text AS claimed_by, pr.label
       FROM project_users pu
       LEFT JOIN project_roles pr ON pr.project_user_id = pu.project_user_id
       WHERE pu.project_id = $1
       ORDER BY pu.email`,
      [projectId],
    )
  ).rows

describe("a user's e-mail address", () => {
  let ctx: TestDb

  afterEach(async () => {
    await ctx?.db.close()
  })

  describe('written through the app', () => {
    beforeEach(async () => {
      ctx = await createTestDb([
        '12_writePermissionTriggers.sql',
        '14_applyOperations.sql',
      ])
    })

    it('is refused: the auth server changes it, in two verified steps', async () => {
      await ctx.db.exec(claimsOf(WRITER))
      const results = await apply(ctx.db, [
        {
          table: 'users',
          operation: 'update',
          rowIdName: 'user_id',
          rowId: WRITER,
          draft: { email: 'unverified@example.com' },
          time: TIME,
        },
      ])
      expect(results[0]?.status).toBe('permission')
      expect(results[0]?.detail).toContain('auth server')
      expect(await emailOf(ctx.db, WRITER)).toBe('writer@example.com')
    })

    it('leaves the other columns of the row writable', async () => {
      await ctx.db.exec(claimsOf(WRITER))
      const results = await apply(ctx.db, [
        {
          table: 'users',
          operation: 'update',
          rowIdName: 'user_id',
          rowId: WRITER,
          draft: { name: 'Renamed' },
          time: TIME,
        },
      ])
      expect(results[0]?.status).toBe('applied')
      const name = await ctx.db.query<{ name: string | null }>(
        `SELECT name FROM users WHERE user_id = $1`,
        [WRITER],
      )
      expect(name.rows[0]?.name).toBe('Renamed')
    })

    it('is changed by a connection without a session, as the auth server connects', async () => {
      // the auth server writes the row itself, with both codes entered
      await ctx.db.exec(claimsOf(null))
      await ctx.db.query(
        `UPDATE users SET email = 'verified@example.com' WHERE user_id = $1`,
        [WRITER],
      )
      expect(await emailOf(ctx.db, WRITER)).toBe('verified@example.com')
    })
  })

  describe('changed on the auth server', () => {
    const changeEmailOf = async (userId: string, email: string) => {
      await ctx.db.query(`UPDATE users SET email = $1 WHERE user_id = $2`, [
        email,
        userId,
      ])
    }
    const claim = async (email: string, userId: string) => {
      await ctx.db.query(
        `UPDATE project_users SET auth_user_id = $1
         WHERE project_id = $2 AND email = $3`,
        [userId, PROJECT, email],
      )
    }

    beforeEach(async () => {
      ctx = await createTestDb()
    })

    it('moves the project entries the user claimed with it, labels included', async () => {
      await claim('writer@example.com', WRITER)

      await changeEmailOf(WRITER, 'writer@new.example.com')

      const directory = await directoryOf(ctx.db, PROJECT)
      const writer = directory.find((row) => row.claimed_by === WRITER)
      expect(writer?.email).toBe('writer@new.example.com')
      expect(writer?.label).toContain('writer@new.example.com')
      // the others' entries are theirs
      expect(
        directory
          .filter((row) => row.claimed_by !== WRITER)
          .map((row) => row.email),
      ).toEqual([
        'designer@example.com',
        'outsider@example.com',
        'reader@example.com',
        'stranger@example.com',
      ])
    })

    it('leaves an entry of the same project that already carries the new address', async () => {
      // the designer claimed their entry; someone was invited under the
      // address the designer is about to take (an account of its own the
      // address has not: the auth server would refuse it then)
      await claim('designer@example.com', DESIGNER)
      await ctx.db.query(
        `INSERT INTO project_users (project_id, email) VALUES ($1, 'new@example.com')`,
        [PROJECT],
      )

      await changeEmailOf(DESIGNER, 'new@example.com')

      const directory = await directoryOf(ctx.db, PROJECT)
      const designer = directory.find((row) => row.claimed_by === DESIGNER)
      // (project_id, email) is unique: the invite keeps its address, and so
      // does the designer's entry
      expect(designer?.email).toBe('designer@example.com')
      const invites = directory.filter((row) => row.email === 'new@example.com')
      expect(invites).toHaveLength(1)
      expect(invites[0]?.claimed_by).toBeNull()
    })

    it('is not moved into an entry while a seed runs', async () => {
      await claim('writer@example.com', WRITER)
      await ctx.db.exec(`SET electric.syncing TO 'true'`)
      await changeEmailOf(WRITER, 'writer@seed.example.com')
      await ctx.db.exec(`SET electric.syncing TO DEFAULT`)

      const directory = await directoryOf(ctx.db, PROJECT)
      expect(directory.find((row) => row.claimed_by === WRITER)?.email).toBe(
        'writer@example.com',
      )
    })

    it('takes the billing contact along while it is the old address', async () => {
      // the fixture's account of the writer carries the login address, as the
      // seed writes it; a second one carries a contact of its own
      await ctx.db.query(
        `INSERT INTO accounts (account_id, user_id, email, type)
         VALUES ('60000000-0000-7000-8000-000000000009', $1, 'billing@example.com', 'free')`,
        [WRITER],
      )

      await changeEmailOf(WRITER, 'writer@new.example.com')

      const contacts = await ctx.db.query<{ email: string; label: string }>(
        `SELECT email, label FROM accounts WHERE user_id = $1 ORDER BY account_id`,
        [WRITER],
      )
      expect(contacts.rows.map((row) => row.email)).toEqual([
        'writer@new.example.com',
        'billing@example.com',
      ])
      expect(contacts.rows[0]?.label).toBe('writer@new.example.com (free)')
    })
  })
})
