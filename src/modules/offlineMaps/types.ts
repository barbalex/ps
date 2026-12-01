// Shared types of the offline maps (offline-maps-proposal.md).

export type MapConnectivity = 'online' | 'unstable' | 'offline'

export type OfflineMapStatus =
  'downloading' | 'ready' | 'incomplete' | 'expired' | 'layer changed'

export type OfflineBounds = {
  swLat: number
  swLng: number
  neLat: number
  neLng: number
}

// a layer of an offline map, as planned in the download view and as stored
export type OfflineMapLayer = {
  // identifies the tile source: the hash of the normalized url template
  sourceKey: string
  // the url template as it was at download time, with the key in use
  template: string
  subdomains: string | null
  label: string
  provider: string
  // whose key the layer runs on
  keyKind: 'app' | 'own'
  // deepest zoom level downloaded
  level: number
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
export type QueueItem = {
  offline_map_id: string
  tileKey: string
  // its place in the download order (zoom levels ascending, centre out)
  order: number
  // a refresh sends the stored validators, so an unchanged tile costs a 304
  etag: string | null
  lastModified: string | null
  // the layer's url template and the tile's coordinates, to build the url
  template: string
  subdomains: string | null
  z: number
  x: number
  y: number
}
