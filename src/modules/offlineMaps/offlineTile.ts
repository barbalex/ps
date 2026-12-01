// What a tile layer shows for one tile: the stored tile, a scaled parent
// when offline, or nothing — and when to ask the network. Pure, with the
// store's lookup injected; the layer (OfflineTileLayer.ts) renders the result.

import { isExpiredTile, maxDaysFor } from './coverage.ts'
import type { Coverage } from './coverage.ts'
import { SCALED_PARENT_LEVELS } from './estimate.ts'
import { ancestorOf, type TileCoords } from './tileMath.ts'
import { tileKeyOf } from './tileKeys.ts'
import type { StoredTile } from './types.ts'

export type TileLookup = (tileKey: string) => Promise<StoredTile | null>

export type ResolveTileArgs = {
  sourceKey: string
  coords: TileCoords
  retina: boolean
  coverage: Coverage
  // the map must not touch the network: offline, or "Karten nur vom Gerät laden"
  offline: boolean
  now: number
}

export type ResolvedTile =
  | { kind: 'hit'; tileKey: string; data: ArrayBuffer; contentType: string }
  | {
      kind: 'scaled'
      tileKey: string
      parentKey: string
      levels: number
      data: ArrayBuffer
      contentType: string
    }
  | { kind: 'miss' }
  | { kind: 'placeholder' }

// the device first, always: a stored tile is served online or not. Offline,
// a tile beyond the downloaded level gets its nearest stored ancestor, scaled
// up; without one, a placeholder. Otherwise the network is asked.
export const resolveOfflineTile = async (
  lookup: TileLookup,
  { sourceKey, coords, retina, coverage, offline, now }: ResolveTileArgs,
): Promise<ResolvedTile> => {
  const maxDays = maxDaysFor(coverage, sourceKey, coords)
  const tileKey = tileKeyOf(sourceKey, coords, retina)
  const stored = await lookup(tileKey)
  if (stored && !isExpiredTile(stored, maxDays, now)) {
    return {
      kind: 'hit',
      tileKey,
      data: stored.data,
      contentType: stored.contentType,
    }
  }
  if (!offline) return { kind: 'miss' }

  for (let levels = 1; levels <= SCALED_PARENT_LEVELS; levels++) {
    const ancestor = ancestorOf(coords, levels)
    if (ancestor.z < 0) break
    const parentKey = tileKeyOf(sourceKey, ancestor, retina)
    const parent = await lookup(parentKey)
    if (
      parent &&
      !isExpiredTile(parent, maxDaysFor(coverage, sourceKey, ancestor), now)
    ) {
      return {
        kind: 'scaled',
        tileKey,
        parentKey,
        levels,
        data: parent.data,
        contentType: parent.contentType,
      }
    }
  }
  return { kind: 'placeholder' }
}
