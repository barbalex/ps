import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'
import { deleteRowsFromDb } from '../src/modules/deleteRow.ts'
import {
  columnsForRestore,
  undoDeleteAtom,
  undoDeleteRow,
} from '../src/modules/undoDelete.ts'
import { captureCascadeClosure } from '../src/modules/cascadeDelete.ts'
import {
  addOperationAtom,
  operationsQueueAtom,
  pgliteDbAtom,
  store,
} from '../src/store.ts'

let fixture: TestFixture

const checkId = '70000000-0000-7000-8000-0000000000e1'

beforeAll(async () => {
  fixture = await createTestDb()
  await fixture.db.exec(`
    INSERT INTO checks (check_id, place_id) VALUES
      ('${checkId}', '${fixture.ids.place}');
  `)
})

afterAll(async () => {
  await fixture.db.close()
})

describe('deleteRowsFromDb', () => {
  it('deletes the row locally and queues a delete operation with prev', async () => {
    const addOperation = vi
      .fn<Parameters<typeof deleteRowsFromDb>[1]>()
      .mockResolvedValue(undefined)

    await deleteRowsFromDb(fixture.db, addOperation, {
      table: 'checks',
      rowIdName: 'check_id',
      rowIds: [checkId],
    })

    const res = await fixture.db.query(
      `SELECT * FROM checks WHERE check_id = $1`,
      [checkId],
    )
    expect(res.rows.length).toBe(0)

    expect(addOperation).toHaveBeenCalledTimes(1)
    const op = addOperation.mock.calls[0][0]
    expect(op.table).toBe('checks')
    expect(op.rowIdName).toBe('check_id')
    expect(op.rowId).toBe(checkId)
    expect(op.operation).toBe('delete')
    expect(op.prev.check_id).toBe(checkId)
  })

  it('does not throw when the row does not exist', async () => {
    const addOperation = vi
      .fn<Parameters<typeof deleteRowsFromDb>[1]>()
      .mockResolvedValue(undefined)

    // with a mocked addOperation the queued-op lookup finds nothing, so the
    // flow reports failure instead of publishing an undo — key point: no throw
    await expect(
      deleteRowsFromDb(fixture.db, addOperation, {
        table: 'checks',
        rowIdName: 'check_id',
        rowIds: ['70000000-0000-7000-8000-0000000000e2'],
      }),
    ).resolves.toBe('failed')
    expect(addOperation).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'delete', prev: {} }),
    )
  })
})

describe('columnsForRestore', () => {
  it('keeps only the sync shape columns that exist in prev', () => {
    // label is GENERATED (never restorable by insert), sys_period is
    // managed by the history trigger, unknown_col is not part of the shape
    const prev = {
      place_check_report_id: 'x',
      place_id: 'p',
      year: 2021,
      data: null,
      label: '2021',
      sys_period: '[,)',
      created_at: 't',
      updated_at: 't',
      updated_by: 'me',
      unknown_col: 1,
    }
    expect(columnsForRestore('check_reports', prev)).toEqual([
      'place_check_report_id',
      'place_id',
      'year',
      'data',
      'created_at',
      'updated_at',
      'updated_by',
    ])
  })

  it('returns empty for tables without a sync shape', () => {
    expect(columnsForRestore('no_such_table', { a: 1 })).toEqual([])
  })
})

describe('cascade capture + undo restore', () => {
  const placeId = '30000000-0000-7000-8000-0000000000e5'
  const checkId = '70000000-0000-7000-8000-0000000000e6'
  const quantityId = '70000000-0000-7000-8000-0000000000e7'
  // level-2 child place with its own check: the parent_id FK cascades,
  // so deleting the level-1 place takes the whole subtree with it
  const childPlaceId = '30000000-0000-7000-8000-0000000000e8'
  const childCheckId = '70000000-0000-7000-8000-0000000000e9'

  beforeAll(async () => {
    await fixture.db.exec(`
      INSERT INTO places (place_id, subproject_id, level, name) VALUES
        ('${placeId}', '${fixture.ids.subproject}', 1, 'cascade roundtrip place');
      INSERT INTO checks (check_id, place_id) VALUES
        ('${checkId}', '${placeId}');
      INSERT INTO check_quantities (check_quantity_id, check_id, quantity_integer) VALUES
        ('${quantityId}', '${checkId}', 42);
      INSERT INTO places (place_id, subproject_id, parent_id, level, name) VALUES
        ('${childPlaceId}', '${fixture.ids.subproject}', '${placeId}', 2, 'cascade roundtrip child');
      INSERT INTO checks (check_id, place_id) VALUES
        ('${childCheckId}', '${childPlaceId}');
    `)
    // undoDeleteRow reads the db from the store
    store.set(pgliteDbAtom, fixture.db)
  })

  const countWhere = async (table: string, col: string, id: string) => {
    const res = await fixture.db.query(
      `SELECT count(*)::int AS c FROM ${table} WHERE ${col} = $1`,
      [id],
    )
    return res.rows[0].c as number
  }

  it('captures the cascade breadth-first, roles tables first', async () => {
    const closure = await captureCascadeClosure(fixture.db, {
      table: 'places',
      rowIdName: 'place_id',
      rowId: placeId,
    })
    const tables = closure.map((l) => l.table)
    expect(tables[0]).toBe('places')
    expect(tables).toContain('checks')
    expect(tables).toContain('check_quantities')
    expect(tables).toContain('places') // the level-2 child place cascades too
    // children come after their parents: the child place's checks must sit
    // behind the child place
    const levels = closure.flatMap((l, level) =>
      l.rows.map(() => ({ table: l.table, level })),
    )
    const childPlaceLevel = levels.find(
      (x) => x.table === 'places' && x.level > 0,
    )!.level
    const childCheckLevel = levels.filter(
      (x) => x.table === 'checks' && x.level > childPlaceLevel,
    ).length
    expect(childCheckLevel).toBeGreaterThan(0)
  })

  it('deleting cascades locally and undo restores every level', async () => {
    const closure = await captureCascadeClosure(fixture.db, {
      table: 'places',
      rowIdName: 'place_id',
      rowId: placeId,
    })

    // the local delete cascades: the whole subtree is gone
    await fixture.db.query(`DELETE FROM places WHERE place_id = $1`, [placeId])
    expect(await countWhere('places', 'place_id', placeId)).toBe(0)
    expect(await countWhere('places', 'place_id', childPlaceId)).toBe(0)
    expect(await countWhere('checks', 'check_id', checkId)).toBe(0)
    expect(await countWhere('checks', 'check_id', childCheckId)).toBe(0)
    expect(
      await countWhere('check_quantities', 'check_quantity_id', quantityId),
    ).toBe(0)

    await undoDeleteRow({
      table: 'places',
      rowIdName: 'place_id',
      rowIds: [placeId],
      opIds: ['test-op'],
      closure,
      label: 'cascade roundtrip place',
      time: 1,
    })

    // parent, child place, checks and grandchild are restored
    expect(await countWhere('places', 'place_id', placeId)).toBe(1)
    expect(await countWhere('places', 'place_id', childPlaceId)).toBe(1)
    expect(await countWhere('checks', 'check_id', checkId)).toBe(1)
    expect(await countWhere('checks', 'check_id', childCheckId)).toBe(1)
    expect(
      await countWhere('check_quantities', 'check_quantity_id', quantityId),
    ).toBe(1)

    // compensating insert ops are queued for sync (parent + both children;
    // single-row levels enqueue as insert, not insertMany)
    const insertOps = store
      .get(operationsQueueAtom)
      .filter((o) => o.operation === 'insert' || o.operation === 'insertMany')
    const insertTables = insertOps.map((o) => o.table)
    expect(insertTables).toContain('places')
    expect(insertTables).toContain('checks')
    expect(insertTables).toContain('check_quantities')
  })

  it('leaves general role rows to the insert trigger, restores specific ones', async () => {
    const parent = '30000000-0000-7000-8000-0000000000f1'
    const child = '30000000-0000-7000-8000-0000000000f2'
    const specificRole = '30000000-0000-7000-8000-0000000000f3'
    await fixture.db.exec(`
      INSERT INTO places (place_id, subproject_id, level, name) VALUES
        ('${parent}', '${fixture.ids.subproject}', 1, 'roles place');
      INSERT INTO places (place_id, subproject_id, parent_id, level, name) VALUES
        ('${child}', '${fixture.ids.subproject}', '${parent}', 2, 'roles child');
      SET electric.syncing TO 'true';
      INSERT INTO place_roles (place_role_id, place_id, project_user_id, role)
      SELECT '${specificRole}', '${parent}', project_user_id, 'read-specific'
      FROM project_users
      WHERE project_id = '${fixture.ids.project}' AND email = 'stranger@example.com';
      SET electric.syncing TO DEFAULT;
    `)
    // the places insert trigger gave both places the subproject's general roles
    const generalRoles = async (placeId: string) => {
      const res = await fixture.db.query(
        `SELECT count(*)::int AS c FROM place_roles
        WHERE place_id = $1 AND role <> 'read-specific'`,
        [placeId],
      )
      return res.rows[0].c as number
    }
    const generalBefore = await generalRoles(parent)
    expect(generalBefore).toBeGreaterThan(0)

    const closure = await captureCascadeClosure(fixture.db, {
      table: 'places',
      rowIdName: 'place_id',
      rowId: parent,
    })
    const capturedRoles = closure
      .filter((level) => level.table === 'place_roles')
      .flatMap((level) => level.rows)
    // the capture holds the general rows and the specific one
    expect(capturedRoles.length).toBeGreaterThan(generalBefore)
    expect(capturedRoles.map((row) => row.place_role_id)).toContain(
      specificRole,
    )

    await fixture.db.query(`DELETE FROM places WHERE place_id = $1`, [parent])
    expect(await generalRoles(parent)).toBe(0)

    // re-inserting the place makes the trigger re-create the general rows
    // under new ids: the undo must step over them, not fight them
    const consoleError = vi.spyOn(console, 'error').mockReturnValue(undefined)
    await undoDeleteRow({
      table: 'places',
      rowIdName: 'place_id',
      rowIds: [parent],
      opIds: [],
      closure,
      label: 'roles place',
      time: 1,
    })
    // read before mockRestore, which clears the recorded calls
    const failedRestores = consoleError.mock.calls.filter((call) =>
      String(call[0]).includes('could not restore'),
    )
    consoleError.mockRestore()
    expect(failedRestores).toEqual([])

    // general roles are back on both places, made by the trigger
    expect(await generalRoles(parent)).toBe(generalBefore)
    expect(await generalRoles(child)).toBeGreaterThan(0)
    // the specific role is back under its own id
    const specific = await fixture.db.query(
      `SELECT role::text FROM place_roles WHERE place_role_id = $1`,
      [specificRole],
    )
    expect(specific.rows).toEqual([{ role: 'read-specific' }])

    // and it is the only role row queued for the server: the general ones
    // are created by the server's copy of the trigger, and inserting them
    // would collide (or be refused for the owner role)
    const roleOps = store
      .get(operationsQueueAtom)
      .filter((o) => o.table === 'place_roles')
    expect(roleOps).toHaveLength(1)
    expect(roleOps[0].operation).toBe('insert')
    expect(roleOps[0].draft).toMatchObject({ place_role_id: specificRole })
  })
})

describe('bulk delete + undo restore', () => {
  // three sibling checks; the first two carry a quantity each, so their
  // delete cascades
  const checks = ['f1', 'f2', 'f3'].map(
    (suffix) => `70000000-0000-7000-8000-0000000000${suffix}`,
  )
  const quantities = ['e1', 'e2'].map(
    (suffix) => `70000000-0000-7000-8000-0000000000${suffix}`,
  )

  beforeAll(async () => {
    await fixture.db.exec(`
      INSERT INTO checks (check_id, place_id) VALUES
        ('${checks[0]}', '${fixture.ids.place}'),
        ('${checks[1]}', '${fixture.ids.place}'),
        ('${checks[2]}', '${fixture.ids.place}');
      INSERT INTO check_quantities (check_quantity_id, check_id, quantity_integer) VALUES
        ('${quantities[0]}', '${checks[0]}', 1),
        ('${quantities[1]}', '${checks[1]}', 2);
    `)
    store.set(pgliteDbAtom, fixture.db)
  })

  const countWhere = async (table: string, col: string, id: string) => {
    const res = await fixture.db.query(
      `SELECT count(*)::int AS c FROM ${table} WHERE ${col} = $1`,
      [id],
    )
    return res.rows[0].c as number
  }
  const closureOf = (rowIds: string[]) =>
    captureCascadeClosure(fixture.db, {
      table: 'checks',
      rowIdName: 'check_id',
      rowId: rowIds,
    })
  // queue through the real store, as addOperationAtom does in the app
  const queueOperation: Parameters<typeof deleteRowsFromDb>[1] = (op) =>
    store.set(addOperationAtom, op)
  const opsFor = (table: string, operation: string, rowIds?: string[]) =>
    store
      .get(operationsQueueAtom)
      .filter(
        (o) =>
          o.table === table &&
          o.operation === operation &&
          (!rowIds || rowIds.includes(String(o.rowId))),
      )

  it('captures several roots in one closure, each cascade level once', async () => {
    const closure = await closureOf(checks.slice(0, 2))
    // level 0 holds both rows themselves
    expect(closure[0].table).toBe('checks')
    expect(closure[0].rows.map((row) => row.check_id).sort()).toEqual(
      checks.slice(0, 2).sort(),
    )
    // one level for the quantities of both checks
    expect(closure[1].table).toBe('check_quantities')
    expect(closure[1].rows).toHaveLength(2)
    expect(closure).toHaveLength(2)
  })

  it('captures nothing for no rows', async () => {
    expect(await closureOf([])).toEqual([])
  })

  it('queues one delete per row and undo restores the whole selection', async () => {
    const rowIds = checks.slice(0, 2)
    const closure = await closureOf(rowIds)
    await expect(
      deleteRowsFromDb(
        fixture.db,
        queueOperation,
        { table: 'checks', rowIdName: 'check_id', rowIds },
        { closure, label: '2 Einträge' },
      ),
    ).resolves.toBe('deleted')

    // gone locally, quantities included
    for (const id of rowIds) {
      expect(await countWhere('checks', 'check_id', id)).toBe(0)
    }
    for (const id of quantities) {
      expect(
        await countWhere('check_quantities', 'check_quantity_id', id),
      ).toBe(0)
    }
    // one queued delete op per row
    const deleteOps = opsFor('checks', 'delete', rowIds)
    expect(deleteOps).toHaveLength(2)
    expect(deleteOps.map((o) => o.prev?.check_id).sort()).toEqual(
      [...rowIds].sort(),
    )

    // one undo context covers the selection
    const undo = store.get(undoDeleteAtom)
    expect([...(undo?.rowIds ?? [])].sort()).toEqual([...rowIds].sort())
    expect([...(undo?.opIds ?? [])].sort()).toEqual(
      deleteOps.map((o) => o.id).sort(),
    )

    await undoDeleteRow(undo!)
    for (const [index, id] of rowIds.entries()) {
      expect(await countWhere('checks', 'check_id', id)).toBe(1)
      expect(
        await countWhere(
          'check_quantities',
          'check_quantity_id',
          quantities[index],
        ),
      ).toBe(1)
    }
    // the unsynced deletes are dropped from the queue, compensating
    // inserts are queued instead (one insertMany per level)
    expect(opsFor('checks', 'delete', rowIds)).toHaveLength(0)
    expect(store.get(undoDeleteAtom)).toBeNull()
    const inserts = store
      .get(operationsQueueAtom)
      .filter((o) => o.operation === 'insertMany')
    expect(inserts.map((o) => o.table)).toContain('checks')
    expect(inserts.map((o) => o.table)).toContain('check_quantities')
  })

  it('stops at the first row that is not queued', async () => {
    // addOperationAtom queues nothing when the role is insufficient
    const addOperation = vi
      .fn<Parameters<typeof deleteRowsFromDb>[1]>()
      .mockImplementationOnce(queueOperation)
      .mockResolvedValue(undefined)
    const closure = await closureOf(checks)

    await expect(
      deleteRowsFromDb(
        fixture.db,
        addOperation,
        { table: 'checks', rowIdName: 'check_id', rowIds: checks },
        { closure, label: '3 Einträge' },
      ),
    ).resolves.toBe('deleted')

    // the first row went through, the rest was left alone
    expect(addOperation).toHaveBeenCalledTimes(2)
    expect(opsFor('checks', 'delete', checks)).toHaveLength(1)
    expect(store.get(undoDeleteAtom)?.rowIds).toEqual([checks[0]])

    // undo publishes only the queued row, but its closure covers all roots:
    // the second row (deleted locally, never queued) comes back with it
    const undo = store.get(undoDeleteAtom)!
    await undoDeleteRow(undo)
    for (const id of checks) {
      expect(await countWhere('checks', 'check_id', id)).toBe(1)
    }
    for (const id of quantities) {
      expect(
        await countWhere('check_quantities', 'check_quantity_id', id),
      ).toBe(1)
    }
  })
})
