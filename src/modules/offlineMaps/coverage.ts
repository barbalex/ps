// Which tiles are downloaded, by tile source: an index the tile layers ask
// synchronously. Built from the stored offline maps and kept as long as
// those only change their counters.

import { coversTile, tileInArea, zoomedRange } from './tileMath.ts'
import type { TileCoords, ZoomedRange } from './tileMath.ts'
import type {
  OfflineBounds,
  OfflineMapRegion,
  OfflineMapStatus,
  StoredTile,
  TileArea,
} from './types.ts'

export type CoverageEntry = {
  regionId: string
  sourceKey: string
  // the deepest level the region downloaded of this source
  level: number
  // the region's bounds at that level
  range: ZoomedRange
  // the share of the area's tiles the layer took; absent: all of them
  area?: TileArea
  // the cache duration that applied at download time
  maxDays: number | null
}

export type Coverage = Map<string, CoverageEntry[]>

// areas whose tiles are served. 'expired' ones are not: their tiles are past
// the cache duration of their provider
const SERVED: OfflineMapStatus[] = ['downloading', 'ready', 'incomplete']

const served = (region: OfflineMapRegion) => SERVED.includes(region.status)

export const coverageOf = (regions: OfflineMapRegion[]): Coverage => {
  const coverage: Coverage = new Map()
  for (const region of regions) {
    if (!served(region)) continue
    for (const layer of region.layers) {
      const entries = coverage.get(layer.sourceKey) ?? []
      entries.push({
        regionId: region.offline_map_id,
        sourceKey: layer.sourceKey,
        level: layer.level,
        range: zoomedRange(region.bounds, layer.level),
        ...(layer.kind !== 'wms' && layer.kind !== 'wfs' && layer.area ?
          { area: layer.area }
        : {}),
        maxDays: layer.maxDays,
      })
      coverage.set(layer.sourceKey, entries)
    }
  }
  return coverage
}

// changes when the coverage does — not when regions only change their counters
export const coverageKey = (regions: OfflineMapRegion[]) =>
  regions
    .filter(served)
    .map(
      (region) =>
        `${region.offline_map_id}:${region.status}:${JSON.stringify(region.bounds)}:` +
        region.layers
          .map(
            (l) =>
              `${l.sourceKey}@${l.level}:${l.maxDays}:${'area' in l ? JSON.stringify(l.area) : ''}`,
          )
          .join(','),
    )
    .join('|')

// the downloaded areas a tile belongs to: at its level, below it, or above it
// within the bounds (that tile gets scaled up from a parent) — and within the
// layer's share of the area
export const coveringEntries = (
  coverage: Coverage,
  sourceKey: string,
  coords: TileCoords,
) =>
  (coverage.get(sourceKey) ?? []).filter(
    (entry) =>
      coversTile(entry.range, coords) &&
      (entry.area === undefined || tileInArea(coords, entry.area)),
  )

// stored at its own level — nothing to scale up
export const tileIsDownloaded = (
  coverage: Coverage,
  sourceKey: string,
  coords: TileCoords,
) =>
  coveringEntries(coverage, sourceKey, coords).some(
    (entry) => coords.z <= entry.level,
  )

// the strictest cache duration of the downloaded areas a tile belongs to
export const maxDaysFor = (
  coverage: Coverage,
  sourceKey: string,
  coords: TileCoords,
): number | null => {
  const durations = coveringEntries(coverage, sourceKey, coords)
    .map((entry) => entry.maxDays)
    .filter((days): days is number => days !== null)
  return durations.length ? Math.min(...durations) : null
}

const DAY_MS = 86_400_000

export const isExpiredTile = (
  tile: StoredTile,
  maxDays: number | null,
  now: number,
) => maxDays !== null && now - tile.fetchedAt > maxDays * DAY_MS

// the areas a viewport shows
export const regionsInBounds = (
  regions: OfflineMapRegion[],
  viewport: OfflineBounds,
) =>
  regions.filter(
    (region) =>
      region.bounds.swLng < viewport.neLng &&
      region.bounds.neLng > viewport.swLng &&
      region.bounds.swLat < viewport.neLat &&
      region.bounds.neLat > viewport.swLat,
  )
