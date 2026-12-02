// A Leaflet TileLayer that answers from the offline maps store first, online
// or not: a stored tile is shown from the device; offline, a tile beyond the
// downloaded level is scaled up from its nearest stored parent, and one that
// is not there gets a hatched placeholder. The showing is the shared loader's
// (offlineTileLoader.ts); this class ties it to Leaflet's grid.

import { TileLayer } from 'leaflet'
import type {
  Coords,
  DoneCallback,
  LeafletMap,
  TileLayerOptions,
} from 'leaflet'

import type { OfflineTileHost } from '../../../../modules/offlineMaps/tileHost.ts'
import {
  bindGrid,
  loadTile,
  newTileElement,
  tileIsWantedOffline,
} from './offlineGrid.ts'
import { OfflineTileLoader } from './offlineTileLoader.ts'

import './offlineTileLayer.css'

export type OfflineTileLayerOptions = TileLayerOptions & {
  offline: OfflineTileHost
}

export class OfflineTileLayer extends TileLayer<OfflineTileLayerOptions> {
  readonly loader = new OfflineTileLoader(this.options.offline)
  private unbind?: () => void

  onAdd(map: LeafletMap) {
    this.unbind = bindGrid(this)
    super.onAdd(map)
  }

  onRemove(map: LeafletMap) {
    this.unbind?.()
    this.unbind = undefined
    super.onRemove(map)
  }

  _isValidTile(coords: Coords): boolean {
    return (
      super._isValidTile(coords) &&
      tileIsWantedOffline(this.options.offline, coords)
    )
  }

  _removeTile(key: string) {
    this.loader.forget(this._tiles[key]?.el)
    super._removeTile(key)
  }

  createTile(coords: Coords, done: DoneCallback): HTMLElement {
    const url = this.getTileUrl(coords)
    const tile = newTileElement(url)
    loadTile(this, tile, coords, url, done)
    return tile
  }
}
