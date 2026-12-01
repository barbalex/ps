// Feeds the connection state (connectivity.ts) with what happens: backend
// probes, the outcomes of tile requests, the network interface, the
// connection type — and writes mapConnectivityAtom. Browser glue around the
// pure functions; MapConnectivityTracker drives the inputs a browser reports.

import { store, mapConnectivityAtom } from '../../store.ts'
import {
  deriveConnectivity,
  initialConnectivityState,
  pushProbe,
  pushTileOutcome,
  type ConnectionInfo,
  type ConnectivityState,
  type ProbeResult,
  type TileOutcomeKind,
} from './connectivity.ts'

let state: ConnectivityState = initialConnectivityState()

const publish = () => {
  const next = deriveConnectivity(state, Date.now())
  if (next !== store.get(mapConnectivityAtom)) {
    store.set(mapConnectivityAtom, next)
  }
}

// a tile request ended: 'ok', 'status' (the server answered), 'timeout' or
// 'network-error'
export const reportTileOutcome = (kind: TileOutcomeKind) => {
  state = pushTileOutcome(state, { at: Date.now(), kind })
  publish()
}

export const recordProbe = (probe: ProbeResult) => {
  state = pushProbe(state, probe)
  publish()
}

export const setOnLine = (onLine: boolean) => {
  state = { ...state, onLine }
  publish()
}

export const setConnectionInfo = (connection: ConnectionInfo) => {
  state = { ...state, connection }
  publish()
}

// outcomes age out: called every second while the app is open
export const connectivityTick = () => {
  const now = Date.now()
  state = { ...state, tiles: state.tiles.filter((t) => now - t.at <= 30_000) }
  publish()
}
