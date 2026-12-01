// The offline maps store in IndexedDB: four object stores — regions, tiles,
// the links between them (a tile shared by two regions is stored once and
// goes when the last link goes), and the download queue that lets a reload
// resume.

import type { OfflineMapRegion, QueueItem, StoredTile } from '../types.ts'
import {
  OFFLINE_MAPS_DB_NAME,
  OFFLINE_MAPS_DB_VERSION,
  type OfflineMapsStore,
} from './types.ts'

const REGIONS = 'regions'
const TILES = 'tiles'
const REGION_TILES = 'region_tiles'
const QUEUE = 'queue'
const ALL_STORES = [REGIONS, TILES, REGION_TILES, QUEUE]

const request = <T>(r: IDBRequest): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result as T)
    r.onerror = () => reject(r.error)
  })

const settled = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    tx.onerror = () => reject(tx.error)
  })

// the rows of one region: the links are indexed by the region id alone, the
// queue by [offline_map_id, order]
const regionLinks = (offline_map_id: string) => IDBKeyRange.only(offline_map_id)

const regionQueue = (offline_map_id: string) =>
  IDBKeyRange.bound(
    [offline_map_id, 0],
    [offline_map_id, Number.MAX_SAFE_INTEGER],
  )

// a link row or a queue row: both are keyed [offline_map_id, tileKey]. An
// index yields its own keys, not the records' — so the rows are read, not
// their keys
type RegionRow = { offline_map_id: string; tileKey: string }

const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const opening = indexedDB.open(
      OFFLINE_MAPS_DB_NAME,
      OFFLINE_MAPS_DB_VERSION,
    )
    opening.onupgradeneeded = (event: IDBVersionChangeEvent) => {
      const db = opening.result
      // a store of an earlier version is not migrated but emptied
      if (event.oldVersion > 0 && db.objectStoreNames.contains(REGIONS)) {
        for (const name of [...db.objectStoreNames]) db.deleteObjectStore(name)
      }
      db.createObjectStore(REGIONS, { keyPath: 'offline_map_id' })
      db.createObjectStore(TILES, { keyPath: 'tileKey' })
      db.createObjectStore(REGION_TILES, {
        keyPath: ['offline_map_id', 'tileKey'],
      }).createIndex('by_region', 'offline_map_id')
      db.createObjectStore(QUEUE, {
        keyPath: ['offline_map_id', 'tileKey'],
      }).createIndex('by_region_order', ['offline_map_id', 'order'])
    }
    opening.onsuccess = () => resolve(opening.result)
    opening.onerror = () => reject(opening.error)
    opening.onblocked = () =>
      reject(new Error('the offline maps database is blocked by another tab'))
  })

export class IndexedDbOfflineMapsStore implements OfflineMapsStore {
  private db: Promise<IDBDatabase>

  constructor() {
    this.db = openDatabase()
  }

  private async run<T>(
    stores: string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => T | Promise<T>,
  ): Promise<T> {
    const transaction = (await this.db).transaction(stores, mode)
    const result = await work(transaction)
    if (mode === 'readwrite') await settled(transaction)
    return result
  }

  // gives a link back and deletes the tile when it was the last one
  private async unlink(
    tx: IDBTransaction,
    offline_map_id: string,
    tileKey: string,
  ) {
    const tiles = tx.objectStore(TILES)
    const tile = await request<StoredTile | undefined>(tiles.get(tileKey))
    if (!tile) return
    tx.objectStore(REGION_TILES).delete([offline_map_id, tileKey])
    if (tile.links <= 1) tiles.delete(tileKey)
    else tiles.put({ ...tile, links: tile.links - 1 })
  }

  listRegions() {
    return this.run([REGIONS], 'readonly', (tx) =>
      request<OfflineMapRegion[]>(tx.objectStore(REGIONS).getAll()),
    )
  }

  async getRegion(offline_map_id: string) {
    const region = await this.run([REGIONS], 'readonly', (tx) =>
      request<OfflineMapRegion | undefined>(
        tx.objectStore(REGIONS).get(offline_map_id),
      ),
    )
    return region ?? null
  }

  async putRegion(region: OfflineMapRegion) {
    await this.run([REGIONS], 'readwrite', (tx) => {
      tx.objectStore(REGIONS).put(region)
    })
  }

  async deleteRegion(offline_map_id: string) {
    await this.run(ALL_STORES, 'readwrite', async (tx) => {
      const links = await request<RegionRow[]>(
        tx
          .objectStore(REGION_TILES)
          .index('by_region')
          .getAll(regionLinks(offline_map_id)),
      )
      for (const { tileKey } of links) {
        await this.unlink(tx, offline_map_id, tileKey)
      }
      const queued = await request<RegionRow[]>(
        tx
          .objectStore(QUEUE)
          .index('by_region_order')
          .getAll(regionQueue(offline_map_id)),
      )
      const queue = tx.objectStore(QUEUE)
      for (const { tileKey } of queued) {
        queue.delete([offline_map_id, tileKey])
      }
      tx.objectStore(REGIONS).delete(offline_map_id)
    })
  }

  async getTile(tileKey: string) {
    const tile = await this.run([TILES], 'readonly', (tx) =>
      request<StoredTile | undefined>(tx.objectStore(TILES).get(tileKey)),
    )
    return tile ?? null
  }

  async putTile(tile: StoredTile, offline_map_id: string) {
    await this.run([TILES, REGION_TILES], 'readwrite', async (tx) => {
      const links = tx.objectStore(REGION_TILES)
      const tiles = tx.objectStore(TILES)
      const [linked, stored] = await Promise.all([
        request<Link | undefined>(links.get([offline_map_id, tile.tileKey])),
        request<StoredTile | undefined>(tiles.get(tile.tileKey)),
      ])
      if (!linked)
        links.add({ offline_map_id, tileKey: tile.tileKey } satisfies Link)
      tiles.put({
        ...tile,
        links: stored ? stored.links + (linked ? 0 : 1) : 1,
      })
    })
  }

  async updateTile(tileKey: string, patch: Partial<StoredTile>) {
    await this.run([TILES], 'readwrite', async (tx) => {
      const stored = await request<StoredTile | undefined>(
        tx.objectStore(TILES).get(tileKey),
      )
      if (stored) tx.objectStore(TILES).put({ ...stored, ...patch })
    })
  }

  async regionTileKeys(offline_map_id: string) {
    const links = await this.run([REGION_TILES], 'readonly', (tx) =>
      request<RegionRow[]>(
        tx
          .objectStore(REGION_TILES)
          .index('by_region')
          .getAll(regionLinks(offline_map_id)),
      ),
    )
    return links.map((link) => link.tileKey)
  }

  async unlinkTiles(offline_map_id: string, tileKeys: string[]) {
    if (!tileKeys.length) return
    await this.run(ALL_STORES, 'readwrite', async (tx) => {
      for (const tileKey of tileKeys) {
        await this.unlink(tx, offline_map_id, tileKey)
      }
    })
  }

  listQueue(offline_map_id: string) {
    return this.run([QUEUE], 'readonly', (tx) =>
      request<QueueItem[]>(
        tx
          .objectStore(QUEUE)
          .index('by_region_order')
          .getAll(regionQueue(offline_map_id)),
      ),
    )
  }

  async enqueue(items: QueueItem[]) {
    if (!items.length) return
    await this.run([QUEUE], 'readwrite', (tx) => {
      const queue = tx.objectStore(QUEUE)
      for (const item of items) queue.put(item)
    })
  }

  async removeQueueItems(offline_map_id: string, tileKeys: string[]) {
    await this.run([QUEUE], 'readwrite', (tx) => {
      const queue = tx.objectStore(QUEUE)
      for (const tileKey of tileKeys) {
        queue.delete([offline_map_id, tileKey])
      }
    })
  }

  async clearQueue(offline_map_id: string) {
    await this.run([QUEUE], 'readwrite', async (tx) => {
      const queue = tx.objectStore(QUEUE)
      const queued = await request<RegionRow[]>(
        queue.index('by_region_order').getAll(regionQueue(offline_map_id)),
      )
      for (const { tileKey } of queued) {
        queue.delete([offline_map_id, tileKey])
      }
    })
  }

  async clear() {
    await this.run(ALL_STORES, 'readwrite', (tx) => {
      for (const store of ALL_STORES) tx.objectStore(store).clear()
    })
  }
}

type Link = { offline_map_id: string; tileKey: string }

// the store of the browser app
let browserStore: IndexedDbOfflineMapsStore | null = null

export const getOfflineMapsStore = (): OfflineMapsStore => {
  browserStore ??= new IndexedDbOfflineMapsStore()
  return browserStore
}
