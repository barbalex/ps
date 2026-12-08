// Leaflet's WMSTileLayer on the offline maps store: the shared loader shows
// each tile (offlineTileLoader.ts). While online the WMS is asked first — its
// pictures change (parcels, protection zones), a downloaded tile would freeze
// at download time — and the device answers where the server does not: a
// stored tile, else a scaled parent, else the placeholder. Not online, the
// device comes first, as for every tile layer (offline-maps-wms-wfs-proposal,
// D1 and D2).

import type {
  Coords,
  DoneCallback,
  LeafletMap,
  WMSTileLayerOptions,
} from 'leaflet'
import { WMSTileLayer } from 'leaflet'

import type { OfflineTileHost } from '../../../../modules/offlineMaps/tileHost.ts'
import {
  bindGrid,
  loadTile,
  newTileElement,
  tileIsWantedOffline,
} from './offlineGrid.ts'
import { OfflineTileLoader } from './offlineTileLoader.ts'
import { wmsConfigOf, wmsTileUrl } from '../../../../modules/offlineMaps/wms.ts'

import './offlineTileLayer.css'

export type OfflineWMSTileLayerOptions = WMSTileLayerOptions & {
  offline: OfflineTileHost
}

export class OfflineWMSTileLayer extends WMSTileLayer<OfflineWMSTileLayerOptions> {
  private config = wmsConfigOf({ ...this.wmsParams, url: this._url })
  readonly loader = new OfflineTileLoader(this.options.offline, {
    networkFirst: true,
    wms: this.config,
  })
  private unbind?: () => void

  onAdd(map: LeafletMap) {
    this.unbind = bindGrid(this)
    super.onAdd(map)
  }

  onRemove(map: LeafletMap) {
    super.onRemove(map)
    this.unbind?.()
    this.unbind = undefined
  }

  _isValidTile(coords: Coords): boolean {
    return (
      super._isValidTile(coords) &&
      tileIsWantedOffline(this.options.offline, coords)
    )
  }

  createTile(coords: Coords, done: DoneCallback): HTMLElement {
    const url = wmsTileUrl(this.config, coords)
    const tile = newTileElement(url)
    loadTile(this, tile, coords, url, done)
    return tile
  }

  // runs the load of a failed tile again, in place. False when the layer let
  // go of the tile
  retry(tile: HTMLElement): boolean {
    return this.loader.retry(tile)
  }
}
