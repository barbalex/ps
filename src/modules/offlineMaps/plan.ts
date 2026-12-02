// What a download fetches: every tile of a region's layers from zoom 0 to the
// layer's level, in download order — one queue the engine works through and
// the store keeps, so a reload resumes.

import { orderedTiles } from './estimate.ts'
import { canonicalBackgroundId } from '../backgroundIds.ts'
import { fillTileTemplate, isRetina, tileKeyOf } from './tileKeys.ts'
import type {
  OfflineMapLayer,
  OfflineMapRegion,
  QueueItem,
  StoredTile,
  TileSource,
} from './types.ts'
import type { OfflineMapsStore } from './store/types.ts'
import { wmsTileUrl } from './wms.ts'

// how a layer's tiles are requested, as a queue item carries it
const sourceOf = (layer: OfflineMapLayer): TileSource => {
  if (layer.kind === 'wms') return { kind: 'wms', wms: layer.wms }
  if (layer.kind === 'wfs') throw new Error('a WFS layer has no tiles')
  return {
    template: layer.template,
    subdomains: layer.subdomains,
    ...(layer.area ? { area: layer.area } : {}),
  }
}

const layerItems = (region: OfflineMapRegion, layer: OfflineMapLayer) => {
  const retina = isRetina()
  const items: QueueItem[] = []
  let order = 0
  const source = sourceOf(layer)
  for (let level = 0; level <= layer.level; level++) {
    for (const coords of orderedTiles(
      region.bounds,
      level,
      source.kind !== 'wms' ? source.area : undefined,
    )) {
      items.push({
        offline_map_id: region.offline_map_id,
        tileKey: tileKeyOf(layer.sourceKey, coords, retina),
        order: order++,
        etag: null,
        lastModified: null,
        ...source,
        z: coords.z,
        x: coords.x,
        y: coords.y,
      })
    }
  }
  return items
}

// the download queue of a region: its layers' tiles, each once. A WFS layer
// has no tiles — its features are the WFS job's (wfsDownload.ts)
export const planDownload = (region: OfflineMapRegion): QueueItem[] => {
  const seen = new Set<string>()
  const items: QueueItem[] = []
  for (const layer of region.layers) {
    if (layer.kind === 'wfs') continue
    for (const item of layerItems(region, layer)) {
      if (seen.has(item.tileKey)) continue
      seen.add(item.tileKey)
      items.push(item)
    }
  }
  return items.map((item, index) => ({ ...item, order: index }))
}

// the refresh queue of a region: its stored tiles, with their validators —
// an unchanged tile costs a 304
export const planRefresh = async (
  store: OfflineMapsStore,
  region: OfflineMapRegion,
): Promise<QueueItem[]> => {
  const download = new Map(
    planDownload(region).map((item) => [item.tileKey, item]),
  )
  const keys = await store.regionTileKeys(region.offline_map_id)
  const items: QueueItem[] = []
  for (const tileKey of keys) {
    const item = download.get(tileKey)
    if (!item) continue
    const tile: StoredTile | null = await store.getTile(tileKey)
    if (!tile) continue
    items.push({ ...item, etag: tile.etag, lastModified: tile.lastModified })
  }
  return items.map((item, index) => ({ ...item, order: index }))
}

// the queue item of a tile, with its url
export const urlOfItem = (item: QueueItem) =>
  item.kind === 'wms' ?
    wmsTileUrl(item.wms, item)
  : fillTileTemplate(item.template, item, item.subdomains)

// the layers of an area whose configuration changed since the download: what
// they stored is the picture of another configuration. Layers stored without
// an id, and layers that are gone, are not among them
export const changedLayersOf = (
  region: OfflineMapRegion,
  current: { id: string; configHash: string }[],
): OfflineMapLayer[] =>
  region.layers.filter((layer) => {
    if (layer.layerId === undefined) return false
    const id = canonicalBackgroundId(layer.layerId)
    const plan = current.find((candidate) => candidate.id === id)
    return (
      plan !== undefined &&
      (id !== layer.layerId || plan.configHash !== layer.configHash)
    )
  })
