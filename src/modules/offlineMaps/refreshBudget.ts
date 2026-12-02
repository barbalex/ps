import { tileRange, tilesOfArea } from './tileMath.ts'
import { nestedTileCounts } from './nestedTileCounts.ts'
import type { OfflineBounds, OfflineMapLayer } from './types.ts'

// A changed configuration can add a paid underlay to an old, free download.
// Count the proposed stored parts (including the ones kept unchanged) before
// unlinking any tiles. Records whose plan no longer exists still count.
export const exceededRefreshBudget = (
  bounds: OfflineBounds,
  layers: OfflineMapLayer[],
  pairedIds: ReadonlySet<string>,
) => {
  const groupOf = (layer: OfflineMapLayer) =>
    layer.keyKind === 'app' ?
      `app:${layer.provider}`
    : `own:${layer.provider}:${layer.layerId ?? layer.sourceKey}`
  const remaining = new Map<string, number>()
  const extra = nestedTileCounts()
  for (const layer of layers) {
    if (layer.kind === 'wfs' || layer.budget === null) continue
    const group = groupOf(layer)
    remaining.set(
      group,
      Math.min(remaining.get(group) ?? Infinity, layer.budget),
    )
  }
  for (const layer of layers) {
    if (layer.kind === 'wfs') continue
    const group = groupOf(layer)
    let left = remaining.get(group)
    if (left === undefined) continue
    const area = layer.kind === 'wms' ? undefined : layer.area
    // Paired CARTO underlays are identical or one contains the other. Do
    // not assume arbitrary legacy rectangles or project layers are nested.
    const shared =
      (
        layer.kind !== 'wms' &&
        layer.layerId !== undefined &&
        pairedIds.has(layer.layerId) &&
        (!area || 'swiss' in area)
      ) ?
        `${group}|${layer.sourceKey}|${area?.swiss ?? 'under'}`
      : null
    for (let z = 0; z <= layer.level; z++) {
      const count = tilesOfArea(tileRange(bounds, z), z, area)
      left -= shared ? extra(shared, z, count) : count
      if (left < 0) return layer
    }
    remaining.set(group, left)
  }
}
