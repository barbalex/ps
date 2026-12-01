// The offline maps store in memory: what the unit tests run against (node
// has no IndexedDB). Same behaviour as idbStore.ts, including the link count.

import type { OfflineMapRegion, QueueItem, StoredTile } from '../types.ts'
import type { OfflineMapsStore } from './types.ts'

export class MemoryOfflineMapsStore implements OfflineMapsStore {
  regions = new Map<string, OfflineMapRegion>()
  tiles = new Map<string, StoredTile>()
  links = new Map<string, Set<string>>()
  queue = new Map<string, QueueItem[]>()

  async listRegions() {
    return [...this.regions.values()]
  }

  async getRegion(offline_map_id: string) {
    return this.regions.get(offline_map_id) ?? null
  }

  async putRegion(region: OfflineMapRegion) {
    this.regions.set(region.offline_map_id, structuredClone(region))
  }

  async deleteRegion(offline_map_id: string) {
    for (const tileKey of this.links.get(offline_map_id) ?? []) {
      const tile = this.tiles.get(tileKey)
      if (!tile) continue
      if (tile.links <= 1) this.tiles.delete(tileKey)
      else this.tiles.set(tileKey, { ...tile, links: tile.links - 1 })
    }
    this.links.delete(offline_map_id)
    this.queue.delete(offline_map_id)
    this.regions.delete(offline_map_id)
  }

  async getTile(tileKey: string) {
    return this.tiles.get(tileKey) ?? null
  }

  async putTile(tile: StoredTile, offline_map_id: string) {
    const linked = this.links.get(offline_map_id)
    const isNewLink = !linked?.has(tile.tileKey)
    if (isNewLink) {
      if (linked) linked.add(tile.tileKey)
      else this.links.set(offline_map_id, new Set([tile.tileKey]))
    }
    const stored = this.tiles.get(tile.tileKey)
    this.tiles.set(tile.tileKey, {
      ...tile,
      links: stored ? stored.links + (isNewLink ? 1 : 0) : 1,
    })
  }

  async updateTile(tileKey: string, patch: Partial<StoredTile>) {
    const stored = this.tiles.get(tileKey)
    if (stored) this.tiles.set(tileKey, { ...stored, ...patch })
  }

  async unlinkTiles(offline_map_id: string, tileKeys: string[]) {
    const linked = this.links.get(offline_map_id)
    for (const tileKey of tileKeys) {
      const tile = this.tiles.get(tileKey)
      if (!tile) continue
      linked?.delete(tileKey)
      if (tile.links <= 1) this.tiles.delete(tileKey)
      else this.tiles.set(tileKey, { ...tile, links: tile.links - 1 })
    }
  }

  async regionTileKeys(offline_map_id: string) {
    return [...(this.links.get(offline_map_id) ?? [])]
  }

  async listQueue(offline_map_id: string) {
    return [...(this.queue.get(offline_map_id) ?? [])].sort(
      (a, b) => a.order - b.order,
    )
  }

  async enqueue(items: QueueItem[]) {
    const queue = this.queue.get(items[0]?.offline_map_id ?? '')
    if (!queue) {
      if (items.length) this.queue.set(items[0].offline_map_id, [...items])
      return
    }
    queue.push(...items)
  }

  async removeQueueItems(offline_map_id: string, tileKeys: string[]) {
    const remove = new Set(tileKeys)
    this.queue.set(
      offline_map_id,
      (this.queue.get(offline_map_id) ?? []).filter(
        (item) => !remove.has(item.tileKey),
      ),
    )
  }

  async clearQueue(offline_map_id: string) {
    this.queue.delete(offline_map_id)
  }

  async clear() {
    this.regions.clear()
    this.tiles.clear()
    this.links.clear()
    this.queue.clear()
  }
}
