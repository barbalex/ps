import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import {
  asAppUser,
  asSuperuser,
  getPolicyFixture,
} from './helpers/rolePoliciesFixture.ts'
import { createTestDb } from './helpers/createTestDb.ts'
import {
  applyValidationBatch,
  validationEnrollmentSql,
  type ValidationCandidate,
} from '../src/modules/validationBatch.ts'
import type { QueuedOperation } from '../src/store.ts'
import { filterStringFromFilter } from '../backend/auth/rowFilterSql.mjs'
import { checkWritePermission } from '../src/modules/checkWritePermission.ts'
import {
  configureValidationSql,
  validatePlaceSql,
  validateObservationSql,
  offerValidationSetupSql,
  validationKeys,
  validateSubprojectSql,
} from '../src/modules/validationAccess.ts'
import {
  validationQueueSql,
  validationRecordUrl,
  nextValidationRecord,
  validationQueueFilter,
  type ValidationQueueRow,
} from '../src/modules/validationQueue.ts'
import { validationScopeNavSql } from '../src/modules/validationScopes.ts'
import {
  readValidationBase,
  restoreServerValidation,
} from '../src/modules/validationBase.ts'

const setUser = async (
  db: Awaited<ReturnType<typeof createTestDb>>['db'],
  userId: string,
) => {
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify({ role: 'app_user', user_id: userId }),
  ])
}

describe('row validation', () => {
  it('preserves microseconds in validation bases', async () => {
    const { db, rowId } = await getPolicyFixture()
    const checkId = rowId('checks', 'own', 'place')
    await asSuperuser(db)
    await db.exec('SET electric.syncing = true')
    await db.query(
      `UPDATE checks SET updated_at='2026-03-04 05:06:07.123456+00'
       WHERE check_id=$1`,
      [checkId],
    )
    await db.exec('SET electric.syncing = false')

    const base = await readValidationBase(db, 'checks', checkId)

    expect(base[checkId]).toContain('.123456')
  })

  it('validates goals and subproject reports independently, without giving reviewers content access', async () => {
    const { db, ids, own, other, rowId } = await getPolicyFixture()
    await asSuperuser(db)
    await db.exec(
      readFileSync(
        new URL('../backend/db/init/14_applyOperations.sql', import.meta.url),
        'utf8',
      ),
    )
    const goal = randomUUID()
    const report = randomUUID()
    const subreport = randomUUID()
    await asAppUser(db, ids.writer)
    await db.query(
      'INSERT INTO goals (goal_id, subproject_id, name) VALUES ($1,$2,$3)',
      [goal, own.subproject, 'Review goal'],
    )
    await db.query(
      'INSERT INTO goal_reports (goal_report_id, goal_id, label) VALUES ($1,$2,$3)',
      [report, goal, 'Review report'],
    )
    await db.query(
      'INSERT INTO subproject_reports (subproject_report_id, subproject_id) VALUES ($1,$2)',
      [subreport, own.subproject],
    )
    const refs = [
      { table_name: 'goals', row_id: goal },
      { table_name: 'goal_reports', row_id: report },
      { table_name: 'subproject_reports', row_id: subreport },
    ] as const
    const decide = async (
      user: string,
      ref: (typeof refs)[number],
      draft: Record<string, unknown>,
      base?: Record<string, string>,
    ) => {
      await asAppUser(db, user)
      return (
        await db.query<{ status: string }>(
          'SELECT status FROM apply_operations($1)',
          [
            JSON.stringify([
              {
                table: ref.table_name,
                rowIdName: validationKeys[ref.table_name],
                rowId: ref.row_id,
                operation: 'update',
                draft,
                ...(base ? { validationBase: base } : {}),
              },
            ]),
          ],
        )
      ).rows[0].status
    }
    const state = async (ref: (typeof refs)[number]) => {
      await asSuperuser(db)
      return (
        await db.query<{ validation_state: string | null }>(
          `SELECT validation_state FROM ${ref.table_name} WHERE ${validationKeys[ref.table_name]} = $1`,
          [ref.row_id],
        )
      ).rows[0].validation_state
    }
    for (const ref of refs) expect(await state(ref)).toBeNull()
    await asAppUser(db, ids.writer)
    await expect(
      db.query('UPDATE projects SET validate_goals=true WHERE project_id=$1', [
        own.project,
      ]),
    ).rejects.toMatchObject({ code: '42501' })
    await asAppUser(db, ids.designer)
    await db.query(
      "UPDATE project_users SET is_validator=true WHERE project_id=$1 AND email='reader@example.com'",
      [own.project],
    )
    await asAppUser(db, ids.reader)
    await db.query(
      'UPDATE projects SET validate_goals=true, validate_goal_reports=true, validate_subproject_reports=true WHERE project_id=$1',
      [own.project],
    )
    for (const ref of refs) {
      expect(await state(ref)).toBeNull()
      const candidates = await db.query<ValidationCandidate>(
        validationEnrollmentSql,
        [own.project, ids.reader, ref.table_name, null],
      )
      expect(candidates.rows.map((r) => r.row_id)).toContain(ref.row_id)
      const row = (
        await db.query(
          `SELECT * FROM ${ref.table_name} WHERE ${validationKeys[ref.table_name]}=$1`,
          [ref.row_id],
        )
      ).rows[0]
      expect(
        (
          await checkWritePermission(
            db,
            ids.reader,
            ref.table_name,
            row,
            'update',
            { validation_state: 'validated' },
          )
        ).allowed,
      ).toBe(true)
      expect(
        await decide(ids.writer, ref, { validation_state: 'validated' }),
      ).toBe('permission')
      expect(
        await decide(ids.reader, ref, {
          validation_state: 'validated',
          data: { changed: true },
        }),
      ).toBe('permission')
      expect(
        await decide(ids.reader, ref, {
          validation_state: 'returned',
          validation_comment: '',
        }),
      ).not.toBe('applied')
      expect(
        await decide(ids.reader, ref, {
          validation_state: 'returned',
          validation_comment: 'Explain this',
        }),
      ).toBe('applied')
      expect(await state(ref)).toBe('returned')
      await asAppUser(db, ids.reader)
      await expect(
        db.query(
          `DELETE FROM ${ref.table_name} WHERE ${validationKeys[ref.table_name]}=$1`,
          [ref.row_id],
        ),
      ).rejects.toMatchObject({ code: '42501' })
      expect(
        await decide(ids.writer, ref, { validation_state: 'to_validate' }),
      ).toBe('applied')
      await asSuperuser(db)
      const base = await readValidationBase(db, ref.table_name, ref.row_id)
      expect(
        await decide(
          ids.reader,
          ref,
          { validation_state: 'validated', validation_comment: null },
          base,
        ),
      ).toBe('applied')
      await asAppUser(db, ids.writer)
      await db.query(
        `UPDATE ${ref.table_name} SET data='{"edited":true}' WHERE ${validationKeys[ref.table_name]}=$1`,
        [ref.row_id],
      )
      expect(await state(ref)).toBe('to_validate')
      expect(
        await decide(ids.reader, ref, { validation_state: 'validated' }, base),
      ).toBe('stale')
    }
    // The report's stored label is content, unlike the two generated labels.
    expect(
      await decide(ids.reader, refs[1], {
        validation_state: 'validated',
        label: 'changed',
      }),
    ).toBe('permission')
    expect(
      await decide(ids.reader, refs[1], { validation_state: 'validated' }),
    ).toBe('applied')
    await asAppUser(db, ids.writer)
    await db.query(
      "UPDATE goal_reports SET label='New label' WHERE goal_report_id=$1",
      [report],
    )
    expect(await state(refs[1])).toBe('to_validate')
    expect(
      await decide(ids.reader, refs[0], { validation_state: 'validated' }),
    ).toBe('applied')
    await asAppUser(db, ids.writer)
    await db.query(
      'UPDATE goal_reports SET year=2027 WHERE goal_report_id=$1',
      [report],
    )
    expect(await state(refs[0])).toBe('validated')
    const fresh = randomUUID()
    await asAppUser(db, ids.writer)
    await db.query('INSERT INTO goals(goal_id,subproject_id) VALUES($1,$2)', [
      fresh,
      own.subproject,
    ])
    expect(
      (
        await db.query<{ validation_state: string }>(
          'SELECT validation_state FROM goals WHERE goal_id=$1',
          [fresh],
        )
      ).rows[0].validation_state,
    ).toBe('to_validate')
    await asSuperuser(db)
    expect(
      (
        await db.query<{ allowed: boolean }>(validateSubprojectSql, [
          other.subproject,
          ids.reader,
        ])
      ).rows[0].allowed,
    ).toBe(false)
    expect(
      await decide(ids.reader, refs[0], { subproject_id: other.subproject }),
    ).toBe('permission')
    expect(
      await decide(ids.reader, refs[1], {
        goal_id: rowId('goals', 'other', 'subproject'),
      }),
    ).toBe('permission')
    await asAppUser(db, ids.reader)
    expect(
      (
        await db.query('SELECT * FROM goals WHERE subproject_id=$1', [
          other.subproject,
        ])
      ).rows,
    ).toHaveLength(0)
    await asAppUser(db, ids.designer)
    await db.query(
      'UPDATE projects SET validate_goals=false, validate_goal_reports=false, validate_subproject_reports=false WHERE project_id=$1',
      [own.project],
    )
    await db.query(
      "UPDATE project_users SET is_validator=false WHERE project_id=$1 AND email='reader@example.com'",
      [own.project],
    )
    await asSuperuser(db)
  })

  it('enrolls only unstated records in the selected scope, rechecking decisions and roles', async () => {
    const { db, ids } = await createTestDb()
    try {
      await db.exec(
        readFileSync(
          new URL(
            '../backend/db/init/12_writePermissionTriggers.sql',
            import.meta.url,
          ),
          'utf8',
        ),
      )
      await setUser(db, ids.designer)
      const level1 = randomUUID(),
        level2 = randomUUID()
      const view = randomUUID(),
        overlappingView = randomUUID()
      const child = randomUUID(),
        childCheck = randomUUID()
      const check = randomUUID(),
        decided = randomUUID(),
        moved = randomUUID()
      const outside = randomUUID(),
        importId = randomUUID(),
        observation = randomUUID()
      await db.query(
        `INSERT INTO places (place_id, subproject_id, parent_id, level) VALUES ($1, $2, $3, 2)`,
        [child, ids.subproject, ids.place],
      )
      await db.query(
        `INSERT INTO checks (check_id, place_id, data) VALUES
         ($1, $5, '{"kind":"survey"}'), ($2, $5, '{"kind":"survey"}'),
         ($3, $5, '{"kind":"survey"}'), ($4, $5, '{"kind":"other"}'), ($6, $7, '{}')`,
        [check, decided, moved, outside, ids.place, childCheck, child],
      )
      await db.query(
        `INSERT INTO observation_imports (observation_import_id, subproject_id) VALUES ($1, $2)`,
        [importId, ids.subproject],
      )
      await db.query(
        `INSERT INTO observations (observation_id, observation_import_id) VALUES ($1, $2)`,
        [observation, importId],
      )
      for (const viewId of [view, overlappingView]) {
        await db.query(
          `INSERT INTO table_views (table_view_id, project_id, table_name, filter)
           VALUES ($1, $2, 'checks', '[{"data.kind":{"$eq":"survey"}}]')`,
          [viewId, ids.project],
        )
      }
      const views = { [view]: true, [overlappingView]: true }
      await db.query(
        `INSERT INTO place_levels (place_level_id, project_id, level, validate_places, validate_actions,
           table_views, validate_table_views) VALUES ($1, $2, 1, true, true, $3, $3)`,
        [level1, ids.project, views],
      )
      await db.query(
        `INSERT INTO place_levels (place_level_id, project_id, level, validate_checks) VALUES ($1, $2, 2, true)`,
        [level2, ids.project],
      )
      await db.query(
        'UPDATE projects SET validate_observations = true WHERE project_id = $1',
        [ids.project],
      )
      const candidates = (
        table: string,
        levelId: string | null = level1,
        user = ids.reader,
      ) =>
        db.query<ValidationCandidate>(validationEnrollmentSql, [
          ids.project,
          user,
          table,
          levelId,
        ])
      expect((await candidates('checks')).rows).toHaveLength(0)
      await db.query(
        `UPDATE project_users SET is_validator = true WHERE project_id = $1 AND email = 'reader@example.com'`,
        [ids.project],
      )
      const pending = (await candidates('checks')).rows
      expect(pending.map((row) => row.row_id).sort()).toEqual(
        [check, decided, moved].sort(),
      )
      expect(
        (await candidates('checks', level2)).rows.map((row) => row.row_id),
      ).toEqual([childCheck])
      expect((await candidates('places')).rows).toHaveLength(2)
      expect(
        (await candidates('actions')).rows.map((row) => row.row_id),
      ).toEqual([ids.action])
      expect(
        (await candidates('observations', null, ids.writer)).rows.map(
          (row) => row.row_id,
        ),
      ).toEqual([observation])

      await db.query(
        `UPDATE checks SET validation_state='returned', validation_comment='Keep this decision' WHERE check_id=$1`,
        [decided],
      )
      await db.query('UPDATE checks SET place_id=$1 WHERE check_id=$2', [
        child,
        moved,
      ])
      await setUser(db, ids.reader)
      const operations: Omit<QueuedOperation, 'id' | 'time'>[] = []
      const enroll = (
        rows: ValidationCandidate[],
        state: 'to_validate' | 'validated',
      ) =>
        applyValidationBatch({
          db,
          addOperation: async (operation) => {
            operations.push(operation)
          },
          records: rows,
          userId: ids.reader,
          choice: {
            enrollment: true,
            state,
            scope: { projectId: ids.project, table: 'checks', levelId: level1 },
          },
          onProgress: () => undefined,
        })
      expect(await enroll(pending, 'to_validate')).toBe(1)
      expect(operations).toHaveLength(1)
      expect(operations[0]).toMatchObject({
        rowId: check,
        validationEnrollment: true,
        validationBase: { [check]: expect.any(String) },
        prev: { validation_state: null },
        draft: { validation_state: 'to_validate', validation_comment: null },
      })
      expect(await enroll(pending, 'validated')).toBe(0)
      expect(
        (
          await db.query(
            'SELECT validation_state, validation_comment FROM checks WHERE check_id=$1',
            [decided],
          )
        ).rows[0],
      ).toEqual({
        validation_state: 'returned',
        validation_comment: 'Keep this decision',
      })
      expect(
        (
          await db.query(
            'SELECT validation_state FROM checks WHERE check_id=$1',
            [outside],
          )
        ).rows[0].validation_state,
      ).toBeNull()

      const actions = (await candidates('actions')).rows
      expect(
        await applyValidationBatch({
          db,
          addOperation: async (operation) => {
            operations.push(operation)
          },
          records: actions,
          userId: ids.reader,
          choice: {
            enrollment: true,
            state: 'validated',
            scope: {
              projectId: ids.project,
              table: 'actions',
              levelId: level1,
            },
          },
          onProgress: () => undefined,
        }),
      ).toBe(1)
      expect(
        (
          await db.query(
            'SELECT validation_state, validation_by FROM actions WHERE action_id=$1',
            [ids.action],
          )
        ).rows[0],
      ).toEqual({
        validation_state: 'validated',
        validation_by: 'reader@example.com',
      })
      await setUser(db, ids.designer)
      await db.query(
        `UPDATE project_users SET is_validator=false WHERE project_id=$1`,
        [ids.project],
      )
      expect(await enroll(pending, 'validated')).toBe(0)
      expect((await candidates('observations', null)).rows).toHaveLength(0)
      await db.query(
        'UPDATE place_levels SET validate_checks=false WHERE place_level_id=$1',
        [level2],
      )
      expect(
        (await candidates('checks', level2, ids.designer)).rows,
      ).toHaveLength(0)
    } finally {
      await db.close()
    }
  })

  it('does not overwrite a decision when an offline enrollment reaches the server later', async () => {
    const { db, ids } = await createTestDb([
      '12_writePermissionTriggers.sql',
      '14_applyOperations.sql',
    ])
    try {
      await setUser(db, ids.designer)
      const level = randomUUID(),
        check = randomUUID()
      await db.query(
        'INSERT INTO checks (check_id, place_id) VALUES ($1, $2)',
        [check, ids.place],
      )
      await db.query(
        `INSERT INTO place_levels (place_level_id, project_id, level, validate_checks) VALUES ($1, $2, 1, true)`,
        [level, ids.project],
      )
      const base = await readValidationBase(db, 'checks', check)
      const operation = {
        table: 'checks',
        operation: 'update',
        rowIdName: 'check_id',
        rowId: check,
        draft: { validation_state: 'validated', validation_comment: null },
        validationBase: base,
        validationEnrollment: true,
      }
      const apply = async (op = operation) =>
        (
          await db.query<{ status: string; detail: string }>(
            'SELECT status, detail FROM apply_operations($1)',
            [JSON.stringify([op])],
          )
        ).rows[0]
      expect((await apply()).status).toBe('applied')
      // Even this user's decision on another device is no longer an unstated record.
      await db.query(
        `UPDATE checks SET validation_state='returned', validation_comment='Do not replace' WHERE check_id=$1`,
        [check],
      )
      const refused = await apply()
      expect(refused.status).toBe('stale')
      expect(JSON.parse(refused.detail)).toMatchObject({
        validation_state: 'returned',
        validation_comment: 'Do not replace',
      })
      expect(
        (
          await apply({
            ...operation,
            draft: {
              validation_state: 'to_validate',
              validation_comment: null,
            },
          })
        ).status,
      ).toBe('stale')
      // Replaying a successful enrollment cannot replace its decision/audit either.
      await db.query(
        `UPDATE checks SET validation_state='validated', validation_comment=NULL WHERE check_id=$1`,
        [check],
      )
      expect((await apply()).status).toBe('stale')
      await setUser(db, ids.reader)
      expect((await apply()).status).toBe('permission')
    } finally {
      await db.close()
    }
  })

  it('lists scoped work across places once, with live permissions and stable next navigation', async () => {
    const { db, ids } = await createTestDb()
    try {
      const view = randomUUID()
      const secondView = randomUUID()
      const child = randomUUID()
      const check = randomUUID()
      const action = randomUUID()
      const observation = randomUUID()
      const observationImport = randomUUID()
      await db.query(
        `INSERT INTO table_views (table_view_id, project_id, table_name, name_plural_en, filter)
         VALUES ($1, $3, 'checks', 'Surveys', '[{"data.kind":{"$eq":"survey"}}]'),
           ($2, $3, 'checks', 'Other surveys', '[{"data.kind":{"$eq":"survey"}}]')`,
        [view, secondView, ids.project],
      )
      await db.query(
        `INSERT INTO place_levels (project_id, level, table_views, validate_table_views, name_singular_en)
         VALUES ($1, 1, $2, $2, 'Population');
        `,
        [ids.project, JSON.stringify({ [view]: true, [secondView]: true })],
      )
      await db.query(
        `INSERT INTO place_levels (project_id, level, validate_places, validate_actions, name_singular_en)
         VALUES ($1, 2, true, true, 'Plot')`,
        [ids.project],
      )
      await db.query(
        `INSERT INTO places (place_id, subproject_id, parent_id, level)
         VALUES ($1, $2, $3, 2)`,
        [child, ids.subproject, ids.place],
      )
      await db.query(
        `UPDATE places SET label = 'North meadow' WHERE place_id = $1`,
        [ids.place],
      )
      await db.query(
        `INSERT INTO checks (check_id, place_id, data) VALUES ($1, $2, '{"kind":"survey"}'),
          ($3, $2, '{"kind":"other"}')`,
        [check, ids.place, randomUUID()],
      )
      await db.query(
        `UPDATE checks SET validation_state = 'returned', validation_comment = 'Please explain'
         WHERE check_id = $1`,
        [check],
      )
      await db.query(
        `INSERT INTO actions (action_id, place_id) VALUES ($1, $2)`,
        [action, child],
      )
      await db.query(
        `UPDATE projects SET validate_observations = true WHERE project_id = $1`,
        [ids.project],
      )
      await db.query(
        `INSERT INTO observation_imports (observation_import_id, subproject_id) VALUES ($1, $2)`,
        [observationImport, ids.subproject],
      )
      await db.query(
        `INSERT INTO observations (observation_id, observation_import_id) VALUES ($1, $2)`,
        [observation, observationImport],
      )

      const query = (
        user = ids.reader,
        state = 'open',
        table = '',
        text = '',
      ) =>
        db.query<ValidationQueueRow>(validationQueueSql, [
          ids.subproject,
          user,
          'en',
          state,
          table,
          text,
        ])
      const readerRows = (await query()).rows
      expect(readerRows).toHaveLength(4)
      expect(readerRows.every((row) => !row.can_validate)).toBe(true)
      expect(
        (await query(ids.writer)).rows
          .filter((row) => row.can_validate)
          .map((row) => row.row_id),
      ).toEqual([observation])
      await db.query(
        `UPDATE project_users SET is_validator = true WHERE project_id = $1 AND email = 'reader@example.com'`,
        [ids.project],
      )
      const rows = (await query()).rows
      expect(rows.every((row) => row.can_validate)).toBe(true)
      const returned = (await query(ids.reader, 'returned', 'checks', 'North'))
        .rows
      expect(returned).toHaveLength(1)
      expect(returned[0].row_id).toBe(check)
      expect(returned[0].validation_comment).toBe('Please explain')
      expect(returned[0].view_id).toBe([view, secondView].sort()[0])
      expect(
        (await query(ids.reader, 'to_validate', 'checks')).rows,
      ).toHaveLength(0)
      expect((await query(ids.reader, 'open', '', '%')).rows).toHaveLength(0)

      const base = `/data/projects/${ids.project}/subprojects/${ids.subproject}`
      const paths = Object.fromEntries(
        rows.map((row) => [row.row_id, validationRecordUrl(row)]),
      )
      expect(paths[check]).toBe(
        `${base}/places/${ids.place}/table-views/${returned[0].view_id}/checks/${check}`,
      )
      expect(paths[child]).toBe(
        `${base}/places/${ids.place}/places/${child}/place`,
      )
      expect(paths[action]).toBe(
        `${base}/places/${ids.place}/places/${child}/actions/${action}`,
      )
      expect(paths[observation]).toBe(
        `${base}/observations-to-assess/${observation}`,
      )
      expect(nextValidationRecord(rows, rows[0])?.row_id).toBe(rows[1].row_id)
      expect(nextValidationRecord(rows.slice(1), rows[0])?.row_id).toBe(
        rows[1].row_id,
      )
      expect(nextValidationRecord(rows, rows.at(-1)!)?.row_id).toBe(
        rows[0].row_id,
      )
      expect(nextValidationRecord([rows[0]], rows[0])).toBeUndefined()

      await db.query(
        `UPDATE observations SET not_to_assign = true WHERE observation_id = $1`,
        [observation],
      )
      expect(
        validationRecordUrl(
          (await query(ids.reader, 'open', 'observations')).rows[0],
        ),
      ).toBe(`${base}/observations-not-to-assign/${observation}`)
      await db.query(
        `UPDATE observations SET place_id = $1 WHERE observation_id = $2`,
        [child, observation],
      )
      expect(
        validationRecordUrl(
          (await query(ids.reader, 'open', 'observations')).rows[0],
        ),
      ).toBe(
        `${base}/places/${ids.place}/places/${child}/observations/${observation}`,
      )

      await db.query(
        `UPDATE checks SET validation_state = 'validated' WHERE check_id = $1`,
        [check],
      )
      expect((await query(ids.reader, 'open', 'checks')).rows).toHaveLength(0)
      await db.query(
        `UPDATE place_levels SET validate_places = false, validate_actions = false WHERE project_id = $1`,
        [ids.project],
      )
      expect((await query()).rows.map((row) => row.row_id)).toEqual([
        observation,
      ])
      await db.query(
        `UPDATE project_users SET is_validator = false WHERE project_id = $1`,
        [ids.project],
      )
      expect((await query()).rows[0].can_validate).toBe(false)
      expect(
        (
          await db.query(validationQueueSql, [
            randomUUID(),
            ids.reader,
            'en',
            'open',
            '',
            '',
          ])
        ).rows,
      ).toHaveLength(0)
    } finally {
      await db.close()
    }
  })

  it('coerces invalid queue filters without treating URL text as SQL', () => {
    expect(
      validationQueueFilter(
        'invalid',
        'checks; DROP TABLE checks',
        "  O'Brien  ",
      ),
    ).toEqual({
      state: 'open',
      table: '',
      text: "O'Brien",
    })
    expect(validationQueueFilter('returned', 'checks', '')).toEqual({
      state: 'returned',
      table: 'checks',
      text: '',
    })
  })

  it('enrols rows, protects decisions and reopens edited parents', async () => {
    const { db, ids } = await createTestDb(['12_writePermissionTriggers.sql'])

    await setUser(db, ids.designer)
    await db.query(
      `INSERT INTO place_levels (project_id, level, validate_places, validate_checks, validate_actions)
       VALUES ($1, 1, true, true, true)`,
      [ids.project],
    )

    await setUser(db, ids.writer)
    await expect(
      db.query(
        `UPDATE place_levels SET validate_checks = false WHERE project_id = $1`,
        [ids.project],
      ),
    ).rejects.toMatchObject({ code: '42501' })

    const placeId = randomUUID()
    await db.query(
      `INSERT INTO places (place_id, subproject_id, level) VALUES ($1, $2, 1)`,
      [placeId, ids.subproject],
    )
    expect(
      (
        await db.query(
          `SELECT validation_state FROM places WHERE place_id = $1`,
          [placeId],
        )
      ).rows[0].validation_state,
    ).toBe('to_validate')

    const checkId = randomUUID()
    await db.query(`INSERT INTO checks (check_id, place_id) VALUES ($1, $2)`, [
      checkId,
      placeId,
    ])
    expect(
      (
        await db.query(
          `SELECT validation_state FROM checks WHERE check_id = $1`,
          [checkId],
        )
      ).rows[0].validation_state,
    ).toBe('to_validate')

    await expect(
      db.query(
        `UPDATE checks SET validation_state = 'validated' WHERE check_id = $1`,
        [checkId],
      ),
    ).rejects.toMatchObject({ code: '42501' })

    await setUser(db, ids.designer)
    await expect(
      db.query(
        `UPDATE checks SET validation_state = 'returned' WHERE check_id = $1`,
        [checkId],
      ),
    ).rejects.toMatchObject({ code: '23514' })
    await db.query(
      `UPDATE checks
       SET validation_state = 'returned', validation_comment = 'Correct the value'
       WHERE check_id = $1`,
      [checkId],
    )
    await setUser(db, ids.writer)
    await db.query(
      `UPDATE checks SET validation_state = 'to_validate' WHERE check_id = $1`,
      [checkId],
    )
    expect(
      (
        await db.query(
          `SELECT validation_state, validation_comment
           FROM checks WHERE check_id = $1`,
          [checkId],
        )
      ).rows[0],
    ).toEqual({
      validation_state: 'to_validate',
      validation_comment: 'Correct the value',
    })

    await setUser(db, ids.designer)
    await db.query(
      `UPDATE checks
       SET validation_state = 'validated', validation_comment = NULL
       WHERE check_id = $1`,
      [checkId],
    )
    expect(
      (
        await db.query(
          `SELECT validation_state, validation_by, validation_at
           FROM checks WHERE check_id = $1`,
          [checkId],
        )
      ).rows[0],
    ).toMatchObject({
      validation_state: 'validated',
      validation_by: 'designer@example.com',
    })

    await setUser(db, ids.writer)
    await db.query(
      `INSERT INTO check_quantities (check_id, quantity_integer) VALUES ($1, 3)`,
      [checkId],
    )
    expect(
      (
        await db.query(
          `SELECT validation_state FROM checks WHERE check_id = $1`,
          [checkId],
        )
      ).rows[0].validation_state,
    ).toBe('to_validate')

    await asSuperuser(db)
    await db.close()
  })

  it('lets an appointed reader configure and decide, without changing ordinary access; rechecks queued decisions on replay', async () => {
    const { db, ids, own, other, childPlace } = await getPolicyFixture()
    await asSuperuser(db)
    await db.exec(
      readFileSync(
        new URL('../backend/db/init/14_applyOperations.sql', import.meta.url),
        'utf8',
      ),
    )
    const checkId = randomUUID()
    const offer = async () =>
      (await db.query(offerValidationSetupSql, [own.project])).rows[0].offer
    const appoint = (on: boolean) =>
      db.query(
        `UPDATE project_users SET is_validator = $1 WHERE project_id = $2 AND email = 'reader@example.com'`,
        [on, own.project],
      )
    const replay = async (draft: Record<string, unknown>) =>
      (
        await db.query('SELECT status FROM apply_operations($1)', [
          JSON.stringify([
            {
              table: 'checks',
              operation: 'update',
              rowIdName: 'check_id',
              rowId: checkId,
              draft,
            },
          ]),
        ])
      ).rows[0].status
    // Keep an unread place in the same project, not just another project.
    // As the owner of the database, past the write-permission triggers as a
    // sync's writes go: the directory helper is closed to the API role on a
    // real backend, where nobody grants it
    await asSuperuser(db)
    await db.exec(`SET electric.syncing TO 'true'`)
    await db.query(
      `DELETE FROM place_roles WHERE place_id = $1 AND project_user_id IN
      (SELECT project_user_id FROM user_project_user_ids($2))`,
      [childPlace, ids.reader],
    )
    await db.exec(`SET electric.syncing TO 'false'`)
    await asAppUser(db, ids.reader)
    await expect(appoint(true)).rejects.toMatchObject({ code: '42501' })
    await asAppUser(db, ids.designer)
    await appoint(true)
    await asSuperuser(db)
    expect(await offer()).toBe(true)
    expect(
      (await db.query(configureValidationSql, [own.project, ids.reader]))
        .rows[0].allowed,
    ).toBe(true)
    for (const [id, allowed] of [
      [own.place, true],
      [childPlace, false],
      [other.place, false],
    ]) {
      expect(
        (await db.query(validatePlaceSql, [id, ids.reader])).rows[0].allowed,
      ).toBe(allowed)
    }
    await asAppUser(db, ids.reader)
    expect(
      (
        await db.query(
          'SELECT place_id FROM places WHERE place_id = ANY($1::uuid[])',
          [[other.place, childPlace]],
        )
      ).rows,
    ).toEqual([])
    await db.query(
      'UPDATE projects SET validate_observations = true WHERE project_id = $1',
      [own.project],
    )
    await db.query(
      'UPDATE place_levels SET validate_checks = true WHERE project_id = $1 AND level = 1',
      [own.project],
    )
    await expect(
      db.query(
        'UPDATE projects SET name = $1, validate_observations = false WHERE project_id = $2',
        ['Not a review', own.project],
      ),
    ).rejects.toMatchObject({ code: '42501' })
    await expect(
      db.query('UPDATE place_levels SET checks = false WHERE project_id = $1', [
        own.project,
      ]),
    ).rejects.toMatchObject({ code: '42501' })
    await asAppUser(db, ids.writer)
    await db.query('INSERT INTO checks (check_id,place_id) VALUES ($1,$2)', [
      checkId,
      own.place,
    ])
    await asAppUser(db, ids.reader)
    expect(await replay({ validation_state: 'validated' })).toBe('applied')
    expect(
      (
        await db.query(
          'SELECT validation_state, validation_by FROM checks WHERE check_id=$1',
          [checkId],
        )
      ).rows[0],
    ).toEqual({
      validation_state: 'validated',
      validation_by: 'reader@example.com',
    })
    expect(
      await replay({
        validation_state: 'returned',
        validation_comment: 'Please check',
        data: { changed: true },
      }),
    ).toBe('permission')
    const draft = {
      validation_state: 'returned',
      validation_comment: 'Please check',
    }
    await asSuperuser(db)
    expect(
      (
        await checkWritePermission(
          db,
          ids.reader,
          'checks',
          { place_id: own.place },
          'update',
          draft,
        )
      ).allowed,
    ).toBe(true)
    await asAppUser(db, ids.designer)
    await appoint(false)
    await asAppUser(db, ids.reader)
    expect(await replay(draft)).toBe('permission')
    expect(
      (
        await db.query(
          'SELECT validation_state, data FROM checks WHERE check_id=$1',
          [checkId],
        )
      ).rows[0],
    ).toEqual({ validation_state: 'validated', data: null })
    await asSuperuser(db)
    expect(await offer()).toBe(false)
    expect(
      (
        await db.query(
          `SELECT validate_observations FROM projects WHERE project_id = $1`,
          [own.project],
        )
      ).rows[0].validate_observations,
    ).toBe(true)
    expect(
      (await db.query(configureValidationSql, [own.project, ids.reader]))
        .rows[0].allowed,
    ).toBe(false)
  })

  it('refuses a decision on a record someone else changed after the validator saw it', async () => {
    const { db, ids, own } = await getPolicyFixture()
    await asSuperuser(db)
    await db.exec(
      readFileSync(
        new URL('../backend/db/init/14_applyOperations.sql', import.meta.url),
        'utf8',
      ),
    )
    await asAppUser(db, ids.designer)
    await db.query(
      `UPDATE project_users SET is_validator = true WHERE project_id = $1 AND email = 'reader@example.com'`,
      [own.project],
    )
    await db.query(
      'UPDATE place_levels SET validate_checks = true WHERE project_id = $1 AND level = 1',
      [own.project],
    )
    const checkId = randomUUID()
    await asAppUser(db, ids.writer)
    await db.query('INSERT INTO checks (check_id, place_id) VALUES ($1, $2)', [
      checkId,
      own.place,
    ])
    // the browser reads it from its own copy; here the server's is that copy
    const seen = async () => {
      await asSuperuser(db)
      return readValidationBase(db, 'checks', checkId)
    }
    const decision = (
      validation_state: string,
      validationBase?: Record<string, string>,
    ) => ({
      table: 'checks',
      operation: 'update',
      rowIdName: 'check_id',
      rowId: checkId,
      draft: {
        validation_state,
        validation_comment: validation_state === 'returned' ? 'Why?' : null,
      },
      ...(validationBase ? { validationBase } : {}),
    })
    const decide = async (user: string, ...ops: unknown[]) => {
      await asAppUser(db, user)
      const { rows } = await db.query<{ status: string; detail: string }>(
        'SELECT status, detail FROM apply_operations($1) ORDER BY op_index',
        [JSON.stringify(ops)],
      )
      return rows
    }
    const stateOf = async () => {
      await asSuperuser(db)
      return (
        await db.query<{ validation_state: string; validation_by: string }>(
          'SELECT validation_state, validation_by FROM checks WHERE check_id = $1',
          [checkId],
        )
      ).rows[0]
    }
    const asWriter = async (sql: string, params: unknown[]) => {
      await asAppUser(db, ids.writer)
      await db.query(sql, params)
    }

    // another user's edit of the record; the server's state comes back
    let base = await seen()
    expect(Object.keys(base)).toEqual([checkId])
    await asWriter('UPDATE checks SET data = $1 WHERE check_id = $2', [
      JSON.stringify({ changed: 1 }),
      checkId,
    ])
    const [refused] = await decide(ids.reader, decision('validated', base))
    expect(refused.status).toBe('stale')
    expect(JSON.parse(refused.detail)).toEqual({
      validation_state: 'to_validate',
      validation_comment: null,
      validation_by: null,
      validation_at: null,
    })
    expect(await stateOf()).toEqual({
      validation_state: 'to_validate',
      validation_by: null,
    })
    // what the validator saw now, in a batch beside a refused one
    const stale = base
    base = await seen()
    expect(
      (
        await decide(
          ids.reader,
          decision('validated', stale),
          decision('validated', base),
        )
      ).map(({ status }) => status),
    ).toEqual(['stale', 'applied'])
    // the validator's own decisions do not count, in one batch or later
    expect(
      (
        await decide(
          ids.reader,
          decision('returned', base),
          decision('validated', base),
        )
      ).map(({ status }) => status),
    ).toEqual(['applied', 'applied'])
    expect(
      (await decide(ids.reader, decision('returned', base)))[0].status,
    ).toBe('applied')

    // a part added, changed or removed
    const quantityId = randomUUID()
    base = await seen()
    await asWriter(
      'INSERT INTO check_quantities (check_quantity_id, check_id) VALUES ($1, $2)',
      [quantityId, checkId],
    )
    expect(
      (await decide(ids.reader, decision('validated', base)))[0].status,
    ).toBe('stale')
    base = await seen()
    expect(Object.keys(base)).toContain(quantityId)
    await asWriter(
      'UPDATE check_quantities SET quantity_integer = 3 WHERE check_quantity_id = $1',
      [quantityId],
    )
    expect(
      (await decide(ids.reader, decision('validated', base)))[0].status,
    ).toBe('stale')
    base = await seen()
    await asWriter(
      'DELETE FROM check_quantities WHERE check_quantity_id = $1',
      [quantityId],
    )
    expect(
      (await decide(ids.reader, decision('validated', base)))[0].status,
    ).toBe('stale')
    base = await seen()
    await asWriter(
      'INSERT INTO files (file_id, project_id, subproject_id, place_id, check_id, name) VALUES ($1, $2, $3, $4, $5, $6)',
      [randomUUID(), own.project, own.subproject, own.place, checkId, 'a.jpg'],
    )
    expect(
      (await decide(ids.reader, decision('validated', base)))[0].status,
    ).toBe('stale')

    // another validator decided meanwhile
    base = await seen()
    expect(
      (await decide(ids.designer, decision('validated', base)))[0].status,
    ).toBe('applied')
    expect(
      (await decide(ids.reader, decision('returned', base)))[0].status,
    ).toBe('stale')
    expect(await stateOf()).toEqual({
      validation_state: 'validated',
      validation_by: 'designer@example.com',
    })
    // the validator's own edit does not count
    base = await seen()
    await asAppUser(db, ids.designer)
    await db.query('UPDATE checks SET data = $1 WHERE check_id = $2', [
      JSON.stringify({ changed: 2 }),
      checkId,
    ])
    expect(
      (await decide(ids.designer, decision('returned', base)))[0].status,
    ).toBe('applied')
    // unreadable: refused, not an error
    await asWriter('UPDATE checks SET data = $1 WHERE check_id = $2', [
      JSON.stringify({ changed: 3 }),
      checkId,
    ])
    expect(
      (
        await decide(
          ids.reader,
          decision('returned', { [checkId]: 'yesterday' }),
        )
      )[0].status,
    ).toBe('stale')
    // without a base — older clients — the decision is taken as before
    expect((await decide(ids.reader, decision('returned')))[0].status).toBe(
      'applied',
    )

    // the browser puts the server's state back and keeps the version it saw
    await asSuperuser(db)
    await db.transaction(async (tx) => {
      await tx.exec('SET LOCAL electric.syncing = true')
      await tx.query(
        `UPDATE checks SET validation_state = 'validated', validation_comment = NULL WHERE check_id = $1`,
        [checkId],
      )
    })
    const server = {
      validation_state: 'returned',
      validation_comment: 'Why?',
      validation_by: 'reader@example.com',
      validation_at: '2026-01-02T03:04:05.123456+00:00',
    }
    expect(
      await restoreServerValidation(
        db,
        'checks',
        checkId,
        JSON.stringify(server),
      ),
    ).toBe(true)
    const { rows } = await db.query<Record<string, unknown>>(
      `SELECT validation_state, validation_comment, validation_by,
        validation_at = $2::timestamptz AS same_time
       FROM checks WHERE check_id = $1`,
      [checkId, server.validation_at],
    )
    expect(rows[0]).toEqual({
      validation_state: 'returned',
      validation_comment: 'Why?',
      validation_by: 'reader@example.com',
      same_time: true,
    })
    expect(await restoreServerValidation(db, 'checks', checkId, 'x')).toBe(
      false,
    )
    expect(
      await restoreServerValidation(
        db,
        'users',
        checkId,
        JSON.stringify(server),
      ),
    ).toBe(false)
    // the fixture is shared: leave the reader as the next test expects
    await asAppUser(db, ids.designer)
    await db.query(
      `UPDATE project_users SET is_validator = false WHERE project_id = $1 AND email = 'reader@example.com'`,
      [own.project],
    )
    await asSuperuser(db)
  })

  it('refuses a decision when an edit by someone else hides behind the validator’s own later one', async () => {
    const { db, ids, own } = await getPolicyFixture()
    await asSuperuser(db)
    await db.exec(
      readFileSync(
        new URL('../backend/db/init/14_applyOperations.sql', import.meta.url),
        'utf8',
      ),
    )
    await asAppUser(db, ids.designer)
    await db.query(
      'UPDATE place_levels SET validate_checks = true WHERE project_id = $1 AND level = 1',
      [own.project],
    )
    // apply_operations stamps every write with the writer's email
    const emailOf: Record<string, string> = {
      [ids.writer]: 'writer@example.com',
      [ids.designer]: 'designer@example.com',
    }
    const checkId = randomUUID()
    const quantityId = randomUUID()
    await asAppUser(db, ids.writer)
    await db.query(
      'INSERT INTO checks (check_id, place_id, updated_by) VALUES ($1, $2, $3)',
      [checkId, own.place, emailOf[ids.writer]],
    )
    await db.query(
      'INSERT INTO check_quantities (check_quantity_id, check_id, updated_by) VALUES ($1, $2, $3)',
      [quantityId, checkId, emailOf[ids.writer]],
    )
    const seen = async () => {
      await asSuperuser(db)
      return readValidationBase(db, 'checks', checkId)
    }
    // the fixture has no versioning trigger: archive the version a write
    // replaces as the server's does. Versions are told apart by millisecond
    const write = async (
      user: string,
      table: 'checks' | 'check_quantities',
      set: string,
    ) => {
      const key = table === 'checks' ? 'check_id' : 'check_quantity_id'
      const id = table === 'checks' ? checkId : quantityId
      await asSuperuser(db)
      await db.query('SELECT pg_sleep(0.002)')
      await db.query(
        `INSERT INTO ${table}_history SELECT * FROM ${table} WHERE ${key} = $1`,
        [id],
      )
      await asAppUser(db, user)
      await db.query(
        `UPDATE ${table} SET ${set}, updated_by = $2 WHERE ${key} = $1`,
        [id, emailOf[user]],
      )
    }
    const decide = async (
      validation_state: string,
      validationBase: Record<string, string>,
    ) => {
      await asAppUser(db, ids.designer)
      const { rows } = await db.query<{ status: string }>(
        'SELECT status FROM apply_operations($1)',
        [
          JSON.stringify([
            {
              table: 'checks',
              operation: 'update',
              rowIdName: 'check_id',
              rowId: checkId,
              draft: {
                validation_state,
                validation_comment:
                  validation_state === 'returned' ? 'Why?' : null,
              },
              validationBase,
            },
          ]),
        ],
      )
      return rows[0].status
    }

    // the writer's edit is no longer current: the validator wrote over it
    let base = await seen()
    await write(ids.writer, 'check_quantities', 'quantity_integer = 1')
    await write(ids.designer, 'check_quantities', 'quantity_integer = 2')
    expect(await decide('validated', base)).toBe('stale')
    base = await seen()
    expect(await decide('validated', base)).toBe('applied')
    // the validator's own versions and decisions do not count
    await write(ids.designer, 'check_quantities', 'quantity_integer = 3')
    await write(ids.designer, 'check_quantities', 'quantity_integer = 4')
    expect(await decide('returned', base)).toBe('applied')
    await write(ids.designer, 'checks', `data = '{"changed": 1}'`)
    expect(await decide('validated', base)).toBe('applied')
    // nor versions of a row that is gone
    const goneId = randomUUID()
    await asAppUser(db, ids.writer)
    await db.query(
      'INSERT INTO check_quantities (check_quantity_id, check_id, updated_by) VALUES ($1, $2, $3)',
      [goneId, checkId, emailOf[ids.writer]],
    )
    await asSuperuser(db)
    await db.query(
      'INSERT INTO check_quantities_history SELECT * FROM check_quantities WHERE check_quantity_id = $1',
      [goneId],
    )
    await asAppUser(db, ids.writer)
    await db.query(
      'DELETE FROM check_quantities WHERE check_quantity_id = $1',
      [goneId],
    )
    base = await seen()
    expect(await decide('returned', base)).toBe('applied')
    await asSuperuser(db)
  })

  it('bases a decision on the server’s versions of rows this device changed or inserted', async () => {
    const { db, ids } = await createTestDb()
    await db.exec(
      readFileSync(
        new URL('../src/sql/validationUnsyncedVersions.sql', import.meta.url),
        'utf8',
      ),
    )
    const checkId = randomUUID()
    const quantityId = randomUUID()
    const asText = async (time: string) =>
      (
        await db.query<{ t: string }>('SELECT $1::timestamptz::text AS t', [
          time,
        ])
      ).rows[0].t
    const synced = async (sql: string, params: unknown[]) =>
      db.transaction(async (tx) => {
        await tx.exec('SET LOCAL electric.syncing = true')
        await tx.query(sql, params)
      })
    const markers = async () =>
      (
        await db.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM ps_validation.unsynced_versions',
        )
      ).rows[0].n
    const checkVersion = '2026-01-01 09:00:00.111111+00'
    const quantityVersion = '2026-01-01 10:00:00.123456+00'
    await synced(
      'INSERT INTO checks (check_id, place_id, updated_at) VALUES ($1, $2, $3)',
      [checkId, ids.place, checkVersion],
    )
    await synced(
      'INSERT INTO check_quantities (check_quantity_id, check_id, updated_at) VALUES ($1, $2, $3)',
      [quantityId, checkId, quantityVersion],
    )
    expect(await markers()).toBe(0)

    // edited twice here: the version the server sent; inserted here: left out
    for (const value of [3, 4]) {
      await db.query(
        'UPDATE check_quantities SET quantity_integer = $1 WHERE check_quantity_id = $2',
        [value, quantityId],
      )
    }
    const taxonId = randomUUID()
    await db.query(
      'INSERT INTO check_taxa (check_taxon_id, check_id) VALUES ($1, $2)',
      [taxonId, checkId],
    )
    await db.query(
      'UPDATE check_taxa SET updated_at = now() + interval $$1 second$$ WHERE check_taxon_id = $1',
      [taxonId],
    )
    expect(await readValidationBase(db, 'checks', checkId)).toEqual({
      [checkId]: await asText(checkVersion),
      [quantityId]: await asText(quantityVersion),
    })

    // the sync brings both back: their versions count, the markers lapse
    const echo = '2026-01-01 11:00:00.654321+00'
    await synced(
      'UPDATE check_quantities SET updated_at = $1 WHERE check_quantity_id = $2',
      [echo, quantityId],
    )
    await synced(
      'UPDATE check_taxa SET updated_at = $1 WHERE check_taxon_id = $2',
      [echo, taxonId],
    )
    expect(await readValidationBase(db, 'checks', checkId)).toEqual({
      [checkId]: await asText(checkVersion),
      [quantityId]: await asText(echo),
      [taxonId]: await asText(echo),
    })
    expect(
      (
        await db.query<{ n: number }>(
          'SELECT ps_validation.prune_unsynced_versions() AS n',
        )
      ).rows[0].n,
    ).toBe(2)
    expect(await markers()).toBe(0)
    // a new edit is based on what the sync brought
    await db.query(
      'UPDATE check_quantities SET quantity_integer = 5 WHERE check_quantity_id = $1',
      [quantityId],
    )
    expect((await readValidationBase(db, 'checks', checkId))[quantityId]).toBe(
      await asText(echo),
    )
    expect(
      (
        await db.query<{ n: number }>(
          'SELECT ps_validation.prune_unsynced_versions() AS n',
        )
      ).rows[0].n,
    ).toBe(0)
  })

  it('validates place reports, reopening them when a quantity changes', async () => {
    const { db, ids, own } = await getPolicyFixture()
    await asSuperuser(db)
    await db.exec(
      readFileSync(
        new URL('../backend/db/init/14_applyOperations.sql', import.meta.url),
        'utf8',
      ),
    )
    const stateOf = async (table: string, key: string, id: string) => {
      await asSuperuser(db)
      return (
        await db.query<{ validation_state: string | null }>(
          `SELECT validation_state FROM ${table} WHERE ${key} = $1`,
          [id],
        )
      ).rows[0].validation_state
    }
    const insertReports = async () => {
      const ids2 = { check: randomUUID(), action: randomUUID() }
      await asAppUser(db, ids.writer)
      await db.query(
        'INSERT INTO check_reports (place_check_report_id, place_id) VALUES ($1, $2)',
        [ids2.check, own.place],
      )
      await db.query(
        'INSERT INTO action_reports (place_action_report_id, place_id) VALUES ($1, $2)',
        [ids2.action, own.place],
      )
      return ids2
    }
    const decide = async (
      user: string,
      table: 'check_reports' | 'action_reports',
      rowId: string,
      draft: Record<string, unknown>,
      validationBase?: Record<string, string>,
    ) => {
      await asAppUser(db, user)
      return (
        await db.query<{ status: string }>(
          'SELECT status FROM apply_operations($1)',
          [
            JSON.stringify([
              {
                table,
                operation: 'update',
                rowIdName:
                  table === 'check_reports' ?
                    'place_check_report_id'
                  : 'place_action_report_id',
                rowId,
                draft,
                ...(validationBase ? { validationBase } : {}),
              },
            ]),
          ],
        )
      ).rows[0].status
    }

    // off by default: nothing is enrolled
    const off = await insertReports()
    expect(
      await stateOf('check_reports', 'place_check_report_id', off.check),
    ).toBeNull()

    await asAppUser(db, ids.designer)
    await db.query(
      `UPDATE project_users SET is_validator = true WHERE project_id = $1 AND email = 'reader@example.com'`,
      [own.project],
    )
    await asAppUser(db, ids.reader)
    await db.query(
      `UPDATE place_levels SET validate_check_reports = true, validate_action_reports = true
       WHERE project_id = $1 AND level = 1`,
      [own.project],
    )
    const report = await insertReports()
    expect(
      await stateOf('check_reports', 'place_check_report_id', report.check),
    ).toBe('to_validate')
    expect(
      await stateOf('action_reports', 'place_action_report_id', report.action),
    ).toBe('to_validate')

    // listed under the place, linked to the report's own form
    const { rows: scopes } = await db.query<{ id: string; count: number }>(
      validationScopeNavSql,
      [own.subproject, own.place, 'en'],
    )
    expect(scopes.filter((scope) => scope.id.endsWith('_reports'))).toEqual([
      expect.objectContaining({ id: 'action_reports', count: 1 }),
      expect.objectContaining({ id: 'check_reports', count: 1 }),
    ])
    const queued = (
      await db.query<ValidationQueueRow>(validationQueueSql, [
        own.subproject,
        ids.reader,
        'en',
        'open',
        'check_reports',
        '',
      ])
    ).rows
    expect(queued.map((row) => [row.row_id, row.can_validate])).toEqual([
      [report.check, true],
    ])
    expect(validationRecordUrl(queued[0])).toMatch(
      new RegExp(`/places/${own.place}/check-reports/${report.check}$`),
    )

    // a validator who only reads decides, but cannot edit the contents
    expect(
      await decide(ids.reader, 'check_reports', report.check, {
        validation_state: 'validated',
        data: { changed: true },
      }),
    ).toBe('permission')
    await asSuperuser(db)
    const base = await readValidationBase(db, 'check_reports', report.check)
    expect(
      await decide(
        ids.reader,
        'check_reports',
        report.check,
        { validation_state: 'validated', validation_comment: null },
        base,
      ),
    ).toBe('applied')
    expect(
      await stateOf('check_reports', 'place_check_report_id', report.check),
    ).toBe('validated')

    // a quantity is part of its report: what the validator saw is stale,
    // and the validated report is reopened
    const quantityId = randomUUID()
    await asAppUser(db, ids.writer)
    await db.query(
      'INSERT INTO check_report_quantities (place_check_report_quantity_id, place_check_report_id, quantity_integer) VALUES ($1, $2, 1)',
      [quantityId, report.check],
    )
    expect(
      await stateOf('check_reports', 'place_check_report_id', report.check),
    ).toBe('to_validate')
    expect(
      await decide(
        ids.reader,
        'check_reports',
        report.check,
        { validation_state: 'validated', validation_comment: null },
        base,
      ),
    ).toBe('stale')
    await asSuperuser(db)
    expect(
      Object.keys(await readValidationBase(db, 'check_reports', report.check)),
    ).toContain(quantityId)

    expect(
      await decide(ids.reader, 'action_reports', report.action, {
        validation_state: 'validated',
        validation_comment: null,
      }),
    ).toBe('applied')
    await asAppUser(db, ids.writer)
    await db.query(
      'INSERT INTO action_report_quantities (place_action_report_id, quantity_integer) VALUES ($1, 2)',
      [report.action],
    )
    expect(
      await stateOf('action_reports', 'place_action_report_id', report.action),
    ).toBe('to_validate')

    for (const [table, key, rowId, quantities] of [
      [
        'check_reports',
        'place_check_report_id',
        report.check,
        'check_report_quantities',
      ],
      [
        'action_reports',
        'place_action_report_id',
        report.action,
        'action_report_quantities',
      ],
    ] as const) {
      expect(
        await decide(ids.writer, table, rowId, {
          validation_state: 'validated',
        }),
      ).toBe('permission')
      expect(
        await decide(ids.reader, table, rowId, {
          validation_state: 'returned',
          validation_comment: 'Explain the quantity',
        }),
      ).toBe('applied')
      await asSuperuser(db)
      const beforeEdit = await readValidationBase(db, table, rowId)
      await asAppUser(db, ids.writer)
      await db.query(
        `UPDATE ${quantities} SET quantity_integer=5 WHERE ${key}=$1`,
        [rowId],
      )
      expect(await stateOf(table, key, rowId)).toBe('to_validate')
      expect(
        await decide(
          ids.reader,
          table,
          rowId,
          {
            validation_state: 'validated',
            validation_comment: null,
          },
          beforeEdit,
        ),
      ).toBe('stale')

      expect(
        await decide(ids.reader, table, rowId, {
          validation_state: 'validated',
          validation_comment: null,
        }),
      ).toBe('applied')
      await asSuperuser(db)
      const beforeDelete = await readValidationBase(db, table, rowId)
      await asAppUser(db, ids.writer)
      await db.query(`DELETE FROM ${quantities} WHERE ${key}=$1`, [rowId])
      expect(await stateOf(table, key, rowId)).toBe('to_validate')
      const afterDelete = await readValidationBase(db, table, rowId)
      expect(afterDelete).toHaveProperty(rowId)
      expect(Object.keys(afterDelete)).toHaveLength(
        Object.keys(beforeDelete).length - 1,
      )
      expect(
        await decide(
          ids.reader,
          table,
          rowId,
          {
            validation_state: 'validated',
            validation_comment: null,
          },
          beforeDelete,
        ),
      ).toBe('stale')
    }

    // the fixture is shared: leave it as the next test expects
    await asAppUser(db, ids.designer)
    await db.query(
      `UPDATE place_levels SET validate_check_reports = false, validate_action_reports = false
       WHERE project_id = $1 AND level = 1`,
      [own.project],
    )
    await db.query(
      `UPDATE project_users SET is_validator = false WHERE project_id = $1 AND email = 'reader@example.com'`,
      [own.project],
    )
    await asSuperuser(db)
  })

  it('uses the importing subproject for observation review, independently of assignment and authorship', async () => {
    const { db, ids, extra, own, other, rowId } = await getPolicyFixture()
    const importId = rowId('observation_imports', 'own', 'subproject')
    const make = async (placeId: string | null) =>
      (
        await db.query<{
          observation_id: string
          validation_state: string | null
        }>(
          'INSERT INTO observations (observation_import_id, place_id) VALUES ($1,$2) RETURNING observation_id,validation_state',
          [importId, placeId],
        )
      ).rows[0]
    await asAppUser(db, ids.designer)
    await db.query(
      'UPDATE projects SET validate_observations=false WHERE project_id=$1',
      [own.project],
    )
    const old = await make(null)
    await db.query(
      'UPDATE projects SET validate_observations=true WHERE project_id=$1',
      [own.project],
    )
    expect(
      (
        await db.query(
          'SELECT validation_state FROM observations WHERE observation_id=$1',
          [old.observation_id],
        )
      ).rows[0].validation_state,
    ).toBeNull()
    await asAppUser(db, extra.pinned)
    for (const placeId of [null, own.place]) {
      const { observation_id: id, validation_state } = await make(placeId)
      expect(validation_state).toBe('to_validate')
      await asSuperuser(db)
      expect(
        (await db.query(validateObservationSql, [id, extra.pinned])).rows[0]
          .allowed,
      ).toBe(true)
      await asAppUser(db, extra.pinned)
      expect(
        (
          await db.query(
            `UPDATE observations SET validation_state='validated' WHERE observation_id=$1
        RETURNING place_id,not_to_assign,validation_by`,
            [id],
          )
        ).rows[0],
      ).toEqual({
        place_id: placeId,
        not_to_assign: false,
        validation_by: 'pinned@example.com',
      })
      await asAppUser(db, ids.reader)
      await expect(
        db.query(
          `UPDATE observations SET validation_state='returned', validation_comment='verify source'
        WHERE observation_id=$1`,
          [id],
        ),
      ).rejects.toMatchObject({ code: '42501' })
      await asAppUser(db, ids.designer)
      await db.query(
        `UPDATE project_users SET is_validator=true WHERE project_id=$1 AND email='reader@example.com'`,
        [own.project],
      )
      await asAppUser(db, ids.reader)
      expect(
        (
          await db.query(
            `UPDATE observations SET validation_state='returned', validation_comment='verify source'
        WHERE observation_id=$1 RETURNING validation_by`,
            [id],
          )
        ).rows[0].validation_by,
      ).toBe('reader@example.com')
      await expect(
        db.query(
          `UPDATE observations SET validation_state='validated', not_to_assign=true WHERE observation_id=$1`,
          [id],
        ),
      ).rejects.toMatchObject({ code: '42501' })
      await asAppUser(db, ids.designer)
      await db.query(
        `UPDATE project_users SET is_validator=false WHERE project_id=$1 AND email='reader@example.com'`,
        [own.project],
      )
      await asAppUser(db, extra.pinned)
    }
    expect(
      (
        await db.query(
          `UPDATE observations SET validation_state='validated' WHERE observation_import_id IN
      (SELECT observation_import_id FROM observation_imports WHERE subproject_id=$1) RETURNING observation_id`,
          [other.subproject],
        )
      ).rows,
    ).toEqual([])
    await asSuperuser(db)
  })

  it('enrols only matching records of selected, enabled table views and counts overlapping views once', async () => {
    const { db, ids } = await createTestDb()
    const v1 = randomUUID(),
      v2 = randomUUID()
    const viewFilter = [
      { 'data.kind': { $eq: 'Survey' }, 'data.tags': { $any: ['rare', 2] } },
      { 'data.count': 0 },
    ]
    const candidates = [
      { kind: 'Survey', tags: ['rare'], count: 8, flag: false },
      { kind: 'survey', tags: ['rare'], count: 1, flag: true },
      { kind: 'Survey', tags: ['x', 2], count: 0 },
      { tags: ['x'], count: '0' },
    ]
    for (const id of [v1, v2])
      await db.query(
        `INSERT INTO table_views(table_view_id,project_id,table_name,filter)
      VALUES ($1,$2,'checks',$3)`,
        [id, ids.project, JSON.stringify(viewFilter)],
      )
    const create = async (data: Record<string, unknown>) =>
      (
        await db.query<{ check_id: string; validation_state: string | null }>(
          'INSERT INTO checks (place_id,data) VALUES ($1,$2) RETURNING check_id,validation_state',
          [ids.place, data],
        )
      ).rows[0]
    const old = await create(candidates[0])
    const switches = { [v1]: true, [v2]: true }
    await db.query(
      `INSERT INTO place_levels(project_id,level,table_views,validate_table_views) VALUES ($1,1,$2,$2)`,
      [ids.project, switches],
    )
    const rows = []
    for (const data of candidates) rows.push(await create(data))
    expect(rows.map((row) => row.validation_state)).toEqual([
      'to_validate',
      null,
      'to_validate',
      'to_validate',
    ])
    expect(
      (
        await db.query(
          'SELECT validation_state FROM checks WHERE check_id=$1',
          [old.check_id],
        )
      ).rows[0].validation_state,
    ).toBeNull()
    for (const filter of [
      viewFilter,
      [{ 'data.tags': { $all: ['x', 2] } }],
      [{ 'data.kind': { $ne: 'Survey' } }],
      [{ 'data.kind': 'rv' }],
      [{ 'data.flag': false }],
      [{ 'data.count': null }],
      [{ place_id: ids.place }],
    ]) {
      const expected = filterStringFromFilter(filter, 'c')
      expect(
        (
          await db.query(
            `SELECT c.check_id FROM checks c WHERE ps_validation.matches_row(c,$1)
        IS DISTINCT FROM ((${expected}) IS TRUE)`,
            [JSON.stringify(filter)],
          )
        ).rows,
      ).toEqual([])
    }
    const pending = () =>
      db.query(
        `SELECT row_id FROM ps_validation.records WHERE table_name='checks' AND validation_state='to_validate'`,
      )
    expect((await pending()).rows).toHaveLength(3)
    await db.query('UPDATE checks SET data=$1 WHERE check_id=$2', [
      candidates[0],
      rows[1].check_id,
    ])
    expect((await pending()).rows).toHaveLength(4)
    await db.query(
      `UPDATE place_levels SET table_views='{}' WHERE project_id=$1`,
      [ids.project],
    )
    expect((await pending()).rows).toEqual([])
    expect((await create(candidates[0])).validation_state).toBeNull()
    await db.close()
  })
})
