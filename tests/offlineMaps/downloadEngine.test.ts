import { describe, expect, it } from 'vitest'

import {
  DownloadEngine,
  MAX_CONSECUTIVE_FAILURES,
  type DownloadEnv,
} from '../../src/modules/offlineMaps/downloadEngine.ts'
import { tilesUpTo } from '../../src/modules/offlineMaps/estimate.ts'
import { planDownload } from '../../src/modules/offlineMaps/plan.ts'
import { MemoryOfflineMapsStore } from '../../src/modules/offlineMaps/store/memoryStore.ts'
import { sourceKeyOfTemplate } from '../../src/modules/offlineMaps/tileKeys.ts'
import type {
  OfflineMapLayer,
  OfflineMapRegion,
  QueueItem,
  StoredTile,
} from '../../src/modules/offlineMaps/types.ts'

const bounds = { swLat: 47.0, swLng: 7.4, neLat: 47.02, neLng: 7.44 }
const template = 'https://tiles.test/{z}/{x}/{y}.png'

const layer = (level = 2): OfflineMapLayer => ({
  sourceKey: sourceKeyOfTemplate(template),
  template,
  subdomains: null,
  label: 'Test',
  provider: 'Projekt',
  keyKind: 'own',
  level,
  maxDays: null,
  budget: null,
  imagery: false,
  configHash: 'hash',
})

const regionOf = (id: string, level = 2): OfflineMapRegion => ({
  offline_map_id: id,
  name: 'Test',
  project_id: 'project',
  bounds,
  status: 'downloading',
  created_at: 1,
  last_refreshed_at: null,
  layers: [layer(level)],
  total: 0,
  done: 0,
  failed: 0,
  bytes: 0,
})

const tileOf = (tileKey: string): StoredTile => ({
  tileKey,
  data: new ArrayBuffer(4),
  contentType: 'image/png',
  bytes: 4,
  fetchedAt: 1,
  etag: '"e1"',
  lastModified: null,
  links: 0,
})

const png = (headers: Record<string, string> = {}) =>
  new Response(new Uint8Array(4), {
    status: 200,
    headers: { 'content-type': 'image/png', etag: '"e1"', ...headers },
  })

// a download against an in-memory store, with a fetch double
const setup = (fetchImpl: typeof fetch) => {
  const store = new MemoryOfflineMapsStore()
  const online = { value: true }
  const clock = { value: 1_000 }
  const env: DownloadEnv = {
    store,
    fetchImpl,
    isOnline: () => online.value,
    now: () => clock.value,
  }
  return { store, online, clock, engine: new DownloadEngine(env) }
}

const queue = async (
  store: MemoryOfflineMapsStore,
  region: OfflineMapRegion,
) => {
  await store.putRegion(region)
  const items = planDownload(region)
  await store.enqueue(items)
  return items
}

describe('offline maps: the download queue', () => {
  it('plans every tile of a layer from zoom 0 to its level, lower levels first', () => {
    const items = planDownload(regionOf('r', 4))
    expect(items).toHaveLength(tilesUpTo(bounds, 4))
    const levels = items.map((item) => item.z)
    expect([...levels].sort((a, b) => a - b)).toEqual(levels)
    expect(new Set(items.map((item) => item.tileKey)).size).toBe(items.length)
    // two layers of one source plan each tile once
    const twice = regionOf('r', 2)
    twice.layers = [layer(2), layer(3)]
    expect(planDownload(twice)).toHaveLength(tilesUpTo(bounds, 3))
  })
})

describe('offline maps: the download engine', () => {
  it('downloads every planned tile, stores it and empties the queue', async () => {
    const urls: string[] = []
    const fetchImpl = (async (url: string | URL | Request) => {
      urls.push(String(url))
      return png()
    }) as typeof fetch
    const { store, engine } = setup(fetchImpl)
    const region = regionOf('r', 2)
    const items = await queue(store, region)
    const progress: OfflineMapRegion[] = []
    const result = await engine.run('r', 'download', {
      onProgress: (r) => progress.push(r),
    })
    expect(urls).toHaveLength(items.length)
    expect(urls.every((url) => url.startsWith('https://tiles.test/'))).toBe(
      true,
    )
    expect(result).toMatchObject({
      status: 'ready',
      done: items.length,
      failed: 0,
      bytes: 4 * items.length,
    })
    expect(await store.listQueue('r')).toEqual([])
    for (const item of items) {
      expect(await store.getTile(item.tileKey)).toMatchObject({
        bytes: 4,
        links: 1,
        etag: '"e1"',
      })
    }
    expect((await store.getRegion('r'))?.status).toBe('ready')
    expect(progress.length).toBeGreaterThan(0)
    expect(engine.isRunning('r')).toBe(false)
  })

  it('links a tile another offline map stored instead of fetching it', async () => {
    const urls: string[] = []
    const fetchImpl = (async (url: string | URL | Request) => {
      urls.push(String(url))
      return png()
    }) as typeof fetch
    const { store, engine } = setup(fetchImpl)
    const items = await queue(store, regionOf('r', 2))
    const shared = items[1]
    await store.putTile(tileOf(shared.tileKey), 'other')
    await engine.run('r', 'download')
    expect(urls).toHaveLength(items.length - 1)
    expect((await store.getTile(shared.tileKey))?.links).toBe(2)
    expect(await store.regionTileKeys('other')).toEqual([shared.tileKey])
  })

  it('counts a response that is no tile as failed', async () => {
    const fetchImpl = (async (url: string | URL | Request) =>
      String(url).endsWith('/0/0/0.png') ?
        new Response('<ServiceException/>', {
          headers: { 'content-type': 'text/xml' },
        })
      : png()) as typeof fetch
    const { store, engine } = setup(fetchImpl)
    const items = await queue(store, regionOf('r', 2))
    const result = await engine.run('r', 'download')
    expect(result).toMatchObject({
      status: 'incomplete',
      done: items.length - 1,
      failed: 1,
    })
    expect(
      await store.getTile(items.find((i) => i.z === 0)!.tileKey),
    ).toBeNull()
  })

  it('stops after too many failures in a row and keeps the rest queued', async () => {
    const fetchImpl = (async () =>
      new Response('nope', {
        status: 500,
        headers: { 'content-type': 'text/plain' },
      })) as typeof fetch
    const { store, engine } = setup(fetchImpl)
    // a 10 km square, so the queue outlasts the failure cutoff
    const wide: OfflineMapRegion = {
      ...regionOf('r', 11),
      bounds: { swLat: 46.955, swLng: 7.386, neLat: 47.045, neLng: 7.514 },
    }
    const items = await queue(store, wide)
    expect(items.length).toBeGreaterThan(MAX_CONSECUTIVE_FAILURES)
    const result = await engine.run('r', 'download')
    expect(result?.status).toBe('incomplete')
    expect(result?.failed).toBeGreaterThanOrEqual(MAX_CONSECUTIVE_FAILURES)
    const left = await store.listQueue('r')
    expect(left.length).toBeGreaterThan(0)
    expect(result?.done === 0).toBe(true)
  })

  it('waits while offline and resumes when the connection is back', async () => {
    let calls = 0
    const fetchImpl = (async () => {
      calls++
      return png()
    }) as typeof fetch
    const { store, online, engine } = setup(fetchImpl)
    await queue(store, regionOf('r', 2))
    online.value = false
    const run = engine.run('r', 'download')
    await new Promise((resolve) => setTimeout(resolve, 2_500))
    expect(calls).toBe(0)
    expect(engine.isRunning('r')).toBe(true)
    online.value = true
    expect((await run)?.status).toBe('ready')
  })

  it('keeps the queue when cancelled', async () => {
    const slow = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 200))
      return png()
    }) as typeof fetch
    const { store, engine } = setup(slow)
    const items = await queue(store, regionOf('r', 3))
    const run = engine.run('r', 'download')
    await new Promise((resolve) => setTimeout(resolve, 20))
    engine.cancel('r')
    expect(await run).toBeNull()
    expect(engine.isRunning('r')).toBe(false)
    const left = await store.listQueue('r')
    expect(left.length).toBeGreaterThan(0)
    // what is left is what was planned: the tiles done before the cancel are gone
    const planned = new Set(items.map((item) => item.tileKey))
    expect(left.every((item) => planned.has(item.tileKey))).toBe(true)
    expect(left.length).toBeLessThanOrEqual(items.length)
  })

  it('takes the pause a provider asks for, once', async () => {
    const seen: string[] = []
    const fetchImpl = (async (url: string | URL | Request) => {
      seen.push(String(url))
      return seen.length === 1 ?
          new Response('later', {
            status: 429,
            headers: { 'retry-after': '0' },
          })
        : png()
    }) as typeof fetch
    const { store, engine } = setup(fetchImpl)
    const items = await queue(store, regionOf('r', 2))
    expect((await engine.run('r', 'download'))?.status).toBe('ready')
    expect(seen).toHaveLength(items.length + 1)
  })

  it('renews an unchanged tile with a 304 on refresh', async () => {
    const init: RequestInit[] = []
    const fetchImpl = (async (
      _url: string | URL | Request,
      options?: RequestInit,
    ) => {
      init.push(options ?? {})
      return new Response(null, { status: 304 })
    }) as typeof fetch
    const { store, clock, engine } = setup(fetchImpl)
    // the tiles of an earlier download: linked, with their validators
    const items = await queue(store, regionOf('r', 2))
    for (const item of items) await store.putTile(tileOf(item.tileKey), 'r')
    clock.value = 5_000_000
    const result = await engine.run('r', 'refresh')
    expect(result).toMatchObject({
      status: 'ready',
      done: items.length,
      failed: 0,
      bytes: 0,
    })
    expect(result?.last_refreshed_at).toBe(5_000_000)
    expect(
      init.every(
        (options) =>
          (options.headers as Record<string, string>)['if-none-match'] ===
          '"e1"',
      ),
    ).toBe(true)
    expect((await store.getTile(items[0].tileKey))?.fetchedAt).toBe(5_000_000)
    expect(await store.listQueue('r')).toEqual([])
  })

  it('frees a tile with its last offline map only', async () => {
    const { store } = setup((async () => png()) as typeof fetch)
    const a = regionOf('a', 2)
    const b = regionOf('b', 2)
    await queue(store, a)
    await queue(store, b)
    const items: QueueItem[] = planDownload(a)
    for (const item of items) {
      await store.putTile(tileOf(item.tileKey), 'a')
      await store.putTile(tileOf(item.tileKey), 'b')
    }
    const key = items[0].tileKey
    await store.deleteRegion('a')
    expect(await store.getTile(key)).toMatchObject({ links: 1 })
    await store.deleteRegion('b')
    expect(await store.getTile(key)).toBeNull()
    expect(await store.listQueue('b')).toEqual([])
  })
})
