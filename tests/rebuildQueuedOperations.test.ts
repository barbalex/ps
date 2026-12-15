import {
  afterEach,
  beforeAll,
  beforeEach,
  afterAll,
  describe,
  expect,
  it,
} from 'vitest'

import { createTestDb } from './helpers/createTestDb.ts'
import { rebuildOperations } from '../src/modules/rebuildQueuedOperations.ts'
import type { QueuedOperation } from '../src/store.ts'
import healTableViewRenameSql from '../src/sql/healFilteredViewsRename.sql?raw'

/**
 * An operation queued before an app update names the schema of the version
 * that queued it. The queue is rebuilt to the local schema before its first
 * send: through the renames the schema has lived through, and without what
 * it no longer has.
 */

const DESIGNER = '00000000-0000-7000-8000-000000000003'
const LEVEL = '70000000-0000-7000-8000-000000000001'
const VIEW = '70000000-0000-7000-8000-000000000002'
const VIEW_CREATED_OFFLINE = '70000000-0000-7000-8000-000000000003'
const TIME = '2026-11-10T18:30:00.000Z'

type Result = { op_index: number; status: string; detail: string | null }

const setup = async () => {
  const { db, ids } = await createTestDb([
    '12_writePermissionTriggers.sql',
    '14_applyOperations.sql',
  ])
  return { db, ids }
}

/**
 * The database as it was before the rename of 11 November 2026: what the
 * heal does, undone.
 */
const toOldNames = (db: Awaited<ReturnType<typeof setup>>['db']) =>
  db.exec(`
    ALTER TABLE table_views RENAME TO filtered_views;
    ALTER TABLE filtered_views RENAME COLUMN table_view_id TO filtered_view_id;
    ALTER TABLE filtered_views RENAME CONSTRAINT table_views_pkey TO filtered_views_pkey;
    ALTER TABLE place_levels RENAME COLUMN table_views TO filtered_views;
  `)

const apply = async (
  db: Awaited<ReturnType<typeof setup>>['db'],
  operations: QueuedOperation[],
) =>
  (
    await db.query<Result>(`SELECT * FROM apply_operations($1::jsonb)`, [
      JSON.stringify(
        operations.map((operation) => ({
          table: operation.table,
          operation: operation.operation,
          rowIdName: operation.rowIdName,
          rowId: operation.rowId,
          draft: operation.draft,
          time: operation.time,
        })),
      ),
    ])
  ).rows

/** a level and its view, as a browser of the old version had them */
const seedOldRows = (
  db: Awaited<ReturnType<typeof setup>>['db'],
  project: string,
) =>
  db.exec(`
    SET electric.syncing TO 'true';
    INSERT INTO place_levels (place_level_id, project_id, level, name_singular_de, name_plural_de, filtered_views)
      VALUES ('${LEVEL}', '${project}', 1, 'Population', 'Populationen', '{}');
    INSERT INTO filtered_views (filtered_view_id, project_id, table_name, name_plural_de)
      VALUES ('${VIEW}', '${project}', 'places', 'Wiesen');
    SET electric.syncing TO DEFAULT;
  `)

describe('rebuildOperations', () => {
  describe('a database brought to the rename by the heal', () => {
    let ctx: Awaited<ReturnType<typeof setup>>

    beforeEach(async () => {
      ctx = await setup()
      await toOldNames(ctx.db)
      await seedOldRows(ctx.db, ctx.ids.project)
      // as SqlInitializer runs it on a load after the update
      await ctx.db.exec(healTableViewRenameSql)
    })

    afterEach(async () => {
      await ctx.db.close()
    })

    it('sends the operations of the old version under the new names, and they apply', async () => {
      const { db, ids } = ctx
      const queued: QueuedOperation[] = [
        // the old form: the level enables the view
        {
          id: 'op-1',
          time: TIME,
          table: 'place_levels',
          operation: 'update',
          rowIdName: 'place_level_id',
          rowId: LEVEL,
          draft: { filtered_views: { [VIEW]: true } },
          prev: { filtered_views: {}, updated_at: null, updated_by: null },
        },
        // the view edited by its old key
        {
          id: 'op-2',
          time: TIME,
          table: 'filtered_views',
          operation: 'update',
          rowIdName: 'filtered_view_id',
          rowId: VIEW,
          draft: { name_plural_de: 'Wiesen und Weiden' },
          prev: { name_plural_de: 'Wiesen' },
        },
        // a view created offline
        {
          id: 'op-3',
          time: TIME,
          table: 'filtered_views',
          operation: 'insert',
          draft: {
            filtered_view_id: VIEW_CREATED_OFFLINE,
            project_id: ids.project,
            table_name: 'places',
            name_plural_de: 'Auen',
          },
          prev: {
            filtered_view_id: VIEW_CREATED_OFFLINE,
            name_plural_de: 'Auen',
          },
        },
      ]

      const { operations, changed, report } = await rebuildOperations(
        db,
        queued,
      )

      expect(changed).toBe(true)
      expect(report).toEqual({ removed: [], reduced: [] })
      expect(operations[0]).toMatchObject({
        table: 'place_levels',
        draft: { table_views: { [VIEW]: true } },
        prev: { table_views: {} },
      })
      expect(operations[1]).toMatchObject({
        table: 'table_views',
        rowIdName: 'table_view_id',
      })
      expect(operations[2]).toMatchObject({
        table: 'table_views',
        draft: { table_view_id: VIEW_CREATED_OFFLINE, name_plural_de: 'Auen' },
        prev: { table_view_id: VIEW_CREATED_OFFLINE },
      })
      // what was not schema stays
      expect(operations[1]).toMatchObject({
        id: 'op-2',
        time: TIME,
        operation: 'update',
        rowId: VIEW,
        draft: { name_plural_de: 'Wiesen und Weiden' },
      })

      // through the server's function, the writer as PostgREST names it
      await db.exec(
        `SET request.jwt.claims = '{"role":"app_user","user_id":"${DESIGNER}"}';`,
      )
      const results = await apply(db, operations)
      expect(results.map((result) => result.status)).toEqual([
        'applied',
        'applied',
        'applied',
      ])
      const level = await db.query<{ table_views: string }>(
        `SELECT table_views::text FROM place_levels WHERE place_level_id = $1`,
        [LEVEL],
      )
      expect(level.rows[0]?.table_views).toBe(`{"${VIEW}": true}`)
      const views = await db.query<{ name_plural_de: string }>(
        `SELECT name_plural_de FROM table_views WHERE project_id = $1 ORDER BY name_plural_de`,
        [ids.project],
      )
      expect(views.rows.map((row) => row.name_plural_de)).toEqual([
        'Auen',
        'Wiesen und Weiden',
      ])
    })

    it('does not rename where the database kept the old name', async () => {
      const { db } = ctx
      // a database of the old version, before the heal
      await toOldNames(db)
      const queued: QueuedOperation[] = [
        {
          id: 'op-1',
          time: TIME,
          table: 'filtered_views',
          operation: 'update',
          rowIdName: 'filtered_view_id',
          rowId: VIEW,
          draft: { filtered_view_id: VIEW, name_plural_de: 'Auen' },
          prev: { name_plural_de: 'Wiesen' },
        },
      ]

      const { operations, changed, report } = await rebuildOperations(
        db,
        queued,
      )

      expect(changed).toBe(false)
      expect(report).toEqual({ removed: [], reduced: [] })
      expect(operations[0]).toBe(queued[0])
    })

    it('follows the rename of a table an operation addresses as a whole', async () => {
      const { db } = ctx
      const queued: QueuedOperation[] = [
        {
          id: 'all',
          time: TIME,
          table: 'filtered_views',
          operation: 'deleteAll',
        },
      ]

      const { operations } = await rebuildOperations(db, queued)

      expect(operations[0]).toMatchObject({
        id: 'all',
        table: 'table_views',
        operation: 'deleteAll',
      })
    })
  })

  // these write nothing: one database is enough
  describe('the current schema', () => {
    let ctx: Awaited<ReturnType<typeof setup>>

    beforeAll(async () => {
      ctx = await setup()
    })

    afterAll(async () => {
      await ctx.db.close()
    })

    const id = (
      name: string,
      operation: Omit<QueuedOperation, 'id' | 'time'>,
    ): QueuedOperation => ({
      id: name,
      time: TIME,
      ...operation,
    })

    it('returns an operation that fits as it is', async () => {
      const { db, ids } = ctx
      const queued = [
        id('fits', {
          table: 'places',
          operation: 'update',
          rowIdName: 'place_id',
          rowId: ids.place,
          draft: { name: 'Kept' },
          prev: { name: 'Before' },
        }),
        id('delete', {
          table: 'places',
          operation: 'delete',
          filters: [
            { function: 'eq', column: 'subproject_id', value: ids.subproject },
          ],
        }),
        id('many', {
          table: 'messages',
          operation: 'insertMany',
          draft: [{ message: 'one' }, { message: 'two' }],
        }),
      ]

      const { operations, changed, report } = await rebuildOperations(
        db,
        queued,
      )

      expect(changed).toBe(false)
      expect(report).toEqual({ removed: [], reduced: [] })
      expect(operations).toEqual(queued)
      // the very same objects: the queue is not rewritten for them
      operations.forEach((operation, index) =>
        expect(operation).toBe(queued[index]),
      )
    })

    it('leaves a validation reply alone', async () => {
      const { db, ids } = ctx
      const reply = id('reply', {
        table: 'checks',
        operation: 'validationReply',
        rowIdName: 'check_id',
        rowId: ids.action,
        draft: { body: 'looked at', resubmit: false },
      })

      const { operations } = await rebuildOperations(db, [reply])

      expect(operations[0]).toBe(reply)
    })

    it('takes out a field the schema does not have, and says so', async () => {
      const { db, ids } = ctx
      const queued = [
        id('partly', {
          table: 'places',
          operation: 'update',
          rowIdName: 'place_id',
          rowId: ids.place,
          draft: { gone: 'with the update', name: 'Kept' },
          prev: { gone: 'before', name: 'Before' },
        }),
      ]

      const { operations, changed, report } = await rebuildOperations(
        db,
        queued,
      )

      expect(changed).toBe(true)
      expect(operations[0]?.draft).toEqual({ name: 'Kept' })
      // the revert target keeps what it had: nothing is sent of it
      expect(operations[0]?.prev).toEqual({ gone: 'before', name: 'Before' })
      expect(report).toEqual({
        removed: [],
        reduced: [{ table: 'places', operation: 'update', fields: ['gone'] }],
      })
    })

    it('removes an operation with nothing left to apply, and says so', async () => {
      const { db, ids } = ctx
      const queued = [
        // a field the schema does not have, alone
        id('update', {
          table: 'places',
          operation: 'update',
          rowIdName: 'place_id',
          rowId: ids.place,
          draft: { gone: 'with the update' },
        }),
        // the row's key is gone: no row to address
        id('key', {
          table: 'places',
          operation: 'delete',
          rowIdName: 'gone_id',
          rowId: ids.place,
        }),
        // so is the column a filter compares
        id('filter', {
          table: 'places',
          operation: 'delete',
          filters: [{ function: 'eq', column: 'gone', value: 1 }],
        }),
        id('one-filter', {
          table: 'places',
          operation: 'update',
          filter: { function: 'eq', column: 'gone', value: 1 },
          draft: { name: 'Kept' },
        }),
        // a table the schema does not have
        id('table', { table: 'no_such_table', operation: 'deleteAll' }),
        // one that fits, between them
        id('fits', {
          table: 'places',
          operation: 'update',
          rowIdName: 'place_id',
          rowId: ids.place,
          draft: { name: 'Kept' },
        }),
      ]

      const { operations, changed, report } = await rebuildOperations(
        db,
        queued,
      )

      expect(changed).toBe(true)
      expect(operations.map((operation) => operation.id)).toEqual(['fits'])
      expect(report.removed).toEqual([
        { table: 'places', operation: 'update' },
        { table: 'places', operation: 'delete' },
        { table: 'places', operation: 'delete' },
        { table: 'places', operation: 'update' },
        { table: 'no_such_table', operation: 'deleteAll' },
      ])
      expect(report.reduced).toEqual([])
    })

    it('drops the entries of a many-operation left without a field', async () => {
      const { db } = ctx
      const gone = { gone: 'with the update' }
      const kept = { message: 'one' }
      const queued = [
        id('many', {
          table: 'messages',
          operation: 'insertMany',
          draft: [gone, kept, gone],
        }),
        id('many-gone', {
          table: 'messages',
          operation: 'upsertMany',
          draft: [gone],
        }),
      ]

      const { operations, report } = await rebuildOperations(db, queued)

      expect(operations.map((operation) => operation.id)).toEqual(['many'])
      expect(operations[0]?.draft).toEqual([kept])
      expect(report).toEqual({
        removed: [{ table: 'messages', operation: 'upsertMany' }],
        reduced: [
          {
            table: 'messages',
            operation: 'insertMany',
            fields: ['gone', 'gone'],
          },
        ],
      })
    })

    it('does not count a generated column', async () => {
      const { db, ids } = ctx
      const queued = [
        id('group', {
          table: 'field_groups',
          operation: 'insert',
          draft: {
            field_group_id: '70000000-0000-7000-8000-000000000011',
            project_id: ids.project,
            table_name: 'places',
            name: 'Kern',
            // generated from the name: the server leaves it out by design
            label: 'Kern',
          },
        }),
      ]

      const { operations, changed, report } = await rebuildOperations(
        db,
        queued,
      )

      expect(changed).toBe(true)
      expect(operations[0]?.draft).toEqual({
        field_group_id: '70000000-0000-7000-8000-000000000011',
        project_id: ids.project,
        table_name: 'places',
        name: 'Kern',
      })
      expect(report).toEqual({ removed: [], reduced: [] })
    })

    it('lets the field an update names by column go with its column', async () => {
      const { db, ids } = ctx
      const queued = [
        id('by-column', {
          table: 'places',
          operation: 'update',
          rowIdName: 'place_id',
          rowId: ids.place,
          column: 'gone',
          newValue: 'with the update',
          draft: { gone: 'with the update', name: 'Kept' },
        }),
      ]

      const { operations, report } = await rebuildOperations(db, queued)

      expect(operations[0]).toMatchObject({
        id: 'by-column',
        draft: { name: 'Kept' },
      })
      expect(operations[0]).not.toHaveProperty('column')
      expect(operations[0]).not.toHaveProperty('newValue')
      expect(report.reduced).toEqual([
        { table: 'places', operation: 'update', fields: ['gone'] },
      ])
    })

    it('renames what the schema renamed, where a name is older than it', async () => {
      const { db } = ctx
      // a queue from before the rename, in a browser whose database is new:
      // the catalog has the new names only
      const queued = [
        id('level', {
          table: 'place_levels',
          operation: 'update',
          filter: { function: 'eq', column: 'filtered_views', value: '{}' },
          draft: { filtered_views: {} },
          prev: { filtered_views: {} },
        }),
        // the field itself is not one of the renames: it is gone
        id('gone', {
          table: 'place_levels',
          operation: 'update',
          rowIdName: 'place_level_id',
          rowId: LEVEL,
          draft: { views: {} },
        }),
      ]

      const { operations, report } = await rebuildOperations(db, queued)

      expect(operations.map((operation) => operation.id)).toEqual(['level'])
      expect(operations[0]).toMatchObject({
        filter: { function: 'eq', column: 'table_views', value: '{}' },
        draft: { table_views: {} },
        prev: { table_views: {} },
      })
      expect(report.removed).toEqual([
        { table: 'place_levels', operation: 'update' },
      ])
    })

    it('answers an empty queue with nothing read', async () => {
      const { operations, changed, report } = await rebuildOperations(
        ctx.db,
        [],
      )

      expect(operations).toEqual([])
      expect(changed).toBe(false)
      expect(report).toEqual({ removed: [], reduced: [] })
    })
  })
})
