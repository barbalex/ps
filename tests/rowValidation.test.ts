import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import {
  asAppUser,
  asSuperuser,
  getPolicyFixture,
} from './helpers/rolePoliciesFixture.ts'
import { createTestDb } from './helpers/createTestDb.ts'
import { filterStringFromFilter } from '../backend/auth/rowFilterSql.mjs'
import { checkWritePermission } from '../src/modules/checkWritePermission.ts'
import {
  configureValidationSql,
  validatePlaceSql,
  validateObservationSql,
  offerValidationSetupSql,
} from '../src/modules/validationAccess.ts'

const setUser = async (
  db: Awaited<ReturnType<typeof createTestDb>>['db'],
  userId: string,
) => {
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify({ role: 'app_user', user_id: userId }),
  ])
}

describe('row validation', () => {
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
    await asAppUser(db, ids.designer)
    await db.query(
      `DELETE FROM place_roles WHERE place_id = $1 AND project_user_id IN
      (SELECT project_user_id FROM user_project_user_ids($2))`,
      [childPlace, ids.reader],
    )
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
