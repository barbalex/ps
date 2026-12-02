// The WFS part of an offline map's download (offline-maps-wms-wfs-proposal.md,
// D8): counts the features of the area, fetches them in boxes a request can
// carry, reprojects them to WGS84 the way the map's WFS layer does, and stores
// them through offlineWfsStore.ts — one transaction per box. Browser glue
// around the pure wfs.ts: PGlite, fetch, the crs table.

import proj4 from 'proj4'
import type { Feature, Geometry } from 'geojson'

import type { OfflineBounds, OfflineMapLayer } from './types.ts'
import {
  deleteOfflineWfsFeatures,
  ensureOfflineWfsTable,
  offlineWfsTotals,
  storeOfflineWfsFeatures,
  type OfflineDb,
} from './offlineWfsStore.ts'
import { classifyFetchError, RequestScheduler } from './requestScheduler.ts'
import {
  AVG_WFS_FEATURE_BYTES,
  splitWfsBox,
  planWfsBoxes,
  parseWfsHits,
  WFS_MAX_FEATURES,
  WFS_SAMPLE_FEATURES,
  WFS_SPLIT_DEPTH,
  wfsAnswer,
  wfsBoxOf,
  wfsCountsFeatures,
  wfsCrsCode,
  wfsCrsOf,
  wfsFeatureBytes,
  wfsFeaturesOf,
  wfsFeaturesPerRequest,
  wfsGetFeatureParams,
  wfsUrl,
  type WfsBox,
} from './wfs.ts'

const WGS84 = '+proj=longlat +ellps=WGS84 +datum=WGS84 +no_defs'
// a request has this long: a box is sized to stay well within
const REQUEST_TIMEOUT_MS = 120_000
// after this many boxes failed in a row the layer is given up: the rest
// counts as missing
const MAX_CONSECUTIVE_FAILURES = 5
const OFFLINE_POLL_MS = 2_000
// a coordinate position may carry a height: it is kept
type Position = number[]

const DEPTH_OF: Record<Geometry['type'], number> = {
  Point: 0,
  MultiPoint: 1,
  LineString: 1,
  MultiLineString: 2,
  Polygon: 2,
  MultiPolygon: 3,
  GeometryCollection: 0,
}

const projectCoordinates = (
  coordinates: unknown,
  depth: number,
  project: (position: Position) => Position,
): unknown =>
  depth === 0 ?
    project(coordinates as Position)
  : (coordinates as unknown[]).map((nested) =>
      projectCoordinates(nested, depth - 1, project),
    )

// a geometry from a CRS into WGS84, position by position
export const projectGeometry = (
  geometry: Geometry,
  fromProj4: string,
): Geometry => {
  if (geometry.type === 'GeometryCollection') {
    return {
      ...geometry,
      geometries: geometry.geometries.map((part) =>
        projectGeometry(part, fromProj4),
      ),
    }
  }
  const project = ([x, y, ...rest]: Position): Position => [
    ...proj4(fromProj4, WGS84, [x, y]),
    ...rest,
  ]
  // the type stays what it was: only the positions are others
  return {
    ...geometry,
    coordinates: projectCoordinates(
      geometry.coordinates,
      DEPTH_OF[geometry.type],
      project,
    ),
  } as Geometry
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

export type WfsDownloadEnv = {
  db: () => OfflineDb | null
  // the proj4 definition of a CRS, as the crs table knows it
  crsProj4Of: (code: string) => Promise<string | null>
  isOnline: () => boolean
  fetchImpl?: typeof fetch
  now?: () => number
}

export type WfsDownloadMode = 'download' | 'refresh'

export type WfsDownloadResult = {
  // the features the layer has in the area; null where the service does not count
  total: number | null
  done: number
  failed: number
  bytes: number
  // more than the download takes: nothing was fetched
  tooMany: boolean
  // a service that returned the most for every box however small, or a box
  // of unknown count that failed: cut off
  truncated: boolean
  // why nothing was fetched, where a request before any box failed
  error?: string
}

export type WfsDownloadCallbacks = {
  onProgress?: (progress: WfsDownloadResult) => void
}

// the WFS layers of an area, as the region stores them
export type OfflineWfsLayer = Extract<OfflineMapLayer, { kind: 'wfs' }>

export class WfsDownloader {
  private running = new Map<string, AbortController>()
  // one request at a time: a WFS renders every box on request
  private scheduler: RequestScheduler

  constructor(private env: WfsDownloadEnv) {
    this.scheduler = new RequestScheduler(
      () => ({ total: 1, perHost: 1 }),
      env.fetchImpl,
    )
  }

  isRunning(offline_map_id: string) {
    return this.running.has(offline_map_id)
  }

  cancel(offline_map_id: string) {
    this.running
      .get(offline_map_id)
      ?.abort(new DOMException('Cancelled', 'AbortError'))
  }

  // downloads or refreshes one WFS layer of an area. A download starts
  // afresh (what the area held of the layer goes first); a refresh renews
  // row by row and throws away what the service no longer has only once it
  // is through — a stopped refresh leaves the old rows. Resolves with null
  // when cancelled
  async download(
    layer: OfflineWfsLayer,
    {
      offline_map_id,
      bounds,
      mode,
    }: { offline_map_id: string; bounds: OfflineBounds; mode: WfsDownloadMode },
    callbacks: WfsDownloadCallbacks = {},
  ): Promise<WfsDownloadResult | null> {
    const db = this.env.db()
    if (!db || this.running.has(offline_map_id)) return null
    const controller = new AbortController()
    this.running.set(offline_map_id, controller)
    const { signal } = controller
    const now = this.env.now ?? Date.now
    const vector_layer_id = layer.layerId!
    const config = layer.wfs
    const state: WfsDownloadResult = {
      total: null,
      done: 0,
      failed: 0,
      bytes: 0,
      tooMany: false,
      truncated: false,
    }
    try {
      await ensureOfflineWfsTable(db)
      if (mode === 'download') {
        await deleteOfflineWfsFeatures(db, { offline_map_id, vector_layer_id })
      }
      const startedAt = now()
      const crsCode = wfsCrsOf(config)
      const proj4OfCrs =
        crsCode === 'EPSG:4326' ? null : await this.env.crsProj4Of(crsCode)
      const root = wfsBoxOf(bounds, proj4OfCrs)
      const counts = wfsCountsFeatures(config.version)
      const report = () =>
        callbacks.onProgress?.({
          ...state,
          total: state.total,
        })

      const request = async (
        params: Record<string, string>,
      ): Promise<unknown> => {
        // waits while offline; rejects when cancelled
        while (!this.env.isOnline()) await sleep(OFFLINE_POLL_MS, signal)
        const response = await this.scheduler.fetch(wfsUrl(config, params), {
          timeoutMs: REQUEST_TIMEOUT_MS,
          signal,
        })
        if (!response.ok) {
          throw new Error(`the service answered ${response.status}`)
        }
        return wfsAnswer(response)
      }
      const hits = async (box: WfsBox) => {
        try {
          return parseWfsHits(
            await request(wfsGetFeatureParams(config, { box, hits: true })),
          )
        } catch (error) {
          if (signal.aborted) throw error
          // not counted: the box is fetched as it is and split where the
          // answer brought the most a request carries
          return null
        }
      }

      // what a feature weighs, measured on a few: it sizes the boxes
      let sampleAnswer: unknown
      try {
        sampleAnswer = await request(
          wfsGetFeatureParams(config, {
            box: root,
            count: WFS_SAMPLE_FEATURES,
          }),
        )
      } catch (error) {
        if (signal.aborted) throw error
        return {
          ...state,
          error: error instanceof Error ? error.message : String(error),
        }
      }
      const sample = wfsFeaturesOf(sampleAnswer)
      const bytesPerFeature =
        sample.length ?
          sample.reduce((sum, feature) => sum + wfsFeatureBytes(feature), 0) /
          sample.length
        : AVG_WFS_FEATURE_BYTES
      const limit = wfsFeaturesPerRequest(bytesPerFeature)
      // the sample's request was sized for the box: a layer of giant
      // features gets boxes small enough for their bytes
      const total = counts ? await hits(root) : null
      if (total === 0) {
        state.total = 0
      } else if (total !== null && total > WFS_MAX_FEATURES) {
        Object.assign(state, { total, tooMany: true })
      } else if (sample.length === 0 && total !== null) {
        // features there are, and no GeoJSON came: the service speaks GML only
        Object.assign(state, {
          total,
          error: 'the service answered no GeoJSON',
        })
      } else {
        state.total = total
        // the boxes, counted — the root's count is known already
        const counted = new Map<WfsBox, number | null>([[root, total]])
        const countOf = async (box: WfsBox) => {
          if (!counted.has(box))
            counted.set(box, counts ? await hits(box) : null)
          return counted.get(box) ?? null
        }
        const boxes = await planWfsBoxes(root, countOf, limit)

        let consecutiveFailures = 0
        const fetchBox = async (
          box: WfsBox,
          expected: number | null,
          depth: number,
        ) => {
          let answer: unknown
          try {
            answer = await request(
              wfsGetFeatureParams(config, {
                box,
                count: expected !== null ? Math.max(expected, 1) : limit,
              }),
            )
          } catch (error) {
            if (signal.aborted) throw error
            void classifyFetchError(error)
            state.failed += expected ?? 0
            // a box nobody counted: what is missing stays unknown
            if (expected === null) state.truncated = true
            consecutiveFailures++
            return
          }
          const features = wfsFeaturesOf(answer)
          if (features.length === 0 && expected === null) return
          // fewer than counted: the service caps below the count. The
          // quarters, counted anew, get under its cap
          const capped =
            expected !== null &&
            features.length < expected &&
            depth < WFS_SPLIT_DEPTH
          // the most a request carries of an uncounted box: there may be more
          const more =
            expected === null &&
            features.length >= limit &&
            depth < WFS_SPLIT_DEPTH
          if (capped || more) {
            for (const quarter of splitWfsBox(box)) {
              await fetchBox(
                quarter,
                capped ? await countOf(quarter) : null,
                depth + 1,
              )
            }
            return
          }
          const stored = await storeOfflineWfsFeatures(
            db,
            { offline_map_id, vector_layer_id },
            await this.toWgs84(features, answer, crsCode, proj4OfCrs),
            now(),
          )
          state.done += stored.written
          state.bytes += stored.bytes
          if (expected !== null)
            state.failed += Math.max(0, expected - stored.written)
          if (expected === null && features.length >= limit)
            state.truncated = true
          consecutiveFailures = 0
          report()
        }
        for (const box of boxes) {
          if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
            const rest = counted.get(box) ?? 0
            state.failed += rest
            if (rest === 0) state.truncated = true
            continue
          }
          await fetchBox(box, counted.get(box) ?? null, 0)
        }
      }

      if (mode === 'refresh' && state.failed === 0 && !state.tooMany) {
        // through: what the service no longer has goes
        await deleteOfflineWfsFeatures(db, {
          offline_map_id,
          vector_layer_id,
          fetchedBefore: startedAt,
        })
      }
      const held = await offlineWfsTotals(db, {
        offline_map_id,
        vector_layer_id,
      })
      return { ...state, bytes: held.bytes, done: held.features }
    } catch (error) {
      if (signal.aborted) return null
      throw error
    } finally {
      this.running.delete(offline_map_id)
    }
  }

  // features of an answer into WGS84, as the map's WFS layer reprojects: by
  // the CRS the answer names, else the service's. A CRS the crs table does
  // not know leaves the coordinates as they are — as it does on the map
  private async toWgs84(
    features: Feature[],
    answer: unknown,
    crsCode: string,
    proj4OfCrs: string | null,
  ): Promise<Feature[]> {
    const named = wfsCrsCode(
      (answer as { crs?: { properties?: { name?: string } } } | null)?.crs
        ?.properties?.name,
    )
    const code = named ?? crsCode
    if (code === 'EPSG:4326') return features
    const definition = (await this.env.crsProj4Of(code)) ?? proj4OfCrs
    if (!definition) return features
    return features.map((feature) => ({
      ...feature,
      geometry: projectGeometry(feature.geometry!, definition),
    }))
  }
}
