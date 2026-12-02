import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { checkWritePermission } from '../src/modules/checkWritePermission.ts'
import { createTestDb } from './helpers/createTestDb.ts'

/**
 * A project's directory holds two kinds of entries, and they open up
 * differently. An invite nobody has claimed goes to whoever signs in with its
 * address. An entry a user has claimed is theirs alone, whatever address it
 * carries.
 *
 * The second rule closes a gap: a claimed entry that still carried an old
 * address opened up to whoever was issued that address later — with it, the
 * claiming user's roles. One rule everywhere: in user_project_user_ids (the
 * write enforcement and the row policies read it), in the browser's own
 * check (checkWritePermission) and in the shapes (shapeDefinitions.mjs).
 */

const NEWCOMER = '00000000-0000-7000-8000-000000000010'
const INVITEE = '00000000-0000-7000-8000-000000000011'
const TIME = '2026-12-02T10:00:00Z'

const claimsOf = (userId: string) =>
  `SET request.jwt.claims = '{"role":"app_user","user_id":"${userId}"}';`

type TestDb = Awaited<ReturnType<typeof createTestDb>>

const directoryOf = async (db: TestDb['db'], userId: string) =>
  (
    await db.query<{ project_user_id: string }>(
      `SELECT project_user_id FROM user_project_user_ids($1)`,
      [userId],
    )
  ).rows.map((row) => row.project_user_id)

const scopeOf = async (db: TestDb['db'], userId: string) => {
  await db.exec(claimsOf(userId))
  const res = await db.query<{
    scope: { project_ids: string[]; subproject_ids: string[] }
  }>(`SELECT sync_scope() AS scope`)
  return res.rows[0]!.scope
}

describe('a directory entry', () => {
  let ctx: TestDb

  afterEach(async () => {
    await ctx?.db.close()
  })

  describe('a user has claimed', () => {
    let entryId: string

    beforeEach(async () => {
      ctx = await createTestDb([
        '12_writePermissionTriggers.sql',
        '14_applyOperations.sql',
        '17_syncScope.sql',
      ])
      const { db, ids } = ctx
      // the writer claims their entry. It still carries the address they
      // were invited under, which is not the one they sign in with any more;
      // the address has a new owner since
      await db.exec(`
        SET electric.syncing TO 'true';
        UPDATE project_users SET auth_user_id = '${ids.writer}'
        WHERE project_id = '${ids.project}' AND email = 'writer@example.com';
        UPDATE project_users SET email = 'former@example.com'
        WHERE project_id = '${ids.project}' AND auth_user_id = '${ids.writer}';
        INSERT INTO users (user_id, email) VALUES ('${NEWCOMER}', 'former@example.com');
        SET electric.syncing TO DEFAULT;
      `)
      entryId = (
        await db.query<{ project_user_id: string }>(
          `SELECT project_user_id FROM project_users WHERE project_id = $1 AND auth_user_id = $2`,
          [ids.project, ids.writer],
        )
      ).rows[0]!.project_user_id
    })

    it('is not opened by its address to the later owner of the address', async () => {
      expect(await directoryOf(ctx.db, NEWCOMER)).toEqual([])
    })

    it('gives the later owner neither scope nor a role in the browser', async () => {
      const { db, ids } = ctx
      expect((await scopeOf(db, NEWCOMER)).project_ids).toEqual([])
      const res = await checkWritePermission(db, NEWCOMER, 'lists', {
        project_id: ids.project,
      })
      expect(res.allowed).toBe(false)
      expect(res.userRole).toBeUndefined()
    })

    it('is closed to the later owner in the write enforcement as well', async () => {
      const { db, ids } = ctx
      await db.exec(claimsOf(NEWCOMER))
      const results = (
        await db.query<{ status: string; detail: string | null }>(
          `SELECT status, detail FROM apply_operations($1::jsonb)`,
          [
            JSON.stringify([
              {
                table: 'subprojects',
                operation: 'update',
                rowIdName: 'subproject_id',
                rowId: ids.subproject,
                draft: { name: 'Renamed by the newcomer' },
                time: TIME,
              },
            ]),
          ],
        )
      ).rows
      expect(results[0]?.status).toBe('permission')
      const name = await db.query<{ name: string }>(
        `SELECT name FROM subprojects WHERE subproject_id = $1`,
        [ids.subproject],
      )
      expect(name.rows[0]?.name).toBe('Test Subproject')
    })

    it('stays with the user who claimed it', async () => {
      const { db, ids } = ctx
      expect(await directoryOf(db, ids.writer)).toEqual([entryId])
      expect((await scopeOf(db, ids.writer)).project_ids).toEqual([ids.project])
      const res = await checkWritePermission(db, ids.writer, 'lists', {
        project_id: ids.project,
      })
      expect(res.allowed).toBe(true)
      expect(res.userRole).toBe('write-all')
    })
  })

  describe('nobody has claimed', () => {
    let entryId: string

    beforeEach(async () => {
      ctx = await createTestDb([
        '12_writePermissionTriggers.sql',
        '14_applyOperations.sql',
        '17_syncScope.sql',
      ])
      const { db, ids } = ctx
      // an invitation by address, with a role waiting on it
      await db.exec(`
        SET electric.syncing TO 'true';
        INSERT INTO project_users (project_id, email)
        VALUES ('${ids.project}', 'invitee@example.com');
        INSERT INTO project_roles (project_id, project_user_id, role)
        SELECT '${ids.project}', project_user_id, 'read-all'
        FROM project_users
        WHERE project_id = '${ids.project}' AND email = 'invitee@example.com';
        INSERT INTO users (user_id, email) VALUES ('${INVITEE}', 'invitee@example.com');
        SET electric.syncing TO DEFAULT;
      `)
      entryId = (
        await db.query<{ project_user_id: string }>(
          `SELECT project_user_id FROM project_users WHERE project_id = $1 AND email = 'invitee@example.com'`,
          [ids.project],
        )
      ).rows[0]!.project_user_id
    })

    it('goes to whoever signs in with its address', async () => {
      const { db, ids } = ctx
      expect(await directoryOf(db, INVITEE)).toEqual([entryId])
      expect((await scopeOf(db, INVITEE)).project_ids).toEqual([ids.project])
      const res = await checkWritePermission(db, INVITEE, 'lists', {
        project_id: ids.project,
      })
      expect(res.userRole).toBe('read-all')
    })
  })
})
