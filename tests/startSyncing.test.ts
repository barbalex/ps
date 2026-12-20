import { afterEach, expect, it, vi } from 'vitest'
import { startSyncing } from '../src/modules/startSyncing.ts'
import type { SyncHooks } from '../src/modules/syncMoveOuts.ts'
import { FetchError } from '@electric-sql/client'
import { PGlite } from '@electric-sql/pglite'

const { subscribe, set, hooks } = vi.hoisted(() => ({
  subscribe: vi.fn(async (_options: { onInitialSync: () => void; onError?: (error: unknown) => void } & SyncHooks) => ({
    isUpToDate: true, streams: {}, unsubscribe: vi.fn(),
  })),
  set: vi.fn(),
  // what startMoveOuts hands back for a database; the module has its own tests
  hooks: { onMessages: vi.fn((messages: unknown[]) => messages), onApplied: vi.fn(async () => undefined) },
}))

// the tags of the shapes' rows need a database with transactions; this one is a mock
vi.mock('../src/modules/syncMoveOuts.ts', () => ({
  startMoveOuts: async () => hooks,
  stageKey: (index: number) => `ps-sync-stage-${index + 1}`,
}))
vi.mock('../src/store.ts', () => ({
  store: {
    get: (key: string) => key === 'db' ? {
      electric: { syncShapesToTables: subscribe },
      query: async () => ({ rows: [{ table_name: 'check_taxa', references_table: 'checks' }] }),
    } : null,
    set,
  },
  pgliteDbAtom: 'db', syncObjectAtom: 'sync', initialSyncingAtom: 'initial',
  initialSyncAppliedAtom: 'applied',
  onlineAtom: 'online', addNotificationAtom: 'notify',
}))
vi.mock('../src/modules/constants.ts', () => ({ constants: { getElectricUri: () => '/sync' } }))
// only the token is not fetched here: the classifier of its error is the real
// one, as a stream's error meets it. Its module takes one address from the auth
// client, which needs a window
vi.mock('../src/modules/authClient.ts', () => ({ getAuthBaseUrl: () => '/auth' }))
vi.mock('../src/modules/fetchPostgrestToken.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/modules/fetchPostgrestToken.ts')>()),
  requirePostgrestToken: async () => 'test',
}))
vi.mock('../src/modules/syncErrorRecovery.ts', () => ({ armSyncErrorRecovery: vi.fn(), syncRecovered: vi.fn() }))
vi.mock('../src/modules/shapeDefinitions.mjs', () => ({
  shapeDefinitions: { checks: { primaryKey: ['check_id'] }, check_taxa: { primaryKey: ['check_taxon_id'] } },
}))

const applied = () => set.mock.calls.filter(([atom]) => atom === 'applied').map(([, value]) => value)

afterEach(() => {
  vi.useRealTimers()
  subscribe.mockClear()
  set.mockReset()
  hooks.onApplied.mockClear()
})

it.each([false, true])('waits for checks to commit before subscribing to check_taxa (stopped: %s)', async stopped => {
  vi.useFakeTimers()
  const sync = await startSyncing('user')
  await vi.advanceTimersByTimeAsync(2000)
  expect(subscribe).toHaveBeenCalledTimes(1)
  // every stage gets the hooks: the patch of the library calls them
  expect(subscribe.mock.calls[0][0]).toMatchObject({
    shapes: { checks: {} }, key: 'ps-sync-stage-1',
    onMessages: hooks.onMessages, onApplied: expect.any(Function),
  })
  if (stopped) sync!.unsubscribe()
  subscribe.mock.calls[0][0].onInitialSync()
  await vi.advanceTimersByTimeAsync(500)
  expect(subscribe).toHaveBeenCalledTimes(stopped ? 1 : 2)
  if (!stopped) expect(subscribe.mock.calls[1][0]).toMatchObject({ shapes: { check_taxa: {} } })
  sync!.unsubscribe()
})

it('notifies changed tables after applying move-outs, but not on empty polls', async () => {
  const db = await PGlite.create()
  vi.useFakeTimers()
  const sync = await startSyncing('user')
  try {
    await db.transaction(async (tx) => {
      const query = vi.spyOn(tx, 'query')
      const onApplied = subscribe.mock.calls[0][0].onApplied
      const applied: Parameters<SyncHooks['onApplied']>[1] = new Map([
        ['checks', [{ headers: { operation: 'update' } }]],
        ['check_taxa', []],
      ])
      await onApplied(tx, applied)
      expect(hooks.onApplied).toHaveBeenCalledWith(tx, applied)
      expect(query).toHaveBeenCalledWith(expect.stringContaining('pg_notify'), [['checks']])
      expect(hooks.onApplied.mock.invocationCallOrder[0])
        .toBeLessThan(query.mock.invocationCallOrder[0])

      query.mockClear()
      await onApplied(tx, new Map([['checks', []]]))
      expect(query).not.toHaveBeenCalled()
    })
  } finally {
    sync!.unsubscribe()
    await db.close()
  }
})

it('starts the next stage right after the previous one committed, not on a slow poll', async () => {
  vi.useFakeTimers()
  const sync = await startSyncing('user')
  await vi.advanceTimersByTimeAsync(2000)
  expect(subscribe).toHaveBeenCalledTimes(1)
  subscribe.mock.calls[0][0].onInitialSync()
  // far less than the half second each hand-over used to wait for
  await vi.advanceTimersByTimeAsync(60)
  expect(subscribe).toHaveBeenCalledTimes(2)
  expect(subscribe.mock.calls[1][0]).toMatchObject({ shapes: { check_taxa: {} } })
  sync!.unsubscribe()
})

it('reports the initial sync as applied only once the last stage committed', async () => {
  vi.useFakeTimers()
  const sync = await startSyncing('user')
  // a new sync starts out as not applied, whatever an earlier one left
  expect(applied()).toEqual([false])

  await vi.advanceTimersByTimeAsync(2000)
  subscribe.mock.calls[0][0].onInitialSync() // checks: not the last stage
  await vi.advanceTimersByTimeAsync(500)
  expect(applied()).toEqual([false])

  subscribe.mock.calls[1][0].onInitialSync() // check_taxa: the last one
  expect(applied()).toEqual([false, true])
  sync!.unsubscribe()
})

// An error of a stream, as the library hands it on: "HTTP Error <status> at
// <address>", and the address holds the user's id — digits as any other. An
// expired handle is the 409 by the status and is left to the library, which
// reads the snapshot anew; every other error is told, once a session. "409"
// among the words made one of every error at such an address, and a sync that
// stalled was not told of
const at = '/sync?table=checks&params%5B1%5D=10000000-0000-7000-8000-00000000c409'
const ofAStream: [string, Error, string[]][] = [
  ['an expired shape handle', new FetchError(409, undefined, undefined, {}, at), []],
  ['a refusal', new FetchError(403, '{"error":"FORBIDDEN"}', undefined, {}, at), ['notify']],
  // the one 409 the library hands on: thrown as a 502
  ['a snapshot stuck in a loop of expired handles', new FetchError(502, undefined, undefined, {}, at, 'Snapshot request stuck in 409 retry loop after 5 attempts.'), ['notify']],
  // words alone, with no status behind them
  ['an error that only says 409', new Error(`HTTP Error 409 at ${at}`), ['notify']],
]
it.each(ofAStream)('knows %s by the status, not by digits in its words', async (_name, error, atoms) => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const sync = await startSyncing('user')
  try {
    const before = set.mock.calls.length
    subscribe.mock.calls[0][0].onError!(error)
    const sets = set.mock.calls.slice(before)
    expect(sets.map(([atom]) => atom)).toEqual(atoms)
    // what is told is the notice that live synchronisation stopped
    for (const [, value] of sets) expect(value).toMatchObject({ intent: 'error', title: 'Synchronisation error' })
  } finally {
    sync!.unsubscribe()
    logged.mockRestore()
  }
})
