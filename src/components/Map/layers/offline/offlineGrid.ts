// What both offline tile layers add to Leaflet's grid — the tile layer over
// a url template (OfflineTileLayer) and the WMS layer (OfflineWMSTileLayer):
// every tile goes through the shared loader (offlineTileLoader.ts), and a
// tile that leaves the grid releases what it holds.

import type { Coords, DoneCallback, LeafletEventHandlerFn } from 'leaflet'

import { coveringEntries } from '../../../../modules/offlineMaps/coverage.ts'
import type { OfflineTileHost } from '../../../../modules/offlineMaps/tileHost.ts'
import type { OfflineTileLoader } from './offlineTileLoader.ts'

export type OfflineGrid = {
  loader: OfflineTileLoader
  options: { offline: OfflineTileHost }
}

// offline, a tile outside every downloaded area is not requested at all
export const tileIsWantedOffline = (host: OfflineTileHost, coords: Coords) =>
  host.state() !== 'offline' ||
  coveringEntries(host.coverage(), host.sourceKey, coords).length > 0

// the element of a tile, marked with the url it stands for — which tile this
// is, whatever serves it: the device or the network
export const newTileElement = (url: string) => {
  const tile = document.createElement('img')
  tile.alt = ''
  tile.dataset.tileUrl = url
  return tile
}

export const loadTile = (
  grid: OfflineGrid,
  tile: HTMLImageElement,
  coords: Coords,
  url: string,
  done: DoneCallback,
) =>
  grid.loader.load(tile, {
    coords: { z: coords.z, x: coords.x, y: coords.y },
    url,
    done,
  })

type BoundGrid = OfflineGrid & {
  redraw(): unknown
  on(type: string, fn: LeafletEventHandlerFn, context?: unknown): unknown
  off(type: string, fn: LeafletEventHandlerFn, context?: unknown): unknown
}

// binds a layer to its host while it is on a map, and returns what unbinds
// it: a redraw when the connection state or the downloaded areas change —
// what can be shown, and what may be requested, changed with them — and the
// release of the tiles Leaflet drops without _removeTile when a zoom change
// leaves them unfinished (TileLayer._abortLoading fires tileabort for them)
export const bindGrid = (layer: BoundGrid): (() => void) => {
  const onTileAbort: LeafletEventHandlerFn = (event) =>
    layer.loader.forget((event as unknown as { tile: HTMLElement }).tile)
  const unsubscribe = layer.options.offline.subscribe(() => layer.redraw())
  layer.on('tileabort', onTileAbort, layer)
  return () => {
    unsubscribe()
    layer.off('tileabort', onTileAbort, layer)
  }
}
