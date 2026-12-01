// The interface of the offline maps store. The browser gets an IndexedDB
// database (idbStore.ts); the unit tests an in-memory implementation of the
// same interface (memoryStore.ts).

import type { OfflineMapRegion, QueueItem, StoredTile } from '../types.ts'

export interface OfflineMapsStore {
  listRegions(): Promise<OfflineMapRegion[]>
  getRegion(offline_map_id: string): Promise<OfflineMapRegion | null>
  putRegion(region: OfflineMapRegion): Promise<void>
  // removes the region, its links and its queue; tiles no other region links
  // go with them
  deleteRegion(offline_map_id: string): Promise<void>

  getTile(tileKey: string): Promise<StoredTile | null>
  // stores a tile and links it to the region; a tile shared by two regions is
  // stored once
  putTile(tile: StoredTile, offline_map_id: string): Promise<void>
  // renews a tile in place (a refresh)
  updateTile(tileKey: string, patch: Partial<StoredTile>): Promise<void>
  // the keys of the tiles a region links
  regionTileKeys(offline_map_id: string): Promise<string[]>
  // gives tiles back (past their cache duration): the tile goes when it was
  // the last link
  unlinkTiles(offline_map_id: string, tileKeys: string[]): Promise<void>

  // the download queue, in order
  listQueue(offline_map_id: string): Promise<QueueItem[]>
  enqueue(items: QueueItem[]): Promise<void>
  removeQueueItems(offline_map_id: string, tileKeys: string[]): Promise<void>
  clearQueue(offline_map_id: string): Promise<void>

  // empties the store
  clear(): Promise<void>
}

// The browser database. Its name matches the sign-out wipe filter
// /ps|pglite|electric/i in clearLocalSyncedData.ts on purpose: sign-out and
// the emergency rebuild remove it with everything else. A unit test pins the
// name to the filter. A new version empties it — regions are downloadable
// again.
export const OFFLINE_MAPS_DB_NAME = 'ps-offline-maps'
export const OFFLINE_MAPS_DB_VERSION = 1
