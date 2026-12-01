// What an offline tile layer (components/Map/layers/offline) needs from the
// app: the coverage of downloaded areas, the store, the connection state, a
// scheduler for network requests, and a way to learn of changes. Browser glue.

import {
  store,
  effectiveMapConnectivityAtom,
  offlineMapCoverageAtom,
  offlineMapsRevisionAtom,
} from '../../store.ts'
import { limitsFor, timeoutFor, type TileOutcomeKind } from './connectivity.ts'
import { reportTileOutcome } from './connectivityTracker.ts'
import type { Coverage } from './coverage.ts'
import { RequestScheduler } from './requestScheduler.ts'
import { getOfflineMapsStore } from './store/idbStore.ts'
import type { OfflineMapsStore } from './store/types.ts'
import type { MapConnectivity } from './types.ts'

export type OfflineTileHost = {
  sourceKey: string
  coverage: () => Coverage
  store: () => Pick<OfflineMapsStore, 'getTile'>
  // the state the layer follows: 'offline' also when "Karten nur vom Gerät laden"
  state: () => MapConnectivity
  scheduler: RequestScheduler
  timeoutMs: () => number
  report: (kind: TileOutcomeKind) => void
  // tells the layer to redraw: the state or the coverage changed
  subscribe: (listener: () => void) => () => void
}

// one scheduler for every tile layer: the cap counts all tile requests
export const tileScheduler = new RequestScheduler(() =>
  limitsFor(store.get(effectiveMapConnectivityAtom)),
)

export const tileHostFor = (sourceKey: string): OfflineTileHost => ({
  sourceKey,
  coverage: () => store.get(offlineMapCoverageAtom),
  store: () => getOfflineMapsStore(),
  state: () => store.get(effectiveMapConnectivityAtom),
  scheduler: tileScheduler,
  timeoutMs: () => timeoutFor(store.get(effectiveMapConnectivityAtom)),
  report: reportTileOutcome,
  subscribe: (listener) => {
    const unsubscribeState = store.sub(effectiveMapConnectivityAtom, listener)
    const unsubscribeCoverage = store.sub(offlineMapCoverageAtom, listener)
    const unsubscribeRevision = store.sub(offlineMapsRevisionAtom, listener)
    return () => {
      unsubscribeState()
      unsubscribeCoverage()
      unsubscribeRevision()
    }
  },
})
