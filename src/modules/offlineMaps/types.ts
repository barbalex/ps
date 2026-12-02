// Shared types of the offline maps (offline-maps-proposal.md and
// offline-maps-wms-wfs-proposal.md).

import type { WfsConfig } from './wfs.ts'
import type { WmsConfig } from './wms.ts'

export type MapConnectivity = 'online' | 'unstable' | 'offline'

// the stored status of an area. "Ebene geändert" is not among them: it is
// derived, in the view, from the layers as they are configured today
export type OfflineMapStatus =
  'downloading' | 'ready' | 'incomplete' | 'expired'

export type OfflineBounds = {
  swLat: number
  swLng: number
  neLat: number
  neLng: number
}

// which of an area's tiles a tile layer takes. A background of two sources
// splits them at Switzerland (SWITZERLAND_BOUNDS in tileMath.ts): swisstopo's
// tiles cover the rectangle and the source under them takes the rest. The
// two tests are Leaflet's — the `bounds` option of a tile layer and the
// `outside` option of the offline tile layer — so a download fetches exactly
// the tiles the map shows
export type TileArea =
  // the tiles overlapping the rectangle: those the covering layer shows
  | { within: OfflineBounds }
  // the tiles not inside the rectangle: those the source under it shows
  | { outside: OfflineBounds }

// how a layer's tiles are requested: from a url template — entries stored
// before there were kinds have none and are tiles — or from a WMS
export type TileSource =
  | {
      kind?: 'tiles'
      // the url template as it was at download time, with the key in use
      template: string
      subdomains: string | null
      // absent: the layer takes every tile of the area
      area?: TileArea
    }
  | { kind: 'wms'; wms: WmsConfig }

// how a layer's pictures are requested. A WFS layer has no tiles: its
// features are rows of the browser's table
export type OfflineMapLayerSource = TileSource | { kind: 'wfs'; wfs: WfsConfig }

// a layer of an offline map, as planned in the download view and as stored
export type OfflineMapLayer = OfflineMapLayerSource & {
  // identifies the pictures: the hash of the normalized url template, or of
  // the GetMap configuration
  sourceKey: string
  // the tile layer's, the WMS layer's or the background's id — to find its
  // configuration of today (entries stored before there were ids have none)
  layerId?: string
  label: string
  provider: string
  // whose key the layer runs on
  keyKind: 'app' | 'own'
  // deepest zoom level downloaded; a WFS layer has none and says MAP_MAX_LEVEL
  level: number
  // a WFS layer: the features it has in the area, as the service counted
  // them. Null where it does not count; absent before it was counted
  features?: number | null
  // cache duration in days at download time; null: no limit
  maxDays: number | null
  // tiles one offline map may take from this provider; null: no budget
  budget: number | null
  imagery: boolean
  // hash of the layer's configuration at download time, to detect changes
  configHash: string
}

export type OfflineMapRegion = {
  offline_map_id: string
  name: string
  project_id: string
  bounds: OfflineBounds
  status: OfflineMapStatus
  created_at: number
  last_refreshed_at: number | null
  layers: OfflineMapLayer[]
  // tiles planned, stored and failed over all layers
  total: number
  done: number
  failed: number
  bytes: number
}

export type StoredTile = {
  tileKey: string
  data: ArrayBuffer
  contentType: string
  bytes: number
  fetchedAt: number
  etag: string | null
  lastModified: string | null
  // number of offline maps that link this tile
  links: number
}

// a tile still to fetch for a downloading or refreshing offline map
export type QueueItem = TileSource & {
  offline_map_id: string
  tileKey: string
  // its place in the download order (zoom levels ascending, centre out)
  order: number
  // a refresh sends the stored validators, so an unchanged tile costs a 304
  etag: string | null
  lastModified: string | null
  // the tile's coordinates, to build the url
  z: number
  x: number
  y: number
}
