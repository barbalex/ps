import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  asAppUser,
  asSuperuser,
  createRolePoliciesDb,
} from './helpers/rolePoliciesFixture.ts'
import { readValidationBase } from '../src/modules/validationBase.ts'
import {
  validationKeys,
  type ValidationTable,
} from '../src/modules/validationAccess.ts'
import { restoreDiffFields } from '../src/components/shared/HistoryCompare/restoreDiffFields.ts'
import { excludedRestoreFields as actionExcludedRestoreFields } from '../src/formsAndLists/action/historyCompareConfig.ts'
import { excludedRestoreFields as actionReportExcludedRestoreFields } from '../src/formsAndLists/actionReport/historyCompareConfig.ts'
import { excludedRestoreFields as checkExcludedRestoreFields } from '../src/formsAndLists/check/historyCompareConfig.ts'
import { excludedRestoreFields as checkReportExcludedRestoreFields } from '../src/formsAndLists/checkReport/historyCompareConfig.ts'
import { excludedRestoreFields as goalExcludedRestoreFields } from '../src/formsAndLists/goal/historyCompareConfig.ts'
import { excludedRestoreFields as goalReportExcludedRestoreFields } from '../src/formsAndLists/goalReport/historyCompareConfig.ts'
import { excludedRestoreFields as observationExcludedRestoreFields } from '../src/formsAndLists/observation/historyCompareConfig.ts'
import { excludedRestoreFields as placeExcludedRestoreFields } from '../src/formsAndLists/place/historyCompareConfig.ts'
import { excludedRestoreFields as subprojectReportExcludedRestoreFields } from '../src/formsAndLists/subprojectReport/historyCompareConfig.ts'

const sql = (file: string) =>
  readFileSync(new URL(`../backend/db/init/${file}`, import.meta.url), 'utf8')

describe('validation conversations', () => {
  it('does not restore an older discussion over the current thread', async () => {
    const configs = [
      ['places', placeExcludedRestoreFields],
      ['checks', checkExcludedRestoreFields],
      ['actions', actionExcludedRestoreFields],
      ['check_reports', checkReportExcludedRestoreFields],
      ['action_reports', actionReportExcludedRestoreFields],
      ['observations', observationExcludedRestoreFields],
      ['goals', goalExcludedRestoreFields],
      ['goal_reports', goalReportExcludedRestoreFields],
      ['subproject_reports', subprojectReportExcludedRestoreFields],
    ] as const
    const updates: string[] = []

    for (const [table, excludedRestoreFields] of configs) {
      const restored = await restoreDiffFields({
        db: {
          query: async (query: string) => {
            updates.push(query)
          },
        },
        table,
        rowIdField: 'row_id',
        rowId: 'row-id',
        diffFields: ['validation_discussion'],
        selectedHistory: {
          validation_discussion: [{ body: 'old discussion' }],
        },
        excludedRestoreFields,
      })

      expect(restored).toEqual([])
    }

    expect(updates).toHaveLength(0)
  })

  it('appends replies atomically, resubmits once, and rejects stale discussions', async () => {
    const { db, ids } = await createRolePoliciesDb()
    await asSuperuser(db)
    await db.exec(sql('14_applyOperations.sql'))
    await db.exec(sql('36_validationConversation.sql'))
    await asAppUser(db, ids.designer)
    await db.query(
      `UPDATE place_levels SET validate_checks=true WHERE project_id=$1`,
      [ids.project],
    )
    await db.query(
      `UPDATE project_users SET is_validator=true WHERE project_id=$1 AND email='reader@example.com'`,
      [ids.project],
    )
    const id = randomUUID()
    await db.query(`INSERT INTO checks (check_id,place_id) VALUES ($1,$2)`, [
      id,
      ids.place,
    ])
    const decision = async () =>
      (
        await db.query<{ decision: Record<string, unknown> }>(
          `SELECT jsonb_build_object('validation_state',validation_state,'validation_comment',validation_comment,
       'validation_by',validation_by,'validation_at',validation_at) AS decision FROM checks WHERE check_id=$1`,
          [id],
        )
      ).rows[0].decision
    // the base is read by a query of the browser's own database, which the
    // API role never sends the server — so here as the owner, under
    // whichever role the reply is sent
    const readBase = async (table: string, row: string) => {
      const state = (
        await db.query<{ role: string; claims: string }>(
          `SELECT current_user::text AS role, session_user::text AS session,
             current_setting('request.jwt.claims', true) AS claims`,
        )
      ).rows[0]
      await asSuperuser(db)
      try {
        return await readValidationBase(db, table, row)
      } finally {
        await db.exec('RESET ROLE')
        await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
          state.claims,
        ])
        if (state.role !== state.session)
          await db.exec(`SET ROLE ${state.role}`)
      }
    }
    const reply = async (body: string, resubmit = false) => ({
      table: 'checks',
      rowIdName: 'check_id',
      rowId: id,
      operation: 'validationReply',
      draft: {
        validation_message_id: randomUUID(),
        body,
        resubmit,
        decision: await decision(),
      },
      validationBase: await readBase('checks', id),
    })
    const apply = async (op: unknown) =>
      (
        await db.query<{ status: string; detail: string }>(
          `SELECT status,detail FROM apply_operations($1)`,
          [JSON.stringify([op])],
        )
      ).rows[0]
    const messages = async () =>
      (
        await db.query<{ validation_discussion: { body: string }[] }>(
          `SELECT validation_discussion FROM checks WHERE check_id=$1`,
          [id],
        )
      ).rows[0].validation_discussion

    await asAppUser(db, ids.reader)
    await db.query(
      `UPDATE checks SET validation_state='returned',validation_comment='Please explain the count' WHERE check_id=$1`,
      [id],
    )
    expect((await messages()).map((message) => message.body)).toEqual([
      'Please explain the count',
    ])

    await asAppUser(db, ids.writer)
    const first = await reply('It includes seedlings')
    const second = await reply('I checked the photograph')
    expect(await apply(first)).toMatchObject({ status: 'applied' })
    expect(await apply(second)).toMatchObject({ status: 'applied' })
    expect((await decision()).validation_state).toBe('returned')
    const resubmit = await reply('The count is correct', true)
    expect(await apply(resubmit)).toMatchObject({ status: 'applied' })
    expect((await decision()).validation_state).toBe('to_validate')

    await asAppUser(db, ids.reader)
    await db.query(
      `UPDATE checks SET validation_state='validated',validation_comment=NULL WHERE check_id=$1`,
      [id],
    )
    await asAppUser(db, ids.writer)
    expect(await apply(resubmit)).toMatchObject({ status: 'applied' })
    expect((await decision()).validation_state).toBe('validated')
    expect((await messages()).map((message) => message.body)).toEqual([
      'Please explain the count',
      'It includes seedlings',
      'I checked the photograph',
      'The count is correct',
    ])
    await expect(
      db.query(
        `UPDATE checks SET validation_discussion='[]' WHERE check_id=$1`,
        [id],
      ),
    ).rejects.toThrow(/append/i)

    await asAppUser(db, ids.reader)
    await db.query(
      `UPDATE checks SET validation_state='returned',validation_comment='Another question' WHERE check_id=$1`,
      [id],
    )
    await asAppUser(db, ids.writer)
    const stale = await reply('An old answer', true)
    await asAppUser(db, ids.reader)
    expect(
      await apply(await reply('A newer question from the reviewer')),
    ).toMatchObject({ status: 'applied' })
    await asAppUser(db, ids.writer)
    expect(await apply(stale)).toMatchObject({ status: 'stale' })
    expect((await messages()).map((message) => message.body)).not.toContain(
      'An old answer',
    )
    expect((await decision()).validation_state).toBe('returned')
    await db.close()
  })

  it('uses each parent record’s read and validation scope', async () => {
    const { db, ids, rowId } = await createRolePoliciesDb()
    await asSuperuser(db)
    await db.exec(sql('14_applyOperations.sql'))
    await db.exec(sql('36_validationConversation.sql'))
    await asAppUser(db, ids.designer)
    await db.query(
      `UPDATE place_levels SET validate_places=true,validate_checks=true,validate_actions=true,
      validate_check_reports=true,validate_action_reports=true WHERE project_id=$1`,
      [ids.project],
    )
    await db.query(
      `UPDATE projects SET validate_observations=true,validate_goals=true,validate_goal_reports=true,
      validate_subproject_reports=true WHERE project_id=$1`,
      [ids.project],
    )
    const refs = (Object.keys(validationKeys) as ValidationTable[]).map(
      (table) => ({
        table,
        id:
          table === 'places' ?
            ids.place
          : rowId(
              table,
              'own',
              ['goals', 'goal_reports', 'subproject_reports'].includes(table) ?
                'subproject'
              : 'place',
            ),
      }),
    )
    const makeReply = (table: ValidationTable, id: string) => ({
      table,
      rowId: id,
      operation: 'validationReply',
      draft: {
        validation_message_id: randomUUID(),
        body: 'Reply',
        resubmit: false,
      },
    })
    const apply = async (op: unknown) =>
      (
        await db.query<{ status: string }>(
          'SELECT status FROM apply_operations($1)',
          [JSON.stringify([op])],
        )
      ).rows[0].status

    for (const ref of refs) {
      await asAppUser(db, ids.reader)
      expect(await apply(makeReply(ref.table, ref.id))).toBe('permission')
      await asAppUser(db, ids.designer)
      expect(await apply(makeReply(ref.table, ref.id))).toBe('applied')
      const { rows } = await db.query<{ count: number }>(
        `SELECT jsonb_array_length(validation_discussion) AS count FROM ${ref.table}
         WHERE ${validationKeys[ref.table]}=$1`,
        [ref.id],
      )
      expect(rows[0].count).toBe(1)
    }
    await db.close()
  })

  it('migrates existing messages and historical comments once, then drops the prototype table', async () => {
    const { db, rowId } = await createRolePoliciesDb()
    await asSuperuser(db)
    const id = rowId('checks', 'own', 'place')
    await db.exec(`SET electric.syncing = true`)
    await db.query(
      `UPDATE checks_history SET validation_comment='Original question',
      validation_by='reviewer@example.com',validation_at='2026-01-01' WHERE check_id=$1`,
      [id],
    )
    await db.query(
      `UPDATE checks SET validation_comment='Later question',validation_state='returned',
      validation_by='reviewer@example.com',validation_at='2026-01-02' WHERE check_id=$1`,
      [id],
    )
    await db.exec(`SET electric.syncing = false`)
    await db.exec(`CREATE TABLE validation_messages (
      validation_message_id uuid PRIMARY KEY,
      table_name text,
      row_id uuid,
      body text,
      kind text,
      author text,
      created_at timestamptz
    )`)
    await db.query(
      `INSERT INTO validation_messages VALUES
       ($1,'checks',$2,'Existing reply','reply','writer@example.com','2026-01-03')`,
      [randomUUID(), id],
    )
    await db.exec(sql('36_validationConversation.sql'))
    await db.exec(sql('36_validationConversation.sql'))
    const { rows } = await db.query<{
      validation_discussion: { body: string }[]
    }>(
      `SELECT validation_discussion FROM checks WHERE check_id=$1`,
      [id],
    )
    expect(rows[0].validation_discussion.map((message) => message.body)).toEqual(
      ['Original question', 'Later question', 'Existing reply'],
    )
    expect(
      (await db.query(`SELECT to_regclass('public.validation_messages') AS table`))
        .rows[0].table,
    ).toBeNull()
    await db.close()
  })
})
