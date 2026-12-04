import { afterEach, expect, it, vi } from 'vitest'
import { startSyncing } from '../src/modules/startSyncing.ts'

const { subscribe, set, hooks } = vi.hoisted(() => ({
  subscribe: vi.fn(async (_options: { onInitialSync: () => void }) => ({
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
vi.mock('../src/modules/fetchPostgrestToken.ts', () => ({ requirePostgrestToken: async () => 'test' }))
vi.mock('../src/modules/syncErrorRecovery.ts', () => ({ armSyncErrorRecovery: vi.fn(), syncRecovered: vi.fn() }))
vi.mock('../src/modules/shapeDefinitions.mjs', () => ({
  shapeDefinitions: { checks: { primaryKey: ['check_id'] }, check_taxa: { primaryKey: ['check_taxon_id'] } },
}))

const applied = () => set.mock.calls.filter(([atom]) => atom === 'applied').map(([, value]) => value)

afterEach(() => {
  vi.useRealTimers()
  subscribe.mockClear()
  set.mockReset()
})

it.each([false, true])('waits for checks to commit before subscribing to check_taxa (stopped: %s)', async stopped => {
  vi.useFakeTimers()
  const sync = await startSyncing('user')
  await vi.advanceTimersByTimeAsync(2000)
  expect(subscribe).toHaveBeenCalledTimes(1)
  // every stage gets the hooks: the patch of the library calls them
  expect(subscribe.mock.calls[0][0]).toMatchObject({
    shapes: { checks: {} }, key: 'ps-sync-stage-1',
    onMessages: hooks.onMessages, onApplied: hooks.onApplied,
  })
  if (stopped) sync!.unsubscribe()
  subscribe.mock.calls[0][0].onInitialSync()
  await vi.advanceTimersByTimeAsync(500)
  expect(subscribe).toHaveBeenCalledTimes(stopped ? 1 : 2)
  if (!stopped) expect(subscribe.mock.calls[1][0]).toMatchObject({ shapes: { check_taxa: {} } })
  sync!.unsubscribe()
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
