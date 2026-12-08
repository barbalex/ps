// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { EPSG3857, Map as LeafletMap, Point, WMSTileLayer } from 'leaflet'

import {
  AVG_TILE_BYTES,
  budgetLines,
  costBytes,
  costSeconds,
  highestLevelOf,
  tileCostOf,
  type LayerPlan,
} from '../../src/modules/offlineMaps/estimate.ts'
import {
  DownloadEngine,
  type DownloadEnv,
} from '../../src/modules/offlineMaps/downloadEngine.ts'
import {
  changedLayersOf,
  planDownload,
  urlOfItem,
} from '../../src/modules/offlineMaps/plan.ts'
import { resolveServicePolicy } from '../../src/modules/offlineMaps/sourcePolicies.ts'
import { MemoryOfflineMapsStore } from '../../src/modules/offlineMaps/store/memoryStore.ts'
import {
  readImage,
  sniffImageType,
} from '../../src/modules/offlineMaps/tileImage.ts'
import type {
  OfflineMapLayer,
  OfflineMapRegion,
} from '../../src/modules/offlineMaps/types.ts'
import {
  AVG_WMS_TILE_BYTES,
  DOWNLOAD_PARALLEL_WMS,
  fetchWmsTile,
  sampleWms,
  wmsConfigHash,
  wmsConfigOf,
  wmsSampleCoords,
  wmsSourceKey,
  wmsTileUrl,
  type WmsConfig,
} from '../../src/modules/offlineMaps/wms.ts'
import { RequestScheduler } from '../../src/modules/offlineMaps/requestScheduler.ts'

/**
 * WMS layers in the offline maps (offline-maps-wms-wfs-proposal.md): what
 * identifies their pictures, that a download asks for the very tiles the map
 * layer requests, the polite download, the sample the view measures with.
 * happy-dom: the parity test mounts a real Leaflet map to compare against.
 */

const bounds = { swLat: 47.0, swLng: 7.4, neLat: 47.02, neLng: 7.44 }

const config: WmsConfig = wmsConfigOf({
  url: 'https://wms.test/map',
  layers: 'parzellen',
  version: '1.3.0',
  format: 'image/png',
  transparent: true,
})

const tile = (z: number, x: number, y: number) => ({ z, x, y })

const wmsLayer = (level = 2, wms = config): OfflineMapLayer => ({
  kind: 'wms',
  wms,
  sourceKey: wmsSourceKey(wms),
  layerId: 'wms-layer-1',
  label: 'Parzellen',
  provider: 'Kanton',
  keyKind: 'own',
  level,
  maxDays: null,
  budget: null,
  imagery: false,
  configHash: wmsConfigHash(wms),
})

const regionOf = (id: string, level = 2): OfflineMapRegion => ({
  offline_map_id: id,
  name: 'Test',
  project_id: 'project',
  bounds,
  status: 'downloading',
  created_at: 1,
  last_refreshed_at: null,
  layers: [wmsLayer(level)],
  total: 0,
  done: 0,
  failed: 0,
  bytes: 0,
})

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
])

const png = (headers: Record<string, string> = {}) =>
  new Response(PNG, {
    status: 200,
    headers: { 'content-type': 'image/png', ...headers },
  })

const EXCEPTION =
  '<?xml version="1.0"?><ServiceExceptionReport><ServiceException>Layer parzellen is not defined</ServiceException></ServiceExceptionReport>'

// a download against an in-memory store, with a fetch double
const setup = (fetchImpl: typeof fetch) => {
  const store = new MemoryOfflineMapsStore()
  const env: DownloadEnv = {
    store,
    fetchImpl,
    isOnline: () => true,
  }
  return { store, engine: new DownloadEngine(env) }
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

// a fetch that takes a moment, counting how many requests are in flight
const paced = (
  answer: (url: string) => Response | Promise<Response>,
  ms = 20,
) => {
  const stats = { inFlight: 0, max: 0 }
  const fetchImpl = (async (url: string | URL | Request) => {
    stats.inFlight++
    stats.max = Math.max(stats.max, stats.inFlight)
    await new Promise((resolve) => setTimeout(resolve, ms))
    stats.inFlight--
    return answer(String(url))
  }) as typeof fetch
  return { fetchImpl, stats }
}

describe('offline maps: the WMS source key', () => {
  it('is the same for the same request, whatever the tile', () => {
    expect(wmsSourceKey(config)).toBe(wmsSourceKey({ ...config }))
    expect(wmsSourceKey(config)).toMatch(/^w[0-9a-f]{16}$/)
    // the configuration hash is the key's substance: any other picture,
    // another hash
    expect(wmsConfigHash(config)).toBe(wmsSourceKey(config).slice(1))
  })

  it('is another for another layers, style, format, version, transparency or service', () => {
    const key = wmsSourceKey(config)
    expect(wmsSourceKey({ ...config, layers: 'gebaeude' })).not.toBe(key)
    expect(wmsSourceKey({ ...config, styles: 'plain' })).not.toBe(key)
    expect(wmsSourceKey({ ...config, format: 'image/jpeg' })).not.toBe(key)
    expect(wmsSourceKey({ ...config, version: '1.1.1' })).not.toBe(key)
    expect(wmsSourceKey({ ...config, transparent: false })).not.toBe(key)
    expect(wmsSourceKey({ ...config, url: 'https://other.test/map' })).not.toBe(
      key,
    )
  })

  it('fills the gaps as Leaflet does: no version is 1.1.1, no format jpeg', () => {
    const bare = wmsConfigOf({ url: 'https://wms.test/map', layers: 'a' })
    expect(bare).toEqual({
      url: 'https://wms.test/map',
      layers: 'a',
      styles: '',
      version: '1.1.1',
      format: 'image/jpeg',
      transparent: false,
    })
    expect(wmsSourceKey(bare)).toBe(
      wmsSourceKey(
        wmsConfigOf({
          url: 'https://wms.test/map',
          layers: 'a',
          version: '1.1.1',
          format: 'image/jpeg',
          styles: '',
          transparent: false,
        }),
      ),
    )
  })

  it('does not change with a key in the service url', () => {
    const keyed = wmsConfigOf({
      ...config,
      url: 'https://wms.test/map?KEY=one',
    })
    expect(wmsSourceKey(keyed)).toBe(
      wmsSourceKey(
        wmsConfigOf({ ...config, url: 'https://wms.test/map?key=two' }),
      ),
    )
  })
})

describe('offline maps: the url of a WMS tile', () => {
  it.each(['1.1.1', '1.3.0'])(
    'negotiates geographic tiles on the Mercator grid only for the refused layer (%s)',
    async (version) => {
      const config = wmsConfigOf({
        url: 'https://test.invalid/negotiation',
        layers: 'biotopes',
        version,
      })
      const urls: URL[] = []
      const scheduler = new RequestScheduler(
        () => ({ total: 1, perHost: 1 }),
        async (input) => {
          const url = new URL(String(input))
          urls.push(url)
          return urls.length === 1 ?
              new Response('<ServiceException code="InvalidSRS"/>', {
                headers: { 'Content-Type': 'text/xml' },
              })
            : png()
        },
      )
      const coords = tile(2, 2, 1)
      for (const layer of [config, config, { ...config, layers: 'other' }]) {
        await fetchWmsTile(layer, coords, scheduler, { timeoutMs: 2000 })
      }
      const modern = version === '1.3.0'
      expect(
        urls.map((url) => url.searchParams.get(modern ? 'crs' : 'srs')),
      ).toEqual(['EPSG:3857', 'EPSG:4326', 'EPSG:4326', 'EPSG:3857'])
      const bbox = urls[1].searchParams.get('bbox')!.split(',').map(Number)
      const expected = modern ? [0, 0, 66.51326, 90] : [0, 0, 90, 66.51326]
      bbox.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 4))
    },
  )
  const samples = [tile(11, 1073, 760), tile(14, 8589, 6081), tile(0, 0, 0)]

  // the layer as the app mounts it: the params as top-level options, with
  // the tile options a presentation brings
  const mounted = (url: string, options: Record<string, unknown>) => {
    const map = new LeafletMap(document.createElement('div'), {
      crs: EPSG3857,
      center: [47.2, 8.5],
      zoom: 12,
    })
    if (typeof options.pane === 'string') map.createPane(options.pane)
    const layer = new WMSTileLayer(url, options).addTo(map)
    return {
      urlOf: (coords: { z: number; x: number; y: number }) => {
        const point = new Point(coords.x, coords.y) as Point & { z: number }
        point.z = coords.z
        return layer.getTileUrl(point)
      },
    }
  }

  // the WMS params the app sets, as the app's wrapper passes them: top-level
  const params = ({
    layers,
    styles,
    version,
    format,
    transparent,
  }: WmsConfig) => ({
    layers,
    styles,
    version,
    format,
    transparent,
  })

  it('is the url the layer on the map requests — Leaflet builds both', () => {
    const map = mounted(config.url, {
      ...params(config),
      minZoom: 0,
      maxZoom: 19,
      className: 'grayscale',
      opacity: 0.8,
      pane: 'wms-pane',
    })
    for (const coords of samples) {
      expect(wmsTileUrl(config, coords)).toBe(map.urlOf(coords))
    }
  })

  it('follows the version: 1.1.1 asks with srs, 1.3.0 with crs', () => {
    const old = wmsConfigOf({
      url: config.url,
      layers: 'a,b',
      version: '1.1.1',
      format: 'image/jpeg',
    })
    const map = mounted(old.url, params(old))
    for (const coords of samples) {
      expect(wmsTileUrl(old, coords)).toBe(map.urlOf(coords))
    }
    expect(wmsTileUrl(old, samples[0])).toContain('srs=EPSG%3A3857')
    expect(wmsTileUrl(config, samples[0])).toContain('crs=EPSG%3A3857')
  })

  it("is pinned: the request Leaflet makes today, so a change in Leaflet's is seen", () => {
    expect(wmsTileUrl(config, tile(11, 1073, 760))).toBe(
      'https://wms.test/map?service=WMS&request=GetMap&layers=parzellen&styles=&format=image%2Fpng&transparent=true&version=1.3.0&width=256&height=256&crs=EPSG%3A3857&bbox=958826.0828092512%2C5146352.240384347%2C978393.9620502562%2C5165920.119625352',
    )
  })

  it('keeps the parameters of the queue item: a planned tile has its url', () => {
    const [item] = planDownload(regionOf('r', 2))
    expect(item).toMatchObject({ kind: 'wms', wms: config })
    const url = new URL(urlOfItem(item))
    expect(url.origin + url.pathname).toBe('https://wms.test/map')
    expect(url.searchParams.get('layers')).toBe('parzellen')
    expect(url.searchParams.get('bbox')).not.toBeNull()
  })
})

describe('offline maps: a WMS download', () => {
  it('downloads the planned tiles as any other, and keys them by the config', async () => {
    const urls: string[] = []
    const { fetchImpl } = paced((url) => {
      urls.push(url)
      return png()
    }, 1)
    const { store, engine } = setup(fetchImpl)
    const items = await queue(store, regionOf('r', 2))
    const result = await engine.run('r', 'download')
    expect(urls).toHaveLength(items.length)
    expect(result).toMatchObject({ status: 'ready', done: items.length })
    for (const item of items) {
      const stored = await store.getTile(item.tileKey)
      expect(stored?.tileKey).toBe(
        wmsSourceKey(config) + `|${item.z}/${item.x}/${item.y}`,
      )
      expect(stored?.contentType).toBe('image/png')
    }
  })

  it('asks a service for at most two tiles at a time', async () => {
    const { fetchImpl, stats } = paced(() => png())
    const { store, engine } = setup(fetchImpl)
    await queue(store, regionOf('r', 6))
    await engine.run('r', 'download')
    expect(stats.max).toBeLessThanOrEqual(DOWNLOAD_PARALLEL_WMS)
    expect(stats.max).toBe(DOWNLOAD_PARALLEL_WMS)
  })

  it('counts an exception report with status 200 as a failed tile', async () => {
    const fetchImpl = (async (url: string | URL | Request) =>
      new URL(String(url)).searchParams.get('bbox')?.startsWith('-') ?
        new Response(EXCEPTION, { headers: { 'content-type': 'text/xml' } })
      : png()) as typeof fetch
    const { store, engine } = setup(fetchImpl)
    const items = await queue(store, regionOf('r', 2))
    const result = await engine.run('r', 'download')
    expect(result).toMatchObject({ status: 'incomplete', failed: 1 })
    expect(await store.getTile(items[0].tileKey)).toBeNull()
  })

  it('stores a picture a service labels application/octet-stream', async () => {
    const { store, engine } = setup(
      (async () =>
        new Response(PNG, {
          headers: { 'content-type': 'application/octet-stream' },
        })) as typeof fetch,
    )
    const items = await queue(store, regionOf('r', 2))
    const result = await engine.run('r', 'download')
    expect(result).toMatchObject({ status: 'ready', done: items.length })
    expect((await store.getTile(items[0].tileKey))?.contentType).toBe(
      'image/png',
    )
  })
})

describe('offline maps: reading what a server answered', () => {
  it('knows a picture by its type, or by its bytes', () => {
    expect(sniffImageType(PNG)).toBe('image/png')
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(
      'image/jpeg',
    )
    const webp = new Uint8Array(16)
    webp.set([0x52, 0x49, 0x46, 0x46], 0)
    webp.set([0x57, 0x45, 0x42, 0x50], 8)
    expect(sniffImageType(webp)).toBe('image/webp')
    expect(sniffImageType(new TextEncoder().encode('<?xml'))).toBeNull()
  })

  it('reads an image, and the text of what is none', async () => {
    const image = await readImage(png())
    expect(image).toMatchObject({
      kind: 'image',
      contentType: 'image/png',
      bytes: PNG.byteLength,
    })
    const other = await readImage(new Response(EXCEPTION))
    expect(other).toMatchObject({ kind: 'other', text: EXCEPTION })
    expect(await readImage(new Response())).toBeNull()
  })
})

describe('offline maps: the sample of a WMS layer', () => {
  it('lies spread over the view, at the view zoom, five at most', () => {
    const coords = wmsSampleCoords(bounds, 14)
    expect(coords).toHaveLength(5)
    expect(coords.every(({ z }) => z === 14)).toBe(true)
    expect(new Set(coords.map(({ x, y }) => `${x}/${y}`)).size).toBe(5)
    // a view too small for five tiles: the same tiles, not more
    const centre = {
      swLat: 47.0001,
      swLng: 7.4001,
      neLat: 47.0002,
      neLng: 7.4002,
    }
    const few = wmsSampleCoords(centre, 14)
    expect(few.length).toBeLessThan(5)
    expect(new Set(few.map(({ x, y }) => `${x}/${y}`)).size).toBe(few.length)
  })

  it('measures bytes and time, two at a time, and finds the service readable', async () => {
    const { fetchImpl, stats } = paced(() => png(), 5)
    const sample = await sampleWms(
      config,
      wmsSampleCoords(bounds, 14),
      fetchImpl,
    )
    expect(sample).toEqual({
      readable: true,
      measured: 5,
      bytes: 5 * PNG.byteLength,
      ms: expect.any(Number),
    })
    expect(stats.max).toBeLessThanOrEqual(DOWNLOAD_PARALLEL_WMS)
  })

  it('finds a service the browser refuses to read unreadable', async () => {
    const refused = (async () => {
      throw new TypeError('Failed to fetch')
    }) as typeof fetch
    const sample = await sampleWms(config, wmsSampleCoords(bounds, 14), refused)
    expect(sample).toMatchObject({ readable: false, measured: 0 })
  })

  it('counts an exception report as no picture, the service as readable', async () => {
    const sample = await sampleWms(
      config,
      wmsSampleCoords(bounds, 14),
      (async () =>
        new Response(EXCEPTION, {
          headers: { 'content-type': 'text/xml' },
        })) as typeof fetch,
    )
    expect(sample).toMatchObject({ readable: true, measured: 0, bytes: 0 })
  })
})

describe('offline maps: what a WMS layer costs, and its policy', () => {
  const wmsPlan = (overrides: Partial<LayerPlan> = {}): LayerPlan => ({
    kind: 'wms',
    id: 'wms-layer-1',
    label: 'Parzellen',
    wms: config,
    maxNativeZoom: null,
    maxLayerZoom: 19,
    imagery: false,
    resolved: resolveServicePolicy(config.url, {
      offline_allowed: true,
      offline_max_days: null,
      offline_max_zoom: 16,
      offline_max_tiles: 5000,
    }),
    configHash: wmsConfigHash(config),
    ...overrides,
  })

  it('is assumed until measured, then taken from the sample', () => {
    const plan = wmsPlan()
    expect(tileCostOf(plan)).toMatchObject({
      avgBytes: AVG_WMS_TILE_BYTES,
      parallel: DOWNLOAD_PARALLEL_WMS,
    })
    const measured = tileCostOf(plan, {
      readable: true,
      measured: 4,
      bytes: 4000,
      ms: 400,
    })
    // four tiles, two at a time, took 400 ms: 200 ms each
    expect(measured).toEqual({ avgBytes: 1000, parallel: 2, latencyMs: 200 })
    expect(costBytes(measured, 10)).toBe(10_000)
    expect(costSeconds(measured, 10)).toBe(1)
    // a tile layer stays at the assumed cost
    const tiles: LayerPlan = {
      kind: 'tiles',
      id: 'tiles',
      label: 'Tiles',
      template: 'https://tiles.test/{z}/{x}/{y}.png',
      maxNativeZoom: null,
      maxLayerZoom: null,
      imagery: false,
      resolved: resolveServicePolicy('https://tiles.test'),
      configHash: 'h',
    }
    expect(tileCostOf(tiles).avgBytes).toBe(AVG_TILE_BYTES)
  })

  it("takes the policy from the service's fields, and ends at its level", () => {
    const plan = wmsPlan()
    // named by its host
    expect(plan.resolved.provider.label).toBe('wms.test')
    expect(plan.resolved.keyKind).toBe('own')
    expect(plan.resolved.policy).toEqual({
      allowed: true,
      maxDays: null,
      maxZoom: 16,
      budget: 5000,
    })
    expect(highestLevelOf(plan)).toBe(16)
    const lines = budgetLines(bounds, [{ plan, level: 16 }])
    expect(lines[0]).toMatchObject({ budget: 5000, providerLabel: 'wms.test' })
    // a service that says nothing is not offered
    expect(
      resolveServicePolicy('https://wms.test/map', {
        offline_allowed: null,
        offline_max_days: null,
        offline_max_zoom: null,
        offline_max_tiles: null,
      }).policy.allowed,
    ).toBe(false)
    // a relative url has no host: the project itself
    expect(resolveServicePolicy('/wms').provider.label).toBe('Projekt')
  })
})

describe('offline maps: a layer that changed since the download', () => {
  const planOf = (wms: WmsConfig) => ({
    id: 'wms-layer-1',
    configHash: wmsConfigHash(wms),
  })

  it('is found by its id and the hash of its configuration of today', () => {
    const region = regionOf('r')
    expect(changedLayersOf(region, [planOf(config)])).toEqual([])
    expect(
      changedLayersOf(region, [planOf({ ...config, transparent: false })]),
    ).toHaveLength(1)
  })

  it('is not a layer without an id, nor one that is gone', () => {
    const region = regionOf('r')
    const { layerId: _dropped, ...old } = region.layers[0]
    region.layers = [old]
    expect(
      changedLayersOf(region, [planOf({ ...config, format: 'image/jpeg' })]),
    ).toEqual([])
    expect(changedLayersOf(regionOf('r'), [])).toEqual([])
  })
})
