// WFS layers in the offline maps (offline-maps-wms-wfs-proposal.md, D7–D11):
// what identifies a WFS layer's request, the parameters of a GetFeature per
// version, the count of a hits answer, and how an area is fetched in boxes.
// Pure; the job that runs it is wfsDownload.ts.
//
// What the spike against two real services found (2026-12-02, both UMN
// MapServer — the federal wild quiet zones and Zürich's): resultType=hits is
// answered in 1.1.0 (numberOfFeatures) and in 2.0.0 (numberMatched); count
// and startIndex page; a GeoJSON feature has no id; the answer comes in the
// service's CRS, easting first; a bare x,y bbox in that CRS filters, one in
// EPSG:4326 is silently ignored; a polygon weighs kilobytes (13.6 KB on
// average), a point a few hundred bytes; no cap below what was asked for.

import proj4 from 'proj4'

import { wfsRequestVersion } from '../wfsRequestVersion.ts'
import { hashString } from './tileKeys.ts'
import type { OfflineBounds } from './types.ts'

// what selects the features a WFS layer shows, and how they are asked for
export type WfsConfig = {
  url: string
  typeName: string
  version: string
  outputFormat: string
  // the service's default CRS as stored: "urn:ogc:def:crs:EPSG::2056" or
  // "EPSG:2056". Null: the service names none — EPSG:4326 is assumed
  crs: string | null
}

// the config from the fields the app has, filled as the WFS layer fills them
export const wfsConfigOf = (fields: {
  url: string
  typeName: string
  version?: string | null
  infoFormat?: string | null
  defaultCrs?: string | null
}): WfsConfig => ({
  url: fields.url,
  typeName: fields.typeName,
  version: wfsRequestVersion(fields.version),
  outputFormat:
    fields.infoFormat?.toLowerCase().includes('json') ?
      fields.infoFormat
    : 'application/json',
  crs: fields.defaultCrs ?? null,
})

// the code of a CRS as the app writes it: "EPSG:2056", in the urn form and
// the plain one alike. Null where there is none
export const wfsCrsCode = (crs: string | null | undefined): string | null => {
  if (!crs) return null
  const parts = crs.split(':')
  // in the urn form the authority sits two before the code: …crs:EPSG::2056
  const authority = parts.at(-3) ?? parts[0]
  const code = parts.at(-1)
  return authority && code ? `${authority}:${code}` : null
}

// the code of a config's CRS; EPSG:4326 where the service names none
export const wfsCrsOf = (config: WfsConfig) =>
  wfsCrsCode(config.crs) ?? 'EPSG:4326'

export const wfsConfigHash = (config: WfsConfig) =>
  hashString(
    JSON.stringify([
      config.url,
      config.typeName,
      config.version,
      config.outputFormat,
      config.crs,
    ]),
  )

// a box in the service's CRS: the area a request asks for
export type WfsBox = {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

// the box of an area's bounds in the service's CRS — the CRS's proj4
// definition from the crs table; none means EPSG:4326, the bounds as they
// are. Easting first, no CRS named: the services read it in their own CRS,
// and ignore a box in another (the spike)
export const wfsBoxOf = (
  bounds: OfflineBounds,
  proj4OfCrs: string | null | undefined,
): WfsBox => {
  const project = ([lng, lat]: [number, number]): [number, number] =>
    proj4OfCrs ? proj4('EPSG:4326', proj4OfCrs, [lng, lat]) : [lng, lat]
  const [swX, swY] = project([bounds.swLng, bounds.swLat])
  const [neX, neY] = project([bounds.neLng, bounds.neLat])
  return {
    minX: Math.min(swX, neX),
    minY: Math.min(swY, neY),
    maxX: Math.max(swX, neX),
    maxY: Math.max(swY, neY),
  }
}

export const wfsBoxToString = (box: WfsBox) =>
  `${box.minX},${box.minY},${box.maxX},${box.maxY}`

// four quarters, meeting in the box's centre
export const splitWfsBox = (box: WfsBox): WfsBox[] => {
  const midX = (box.minX + box.maxX) / 2
  const midY = (box.minY + box.maxY) / 2
  return [
    { minX: box.minX, minY: box.minY, maxX: midX, maxY: midY },
    { minX: midX, minY: box.minY, maxX: box.maxX, maxY: midY },
    { minX: box.minX, minY: midY, maxX: midX, maxY: box.maxY },
    { minX: midX, minY: midY, maxX: box.maxX, maxY: box.maxY },
  ]
}

const isWfs2 = (version: string) => version.startsWith('2')

// the parameters of a GetFeature, the way the app sends it. `hits`: only the
// count. `count`: how many features at most, from `startIndex` on
export const wfsGetFeatureParams = (
  config: WfsConfig,
  {
    box,
    hits,
    count,
    startIndex,
  }: {
    box?: WfsBox
    hits?: boolean
    count?: number
    startIndex?: number
  } = {},
): Record<string, string> => ({
  service: 'WFS',
  version: config.version,
  request: 'GetFeature',
  [isWfs2(config.version) ? 'typeNames' : 'typeName']: config.typeName,
  srsName: wfsCrsOf(config),
  outputFormat: config.outputFormat,
  ...(box ? { bbox: wfsBoxToString(box) } : {}),
  ...(hits ? { resultType: 'hits' } : {}),
  ...(!hits && count !== undefined ?
    { [isWfs2(config.version) ? 'count' : 'maxFeatures']: String(count) }
  : {}),
  ...(!hits && startIndex ? { startIndex: String(startIndex) } : {}),
})

// the count of a hits answer: numberMatched (2.0) or numberOfFeatures (1.1),
// as an attribute or an element. Null where the service reports it unknown,
// or answered something else
export const parseWfsHits = (answer: unknown): number | null => {
  if (typeof answer !== 'string') return null
  const raw =
    /numberMatched(?:="([^"]*)"|>([^<]*)<)/.exec(answer) ??
    /numberOfFeatures(?:="([^"]*)"|>([^<]*)<)/.exec(answer)
  const text = raw?.[1] ?? raw?.[2]
  if (!text || text.trim().toLowerCase() === 'unknown') return null
  const count = Number(text)
  return Number.isFinite(count) ? count : null
}

// the features of a GetFeature answer in GeoJSON; an empty list where the
// answer is none — a service that answers xml, or an error
export const wfsFeaturesOf = (answer: unknown): GeoJSON.Feature[] => {
  const features = (answer as { features?: unknown } | null)?.features
  return Array.isArray(features) ?
      (features as GeoJSON.Feature[]).filter((feature) => feature?.geometry)
    : []
}

// the id of a feature as stored: the service's own, or — MapServer sends
// none (the spike) — a hash of its geometry and properties, which stays the
// same as long as the feature does
export const wfsFeatureId = (feature: GeoJSON.Feature): string =>
  feature.id != null ?
    `s${String(feature.id)}`
  : `h${hashString(JSON.stringify([feature.geometry, feature.properties]))}`

// roughly what a feature weighs stored
export const wfsFeatureBytes = (feature: GeoJSON.Feature) =>
  JSON.stringify(feature).length

// the features one WFS layer may hold in one area
export const WFS_MAX_FEATURES = 50_000
// a request carries at most this many features, and at most these bytes: a
// box holding more is split in four
export const WFS_REQUEST_FEATURES = 2_000
export const WFS_REQUEST_BYTES = 16 * 1000 * 1000
// however heavy the features are, a box is split only below this many —
// beyond, the bytes decide alone
export const WFS_MIN_FEATURES_PER_REQUEST = 20
// how deep boxes are split. A service that returns the most for every box
// however small is cut off there and reported as truncated
export const WFS_SPLIT_DEPTH = 6

// how many features a request carries for a layer whose features weigh
// `bytesPerFeature` on average
export const wfsFeaturesPerRequest = (bytesPerFeature: number) =>
  Math.max(
    WFS_MIN_FEATURES_PER_REQUEST,
    Math.min(
      WFS_REQUEST_FEATURES,
      Math.floor(WFS_REQUEST_BYTES / Math.max(1, bytesPerFeature)),
    ),
  )

export const wfsBoxArea = (box: WfsBox) =>
  (box.maxX - box.minX) * (box.maxY - box.minY)

// the boxes an area is fetched in: one that holds fewer features than
// `limit` as it is, one that holds at least that many in its four quarters —
// until `maxDepth`. A box whose count is unknown is fetched as it is; the
// job then splits it where the answer brought the most it asked for
export const planWfsBoxes = async (
  root: WfsBox,
  countOf: (box: WfsBox) => Promise<number | null>,
  limit: number,
  maxDepth = WFS_SPLIT_DEPTH,
): Promise<WfsBox[]> => {
  const boxes: WfsBox[] = []
  const walk = async (box: WfsBox, depth: number) => {
    const count = await countOf(box)
    if (count === null || count < limit || depth >= maxDepth) {
      boxes.push(box)
      return
    }
    for (const quarter of splitWfsBox(box)) await walk(quarter, depth + 1)
  }
  await walk(root, 0)
  return boxes
}

// whether a version has resultType=hits: 1.1.0 and 2.0.0 do, 1.0.0 does not
export const wfsCountsFeatures = (version: string) => !version.startsWith('1.0')

// the url of a request: the service's with the parameters, as httpGet
// builds it
export const wfsUrl = (config: WfsConfig, params: Record<string, string>) =>
  `${config.url}${config.url.includes('?') ? '&' : '?'}${new URLSearchParams(params)}`

// how many features weigh a layer before anything was measured
export const AVG_WFS_FEATURE_BYTES = 600
// the sample a layer is measured with
export const WFS_SAMPLE_FEATURES = 20
const MEASURE_TIMEOUT_MS = 15_000

export type WfsMeasure = {
  // the features the area holds; null where the service does not count
  count: number | null
  // what one weighs, and how long one takes — measured on a sample. Null
  // where the area holds none
  bytesPerFeature: number | null
  msPerFeature: number | null
}

// what a request answered: json where it is, the text otherwise
export const wfsAnswer = async (response: Response): Promise<unknown> => {
  const text = await response.text()
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

// what the features of a measured area weigh and take: a download asks one
// request after the other
export const wfsCostOf = (measure: WfsMeasure) => {
  const count = measure.count ?? 0
  return {
    bytes: (measure.bytesPerFeature ?? AVG_WFS_FEATURE_BYTES) * count,
    seconds: ((measure.msPerFeature ?? 0) * count) / 1000,
  }
}

// counts the features of a box and measures what they weigh and take — for
// the download view's numbers. A request that fails throws
export const measureWfsArea = async (
  config: WfsConfig,
  box: WfsBox,
  fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args),
  timeoutMs = MEASURE_TIMEOUT_MS,
): Promise<WfsMeasure> => {
  const get = async (params: Record<string, string>) => {
    const response = await fetchImpl(wfsUrl(config, params), {
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) {
      throw new Error(`the service answered ${response.status}`)
    }
    return wfsAnswer(response)
  }
  const started = Date.now()
  const count =
    wfsCountsFeatures(config.version) ?
      parseWfsHits(await get(wfsGetFeatureParams(config, { box, hits: true })))
    : null
  if (count === 0) {
    return { count, bytesPerFeature: null, msPerFeature: null }
  }
  const features = wfsFeaturesOf(
    await get(wfsGetFeatureParams(config, { box, count: WFS_SAMPLE_FEATURES })),
  )
  const ms = Date.now() - started
  return {
    count,
    bytesPerFeature:
      features.length ?
        features.reduce((sum, feature) => sum + wfsFeatureBytes(feature), 0) /
        features.length
      : AVG_WFS_FEATURE_BYTES,
    msPerFeature: features.length ? ms / features.length : null,
  }
}
