// The map's connection state — online, unstable or offline — derived from
// what already exists: the backend probe, the outcomes of tile requests, and
// navigator.onLine / navigator.connection where they are there
// (offline-maps-proposal.md, D4). Pure functions over a state; a component
// feeds them and writes mapConnectivityAtom.

import type { MapConnectivity } from './types.ts'

export type ProbeResult = { at: number; ok: boolean; ms: number }

// 'status': the server answered with an HTTP status — it is reachable
export type TileOutcomeKind = 'ok' | 'timeout' | 'network-error' | 'status'

export type TileOutcome = { at: number; kind: TileOutcomeKind }

export type ConnectionInfo = {
  effectiveType?: string
  saveData?: boolean
} | null

export type ConnectivityState = {
  onLine: boolean
  // the last backend probes, oldest first
  probes: ProbeResult[]
  tiles: TileOutcome[]
  connection: ConnectionInfo
}

// a probe slower than this is a sign of a bad connection
export const SLOW_PROBE_MS = 2_000
// six failed tiles in this window mean offline, three in half of it unstable
export const OFFLINE_TILES_WINDOW_MS = 20_000
export const UNSTABLE_TILES_WINDOW_MS = 10_000
export const OFFLINE_TILES_COUNT = 6
export const UNSTABLE_TILES_COUNT = 3
// outcomes older than this are dropped
export const TILE_OUTCOME_MEMORY_MS = 30_000

// what a state means for tile requests: the in-flight cap protects the sync on
// a weak link, the timeout keeps a hanging tile from blocking its slot
export type FetchLimits = { total: number; perHost: number }

export const limitsFor = (state: MapConnectivity): FetchLimits =>
  state === 'unstable' ? { total: 4, perHost: 4 } : { total: 6, perHost: 6 }

export const timeoutFor = (state: MapConnectivity) =>
  state === 'unstable' ? 5_000 : 8_000

export const initialConnectivityState = (): ConnectivityState => ({
  onLine: true,
  probes: [],
  tiles: [],
  connection: null,
})

export const pushProbe = (
  state: ConnectivityState,
  probe: ProbeResult,
): ConnectivityState => ({
  ...state,
  probes: [...state.probes.slice(-3), probe],
})

export const pushTileOutcome = (
  state: ConnectivityState,
  outcome: TileOutcome,
): ConnectivityState => ({
  ...state,
  tiles: [
    ...state.tiles.filter((t) => outcome.at - t.at <= TILE_OUTCOME_MEMORY_MS),
    outcome,
  ],
})

// a status response proves reachability: only timeouts and network errors
// count against the connection
export const isFailedTile = (kind: TileOutcomeKind) =>
  kind === 'timeout' || kind === 'network-error'

const lastProbes = (state: ConnectivityState, count: number) =>
  state.probes.slice(-count)

const failedTilesSince = (
  state: ConnectivityState,
  now: number,
  windowMs: number,
) =>
  state.tiles.filter((t) => now - t.at <= windowMs && isFailedTile(t.kind))
    .length

const isSlowConnectionType = (state: ConnectivityState) =>
  state.connection !== null &&
  (['slow-2g', '2g'].includes(state.connection.effectiveType ?? '') ||
    state.connection.saveData === true)

export const deriveConnectivity = (
  state: ConnectivityState,
  now: number,
): MapConnectivity => {
  // no network interface at all
  if (!state.onLine) return 'offline'

  const probes = lastProbes(state, 2)
  // two probes failed in a row, or the tiles gave up: offline. Two, not one:
  // a single dropped probe must not blank the map for five seconds
  if (probes.length === 2 && probes.every((p) => !p.ok)) return 'offline'
  if (
    failedTilesSince(state, now, OFFLINE_TILES_WINDOW_MS) >= OFFLINE_TILES_COUNT
  ) {
    return 'offline'
  }

  if (
    failedTilesSince(state, now, UNSTABLE_TILES_WINDOW_MS) >=
      UNSTABLE_TILES_COUNT ||
    isSlowConnectionType(state)
  ) {
    return 'unstable'
  }

  // online only after two fast probes in a row (the first one alone will do):
  // one failed or slow probe keeps the state unstable until two good ones
  // followed it
  const isFastSuccess = (p: ProbeResult) => p.ok && p.ms <= SLOW_PROBE_MS
  return probes.length === 0 || probes.every(isFastSuccess) ?
      'online'
    : 'unstable'
}
