// The download engine: works through a region's persisted queue, at most six
// tiles in flight and four per host, each validated before it is stored. It
// pauses while offline, honours Retry-After, and removes every processed tile
// from the queue as it goes — so a reload resumes where it stopped. Tiles
// enter the store only through here (offline-maps-proposal.md, rule 2).

import { planRefresh, urlOfItem } from './plan.ts'
import { classifyFetchError, RequestScheduler } from './requestScheduler.ts'
import type { OfflineMapsStore } from './store/types.ts'
import type { OfflineMapRegion, QueueItem, StoredTile } from './types.ts'

export const MAX_TILE_BYTES = 5 * 1000 * 1000
export const FETCH_TIMEOUT_MS = 15_000
export const MAX_RETRY_AFTER_MS = 120_000
// after this many failed tiles in a row the run stops and the region is
// incomplete: the server is down or the connection is gone
export const MAX_CONSECUTIVE_FAILURES = 10
const WORKERS = 6
const PER_HOST = 4
const OFFLINE_POLL_MS = 2_000
// the region's counters reach the store and the UI every so many tiles
const FLUSH_EVERY = 10

export type DownloadMode = 'download' | 'refresh'

export type DownloadEnv = {
  store: OfflineMapsStore
  fetchImpl?: typeof fetch
  isOnline: () => boolean
  now?: () => number
}

export type DownloadCallbacks = {
  onProgress?: (region: OfflineMapRegion) => void
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })

// the bytes of a response that is a tile: an image of a sane size, else null
const readTile = async (
  response: Response,
): Promise<{
  data: ArrayBuffer
  contentType: string
  bytes: number
} | null> => {
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.toLowerCase().startsWith('image/')) return null
  const data = await response.arrayBuffer()
  if (data.byteLength <= 0 || data.byteLength > MAX_TILE_BYTES) return null
  return { data, contentType, bytes: data.byteLength }
}

const retryAfterMs = (response: Response) => {
  const seconds = Number(response.headers.get('retry-after'))
  return Number.isFinite(seconds) && seconds > 0 ?
      Math.min(seconds, MAX_RETRY_AFTER_MS / 1000) * 1000
    : 0
}

export class DownloadEngine {
  private scheduler: RequestScheduler
  private running = new Map<string, AbortController>()

  constructor(private env: DownloadEnv) {
    this.scheduler = new RequestScheduler(
      () => ({ total: WORKERS, perHost: PER_HOST }),
      env.fetchImpl,
    )
  }

  get runningIds() {
    return [...this.running.keys()]
  }

  isRunning(offline_map_id: string) {
    return this.running.has(offline_map_id)
  }

  // stops a run; its queue stays, so the download resumes later
  cancel(offline_map_id: string) {
    this.running
      .get(offline_map_id)
      ?.abort(new DOMException('Cancelled', 'AbortError'))
  }

  // downloads or refreshes a region from its queue. Resolves with the region
  // as stored when the queue is empty, or null when the run was cancelled or
  // too many tiles failed in a row — the queue then keeps what is left.
  async run(
    offline_map_id: string,
    mode: DownloadMode,
    callbacks: DownloadCallbacks = {},
  ): Promise<OfflineMapRegion | null> {
    const { store } = this.env
    const stored = await store.getRegion(offline_map_id)
    if (!stored || this.running.has(offline_map_id)) return stored ?? null
    if (mode === 'refresh') {
      await store.clearQueue(offline_map_id)
      await store.enqueue(await planRefresh(store, stored))
    }
    const queued = (await store.listQueue(offline_map_id)).length
    const now = this.env.now ?? Date.now
    const region: OfflineMapRegion = {
      ...stored,
      status: 'downloading',
      total: queued,
      done: 0,
      failed: 0,
    }
    const state = { done: 0, failed: 0, bytes: 0 }
    const controller = new AbortController()
    this.running.set(offline_map_id, controller)

    // shared by the workers
    let queue: QueueItem[] = []
    let cursor = 0
    let sinceFlush = 0
    let consecutiveFailures = 0
    let stopped = false

    const flush = async () => {
      const updated = {
        ...region,
        done: state.done,
        failed: state.failed,
        bytes: state.bytes,
      }
      await store.putRegion(updated)
      callbacks.onProgress?.(updated)
    }

    // the next tile of the queue. The store's queue is reloaded when the
    // in-memory batch is used up — tiles already taken are still in it while
    // their requests run, so they are skipped: each tile is fetched once.
    const taken = new Set<string>()
    const next = async (): Promise<QueueItem | null> => {
      for (;;) {
        if (cursor >= queue.length) {
          queue = (await store.listQueue(offline_map_id)).filter(
            (item) => !taken.has(item.tileKey),
          )
          cursor = 0
          if (!queue.length) return null
        }
        const item = queue[cursor++]
        if (taken.has(item.tileKey)) continue
        taken.add(item.tileKey)
        return item
      }
    }

    const fetchTile = (item: QueueItem, headers: Record<string, string>) =>
      this.scheduler.fetch(urlOfItem(item), {
        timeoutMs: FETCH_TIMEOUT_MS,
        signal: controller.signal,
        priority: 'low',
        headers,
      })

    // validates and stores the response; its bytes, or null
    const storeResponse = async (response: Response, item: QueueItem) => {
      if (!response.ok) return null
      const tile = await readTile(response)
      if (!tile) return null
      const storedTile: StoredTile = {
        tileKey: item.tileKey,
        data: tile.data,
        contentType: tile.contentType,
        bytes: tile.bytes,
        fetchedAt: now(),
        etag: response.headers.get('etag'),
        lastModified: response.headers.get('last-modified'),
        links: 0,
      }
      await store.putTile(storedTile, offline_map_id)
      return tile.bytes
    }

    const worker = async () => {
      const { signal } = controller
      while (!stopped) {
        const item = await next()
        if (!item) return
        // waits while offline; rejects when cancelled
        while (!this.env.isOnline()) await sleep(OFFLINE_POLL_MS, signal)

        // a tile another region stored is linked, not fetched
        const existing = await store.getTile(item.tileKey)
        if (existing && mode === 'download') {
          await store.putTile(existing, offline_map_id)
          state.done++
          state.bytes += existing.bytes
          await store.removeQueueItems(offline_map_id, [item.tileKey])
          continue
        }

        const headers: Record<string, string> = {}
        if (mode === 'refresh' && item.etag) {
          headers['if-none-match'] = item.etag
        }
        if (mode === 'refresh' && item.lastModified) {
          headers['if-modified-since'] = item.lastModified
        }

        let ok = false
        try {
          let response = await fetchTile(item, headers)
          if (response.status === 304) {
            // unchanged: the tile stays, its fetch time is renewed
            await store.updateTile(item.tileKey, { fetchedAt: now() })
            ok = true
          } else {
            // the provider asks for a pause: take it once, then try again
            if (response.status === 429 || response.status === 503) {
              const wait = retryAfterMs(response)
              if (wait) await sleep(wait, signal)
              response = await fetchTile(item, headers)
            }
            const bytes = await storeResponse(response, item)
            if (bytes !== null) {
              ok = true
              state.bytes += bytes
            }
          }
        } catch (error) {
          if (signal.aborted) throw error
          // offline, dns, cors, timeout: a failed tile, not a crash
          void classifyFetchError(error)
        }
        if (ok) {
          state.done++
          consecutiveFailures = 0
        } else {
          state.failed++
          consecutiveFailures++
        }
        await store.removeQueueItems(offline_map_id, [item.tileKey])
        if (++sinceFlush >= FLUSH_EVERY) {
          sinceFlush = 0
          await flush()
        }
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) stopped = true
      }
    }

    try {
      await Promise.all(
        Array.from({ length: WORKERS }, () =>
          worker().catch((error) => {
            if (!controller.signal.aborted) throw error
          }),
        ),
      )
      if (controller.signal.aborted) return null
      const complete = !stopped && state.failed === 0
      const final: OfflineMapRegion = {
        ...region,
        done: state.done,
        failed: state.failed,
        bytes: state.bytes,
        status: complete ? 'ready' : 'incomplete',
        ...(complete && mode === 'refresh' ? { last_refreshed_at: now() } : {}),
      }
      await store.putRegion(final)
      callbacks.onProgress?.(final)
      return final
    } finally {
      this.running.delete(offline_map_id)
    }
  }
}
