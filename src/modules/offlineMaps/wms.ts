// WMS layers in the offline maps (offline-maps-wms-wfs-proposal.md, D3–D6):
// what identifies the pictures a WMS layer shows, how the url of one of its
// tiles is built, and the sample of tiles the download view measures a layer
// with.

import {
  EPSG3857,
  EPSG4326,
  Map as LeafletMapClass,
  Point,
  WMSTileLayer,
} from 'leaflet'
import type { CRS, Coords, LeafletMap } from 'leaflet'

import { classifyFetchError, RequestScheduler } from './requestScheduler.ts'
import type { ScheduledFetchOptions } from './requestScheduler.ts'
import { hashString, normalizeTemplate } from './tileKeys.ts'
import { tileRange } from './tileMath.ts'
import type { TileCoords } from './tileMath.ts'
import { readImage } from './tileImage.ts'
import type { OfflineBounds } from './types.ts'

// A WMS renders each tile on request: a download takes two at a time from a
// service. Its tiles are measured (sampleWms) before they are assumed
export const DOWNLOAD_PARALLEL_WMS = 2
export const AVG_WMS_TILE_BYTES = 60_000
export const ASSUMED_WMS_LATENCY_MS = 600

// what selects the picture a WMS layer shows: the service and the GetMap
// parameters the app sets. The rest of the request — service, request, width,
// height, the CRS and the tile's bbox — is the same for every layer of a map
export type WmsConfig = {
  url: string
  layers: string
  styles: string
  version: string
  format: string
  transparent: boolean
}

// Leaflet's own (WMSTileLayer.defaultWmsParams): what a request asks for
// where the app sets nothing
const DEFAULTS = { styles: '', version: '1.1.1', format: 'image/jpeg' } as const

// the config of a layer from the fields the app has, with the gaps filled as
// Leaflet fills them — the map layer and a download ask for the same picture
export const wmsConfigOf = (fields: {
  url: string
  layers: string
  styles?: string | null
  version?: string | null
  format?: string | null
  transparent?: boolean | null
}): WmsConfig => ({
  url: fields.url,
  layers: fields.layers,
  styles: fields.styles ?? DEFAULTS.styles,
  version: fields.version || DEFAULTS.version,
  format: fields.format || DEFAULTS.format,
  transparent: fields.transparent === true,
})

// what selects the picture, and nothing about it that is secret: the same
// service asked under another key shows the same pictures
const selecting = (config: WmsConfig) =>
  JSON.stringify([
    normalizeTemplate(config.url),
    config.layers,
    config.styles,
    config.version,
    config.format,
    config.transparent,
  ])

// the hash of a WMS layer's configuration: another picture, another hash
export const wmsConfigHash = (config: WmsConfig) =>
  hashString(selecting(config))

// the source key of a WMS layer in the offline store. Two layers with the
// same request share their tiles; the same layer with another format or
// transparency is another source
export const wmsSourceKey = (config: WmsConfig) => `w${wmsConfigHash(config)}`

// WMSTileLayer.getTileUrl asks its map to unproject the tile's pixel bounds
// and for the world's pixel bounds — methods of Map that need nothing but the
// CRS. An object with Map's methods and the CRS stands in for a map, so that
// Leaflet builds the urls of a download exactly as it builds those the layer
// on the map requests.
const standInMap = (crs: typeof CRS): LeafletMap => {
  const map = Object.create(LeafletMapClass.prototype) as LeafletMap
  return Object.assign(map, { options: { crs } })
}

class DetachedWMSTileLayer extends WMSTileLayer {
  constructor(url: string, config: WmsConfig, crs: typeof CRS = EPSG3857) {
    super(url, {
      layers: config.layers,
      styles: config.styles,
      version: config.version,
      format: config.format,
      transparent: config.transparent,
    })
    // what onAdd(map) would set: the CRS to ask in, and a map to compute with
    this._crs = this.options.crs ?? crs
    this._updateCrsParam()
    // Both requests cover a tile of the displayed Web Mercator grid.
    this._map = standInMap(EPSG3857)
  }
}

const toCoords = ({ z, x, y }: TileCoords): Coords => {
  const coords = new Point(x, y) as Coords
  coords.z = z
  return coords
}

// the layers that build the urls, by config: constructing one is not free
const builders = new Map<string, DetachedWMSTileLayer>()
const geographicLayers = new Set<string>()
const layerKey = (config: WmsConfig) =>
  JSON.stringify([config.url, config.layers, config.version])

// the url of a tile of a WMS layer: the very one the layer on the map
// requests, built by Leaflet itself for a layer on no map
export const wmsTileUrl = (
  config: WmsConfig,
  coords: TileCoords,
  geographic = geographicLayers.has(layerKey(config)),
): string => {
  const key = JSON.stringify([config, geographic])
  let builder = builders.get(key)
  if (!builder) {
    builder = new DetachedWMSTileLayer(
      config.url,
      config,
      geographic ? EPSG4326 : EPSG3857,
    )
    builders.set(key, builder)
  }
  return builder.getTileUrl(toCoords(coords))
}

// Older synced capabilities don't record a CRS per layer. Ask in the map's
// CRS first; only a WMS projection refusal warrants a different request.
export const fetchWmsTile = async (
  config: WmsConfig,
  coords: TileCoords,
  scheduler: RequestScheduler,
  options: ScheduledFetchOptions,
  onUrl?: (url: string) => void,
): Promise<Response> => {
  const key = layerKey(config)
  const request = (geographic: boolean) => {
    const url = wmsTileUrl(config, coords, geographic)
    onUrl?.(url)
    return scheduler.fetch(url, options)
  }
  if (geographicLayers.has(key)) return request(true)
  const first = await request(false)
  if (!/xml|text\/plain|ogc\.se/i.test(first.headers.get('content-type') ?? ''))
    return first
  const report = await first.clone().text()
  if (
    !/\b(?:code|exceptionCode)\s*=\s*["']Invalid(?:CRS|SRS)["']/i.test(report)
  )
    return first
  const second = await request(true)
  if (
    second.status === 304 ||
    (second.ok &&
      (second.headers.get('content-type')?.startsWith('image/') ||
        (await readImage(second.clone()))?.kind === 'image'))
  )
    geographicLayers.add(key)
  return second
}

// the download view measures a WMS layer on this many tiles of the view,
// at the view's own zoom — tiles the service has just delivered
export const WMS_SAMPLE_TILES = 5
// where they lie in the view's tile range: the centre and four around it
const SAMPLE_POSITIONS = [
  [0.5, 0.5],
  [0.2, 0.2],
  [0.8, 0.2],
  [0.2, 0.8],
  [0.8, 0.8],
]
const SAMPLE_TIMEOUT_MS = 15_000

export const wmsSampleCoords = (
  bounds: OfflineBounds,
  zoom: number,
): TileCoords[] => {
  const level = Math.max(0, Math.round(zoom))
  const range = tileRange(bounds, level)
  const at = (min: number, max: number, share: number) =>
    Math.round(min + (max - min) * share)
  const tiles = new Map<string, TileCoords>()
  for (const [shareX, shareY] of SAMPLE_POSITIONS) {
    const x = at(range.minX, range.maxX, shareX)
    const y = at(range.minY, range.maxY, shareY)
    tiles.set(`${level}/${x}/${y}`, { z: level, x, y })
  }
  return [...tiles.values()]
}

export type WmsSample = {
  // the page may read the service (CORS); D5
  readable: boolean
  // the sample tiles that were pictures
  measured: number
  // their bytes together
  bytes: number
  // the time the sample took, in ms
  ms: number
}

// fetches the sample tiles two at a time, as a download would, and measures
// them: whether the page may read the service at all (D5), the bytes of a
// tile and the time one takes at the pace of a download (D4)
export const sampleWms = async (
  config: WmsConfig,
  coords: TileCoords[],
  fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args),
  timeoutMs = SAMPLE_TIMEOUT_MS,
): Promise<WmsSample> => {
  const scheduler = new RequestScheduler(
    () => ({ total: 4, perHost: DOWNLOAD_PARALLEL_WMS }),
    fetchImpl,
  )
  const started = Date.now()
  const answers = await Promise.all(
    coords.map(async (tile) => {
      try {
        const response = await fetchWmsTile(config, tile, scheduler, {
          timeoutMs,
        })
        if (!response.ok) return { readable: true, bytes: 0 }
        const image = await readImage(response)
        return {
          readable: true,
          bytes: image?.kind === 'image' ? image.bytes : 0,
        }
      } catch (error) {
        // a timeout proves nothing either way — the request went out. A
        // network error is the browser refusing to hand over the answer
        return {
          readable: classifyFetchError(error) !== 'network-error',
          bytes: 0,
        }
      }
    }),
  )
  return {
    readable: answers.some((answer) => answer.readable),
    measured: answers.filter((answer) => answer.bytes > 0).length,
    bytes: answers.reduce((sum, answer) => sum + answer.bytes, 0),
    ms: Date.now() - started,
  }
}
