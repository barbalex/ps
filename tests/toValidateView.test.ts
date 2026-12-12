import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { v7 as uuidv7 } from 'uuid'

import {
  setToValidateViewShown,
  toValidateFilter,
} from '../src/modules/toValidateView.ts'
import { filterStringFromFilter } from '../src/modules/rowFilterSql.mjs'

/**
 * The validation dialog's switch "show the To validate view in the tree":
 * one view per table and project, reused by every level, enabled per level.
 */

type Db = Awaited<
  ReturnType<typeof import('./helpers/createTestDb.ts').createTestDb>
>['db']

let db: Db
let projectId: string
let placeId: string
const levelIds = { 1: uuidv7(), 2: uuidv7() }
const addOperation = vi.fn()

const asSyncing = (sql: string, params: unknown[] = []) =>
  db.transaction(async (tx) => {
    await tx.exec("SET LOCAL electric.syncing = 'true'")
    await tx.query(sql, params)
  })

const level = async (n: 1 | 2) =>
  (
    await db.query<{
      place_level_id: string
      table_views: Record<string, boolean> | null
    }>(
      'SELECT place_level_id, table_views FROM place_levels WHERE place_level_id = $1',
      [levelIds[n]],
    )
  ).rows[0]

const checkViews = async () =>
  (
    await db.query<{
      table_view_id: string
      filter: unknown
      name_plural_de: string | null
      name_plural_en: string | null
      name_plural_fr: string | null
      name_plural_it: string | null
    }>(
      `SELECT table_view_id, filter, name_plural_de, name_plural_en, name_plural_fr, name_plural_it
         FROM table_views WHERE project_id = $1 AND table_name = 'checks' ORDER BY sort`,
      [projectId],
    )
  ).rows

const show = async (n: 1 | 2, shown: boolean) =>
  setToValidateViewShown({
    db,
    addOperation,
    projectId,
    level: await level(n),
    tableName: 'checks',
    show: shown,
  })

beforeAll(async () => {
  const { createTestDb } = await import('./helpers/createTestDb.ts')
  const fixture = await createTestDb()
  db = fixture.db
  projectId = fixture.ids.project
  placeId = fixture.ids.place
  await asSyncing('DELETE FROM place_levels WHERE project_id = $1', [projectId])
  for (const n of [1, 2] as const) {
    await asSyncing(
      'INSERT INTO place_levels (place_level_id, project_id, level, checks) VALUES ($1, $2, $3, true)',
      [levelIds[n], projectId, n],
    )
  }
}, 120_000)

beforeEach(async () => {
  addOperation.mockClear()
  await asSyncing('DELETE FROM table_views WHERE project_id = $1', [projectId])
  await asSyncing(
    `UPDATE place_levels SET table_views = '{}' WHERE project_id = $1`,
    [projectId],
  )
})

afterAll(async () => {
  await db?.close()
})

describe('setToValidateViewShown', () => {
  it('creates the view once, named in every language, and enables it per level', async () => {
    await show(1, true)
    const [view] = await checkViews()
    expect(await checkViews()).toHaveLength(1)
    expect(view).toMatchObject({
      filter: toValidateFilter,
      name_plural_de: 'Zu validieren',
      name_plural_en: 'To validate',
      name_plural_fr: 'À valider',
      name_plural_it: 'Da validare',
    })
    expect((await level(1)).table_views).toEqual({ [view.table_view_id]: true })
    expect(addOperation.mock.calls.map(([op]) => [op.table, op.operation])).toEqual([
      ['table_views', 'insert'],
      ['place_levels', 'update'],
    ])

    // the second level reuses it
    addOperation.mockClear()
    await show(2, true)
    expect(await checkViews()).toHaveLength(1)
    expect((await level(2)).table_views).toEqual({ [view.table_view_id]: true })
    expect(addOperation.mock.calls.map(([op]) => op.table)).toEqual([
      'place_levels',
    ])

    // hiding it on one level leaves the view and the other level alone
    await show(1, false)
    expect(await checkViews()).toHaveLength(1)
    expect((await level(1)).table_views).toEqual({ [view.table_view_id]: false })
    expect((await level(2)).table_views).toEqual({ [view.table_view_id]: true })
  })

  it("reuses a designer's own view with that filter, and leaves other views alone", async () => {
    const own = uuidv7()
    const other = uuidv7()
    await asSyncing(
      `INSERT INTO table_views (table_view_id, project_id, table_name, sort, filter, name_plural_de)
       VALUES ($1, $3, 'checks', 1, $4, 'Offen'), ($2, $3, 'checks', 2, '[{"validation_state":{"$eq":"returned"}}]', 'Zurück')`,
      [own, other, projectId, JSON.stringify(toValidateFilter)],
    )
    await asSyncing(
      'UPDATE place_levels SET table_views = $1 WHERE place_level_id = $2',
      [{ [other]: true }, levelIds[1]],
    )

    await show(1, true)
    expect(await checkViews()).toHaveLength(2)
    expect((await level(1)).table_views).toEqual({ [other]: true, [own]: true })

    await show(1, false)
    expect((await level(1)).table_views).toEqual({ [other]: true, [own]: false })
  })

  it('lists exactly the rows to validate, as the tree counts them', async () => {
    await show(1, true)
    const [view] = await checkViews()
    for (const state of ['to_validate', 'to_validate', 'validated', 'returned', null]) {
      await asSyncing(
        'INSERT INTO checks (check_id, place_id, validation_state) VALUES ($1, $2, $3)',
        [uuidv7(), placeId, state],
      )
    }
    const res = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM checks WHERE place_id = $1 AND ${filterStringFromFilter(view.filter as never)}`,
      [placeId],
    )
    expect(res.rows[0].count).toBe(2)
  })

  it('keeps the checks and actions views independent on the same level', async () => {
    await show(1, true)
    const [checkView] = await checkViews()
    const showActions = async (shown: boolean) =>
      setToValidateViewShown({
        db,
        addOperation,
        projectId,
        level: await level(1),
        tableName: 'actions',
        show: shown,
      })

    await showActions(true)
    const { rows: actionViews } = await db.query<{
      table_view_id: string
      filter: unknown
    }>(
      `SELECT table_view_id, filter FROM table_views
       WHERE project_id = $1 AND table_name = 'actions'`,
      [projectId],
    )
    expect(actionViews).toHaveLength(1)
    const actionView = actionViews[0]
    expect(actionView.filter).toEqual(toValidateFilter)
    expect((await level(1)).table_views).toEqual({
      [checkView.table_view_id]: true,
      [actionView.table_view_id]: true,
    })

    await showActions(false)
    expect((await level(1)).table_views).toEqual({
      [checkView.table_view_id]: true,
      [actionView.table_view_id]: false,
    })
  })
})
