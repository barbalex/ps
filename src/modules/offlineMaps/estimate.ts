// What a download will cost: tiles and size per level and in total, the
// budgets of a selection, the time it takes. Pure arithmetic over a bounds —
// the download view recounts while the map moves.

import { rangeSize, tileRange, tilesOfRange } from './tileMath.ts'
import { budgetGroupId } from './sourcePolicies.ts'
import type { ResolvedPolicy } from './sourcePolicies.ts'
import type { OfflineBounds } from './types.ts'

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

// a raster layer as the download view lists it
export type LayerPlan = {
  // a background's reserved id, or a tile layer's id
  id: string
  label: string
  // the url template with the key in use
  template: string
  subdomains?: string | null
  // the provider's last level
  maxNativeZoom: number | null
  // the layer's own "Max. Zoom" (its presentation's), where it stops drawing
  maxLayerZoom: number | null
  imagery: boolean
  resolved: ResolvedPolicy
  // the layer's configuration, to detect a change since the download
  configHash: string
}

// the deepest level a layer can be downloaded to: the map's, the provider's
// and the layer's own limit, and none of ours beyond the policy's. A tile
// layer's own limit is its presentation's "Max. Zoom" (19 by default), a
// background's its maxZoom where it has one — CARTO serves to 20.
export const highestLevelOf = (plan: LayerPlan) =>
  Math.min(
    MAP_MAX_LEVEL,
    plan.resolved.policy.maxZoom ?? MAP_MAX_LEVEL,
    plan.maxNativeZoom ?? MAP_MAX_LEVEL,
    plan.maxLayerZoom ?? MAP_MAX_LEVEL,
  )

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

export const estimateBytes = (tiles: number, avgTileBytes = AVG_TILE_BYTES) =>
  tiles * avgTileBytes

export const estimateSeconds = (tiles: number) =>
  (tiles / DOWNLOAD_PARALLEL_PER_HOST) * (ASSUMED_LATENCY_MS / 1000)

// the deepest level of a layer that stays within a budget for a bounds
export const deepestLevelWithinBudget = (
  bounds: OfflineBounds,
  plan: LayerPlan,
  budget: number | null,
) => {
  const highest = highestLevelOf(plan)
  if (budget === null) return highest
  let deepest = 0
  for (const { level, cumulative } of levelCounts(bounds, highest)) {
    if (cumulative > budget) break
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
      sum + tilesUpTo(bounds, Math.min(level, highestLevelOf(plan))),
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
  for (const { plan, level } of selection) {
    const groupId = budgetGroupId(plan.resolved, plan.id)
    const line = lines.get(groupId) ?? {
      groupId,
      label: plan.label,
      keyKind: plan.resolved.keyKind,
      providerLabel: plan.resolved.provider.label,
      used: 0,
      budget: plan.resolved.policy.budget,
    }
    line.used += tilesUpTo(bounds, Math.min(level, highestLevelOf(plan)))
    lines.set(groupId, line)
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
