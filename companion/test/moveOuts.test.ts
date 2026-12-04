import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { PGlite, Transaction } from '@electric-sql/pglite'
import type {
  ShapeToTableOptions,
  SyncShapesToTablesOptions,
  SyncShapesToTablesResult,
} from '@electric-sql/pglite-sync'
import { afterEach, describe, expect, it } from 'vitest'

import { openDatabase } from '../src/agent/database.ts'
import { clearForRefetch } from '../src/shared/syncRefetch.ts'
import { startMoveOuts, type MoveOuts } from '../src/shared/syncMoveOuts.ts'
import {
  keyOf,
  row,
  startShapeService,
  type ShapeService,
} from './shapeService.ts'

// the real, patched library against a stand-in for the shape service: two
// tables, two shapes, one stage
const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

// pglite-sync registers syncShapesToTables under the `electric` namespace
type ElectricDb = PGlite & {
  electric: {
    syncShapesToTables: (
      options: SyncShapesToTablesOptions,
    ) => Promise<SyncShapesToTablesResult>
  }
}
const schema = {
  id: { type: 'uuid', not_null: true, pk_index: 0 },
  name: { type: 'text' },
  alpha_id: { type: 'uuid' },
}

const databases: PGlite[] = []
const services: ShapeService[] = []
afterEach(async () => {
  for (const db of databases.splice(0)) await db.close()
  for (const service of services.splice(0)) await service.close()
})

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** polls until the condition holds; false after the time */
const until = async (condition: () => Promise<boolean>, ms = 10_000) => {
  const begin = Date.now()
  while (Date.now() - begin < ms) {
    if (await condition()) return true
    await sleep(25)
  }
  return condition()
}

/** a database with the two tables, the service behind them, and the sync */
const setUp = async (dataDir?: string) => {
  const service = await startShapeService()
  services.push(service)
  const db = await openDatabase(dataDir)
  databases.push(db)
  // what refers to a row of alpha stays: the key is without an action
  await db.exec(`
    CREATE TABLE alpha (id uuid PRIMARY KEY, name text NOT NULL);
    CREATE TABLE beta (
      id uuid PRIMARY KEY,
      alpha_id uuid NOT NULL REFERENCES alpha(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED,
      name text NOT NULL
    );
  `)
  service.addTable('alpha', schema)
  service.addTable('beta', schema)
  const shapeOf = (table: string): ShapeToTableOptions => ({
    shape: { url: service.url, params: { table } },
    table,
    primaryKey: ['id'],
    onMustRefetch: (tx: Transaction) => clearForRefetch(tx, table),
  })
  const shapes = { alpha: shapeOf('alpha'), beta: shapeOf('beta') }
  const moveOuts = await startMoveOuts(db, shapes)
  return { service, db, shapes, moveOuts }
}

const start = async (
  db: PGlite,
  shapes: Record<string, ShapeToTableOptions>,
  moveOuts: MoveOuts,
  errors: unknown[],
) => {
  const applied: boolean[] = []
  const sync = await (db as ElectricDb).electric.syncShapesToTables({
    shapes,
    key: 'move-outs-test',
    initialInsertMethod: 'json',
    onMessages: moveOuts.onMessages,
    onApplied: moveOuts.onApplied,
    onInitialSync: () => {
      applied[0] = true
    },
    onError: (error) => errors.push(error),
  } as SyncShapesToTablesOptions)
  await until(async () => sync.isUpToDate && applied[0] === true)
  return sync
}

const ids = (db: PGlite, table: string) =>
  db
    .query<{ id: string }>(`SELECT id FROM ${table} ORDER BY id`)
    .then(({ rows }) => rows.map((row) => row.id.slice(-4)))

const tags = (db: PGlite, shape: string) =>
  db
    .query<{ key: string; tags: string[]; active: boolean[] | null }>(
      `SELECT key, tags, active FROM ps_sync.shape_tags WHERE shape = $1 ORDER BY key`,
      [shape],
    )
    .then(({ rows }) =>
      rows.map((row) => ({
        id: String(
          JSON.parse(row.key.slice(row.key.lastIndexOf('/') + 1)),
        ).slice(-4),
        tags: row.tags,
        active: row.active,
      })),
    )

describe('the rows that leave a shape', () => {
  it('go from their table when the move-out leaves them without a tag — and only they', async () => {
    const { service, db, shapes, moveOuts } = await setUp()
    service.setSnapshot('alpha', [
      row('alpha', uuid(1), { name: 'one' }, ['t1']),
      row('alpha', uuid(2), { name: 'two' }, ['t2']),
      row('alpha', uuid(3), { name: 'three' }, ['t1']),
    ])
    const errors: unknown[] = []
    const sync = await start(db, shapes, moveOuts, errors)
    expect(await ids(db, 'alpha')).toEqual(['0001', '0002', '0003'])

    service.push('alpha', {
      type: 'move-out',
      patterns: [{ pos: 0, value: 't1' }],
    })

    expect(
      await until(async () => (await ids(db, 'alpha')).join() === '0002'),
    ).toBe(true)
    // their tags went with them
    expect((await tags(db, 'alpha')).map((tag) => tag.id)).toEqual(['0002'])
    expect(errors).toEqual([])
    sync.unsubscribe()
  })

  it('stay while another branch of the where holds them, and go when the last one goes', async () => {
    const { service, db, shapes, moveOuts } = await setUp()
    const branches = ['1//', '/h/', '//h/']
    service.setSnapshot('alpha', [
      row('alpha', uuid(1), { name: 'by a role' }, branches, [
        false,
        true,
        true,
      ]),
      row('alpha', uuid(2), { name: 'their own' }, branches, [
        true,
        false,
        true,
      ]),
    ])
    const errors: unknown[] = []
    const sync = await start(db, shapes, moveOuts, errors)

    service.push('alpha', {
      type: 'move-out',
      patterns: [{ pos: 1, value: 'h' }],
    })
    expect(
      await until(
        async () =>
          JSON.stringify((await tags(db, 'alpha'))[0]) ===
          JSON.stringify({
            id: '0001',
            tags: branches,
            active: [false, false, true],
          }),
      ),
    ).toBe(true)
    expect(await ids(db, 'alpha')).toEqual(['0001', '0002'])

    service.push('alpha', {
      type: 'move-out',
      patterns: [{ pos: 2, value: 'h' }],
    })
    expect(
      await until(async () => (await ids(db, 'alpha')).join() === '0002'),
    ).toBe(true)
    expect(errors).toEqual([])
    sync.unsubscribe()
  })

  it('leave in the order of their stream: after a change of the same row in the same batch', async () => {
    const { service, db, shapes, moveOuts } = await setUp()
    service.setSnapshot('alpha', [
      row('alpha', uuid(1), { name: 'one' }, ['t1']),
    ])
    const errors: unknown[] = []
    const sync = await start(db, shapes, moveOuts, errors)

    service.push(
      'alpha',
      {
        type: 'update',
        key: keyOf('alpha', uuid(1)),
        value: { name: 'renamed' },
        tags: ['t1'],
        active: [true],
      },
      { type: 'move-out', patterns: [{ pos: 0, value: 't1' }] },
    )

    expect(
      await until(async () => (await ids(db, 'alpha')).join() === ''),
    ).toBe(true)
    expect(await tags(db, 'alpha')).toEqual([])
    expect(errors).toEqual([])
    sync.unsubscribe()
  })

  it('wait for a change of their shape that the library holds back, as long as another stream is behind', async () => {
    // an insert applied after its row's departure would bring the row back
    // for good, and a change would bring its tags back
    const { service, db, shapes, moveOuts } = await setUp()
    service.setSnapshot('alpha', [
      row('alpha', uuid(1), { name: 'one' }, ['t1']),
    ])
    service.setSnapshot('beta', [
      row('beta', uuid(8), { name: 'a row', alpha_id: uuid(1) }, ['tb']),
    ])
    const errors: unknown[] = []
    const sync = await start(db, shapes, moveOuts, errors)

    // beta's stream answers nothing: the library holds alpha's changes back
    service.hold('beta')
    service.push(
      'alpha',
      {
        type: 'update',
        key: keyOf('alpha', uuid(1)),
        value: { id: uuid(1), name: 'renamed' },
        tags: ['t1'],
        active: [true],
      },
      { type: 'move-out', patterns: [{ pos: 0, value: 't1' }] },
      {
        type: 'insert',
        key: keyOf('alpha', uuid(2)),
        value: { id: uuid(2), name: 'two' },
        tags: ['t2'],
        active: [true],
      },
      { type: 'move-out', patterns: [{ pos: 0, value: 't2' }] },
    )
    await sleep(600)
    expect((await tags(db, 'alpha')).map((tag) => tag.id)).toEqual(['0001'])

    service.release('beta')
    expect(
      await until(async () => (await ids(db, 'alpha')).join() === ''),
    ).toBe(true)
    expect(await tags(db, 'alpha')).toEqual([])
    expect(errors).toEqual([])
    sync.unsubscribe()
  })

  it('do not go when the stream shows them back in the shape before the commit', async () => {
    // a new client replays the shape's whole log: a row that left and came
    // back is move-out, move-in, insert — in one batch
    const { service, db, shapes, moveOuts } = await setUp()
    service.setSnapshot('alpha', [
      row('alpha', uuid(1), { name: 'one' }, ['t1']),
    ])
    service.setSnapshot('beta', [
      row('beta', uuid(9), { name: 'of one', alpha_id: uuid(1) }, ['tb']),
    ])
    const errors: unknown[] = []
    const sync = await start(db, shapes, moveOuts, errors)

    service.push(
      'alpha',
      { type: 'move-out', patterns: [{ pos: 0, value: 't1' }] },
      { type: 'move-in', patterns: [{ pos: 0, value: 't1' }] },
      {
        type: 'insert',
        key: keyOf('alpha', uuid(1)),
        value: { id: uuid(1), name: 'one' },
        tags: ['t1'],
        active: [true],
        moveIn: true,
      },
    )
    await sleep(500)

    expect(await ids(db, 'alpha')).toEqual(['0001'])
    expect(await ids(db, 'beta')).toEqual(['0009'])
    expect((await tags(db, 'alpha')).map((tag) => tag.id)).toEqual(['0001'])
    expect(errors).toEqual([])
    sync.unsubscribe()
  })

  it('are not held back by a change the library dropped: one without an lsn on a stream that is past it', async () => {
    // a snapshot read anew on a resumed stream comes as rows without an lsn;
    // the library drops them — they were applied on an earlier line
    const { service, db, shapes, moveOuts } = await setUp()
    service.setSnapshot('alpha', [
      row('alpha', uuid(1), { name: 'one' }, ['t1']),
      row('alpha', uuid(2), { name: 'two' }, ['t2']),
    ])
    const errors: unknown[] = []
    const sync = await start(db, shapes, moveOuts, errors)

    service.push(
      'alpha',
      {
        type: 'insert',
        key: keyOf('alpha', uuid(2)),
        value: { id: uuid(2), name: 'two' },
        tags: ['t2'],
        active: [true],
        noLsn: true,
      },
      { type: 'move-out', patterns: [{ pos: 0, value: 't2' }] },
    )

    expect(
      await until(async () => (await ids(db, 'alpha')).join() === '0001'),
    ).toBe(true)
    expect(await tags(db, 'alpha')).toEqual([
      { id: '0001', tags: ['t1'], active: [true] },
    ])
    expect(errors).toEqual([])
    sync.unsubscribe()
  })

  it("keep the tags of the row's newest entry when an older change of the row is applied after it", async () => {
    const { service, db, shapes, moveOuts } = await setUp()
    service.setSnapshot('alpha', [
      row('alpha', uuid(1), { name: 'one' }, ['t1']),
    ])
    service.setSnapshot('beta', [
      row('beta', uuid(8), { name: 'a row', alpha_id: uuid(1) }, ['tb']),
    ])
    const errors: unknown[] = []
    const sync = await start(db, shapes, moveOuts, errors)

    // beta stays behind: the library holds the update back, and applies the
    // row's return — which has no lsn — before it
    service.hold('beta')
    service.push(
      'alpha',
      {
        type: 'update',
        key: keyOf('alpha', uuid(1)),
        value: { id: uuid(1), name: 'renamed' },
        tags: ['t1'],
        active: [true],
      },
      { type: 'move-out', patterns: [{ pos: 0, value: 't1' }] },
      { type: 'move-in', patterns: [{ pos: 0, value: 't1' }] },
      {
        type: 'insert',
        key: keyOf('alpha', uuid(1)),
        value: { id: uuid(1), name: 'back' },
        tags: ['t9'],
        active: [true],
        moveIn: true,
      },
    )
    expect(
      await until(async () => (await tags(db, 'alpha')).length === 1),
    ).toBe(true)

    service.release('beta')
    await until(
      async () =>
        (await db.query<{ name: string }>(`SELECT name FROM alpha`)).rows[0]
          ?.name === 'renamed',
    )
    await sleep(300)
    expect(await ids(db, 'alpha')).toEqual(['0001'])
    expect(await tags(db, 'alpha')).toEqual([
      { id: '0001', tags: ['t9'], active: [true] },
    ])
    expect(errors).toEqual([])
    sync.unsubscribe()
  })

  it('come back when they return after they went', async () => {
    const { service, db, shapes, moveOuts } = await setUp()
    service.setSnapshot('alpha', [
      row('alpha', uuid(1), { name: 'one' }, ['t1']),
    ])
    const errors: unknown[] = []
    const sync = await start(db, shapes, moveOuts, errors)

    service.push('alpha', {
      type: 'move-out',
      patterns: [{ pos: 0, value: 't1' }],
    })
    expect(
      await until(async () => (await ids(db, 'alpha')).join() === ''),
    ).toBe(true)

    service.push(
      'alpha',
      { type: 'move-in', patterns: [{ pos: 0, value: 't1' }] },
      {
        type: 'insert',
        key: keyOf('alpha', uuid(1)),
        value: { id: uuid(1), name: 'back' },
        tags: ['t1'],
        active: [true],
        moveIn: true,
      },
    )
    expect(
      await until(async () => (await ids(db, 'alpha')).join() === '0001'),
    ).toBe(true)
    expect(await tags(db, 'alpha')).toEqual([
      { id: '0001', tags: ['t1'], active: [true] },
    ])
    expect(errors).toEqual([])
    sync.unsubscribe()
  })

  it('take nothing along that refers to them: the key is without an action, and it does not fail', async () => {
    const { service, db, shapes, moveOuts } = await setUp()
    service.setSnapshot('alpha', [
      row('alpha', uuid(1), { name: 'one' }, ['t1']),
    ])
    service.setSnapshot('beta', [
      // still in the user's reach: it refers to a row that left it
      row('beta', uuid(9), { name: 'of one', alpha_id: uuid(1) }, ['tb']),
    ])
    const errors: unknown[] = []
    const sync = await start(db, shapes, moveOuts, errors)

    service.push('alpha', {
      type: 'move-out',
      patterns: [{ pos: 0, value: 't1' }],
    })
    expect(
      await until(async () => (await ids(db, 'alpha')).join() === ''),
    ).toBe(true)
    await sleep(200)

    expect(await ids(db, 'beta')).toEqual(['0009'])
    expect(errors).toEqual([])
    sync.unsubscribe()
  })

  it('are read anew with their tags when the service has the shape read anew', async () => {
    const { service, db, shapes, moveOuts } = await setUp()
    service.setSnapshot('alpha', [
      row('alpha', uuid(1), { name: 'one' }, ['t1']),
      row('alpha', uuid(2), { name: 'two' }, ['t2']),
    ])
    const errors: unknown[] = []
    const sync = await start(db, shapes, moveOuts, errors)

    service.setSnapshot('alpha', [
      row('alpha', uuid(3), { name: 'three' }, ['t3']),
    ])
    service.push('alpha', { type: 'must-refetch' })

    expect(
      await until(async () => (await ids(db, 'alpha')).join() === '0003'),
    ).toBe(true)
    await sleep(300)
    expect(await tags(db, 'alpha')).toEqual([
      { id: '0003', tags: ['t3'], active: [true] },
    ])
    expect(errors).toEqual([])
    sync.unsubscribe()
  })

  it('are not held back by what the library threw away when it read the shape anew', async () => {
    // the library drops what it held for a shape it reads anew: a departure
    // must not keep waiting for it
    const { service, db, shapes, moveOuts } = await setUp()
    service.setSnapshot('alpha', [
      row('alpha', uuid(1), { name: 'one' }, ['t1']),
      row('alpha', uuid(2), { name: 'two' }, ['t2']),
    ])
    service.setSnapshot('beta', [
      row('beta', uuid(8), { name: 'a row', alpha_id: uuid(1) }, ['tb']),
    ])
    const errors: unknown[] = []
    const sync = await start(db, shapes, moveOuts, errors)

    service.hold('beta')
    service.push('alpha', {
      type: 'update',
      key: keyOf('alpha', uuid(1)),
      value: { id: uuid(1), name: 'renamed' },
      tags: ['t1'],
      active: [true],
    })
    await sleep(300)
    service.setSnapshot('alpha', [
      row('alpha', uuid(1), { name: 'one' }, ['t1']),
      row('alpha', uuid(3), { name: 'three' }, ['t3']),
    ])
    service.push('alpha', { type: 'must-refetch' })
    service.release('beta')
    expect(
      await until(async () => (await ids(db, 'alpha')).join() === '0001,0003'),
    ).toBe(true)
    await sleep(300)

    service.push('alpha', {
      type: 'move-out',
      patterns: [{ pos: 0, value: 't3' }],
    })
    expect(
      await until(async () => (await ids(db, 'alpha')).join() === '0001'),
    ).toBe(true)
    expect(await tags(db, 'alpha')).toEqual([
      { id: '0001', tags: ['t1'], active: [true] },
    ])
    expect(errors).toEqual([])
    sync.unsubscribe()
  })

  it('are still known after the database was closed and opened again', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ps-move-outs-'))
    try {
      const first = await setUp(dir)
      first.service.setSnapshot('alpha', [
        row('alpha', uuid(1), { name: 'one' }, ['t1']),
        row('alpha', uuid(2), { name: 'two' }, ['t2']),
      ])
      const errors: unknown[] = []
      const sync = await start(first.db, first.shapes, first.moveOuts, errors)
      await sleep(300)
      sync.unsubscribe()
      await first.db.close()
      databases.splice(databases.indexOf(first.db), 1)

      // the same database, the same service: what it reports next is a departure
      const again = await openDatabase(dir)
      databases.push(again)
      const moveOuts = await startMoveOuts(again, first.shapes)
      const sync2 = await start(again, first.shapes, moveOuts, errors)
      first.service.push('alpha', {
        type: 'move-out',
        patterns: [{ pos: 0, value: 't2' }],
      })

      expect(
        await until(async () => (await ids(again, 'alpha')).join() === '0001'),
      ).toBe(true)
      expect(errors).toEqual([])
      sync2.unsubscribe()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
