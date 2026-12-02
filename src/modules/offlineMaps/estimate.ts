// What a download will cost: tiles and size per level and in total, the
// budgets of a selection, the time it takes. Pure arithmetic over a bounds —
// the download view recounts while the map moves.

import {
  rangeSize,
  SWITZERLAND_BOUNDS,
  tileRange,
  tilesOfArea,
  tilesOfRange,
} from './tileMath.ts'
import { budgetGroupId } from './sourcePolicies.ts'
import type { ResolvedPolicy } from './sourcePolicies.ts'
import { sourceKeyOfTemplate } from './tileKeys.ts'
import type { OfflineBounds } from './types.ts'
import {
  ASSUMED_WMS_LATENCY_MS,
  AVG_WMS_TILE_BYTES,
  DOWNLOAD_PARALLEL_WMS,
  wmsSourceKey,
} from './wms.ts'
import type { WfsConfig } from './wfs.ts'
import { wfsConfigHash } from './wfs.ts'
import type { WmsConfig, WmsSample } from './wms.ts'

// until tiles of a source were measured
export const AVG_TILE_BYTES = 25_000
// a layer starts at this level, aerial imagery one deeper: field work reads
// the details of imagery
export const DEFAULT_LEVEL = 17
export const IMAGERY_LEVEL = 18
// the level the stepper starts at
export const LOWEST_CHOOSABLE_LEVEL = 12
// the map container's maxZoom
export const MAP_MAX_LEVEL = 22
// beyond a download the map scales the stored parent tiles up this many levels
export const SCALED_PARENT_LEVELS = 3
// a download fetches four tiles at a time per host at about this latency
export const DOWNLOAD_PARALLEL_PER_HOST = 4
const ASSUMED_LATENCY_MS = 250

// how a raster layer's tiles are requested, as the download view lists it
export type LayerPlanSource =
  | { kind: 'tiles'; template: string; subdomains?: string | null }
  | { kind: 'wms'; wms: WmsConfig }
  // a WFS layer has no level: its cost is counted, not estimated per tile
  | { kind: 'wfs'; wfs: WfsConfig }

// the tiles a built-in background of two sources draws over Switzerland:
// swisstopo's map covers the rectangle and hides the source under it there
// (swisstopo-backgrounds-proposal.md)
export type CoverPlan = {
  template: string
  maxNativeZoom: number | null
  resolved: ResolvedPolicy
  // the cover's name in the list of a downloaded area
  label: string
}

// a raster layer as the download view lists it
export type LayerPlan = LayerPlanSource & {
  // a background's reserved id, or a tile layer's or a WMS layer's id
  id: string
  label: string
  // the provider's last level
  maxNativeZoom: number | null
  // the layer's own "Max. Zoom" (its presentation's), where it stops drawing
  maxLayerZoom: number | null
  imagery: boolean
  resolved: ResolvedPolicy
  // the layer's configuration, to detect a change since the download
  configHash: string
  // a background's cover over Switzerland; without one the layer takes
  // every tile of an area
  cover?: CoverPlan
}

// the source key of a layer in the offline store
export const sourceKeyOf = (plan: LayerPlan) =>
  plan.kind === 'wms' ? wmsSourceKey(plan.wms)
  : plan.kind === 'wfs' ? `f${wfsConfigHash(plan.wfs)}`
  : sourceKeyOfTemplate(plan.template)

// the deepest level a part of a layer can be downloaded to: the map's, the
// provider's and the part's own limit, and none of ours beyond the policy's.
// A tile layer's own limit is its presentation's "Max. Zoom" (19 by default),
// a background's its maxZoom where it has one — CARTO serves to 20
const levelLimitOf = (
  policy: ResolvedPolicy['policy'],
  maxNativeZoom: number | null,
  maxLayerZoom: number | null,
) =>
  Math.min(
    MAP_MAX_LEVEL,
    policy.maxZoom ?? MAP_MAX_LEVEL,
    maxNativeZoom ?? MAP_MAX_LEVEL,
    maxLayerZoom ?? MAP_MAX_LEVEL,
  )

// the deepest level a layer can be downloaded to: both of its parts' — the
// source outside Switzerland goes no deeper than the cover inside it
export const highestLevelOf = (plan: LayerPlan) => {
  const own = levelLimitOf(
    plan.resolved.policy,
    plan.maxNativeZoom,
    plan.maxLayerZoom,
  )
  return plan.cover ?
      Math.min(
        own,
        levelLimitOf(
          plan.cover.resolved.policy,
          plan.cover.maxNativeZoom,
          plan.maxLayerZoom,
        ),
      )
    : own
}

// tiles of one level for a bounds
export const tilesAtLevel = (bounds: OfflineBounds, level: number) =>
  rangeSize(tileRange(bounds, level))

export type LevelCount = { level: number; tiles: number; cumulative: number }

// tiles per level from 0 up to a level, with the running total
export const levelCounts = (
  bounds: OfflineBounds,
  upTo: number,
): LevelCount[] => {
  const counts: LevelCount[] = []
  let cumulative = 0
  for (let level = 0; level <= upTo; level++) {
    const tiles = tilesAtLevel(bounds, level)
    cumulative += tiles
    counts.push({ level, tiles, cumulative })
  }
  return counts
}

// all tiles of a bounds from zoom 0 up to a level
export const tilesUpTo = (bounds: OfflineBounds, level: number) =>
  levelCounts(bounds, level).at(-1)?.cumulative ?? 0

// the tiles a layer's two parts take of a bounds up to a level: its source's
// — outside Switzerland where a cover hides it inside — and the cover's. A
// part its policy does not allow takes none; a layer without a cover takes
// every tile
export type PartTiles = { under: number; cover: number }

export const partTilesUpTo = (
  bounds: OfflineBounds,
  plan: LayerPlan,
  level: number,
): PartTiles => {
  if (!plan.cover) return { under: tilesUpTo(bounds, level), cover: 0 }
  let under = 0
  let cover = 0
  for (let l = 0; l <= level; l++) {
    const range = tileRange(bounds, l)
    if (plan.resolved.policy.allowed) {
      under += tilesOfArea(range, l, { outside: SWITZERLAND_BOUNDS })
    }
    if (plan.cover.resolved.policy.allowed) {
      cover += tilesOfArea(range, l, { within: SWITZERLAND_BOUNDS })
    }
  }
  return { under, cover }
}

// all tiles a layer fetches of a bounds up to a level
export const tilesUpToOf = (
  bounds: OfflineBounds,
  plan: LayerPlan,
  level: number,
) => {
  const { under, cover } = partTilesUpTo(bounds, plan, level)
  return under + cover
}

// a layer's tiles per level from 0 up to a level, with the running total
export const levelCountsOf = (
  bounds: OfflineBounds,
  plan: LayerPlan,
  upTo: number,
): LevelCount[] => {
  if (!plan.cover) return levelCounts(bounds, upTo)
  const counts: LevelCount[] = []
  for (let level = 0; level <= upTo; level++) {
    const tiles = tilesUpToOf(bounds, plan, level)
    const previous = counts.at(-1)?.cumulative ?? 0
    counts.push({ level, tiles: tiles - previous, cumulative: tiles })
  }
  return counts
}

export const estimateBytes = (tiles: number, avgTileBytes = AVG_TILE_BYTES) =>
  tiles * avgTileBytes

export const estimateSeconds = (tiles: number) =>
  (tiles / DOWNLOAD_PARALLEL_PER_HOST) * (ASSUMED_LATENCY_MS / 1000)

// what a tile of a layer costs: its bytes, and its time at the pace a
// download takes from the source
export type TileCost = {
  avgBytes: number
  parallel: number
  latencyMs: number
}

// the cost of a layer's tiles: assumed, until a WMS layer was measured
export const tileCostOf = (
  plan: LayerPlan,
  sample?: WmsSample | null,
): TileCost => {
  if (plan.kind !== 'wms') {
    return {
      avgBytes: AVG_TILE_BYTES,
      parallel: DOWNLOAD_PARALLEL_PER_HOST,
      latencyMs: ASSUMED_LATENCY_MS,
    }
  }
  if (!sample || sample.measured === 0) {
    return {
      avgBytes: AVG_WMS_TILE_BYTES,
      parallel: DOWNLOAD_PARALLEL_WMS,
      latencyMs: ASSUMED_WMS_LATENCY_MS,
    }
  }
  return {
    avgBytes: sample.bytes / sample.measured,
    parallel: DOWNLOAD_PARALLEL_WMS,
    // the sample ran at the download's pace: its whole time, per tile
    latencyMs: (sample.ms / sample.measured) * DOWNLOAD_PARALLEL_WMS,
  }
}

export const costBytes = (cost: TileCost, tiles: number) =>
  tiles * cost.avgBytes

export const costSeconds = (cost: TileCost, tiles: number) =>
  (tiles / cost.parallel) * (cost.latencyMs / 1000)

// the deepest level of a layer that stays within a budget for a bounds. The
// budget is the source's own — a cover has a policy of its own
export const deepestLevelWithinBudget = (
  bounds: OfflineBounds,
  plan: LayerPlan,
  budget: number | null,
) => {
  const highest = highestLevelOf(plan)
  if (budget === null) return highest
  let deepest = 0
  for (let level = 0; level <= highest; level++) {
    if (partTilesUpTo(bounds, plan, level).under > budget) break
    deepest = level
  }
  return deepest
}

// the level a layer starts at in the download view: 17, imagery 18, never
// beyond the layer's limit, and within its budget
export const startingLevelOf = (bounds: OfflineBounds, plan: LayerPlan) =>
  Math.min(
    plan.imagery ? IMAGERY_LEVEL : DEFAULT_LEVEL,
    highestLevelOf(plan),
    deepestLevelWithinBudget(bounds, plan, plan.resolved.policy.budget),
  )

export type SelectionItem = { plan: LayerPlan; level: number }

export const selectionTiles = (
  bounds: OfflineBounds,
  selection: SelectionItem[],
) =>
  selection.reduce(
    (sum, { plan, level }) =>
      sum + tilesUpToOf(bounds, plan, Math.min(level, highestLevelOf(plan))),
    0,
  )

// budgets are checked per group: one quota for the app's key of a provider,
// one for a key of the project's own
export type BudgetLine = {
  groupId: string
  label: string
  keyKind: 'app' | 'own'
  providerLabel: string
  used: number
  budget: number | null
}

export const budgetLines = (
  bounds: OfflineBounds,
  selection: SelectionItem[],
): BudgetLine[] => {
  const lines = new Map<string, BudgetLine>()
  const add = (
    resolved: ResolvedPolicy,
    groupId: string,
    label: string,
    used: number,
  ) => {
    const line = lines.get(groupId) ?? {
      groupId,
      label,
      keyKind: resolved.keyKind,
      providerLabel: resolved.provider.label,
      used: 0,
      budget: resolved.policy.budget,
    }
    line.used += used
    lines.set(groupId, line)
  }
  for (const { plan, level } of selection) {
    const tiles = partTilesUpTo(
      bounds,
      plan,
      Math.min(level, highestLevelOf(plan)),
    )
    // the source's tiles count against its quota — in Switzerland a cover
    // spares it them
    add(plan.resolved, budgetGroupId(plan.resolved, plan.id), plan.label, tiles.under)
    // a cover with a budget of its own is a group of its own
    if (plan.cover && plan.cover.resolved.policy.budget !== null) {
      add(
        plan.cover.resolved,
        budgetGroupId(plan.cover.resolved, `${plan.id}:cover`),
        plan.cover.label,
        tiles.cover,
      )
    }
  }
  return [...lines.values()]
}

export const budgetsExceeded = (lines: BudgetLine[]) =>
  lines.some((line) => line.budget !== null && line.used > line.budget)

// the coordinates of a bounds' tiles at a level, in download order
export const orderedTiles = (bounds: OfflineBounds, level: number) => {
  const range = tileRange(bounds, level)
  const tiles = tilesOfRange(range, level)
  const center = {
    x: (range.minX + range.maxX) / 2,
    y: (range.minY + range.maxY) / 2,
  }
  return tiles.sort(
    (a, b) =>
      (a.x - center.x) ** 2 +
      (a.y - center.y) ** 2 -
      (b.x - center.x) ** 2 -
      (b.y - center.y) ** 2,
  )
}
