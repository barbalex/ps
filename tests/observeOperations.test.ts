import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import type { QueuedOperation } from '../src/store.ts'

// the token fetch needs only the auth server's base url — better-auth's
// client (and the store it pulls in) stays out of the test
vi.mock('../src/modules/authClient.ts', () => ({
  getAuthBaseUrl: () => 'http://auth.test',
}))

// what the server answers is each test's to choose; the call is not in question
vi.mock('../src/modules/applyOperations.ts', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../src/modules/applyOperations.ts')
  >()),
  applyOperations: vi.fn(),
}))

// the per-operation path behind the support switch
vi.mock('../src/modules/executeOperation.ts', () => ({
  executeOperation: vi.fn(),
}))

/**
 * What observeOperations does with the server's answer. An operation the
 * server refuses with an error that waiting does not change leaves the queue
 * from the third refusal on, and is said so once; one whose error may clear
 * keeps being retried. And before the queue's first send of a session it is
 * brought to the schema of this version.
 */

type Result = { op_index: number; status: string; detail: string | null }

const PLACE = '30000000-0000-7000-8000-000000000001'
const LEVEL = '70000000-0000-7000-8000-000000000001'

const operation = (
  id: string,
  fields: Partial<QueuedOperation> = {},
): QueuedOperation => ({
  id,
  time: '2026-12-15T10:00:00.000Z',
  table: 'places',
  operation: 'update',
  rowIdName: 'place_id',
  rowId: PLACE,
  draft: { name: id },
  ...fields,
})

const applied: Result = { op_index: 0, status: 'applied', detail: '1 rows' }
// a value the schema refuses: not null, and the operation has none of it
const notNull = {
  op_index: 0,
  status: 'error',
  detail:
    '23502: null value in column "name" of relation "places" violates not-null constraint',
}
// one that may clear by waiting
const serialization = {
  op_index: 0,
  status: 'error',
  detail: '40001: could not serialize access due to concurrent update',
}

/** the local database as far as the rebuild reads it: its columns */
const catalog = (columns: [table: string, column: string][]) =>
  ({
    query: async () => ({
      rows: columns.map(([table_name, column_name]) => ({
        table_name,
        column_name,
        is_generated: 'NEVER',
      })),
    }),
  }) as unknown as PGlite

const columns = [
  ['places', 'place_id'],
  ['places', 'name'],
  ['place_levels', 'place_level_id'],
  ['place_levels', 'table_views'],
] as const

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** what the observer says to the console is not what these tests are about */
const silenceErrors = () =>
  vi.spyOn(console, 'error').mockReturnValue(undefined)

const setup = async () => {
  vi.resetModules()
  const [storeModule, observer, sent, executed] = await Promise.all([
    import('../src/store.ts'),
    import('../src/modules/observeOperations.ts'),
    import('../src/modules/applyOperations.ts'),
    import('../src/modules/executeOperation.ts'),
  ])
  const { store } = storeModule
  observer.__resetObserveOperationsForTests()
  vi.mocked(sent.applyOperations).mockReset()
  vi.mocked(executed.executeOperation).mockReset()
  store.set(storeModule.postgrestClientAtom, {} as never)
  store.set(storeModule.shortTermOnlineAtom, true)
  // before anything is queued: the queue atom reads its storage when it is
  // mounted, and there is none here — what was queued before would be lost
  const unobserve = observer.observeOperations()

  const send = vi.mocked(sent.applyOperations)
  const execute = vi.mocked(executed.executeOperation)
  const calls = (path: 'batch' | 'one-by-one') =>
    path === 'batch' ? send : execute

  /**
   * Until the observer is at rest: it runs again by itself while a batch
   * changed the queue, so one tick can mean more than one request.
   */
  const atRest = async (path: 'batch' | 'one-by-one') => {
    const call = calls(path)
    let requests = -1
    while (requests !== call.mock.calls.length) {
      requests = call.mock.calls.length
      await settle()
    }
  }

  /** queue operations — the observer runs by itself — until its requests are dealt with */
  const queue = async (
    operations: QueuedOperation[],
    path: 'batch' | 'one-by-one' = 'batch',
  ) => {
    store.set(storeModule.operationsQueueAtom, operations)
    await vi.waitFor(() =>
      expect(calls(path).mock.calls.length).toBeGreaterThan(0),
    )
    await atRest(path)
  }

  /** one more run: a retry tick, then until its requests are dealt with */
  const again = async (path: 'batch' | 'one-by-one' = 'batch') => {
    const call = calls(path)
    const before = call.mock.calls.length
    // a tick is counted up: two of Date.now() within a millisecond are one
    // value, told to nobody — the observer does not run, and no request comes
    store.set(storeModule.operationsRetryTickAtom, (tick) => tick + 1)
    await vi.waitFor(() => expect(call.mock.calls.length).toBe(before + 1))
    await atRest(path)
  }

  return {
    store,
    send,
    execute,
    queue,
    again,
    unobserve,
    operationsQueueAtom: storeModule.operationsQueueAtom,
    notificationsAtom: storeModule.notificationsAtom,
    pgliteDbAtom: storeModule.pgliteDbAtom,
  }
}

describe('observeOperations', () => {
  let unobserve: (() => void) | undefined

  afterEach(() => {
    unobserve?.()
    unobserve = undefined
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('drops an operation the server refuses for good from the third refusal on, and says it once', async () => {
    const ctx = await setup()
    unobserve = ctx.unobserve
    const { store, send } = ctx
    silenceErrors()
    let refusals = 0
    send.mockImplementation(async (operations) =>
      operations.map((operation, index) => {
        // newest first: the refused one is the older
        if (operation.id !== 'refused') return { ...applied, op_index: index }
        refusals++
        return { ...notNull, op_index: index }
      }),
    )
    await ctx.queue([operation('later'), operation('refused')])
    const ids = () =>
      store.get(ctx.operationsQueueAtom).map((operation) => operation.id)

    // twice: kept — a row can fail while its parent's insert did, for a reason that passes
    while (refusals < 2) await ctx.again()
    expect(ids()).toEqual(['refused'])
    expect(store.get(ctx.notificationsAtom)).toEqual([])

    // the third time: removed, with one word for all of them
    await ctx.again()
    expect(refusals).toBe(3)
    expect(ids()).toEqual([])
    const notifications = store.get(ctx.notificationsAtom)
    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toMatchObject({
      intent: 'error',
      title: 'Changes no longer syncing',
    })
    expect(notifications[0]?.body).toContain(
      'refused by the server three times',
    )
    expect(notifications[0]?.body).toContain('places (update)')

    // nothing left to send
    const requests = send.mock.calls.length
    store.set(ctx.operationsQueueAtom, store.get(ctx.operationsQueueAtom))
    await settle()
    expect(send).toHaveBeenCalledTimes(requests)
  })

  it('keeps an operation whose error may clear, and says so once', async () => {
    const ctx = await setup()
    unobserve = ctx.unobserve
    const { store, send } = ctx
    silenceErrors()
    send.mockImplementation(async (operations) =>
      operations.map((_, index) => ({ ...serialization, op_index: index })),
    )
    await ctx.queue([operation('concurrent')])
    await ctx.again()
    expect(store.get(ctx.notificationsAtom)).toEqual([])

    // the third time: the one toast there has always been — and it stays queued
    await ctx.again()
    expect(
      store.get(ctx.operationsQueueAtom).map((operation) => operation.id),
    ).toEqual(['concurrent'])
    let notifications = store.get(ctx.notificationsAtom)
    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toMatchObject({ title: 'Change not syncing' })
    expect(notifications[0]?.body).toContain('It keeps retrying')

    // on and on, without another word
    await ctx.again()
    notifications = store.get(ctx.notificationsAtom)
    expect(notifications).toHaveLength(1)
    expect(store.get(ctx.operationsQueueAtom)).toHaveLength(1)
    expect(send).toHaveBeenCalledTimes(4)
  })

  it('says a request the server refuses as a whole once, and keeps its batch', async () => {
    const ctx = await setup()
    unobserve = ctx.unobserve
    const { store, send } = ctx
    silenceErrors()
    send.mockRejectedValue(
      new Error('could not find function apply_operations'),
    )
    await ctx.queue([operation('two'), operation('one')])
    await ctx.again()
    expect(store.get(ctx.notificationsAtom)).toEqual([])

    await ctx.again()
    expect(
      store.get(ctx.operationsQueueAtom).map((operation) => operation.id),
    ).toEqual(['two', 'one'])
    const notifications = store.get(ctx.notificationsAtom)
    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toMatchObject({
      intent: 'error',
      title: 'Changes are not being sent',
    })
    expect(notifications[0]?.body).toContain(
      'could not find function apply_operations',
    )
  })

  it('brings the queue to the schema before the first send, and says what it had to remove', async () => {
    const ctx = await setup()
    unobserve = ctx.unobserve
    const { store, send } = ctx
    send.mockImplementation(async (operations) =>
      operations.map((_, index) => ({ ...applied, op_index: index })),
    )
    store.set(
      ctx.pgliteDbAtom,
      catalog(columns as unknown as [string, string][]),
    )
    // queued by the previous version: the level enables a view by the column's old name
    const level = operation('level', {
      table: 'place_levels',
      rowIdName: 'place_level_id',
      rowId: LEVEL,
      draft: { filtered_views: { [PLACE]: true } },
      prev: { filtered_views: {} },
    })
    // one with a field the schema does not have, alone
    const gone = operation('gone', {
      table: 'place_levels',
      rowIdName: 'place_level_id',
      rowId: LEVEL,
      draft: { views: {} },
    })
    await ctx.queue([gone, level])

    // rebuilt, and so sent: without the rebuild the server would drop the column and answer applied
    expect(send.mock.calls[0]![0]).toEqual([
      expect.objectContaining({
        id: 'level',
        draft: { table_views: { [PLACE]: true } },
        prev: { table_views: {} },
      }),
    ])
    expect(store.get(ctx.operationsQueueAtom)).toEqual([])
    const notifications = store.get(ctx.notificationsAtom)
    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toMatchObject({
      intent: 'error',
      title: 'Pending changes after the app update',
    })
    expect(notifications[0]?.body).toBe(
      '1 pending change(s) could not be synced after the app update and were removed from the queue: place_levels (update). Please redo them.',
    )

    // once per session: what is queued afterwards goes up as written
    store.set(ctx.operationsQueueAtom, [level])
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(send.mock.calls[1]![0][0]?.draft).toEqual({
      filtered_views: { [PLACE]: true },
    })
    expect(store.get(ctx.notificationsAtom)).toHaveLength(1)
  })

  it('writes the rebuilt queue back by id: what was removed meanwhile stays removed, what was queued meanwhile stays', async () => {
    const ctx = await setup()
    unobserve = ctx.unobserve
    const { store, send } = ctx
    let release!: () => void
    const read = new Promise<void>((resolve) => {
      release = resolve
    })
    const slowCatalog = catalog(columns as unknown as [string, string][])
    const db = {
      query: async () => {
        await read
        return slowCatalog.query()
      },
    } as unknown as PGlite
    send.mockImplementation(async (operations) =>
      operations.map((_, index) => ({ ...applied, op_index: index })),
    )
    store.set(ctx.pgliteDbAtom, db)
    const old = operation('old', {
      table: 'place_levels',
      rowIdName: 'place_level_id',
      rowId: LEVEL,
      draft: { filtered_views: {} },
    })
    store.set(ctx.operationsQueueAtom, [operation('removed meanwhile'), old])
    // while the catalog is read: the user reverts one operation, another is queued
    const meanwhile = operation('queued meanwhile')
    store.set(ctx.operationsQueueAtom, [meanwhile, old])
    release()

    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    // oldest first
    expect(send.mock.calls[0]![0]).toEqual([
      expect.objectContaining({ id: 'old', draft: { table_views: {} } }),
      meanwhile,
    ])
    expect(send.mock.calls[0]![0]![1]).toBe(meanwhile)
    await vi.waitFor(() =>
      expect(store.get(ctx.operationsQueueAtom)).toEqual([]),
    )
  })

  describe('the per-operation path', () => {
    const supportSwitchOff = () =>
      vi.stubGlobal('localStorage', {
        getItem: (key: string) =>
          key === 'ps-apply-operations' ? 'off' : null,
        setItem: () => undefined,
        removeItem: () => undefined,
      })

    it('drops an operation refused for good from the third refusal on', async () => {
      supportSwitchOff()
      const ctx = await setup()
      unobserve = ctx.unobserve
      const { store, execute } = ctx
      silenceErrors()
      execute.mockRejectedValue(
        Object.assign(new Error('null value in column "name"'), {
          code: '23502',
        }),
      )
      await ctx.queue([operation('refused')], 'one-by-one')
      await ctx.again('one-by-one')
      expect(store.get(ctx.operationsQueueAtom)).toHaveLength(1)
      expect(store.get(ctx.notificationsAtom)).toEqual([])

      await ctx.again('one-by-one')
      expect(store.get(ctx.operationsQueueAtom)).toEqual([])
      const notifications = store.get(ctx.notificationsAtom)
      expect(notifications).toHaveLength(1)
      expect(notifications[0]).toMatchObject({
        title: 'Changes no longer syncing',
      })
    })

    it('keeps one whose error may clear', async () => {
      supportSwitchOff()
      const ctx = await setup()
      unobserve = ctx.unobserve
      const { store, execute } = ctx
      silenceErrors()
      execute.mockRejectedValue(
        Object.assign(new Error('could not serialize access'), {
          code: '40001',
        }),
      )
      await ctx.queue([operation('concurrent')], 'one-by-one')
      await ctx.again('one-by-one')
      await ctx.again('one-by-one')
      expect(store.get(ctx.operationsQueueAtom)).toHaveLength(1)
      const notifications = store.get(ctx.notificationsAtom)
      expect(notifications).toHaveLength(1)
      expect(notifications[0]).toMatchObject({ title: 'Change not syncing' })
    })
  })
})
