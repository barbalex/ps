import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'

import {
  keyPart,
  moveOutsOf,
  stageKey,
  startMoveOuts,
  type MoveOuts,
  type SyncMessage,
} from '../src/modules/syncMoveOuts.ts'

// The hooks without the library, on a plain database: what a batch makes of
// the tags, what the commit writes, and what a database from before the tags
// meets. The library itself is companion/test/moveOuts.test.ts.
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const keyOf = (table: string, value: unknown = id(1)) =>
  `"public"."${table}"/${JSON.stringify(value)}`

const insert = (
  shape: string,
  value: Record<string, unknown>,
  headers: Record<string, unknown> = {},
): SyncMessage => ({
  shape,
  key: keyOf(shape, value.id),
  value,
  headers: { operation: 'insert', ...headers },
})
const update = (
  shape: string,
  headers: Record<string, unknown> = {},
): SyncMessage => ({
  shape,
  key: keyOf(shape),
  value: { name: 'renamed' },
  headers: { operation: 'update', ...headers },
})
const remove = (shape: string) => ({
  shape,
  key: keyOf(shape),
  value: { id: id(1) },
  headers: { operation: 'delete' },
})
const event = (
  shape: string,
  type: 'move-out' | 'move-in',
  patterns: unknown,
): SyncMessage => ({ shape, headers: { event: type, patterns } as never })

const databases: PGlite[] = []
afterEach(async () => {
  for (const db of databases.splice(0)) await db.close()
})

/** what the library hands the hook for a commit that applied these changes of a shape */
const appliedOf = (shape: string, ...messages: SyncMessage[]) =>
  new Map<string, SyncMessage[]>([
    ['places', []],
    ['users', []],
    [shape, messages],
  ])

/** a database with two tables, the hooks for their shapes, and a way to deliver a batch as the library would */
const setUp = async () => {
  const db = await PGlite.create()
  databases.push(db)
  await db.exec(`
    CREATE TABLE places (id uuid PRIMARY KEY, name text NOT NULL);
    CREATE TABLE users (id uuid PRIMARY KEY, name text NOT NULL);
  `)
  const shapes = {
    places: { table: 'places', primaryKey: ['id'] },
    users: { table: 'users', primaryKey: ['id'] },
  }
  const moveOuts = await startMoveOuts(db, shapes)
  const deliver = async (...messages: SyncMessage[]) => {
    const read = moveOuts.onMessages(messages)
    // the library: every change it did not drop, applied, then the hook — in one transaction
    // — with every shape of the sync in it, as the library hands them over
    const applied = new Map<string, SyncMessage[]>(
      Object.keys(shapes).map((shape) => [shape, []]),
    )
    for (const message of read) {
      if (message.key === undefined) continue
      applied.set(message.shape!, [
        ...(applied.get(message.shape!) ?? []),
        message,
      ])
    }
    await db.transaction(async (tx) => {
      for (const [shape, changes] of applied) {
        for (const message of changes) {
          if (message.headers.operation === 'insert') {
            await tx.query(
              `INSERT INTO ${shape} (id, name) VALUES ($1, $2)
               ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
              [message.value!.id, message.value!.name],
            )
          }
        }
      }
      await moveOuts.onApplied(tx, applied)
    })
  }
  return { db, shapes, moveOuts, deliver }
}

const idsOf = async (db: PGlite, table: string) =>
  (
    await db.query<{ id: string }>(`SELECT id FROM ${table} ORDER BY id`)
  ).rows.map((row) => row.id.slice(-4))
const tagsOf = async (db: PGlite, shape: string) =>
  (
    await db.query<{ key: string; tags: string[]; active: boolean[] | null }>(
      `SELECT key, tags, active FROM ps_sync.shape_tags WHERE shape = $1 ORDER BY key`,
      [shape],
    )
  ).rows.map((row) => ({
    id: String(JSON.parse(row.key.slice(row.key.lastIndexOf('/') + 1))).slice(
      -4,
    ),
    tags: row.tags,
    active: row.active,
  }))

describe('the key of a row', () => {
  it('is read with its value, whatever the schema, the table and the value contain', () => {
    expect(keyPart(`"public"."places"/"${id(1)}"`)).toBe(id(1))
    expect(keyPart('"a/b"."the \\"table\\""/"x/y \\"z\\""')).toBe('x/y "z"')
    expect(keyPart('"public"."units"/["a", 7]')).toEqual(['a', 7])
    expect(keyPart('"public"."counts"/7')).toBe(7)
  })

  it('is refused without its value', () => {
    expect(() => keyPart('"public"."places"')).toThrow(
      'a key without its value',
    )
  })
})

describe('the tags of a shape’s rows', () => {
  it('are written with the change they came with, and not before the library applies it', async () => {
    const { db, moveOuts, deliver } = await setUp()
    const message = insert(
      'places',
      { id: id(1), name: 'one' },
      { tags: ['t1'] },
    )

    moveOuts.onMessages([message])
    expect(await tagsOf(db, 'places')).toEqual([])

    await deliver()
    expect(await tagsOf(db, 'places')).toEqual([])
    await db.transaction((tx) =>
      moveOuts.onApplied(tx, appliedOf('places', message)),
    )
    expect(await tagsOf(db, 'places')).toEqual([
      { id: '0001', tags: ['t1'], active: null },
    ])
  })

  it('are left out for a shape the service sends no tags for', async () => {
    const { db, deliver } = await setUp()
    await deliver(insert('users', { id: id(1), name: 'no tags here' }))
    expect(await tagsOf(db, 'users')).toEqual([])
    expect(await tagsOf(db, 'places')).toEqual([])
  })

  it('stay as they are under a change that names none', async () => {
    const { db, deliver } = await setUp()
    await deliver(
      insert('places', { id: id(1), name: 'one' }, { tags: ['t1'] }),
    )
    await deliver(update('places', { lsn: '5' }))
    expect(await tagsOf(db, 'places')).toEqual([
      { id: '0001', tags: ['t1'], active: null },
    ])
  })

  it('are the row’s tags as its change gives them: added, and the removed ones gone', async () => {
    const { db, deliver } = await setUp()
    await deliver(
      insert(
        'places',
        { id: id(1), name: 'one' },
        { tags: ['t1'], active_conditions: [true] },
      ),
    )
    await deliver(
      update('places', {
        tags: ['t2'],
        removed_tags: ['t1'],
        active_conditions: [true],
      }),
    )
    expect(await tagsOf(db, 'places')).toEqual([
      { id: '0001', tags: ['t2'], active: [true] },
    ])
    // and a move-out for the tag that went deletes nothing
    await deliver(event('places', 'move-out', [{ pos: 0, value: 't1' }]))
    expect(await idsOf(db, 'places')).toEqual(['0001'])
  })

  it('go with the row when it is deleted', async () => {
    const { db, deliver } = await setUp()
    await deliver(
      insert('places', { id: id(1), name: 'one' }, { tags: ['t1'] }),
    )
    await deliver(remove('places'))
    expect(await tagsOf(db, 'places')).toEqual([])
  })

  it('keep every row in place on a move-out without a pattern, or with a malformed one', async () => {
    const { db, deliver } = await setUp()
    await deliver(
      insert('places', { id: id(1), name: 'one' }, { tags: ['t1'] }),
    )
    for (const patterns of [
      undefined,
      [],
      [{ pos: '0', value: 't1' }],
      [{ pos: 0 }],
    ]) {
      await deliver(event('places', 'move-out', patterns))
    }
    expect(await idsOf(db, 'places')).toEqual(['0001'])
    expect(await tagsOf(db, 'places')).toEqual([
      { id: '0001', tags: ['t1'], active: null },
    ])
  })

  it('are no concern of a shape the run does not sync', async () => {
    const { db, moveOuts } = await setUp()
    const message = insert(
      'others',
      { id: id(1), name: 'elsewhere' },
      { tags: ['t1'] },
    )
    expect(
      moveOuts.onMessages([
        message,
        event('others', 'move-out', [{ pos: 0, value: 't1' }]),
      ]),
    ).toEqual([message, event('others', 'move-out', [{ pos: 0, value: 't1' }])])
    await db.transaction((tx) =>
      moveOuts.onApplied(tx, appliedOf('places', message)),
    )
    expect(await tagsOf(db, 'places')).toEqual([])
    expect(await tagsOf(db, 'others')).toEqual([])
  })
})

describe('where the service names no branches', () => {
  it('the tags that went, went — and with the last one the row', async () => {
    const { db, deliver } = await setUp()
    await deliver(
      insert('places', { id: id(1), name: 'one' }, { tags: ['t1'] }),
    )
    await deliver(
      insert('places', { id: id(2), name: 'two' }, { tags: ['t1', 't2'] }),
    )

    await deliver(event('places', 'move-out', [{ pos: 0, value: 't1' }]))
    expect(await idsOf(db, 'places')).toEqual(['0002'])
    expect(await tagsOf(db, 'places')).toEqual([
      { id: '0002', tags: ['t2'], active: null },
    ])

    await deliver(event('places', 'move-out', [{ pos: 0, value: 't2' }]))
    expect(await idsOf(db, 'places')).toEqual([])
    expect(await tagsOf(db, 'places')).toEqual([])
  })

  it('a move-in gives nothing back', async () => {
    const { db, deliver } = await setUp()
    await deliver(
      insert('places', { id: id(1), name: 'one' }, { tags: ['t1'] }),
    )
    await deliver(event('places', 'move-in', [{ pos: 0, value: 't1' }]))
    expect(await idsOf(db, 'places')).toEqual(['0001'])
  })
})

describe('what a database from before the tags meets', () => {
  const oldDatabase = async () => {
    const db = await PGlite.create()
    databases.push(db)
    await db.exec(`
      CREATE TABLE places (id uuid PRIMARY KEY, name text NOT NULL);
      CREATE TABLE users (id uuid PRIMARY KEY, name text NOT NULL);
      -- the device's own, pointing at a synced row
      CREATE TABLE own (id int PRIMARY KEY, place_id uuid REFERENCES places(id) ON DELETE CASCADE);
      CREATE SCHEMA electric;
      CREATE TABLE electric.subscriptions_metadata (
        key TEXT PRIMARY KEY, shape_metadata JSONB NOT NULL, last_lsn TEXT NOT NULL
      );
      CREATE TABLE _ps_sync_parked (table_name text, row_key text, data jsonb);
      INSERT INTO places VALUES ('${id(1)}', 'one'), ('${id(2)}', 'two');
      INSERT INTO users VALUES ('${id(3)}', 'three');
      INSERT INTO own VALUES (1, '${id(1)}');
      INSERT INTO electric.subscriptions_metadata (key, shape_metadata, last_lsn)
        VALUES ('ps-sync-stage-1', '{}', '5'), ('ps-sync-stage-7', '{}', '5'), ('someone-else''s', '{}', '5');
      INSERT INTO _ps_sync_parked VALUES ('actions', '${id(4)}', '{}');
    `)
    return db
  }

  it('is read anew, once: the synced rows and the subscriptions go, the device’s own stays', async () => {
    const db = await oldDatabase()
    const shapes = {
      places: { table: 'places', primaryKey: ['id'] },
      users: { table: 'users', primaryKey: ['id'] },
    }

    await startMoveOuts(db, shapes)

    expect(await idsOf(db, 'places')).toEqual([])
    expect(await idsOf(db, 'users')).toEqual([])
    // no cascade took it along, although its key is a cascading one
    expect((await db.query(`SELECT place_id FROM own`)).rows).toEqual([
      { place_id: id(1) },
    ])
    expect(
      (
        await db.query<{ key: string }>(
          `SELECT key FROM electric.subscriptions_metadata`,
        )
      ).rows,
    ).toEqual([{ key: "someone-else's" }])
    expect(
      (await db.query(`SELECT count(*)::int AS n FROM _ps_sync_parked`)).rows,
    ).toEqual([{ n: 0 }])
    expect(await tagsOf(db, 'places')).toEqual([])

    // the next start finds the table and leaves the rows alone
    await db.exec(`INSERT INTO places VALUES ('${id(5)}', 'five')`)
    await startMoveOuts(db, shapes)
    expect(await idsOf(db, 'places')).toEqual(['0005'])
  })

  it('is a first run when there is nothing to go: no subscriptions, no parked rows', async () => {
    const db = await PGlite.create()
    databases.push(db)
    await db.exec(
      `CREATE TABLE places (id uuid PRIMARY KEY, name text NOT NULL)`,
    )

    await startMoveOuts(db, { places: { table: 'places', primaryKey: ['id'] } })

    expect(
      (await db.query(`SELECT to_regclass('ps_sync.shape_tags')::text AS oid`))
        .rows[0]!.oid,
    ).toBe('ps_sync.shape_tags')
  })
})

describe('rows deleted outside the sync’s commits', () => {
  /** what the scope reconciliations do: delete, and hand it to the sync in the same transaction */
  const prune = (
    db: PGlite,
    moveOuts: MoveOuts,
    sql: string,
    shapes?: readonly string[],
  ) =>
    db.transaction(async (tx) => {
      await tx.exec(sql)
      await moveOuts.forget(tx, shapes)
    })

  it('are forgotten with their tags — a row that returns does not take its old ones back', async () => {
    const { db, moveOuts, deliver } = await setUp()
    await deliver(
      insert('places', { id: id(1), name: 'one' }, { tags: ['t1'] }),
    )
    await deliver(
      insert('places', { id: id(2), name: 'two' }, { tags: ['t2'] }),
    )

    await prune(db, moveOuts, `DELETE FROM places WHERE id = '${id(1)}'`)
    expect(await tagsOf(db, 'places')).toEqual([
      { id: '0002', tags: ['t2'], active: null },
    ])

    // back with another tag: the old one is not what holds it any more
    await deliver(
      event('places', 'move-in', [{ pos: 0, value: 't1' }]),
      insert('places', { id: id(1), name: 'back' }, { tags: ['t3'] }),
    )
    expect(await tagsOf(db, 'places')).toEqual([
      { id: '0001', tags: ['t3'], active: null },
      { id: '0002', tags: ['t2'], active: null },
    ])
    await deliver(event('places', 'move-out', [{ pos: 0, value: 't3' }]))
    expect(await idsOf(db, 'places')).toEqual(['0002'])
  })

  it('are forgotten for the shapes named only', async () => {
    const { db, moveOuts, deliver } = await setUp()
    await deliver(
      insert('places', { id: id(1), name: 'one' }, { tags: ['t1'] }),
    )
    await deliver(
      insert('users', { id: id(3), name: 'three' }, { tags: ['u1'] }),
    )

    await prune(db, moveOuts, 'DELETE FROM places; DELETE FROM users', [
      'users',
    ])
    expect(await tagsOf(db, 'places')).toEqual([
      { id: '0001', tags: ['t1'], active: null },
    ])
    expect(await tagsOf(db, 'users')).toEqual([])
  })

  it('are found by their key as the service writes it, whatever it holds: a number, text, two columns', async () => {
    const db = await PGlite.create()
    databases.push(db)
    await db.exec(`
      CREATE TABLE counts (n int PRIMARY KEY);
      CREATE TABLE names (name text PRIMARY KEY);
      CREATE TABLE pairs (a text, b int, PRIMARY KEY (a, b));
    `)
    const moveOuts = await startMoveOuts(db, {
      counts: { table: 'counts', primaryKey: ['n'] },
      names: { table: 'names', primaryKey: ['name'] },
      pairs: { table: 'pairs', primaryKey: ['a', 'b'] },
    })
    // the rows, and an entry for every one, as the sync writes them
    await db.exec(`
      INSERT INTO counts VALUES (7), (8);
      INSERT INTO names VALUES ('say "hi"'), ('gone'), ('a/b');
      INSERT INTO pairs VALUES ('x/y', 1), ('gone', 2);
    `)
    await db.exec(`
      INSERT INTO ps_sync.shape_tags (shape, key, tags) VALUES
        ('counts', '"public"."counts"/7', '{t}'),
        ('counts', '"public"."counts"/8', '{t}'),
        ('names', '"public"."names"/"say \\"hi\\""', '{t}'),
        ('names', '"public"."names"/"gone"', '{t}'),
        ('names', '"public"."names"/"a/b"', '{t}'),
        ('pairs', '"public"."pairs"/["x/y", 1]', '{t}'),
        ('pairs', '"public"."pairs"/["gone", 2]', '{t}');
    `)

    await prune(
      db,
      moveOuts,
      `DELETE FROM counts WHERE n = 8;
       DELETE FROM names WHERE name = 'gone';
       DELETE FROM pairs WHERE a = 'gone'`,
    )

    expect(
      (
        await db.query<{ key: string }>(
          `SELECT key FROM ps_sync.shape_tags ORDER BY key`,
        )
      ).rows,
    ).toEqual([
      { key: '"public"."counts"/7' },
      { key: '"public"."names"/"a/b"' },
      { key: '"public"."names"/"say \\"hi\\""' },
      { key: '"public"."pairs"/["x/y", 1]' },
    ])
  })

  it('leave the sync of their database reachable by it', async () => {
    const { db, moveOuts } = await setUp()
    expect(moveOutsOf(db)).toBe(moveOuts)
    expect(moveOutsOf({})).toBeUndefined()
  })
})

describe('the subscription key of a stage', () => {
  it('counts from one, as the browser and the agent name their stages', () => {
    expect([0, 1, 6].map(stageKey)).toEqual([
      'ps-sync-stage-1',
      'ps-sync-stage-2',
      'ps-sync-stage-7',
    ])
  })
})
