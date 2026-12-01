import { describe, expect, it } from 'vitest'

import {
  deriveConnectivity,
  initialConnectivityState,
  isFailedTile,
  OFFLINE_TILES_COUNT,
  OFFLINE_TILES_WINDOW_MS,
  pushProbe,
  pushTileOutcome,
  SLOW_PROBE_MS,
  UNSTABLE_TILES_COUNT,
  UNSTABLE_TILES_WINDOW_MS,
  type ConnectivityState,
} from '../../src/modules/offlineMaps/connectivity.ts'

const T0 = 1_000_000

const probe = (at: number, ok: boolean, ms = 100) => ({ at, ok, ms })
const failed = (at: number) => ({ at, kind: 'network-error' as const })
const timedOut = (at: number) => ({ at, kind: 'timeout' as const })
const ok = (at: number) => ({ at, kind: 'ok' as const })

const withProbes = (probes: ReturnType<typeof probe>[]) =>
  probes.reduce(pushProbe, initialConnectivityState())

const withTiles = (
  state: ConnectivityState,
  tiles: ReturnType<typeof failed>[],
) => tiles.reduce(pushTileOutcome, state)

describe('offline maps: the connection state', () => {
  it('is online by default', () => {
    expect(deriveConnectivity(initialConnectivityState(), T0)).toBe('online')
  })

  it('is offline without a network interface', () => {
    const state = { ...initialConnectivityState(), onLine: false }
    expect(deriveConnectivity(state, T0)).toBe('offline')
  })

  it('takes one failed probe as unstable and two in a row as offline', () => {
    const one = withProbes([probe(T0, true), probe(T0 + 5_000, false)])
    expect(deriveConnectivity(one, T0 + 5_001)).toBe('unstable')
    const two = pushProbe(one, probe(T0 + 10_000, false))
    expect(deriveConnectivity(two, T0 + 10_001)).toBe('offline')
  })

  it('takes a slow probe as unstable, and two fast ones as online again', () => {
    const slow = pushProbe(
      withProbes([probe(T0, true), probe(T0 + 5_000, true)]),
      probe(T0 + 10_000, true, SLOW_PROBE_MS + 1),
    )
    expect(deriveConnectivity(slow, T0 + 13_000)).toBe('unstable')
    const oneFast = pushProbe(slow, probe(T0 + 15_000, true))
    expect(deriveConnectivity(oneFast, T0 + 15_001)).toBe('unstable')
    const twoFast = pushProbe(oneFast, probe(T0 + 20_000, true))
    expect(deriveConnectivity(twoFast, T0 + 20_001)).toBe('online')
  })

  it('counts timeouts and network errors against the connection, statuses not', () => {
    const state = withProbes([probe(T0, true), probe(T0 + 5_000, true)])
    const failures = Array.from({ length: OFFLINE_TILES_COUNT }, (_, i) =>
      failed(T0 + i * 1_000),
    )
    expect(deriveConnectivity(withTiles(state, failures), T0 + 6_000)).toBe(
      'offline',
    )
    // one fewer is unstable (three within ten seconds)
    const fewer = withTiles(state, failures.slice(1))
    expect(deriveConnectivity(fewer, T0 + 6_000)).toBe('unstable')
    const statuses = Array.from({ length: 50 }, (_, i) => ({
      at: T0 + i,
      kind: 'status' as const,
    }))
    expect(deriveConnectivity(withTiles(state, statuses), T0 + 100)).toBe(
      'online',
    )
    // failures age out
    expect(
      deriveConnectivity(
        withTiles(state, failures),
        T0 + OFFLINE_TILES_WINDOW_MS + 1,
      ),
    ).toBe('online')
    expect(
      deriveConnectivity(
        withTiles(state, Array(UNSTABLE_TILES_COUNT).fill(timedOut(T0))),
        T0 + UNSTABLE_TILES_WINDOW_MS + 1,
      ),
    ).toBe('online')
  })

  it('reads a slow connection type or data saving as unstable', () => {
    const state: ConnectivityState = {
      ...initialConnectivityState(),
      connection: { effectiveType: '2g' },
    }
    expect(deriveConnectivity(state, T0)).toBe('unstable')
    expect(
      deriveConnectivity({ ...state, connection: { saveData: true } }, T0),
    ).toBe('unstable')
    expect(
      deriveConnectivity({ ...state, connection: { effectiveType: '4g' } }, T0),
    ).toBe('online')
  })

  it('forgets tile outcomes older than its memory', () => {
    let state = initialConnectivityState()
    state = pushTileOutcome(state, failed(T0))
    state = pushTileOutcome(state, ok(T0 + 40_000))
    expect(state.tiles).toHaveLength(1)
    expect(isFailedTile('timeout')).toBe(true)
    expect(isFailedTile('ok')).toBe(false)
  })
})
