// A Leaflet TileLayer that answers from the offline maps store first, online
// or not: a stored tile is shown from the device; offline, a tile beyond the
// downloaded level is scaled up from its nearest stored parent, and one that
// is not there gets a hatched placeholder. The showing is the shared loader's
// (offlineTileLoader.ts); this class ties it to Leaflet's grid.

import { Bounds, LineUtil, Point, PolyUtil, TileLayer } from 'leaflet'
import type {
  Coords,
  DoneCallback,
  LeafletMap,
  TileLayerOptions,
} from 'leaflet'

import type { OfflineTileHost } from '../../../../modules/offlineMaps/tileHost.ts'
import {
  swissRings,
  swissTile,
} from '../../../../modules/offlineMaps/swissTiles.ts'
import {
  tileInArea,
  TILE_SIZE,
} from '../../../../modules/offlineMaps/tileMath.ts'
import type { TileArea } from '../../../../modules/offlineMaps/types.ts'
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
  area?: TileArea
}

const tileBox = new Bounds(new Point(0, 0), new Point(TILE_SIZE, TILE_SIZE))
const borderClip = ({ x, y, z }: Coords) => {
  const n = 2 ** z
  const paths = swissRings.map((ring) => {
    const points = ring.map(
      (p) => new Point((p.x * n - x) * TILE_SIZE, (p.y * n - y) * TILE_SIZE),
    )
    const clipped = LineUtil.simplify(
      PolyUtil.clipPolygon(points, tileBox, false),
      0.2,
    )
    return clipped.length < 3 ?
        ''
      : `M${clipped.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join('L')}Z`
  })
  return `path(evenodd, "${paths.join('') || 'M0 0Z'}")`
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
    const wrapped = this._wrapCoords(coords)
    return (
      super._isValidTile(coords) &&
      (!this.options.area || tileInArea(wrapped, this.options.area)) &&
      tileIsWantedOffline(this.options.offline, wrapped)
    )
  }

  _removeTile(key: string) {
    this.loader.forget(this._tiles[key]?.el)
    super._removeTile(key)
  }

  createTile(coords: Coords, done: DoneCallback): HTMLElement {
    const url = this.getTileUrl(coords)
    const tile = newTileElement(url)
    const { area } = this.options
    if (
      area &&
      'swiss' in area &&
      area.swiss === 'cover' &&
      swissTile(coords) === 'border'
    ) {
      tile.style.clipPath = borderClip(coords)
    }
    loadTile(this, tile, coords, url, done)
    return tile
  }
}
