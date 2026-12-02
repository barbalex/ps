import proj4 from 'proj4'
import { PGlite } from '@electric-sql/pglite'
import { postgis } from '@electric-sql/pglite-postgis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  ensureOfflineWfsTable,
  offlineWfsFeature,
  offlineWfsFeaturesSql,
  storeOfflineWfsFeatures,
  type OfflineDb,
} from '../../src/modules/offlineMaps/offlineWfsStore.ts'
import {
  WfsDownloader,
  type OfflineWfsLayer,
} from '../../src/modules/offlineMaps/wfsDownload.ts'
import {
  wfsBoxOf,
  wfsConfigHash,
  wfsConfigOf,
  type WfsBox,
} from '../../src/modules/offlineMaps/wfs.ts'

/**
 * The WFS job of an offline map (offline-maps-wms-wfs-proposal.md, D8)
 * against a real PGlite and a WFS server that is a fetch double: it counts,
 * fetches in boxes, reprojects to WGS84 and stores. The server behaves as the
 * spike found the real ones to (src/modules/offlineMaps/wfs.ts): the answer
 * in the service's CRS, easting first, no ids; and — as servers can — capped
 * below what was asked for, or not counting at all.
 */

const LV95 =
  '+proj=somerc +lat_0=46.9524055555556 +lon_0=7.43958333333333 +k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs'

// an area around Bern
const bounds = { swLat: 46.91, swLng: 7.4, neLat: 46.997, neLng: 7.54 }
const AREA = '66000000-0000-7000-8000-000000000001'
const LAYER = '66000000-0000-7000-8000-000000000002'

// `count` points on a grid across the area
const gridPoints = (count: number): [number, number][] => {
  const columns = Math.ceil(Math.sqrt(count))
  return Array.from({ length: count }, (_, index) => [
    bounds.swLng +
      ((index % columns) + 0.5) * ((bounds.neLng - bounds.swLng) / columns),
    bounds.swLat +
      (Math.floor(index / columns) + 0.5) *
        ((bounds.neLat - bounds.swLat) / columns),
  ])
}

type ServerOptions = {
  points: [number, number][]
  // the most one request delivers, whatever was asked for
  cap?: number
  counts?: boolean
  geojson?: boolean
  // how much a feature weighs: a padding of its properties
  padding?: number
}

type Asked = { kind: 'hits' | 'get'; box: WfsBox | null; count: number | null }

// the server: its features lie in LV95, it answers in LV95
const server = ({
  points,
  cap,
  counts = true,
  geojson = true,
  padding = 0,
}: ServerOptions) => {
  const features = points.map(([lng, lat], index) => ({
    xy: proj4('EPSG:4326', LV95, [lng, lat]),
    properties: { nr: index, note: 'x'.repeat(padding) },
  }))
  const asked: Asked[] = []
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const params = new URL(String(input)).searchParams
    const bbox = params.get('bbox')?.split(',').map(Number)
    const inBox = features.filter(
      ({ xy }) =>
        bbox &&
        xy[0] >= bbox[0] &&
        xy[0] <= bbox[2] &&
        xy[1] >= bbox[1] &&
        xy[1] <= bbox[3],
    )
    if (params.get('resultType') === 'hits') {
      asked.push({
        kind: 'hits',
        box:
          bbox ?
            { minX: bbox[0], minY: bbox[1], maxX: bbox[2], maxY: bbox[3] }
          : null,
        count: null,
      })
      return counts ?
          new Response(
            `<wfs:FeatureCollection numberMatched="${inBox.length}" numberReturned="0"/>`,
            { headers: { 'content-type': 'text/xml' } },
          )
        : new Response('<ows:ExceptionReport/>', {
            headers: { 'content-type': 'text/xml' },
          })
    }
    const count = Number(
      params.get('count') ??
        params.get('maxFeatures') ??
        Number.MAX_SAFE_INTEGER,
    )
    asked.push({
      kind: 'get',
      box:
        bbox ?
          { minX: bbox[0], minY: bbox[1], maxX: bbox[2], maxY: bbox[3] }
        : null,
      count,
    })
    if (!geojson) {
      return new Response(
        '<wfs:FeatureCollection><gml:featureMembers/></wfs:FeatureCollection>',
        {
          headers: { 'content-type': 'text/xml' },
        },
      )
    }
    const start = Number(params.get('startIndex') ?? 0)
    const page = inBox.slice(start, start + Math.min(count, cap ?? Infinity))
    return new Response(
      JSON.stringify({
        type: 'FeatureCollection',
        crs: {
          type: 'name',
          properties: { name: 'urn:ogc:def:crs:EPSG::2056' },
        },
        features: page.map(({ xy, properties }) => ({
          type: 'Feature',
          properties,
          geometry: { type: 'Point', coordinates: xy },
        })),
      }),
      { headers: { 'content-type': 'application/json' } },
    )
  }) as typeof fetch
  return { fetchImpl, asked }
}

describe('offline maps: the WFS job', () => {
  let db: PGlite
  const clock = { value: 1_000_000 }
  const online = { value: true }
  const layer = (version = '2.0.0'): OfflineWfsLayer => {
    const wfs = wfsConfigOf({
      url: 'https://wfs.test/wfs',
      typeName: 'ms:points',
      version,
      defaultCrs: 'urn:ogc:def:crs:EPSG::2056',
    })
    return {
      kind: 'wfs',
      wfs,
      sourceKey: `f${wfsConfigHash(wfs)}`,
      layerId: LAYER,
      label: 'Points',
      provider: 'wfs.test',
      keyKind: 'own',
      level: 22,
      maxDays: null,
      budget: null,
      imagery: false,
      configHash: 'hash',
    }
  }
  const downloaderOf = (fetchImpl: typeof fetch) =>
    new WfsDownloader({
      db: () => db as unknown as OfflineDb,
      crsProj4Of: async (code) =>
        (
          await db.query<{ proj4: string }>(
            'SELECT proj4 FROM crs WHERE code = $1',
            [code],
          )
        ).rows[0]?.proj4 ?? null,
      isOnline: () => online.value,
      fetchImpl,
      now: () => clock.value,
    })
  const stored = async () =>
    (
      await db.query<{
        id: string
        geometry: { coordinates: number[] }
        nr: number
      }>(
        `SELECT feature_id AS id, ST_AsGeoJSON(geometry)::json AS geometry, (properties->>'nr')::int AS nr
       FROM _ps_offline_wfs_features WHERE offline_map_id = $1 AND vector_layer_id = $2 ORDER BY nr`,
        [AREA, LAYER],
      )
    ).rows
  const area = { offline_map_id: AREA, bounds, mode: 'download' as const }

  beforeAll(async () => {
    db = await PGlite.create({ extensions: { postgis } })
    await db.exec('CREATE EXTENSION IF NOT EXISTS postgis')
    await db.exec(`CREATE TABLE crs(code text PRIMARY KEY, proj4 text)`)
    await db.query(
      `INSERT INTO crs (code, proj4) VALUES ('EPSG:2056', $1), ('EPSG:4326', '+proj=longlat +datum=WGS84 +no_defs')`,
      [LV95],
    )
    await ensureOfflineWfsTable(db)
  })

  afterAll(async () => {
    await db.close()
  })

  const clear = () => db.query('DELETE FROM _ps_offline_wfs_features')

  it('counts the area, fetches it in one box, and stores its features in WGS84', async () => {
    await clear()
    const points = gridPoints(12)
    const wfs = server({ points })
    const result = await downloaderOf(wfs.fetchImpl).download(layer(), area)
    expect(result).toMatchObject({
      total: 12,
      done: 12,
      failed: 0,
      tooMany: false,
      truncated: false,
    })
    // one count of the area, one sample, one box
    expect(wfs.asked.filter((ask) => ask.kind === 'hits')).toHaveLength(1)
    expect(wfs.asked.filter((ask) => ask.kind === 'get')).toHaveLength(2)
    // the sample asked for twenty, the box for what was counted
    expect(
      wfs.asked.filter((ask) => ask.kind === 'get').map((ask) => ask.count),
    ).toEqual([20, 12])
    // the area's box is the bounds in LV95
    expect(wfs.asked[0].box).toEqual(wfsBoxOf(bounds, LV95))

    const rows = await stored()
    expect(rows).toHaveLength(12)
    // MapServer sends no id: the rows are keyed by the features' content
    expect(rows[0].id).toMatch(/^h[0-9a-f]{16}$/)
    // back in WGS84 where they came from
    expect(rows[0].geometry.coordinates[0]).toBeCloseTo(points[0][0], 6)
    expect(rows[0].geometry.coordinates[1]).toBeCloseTo(points[0][1], 6)
    expect(rows.map((row) => row.nr)).toEqual(points.map((_, index) => index))
    expect(result?.bytes).toBeGreaterThan(0)
  })

  it('asks in the words of the version: 1.1.0 has typeName, maxFeatures and numberOfFeatures', async () => {
    await clear()
    const wfs = server({ points: gridPoints(3) })
    // the double reads numberMatched only: give 1.1.0 its attribute
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await wfs.fetchImpl(input, init)
      const text = await response.text()
      return new Response(text.replace('numberMatched=', 'numberOfFeatures='), {
        headers: response.headers,
      })
    }) as typeof fetch
    const result = await downloaderOf(fetchImpl).download(layer('1.1.0'), area)
    expect(result).toMatchObject({ total: 3, done: 3 })
    expect(wfs.asked.filter((ask) => ask.kind === 'get').at(-1)?.count).toBe(3)
    expect(await stored()).toHaveLength(3)
  })

  it('splits an area with more features than a request carries', async () => {
    await clear()
    const points = gridPoints(2100)
    const wfs = server({ points })
    const progress: number[] = []
    const result = await downloaderOf(wfs.fetchImpl).download(layer(), area, {
      onProgress: (state) => progress.push(state.done),
    })
    expect(result).toMatchObject({ total: 2100, done: 2100, failed: 0 })
    // the area counted, its four quarters counted, each fetched for what it
    // holds: never the whole, which no request could carry
    expect(wfs.asked.filter((ask) => ask.kind === 'hits')).toHaveLength(5)
    const gets = wfs.asked.filter((ask) => ask.kind === 'get')
    expect(gets).toHaveLength(5)
    expect(gets[0].count).toBe(20)
    const quarters = gets.slice(1).map((ask) => ask.count as number)
    expect(quarters.every((count) => count < 2000)).toBe(true)
    expect(quarters.reduce((sum, count) => sum + count, 0)).toBe(2100)
    expect(await stored()).toHaveLength(2100)
    expect(progress.at(-1)).toBe(2100)
  })

  it('gets under a cap the service keeps below what it counted: the quarters, counted anew', async () => {
    await clear()
    const points = gridPoints(10)
    const wfs = server({ points, cap: 4 })
    const result = await downloaderOf(wfs.fetchImpl).download(layer(), area)
    expect(result).toMatchObject({ total: 10, done: 10, failed: 0 })
    // the box asked for ten and got four: four quarters, counted, followed
    const gets = wfs.asked.filter((ask) => ask.kind === 'get')
    expect(gets).toHaveLength(6)
    expect(gets[1].count).toBe(10)
    expect(await stored()).toHaveLength(10)
  })

  it("fetches by what it gets where a service doesn't count, and says so", async () => {
    await clear()
    const points = gridPoints(2100)
    const wfs = server({ points, counts: false })
    const result = await downloaderOf(wfs.fetchImpl).download(
      layer('1.0.0'),
      area,
    )
    expect(result).toMatchObject({
      total: null,
      done: 2100,
      failed: 0,
      truncated: false,
    })
    // no count was asked; the area brought the most a request carries, so
    // its quarters were fetched, for the most each — and each carried less
    expect(wfs.asked.filter((ask) => ask.kind === 'hits')).toHaveLength(0)
    // the sample, the area, and its four quarters
    const gets = wfs.asked.filter((ask) => ask.kind === 'get')
    expect(gets).toHaveLength(6)
    expect(gets.slice(1).every((ask) => ask.count === 2000)).toBe(true)
    expect(await stored()).toHaveLength(2100)
  })

  it('refuses an area with more features than a download takes, and stores nothing', async () => {
    await clear()
    const wfs = server({ points: gridPoints(60_000) })
    const result = await downloaderOf(wfs.fetchImpl).download(layer(), area)
    expect(result).toMatchObject({ total: 60_000, tooMany: true, done: 0 })
    expect(await stored()).toHaveLength(0)
    expect(wfs.asked.filter((ask) => ask.kind === 'get')).toHaveLength(1)
  })

  it('reports a service that counts features but answers no GeoJSON', async () => {
    await clear()
    const wfs = server({ points: gridPoints(5), geojson: false })
    const result = await downloaderOf(wfs.fetchImpl).download(layer(), area)
    expect(result).toMatchObject({ total: 5, done: 0 })
    expect(result?.error).toMatch(/no GeoJSON/)
    expect(await stored()).toHaveLength(0)
  })

  it('reports a request that fails before any box, and a box that fails', async () => {
    await clear()
    const failing = (async () => {
      throw new TypeError('Failed to fetch')
    }) as typeof fetch
    expect((await downloaderOf(failing).download(layer(), area))?.error).toBe(
      'Failed to fetch',
    )
    expect(await stored()).toHaveLength(0)

    // the area counts 2100: after the sample, every box fails
    const points = gridPoints(2100)
    const wfs = server({ points })
    let gets = 0
    const broken = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await wfs.fetchImpl(input, init)
      if (
        new URL(String(input)).searchParams.get('resultType') !== 'hits' &&
        ++gets > 1
      ) {
        throw new TypeError('Failed to fetch')
      }
      return response
    }) as typeof fetch
    const result = await downloaderOf(broken).download(layer(), area)
    // five boxes in a row may fail before the rest counts as missing
    expect(result?.failed).toBeGreaterThan(0)
    expect(result?.done ?? 0).toBeLessThan(2100)
  })

  it('refreshes row by row and throws away what the service no longer has', async () => {
    await clear()
    const points = gridPoints(6)
    const wfs = server({ points })
    await downloaderOf(wfs.fetchImpl).download(layer(), area)
    // a feature of yesterday, gone from the service today
    await storeOfflineWfsFeatures(
      db,
      { offline_map_id: AREA, vector_layer_id: LAYER },
      [
        {
          type: 'Feature',
          id: 'gone',
          properties: { nr: 99 },
          geometry: { type: 'Point', coordinates: [7.5, 47.0] },
        },
      ],
      clock.value - 1000,
    )
    clock.value += 5000
    const result = await downloaderOf(wfs.fetchImpl).download(layer(), {
      ...area,
      mode: 'refresh',
    })
    expect(result).toMatchObject({ total: 6, done: 6, failed: 0 })
    expect(await stored()).toHaveLength(6)
    expect((await stored()).some((row) => row.id === 'gone')).toBe(false)

    // a refresh that is not through leaves the old rows: the service fails
    clock.value += 5000
    const failing = (async () => {
      throw new TypeError('Failed to fetch')
    }) as typeof fetch
    const stopped = await downloaderOf(failing).download(layer(), {
      ...area,
      mode: 'refresh',
    })
    expect(stopped?.error).toBe('Failed to fetch')
    expect(await stored()).toHaveLength(6)
  })

  it('is cancelled: what it stored stays, the run ends', async () => {
    await clear()
    const points = gridPoints(12)
    const wfs = server({ points })
    // a server that never answers the box
    const hanging = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (new URL(String(input)).searchParams.get('resultType'))
        return wfs.fetchImpl(input, init)
      return new Promise<Response>((_, reject) =>
        init?.signal?.addEventListener('abort', () =>
          reject(init.signal?.reason),
        ),
      )
    }) as typeof fetch
    const downloader = downloaderOf(hanging)
    const run = downloader.download(layer(), area)
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(downloader.isRunning(AREA)).toBe(true)
    downloader.cancel(AREA)
    expect(await run).toBeNull()
    expect(downloader.isRunning(AREA)).toBe(false)
    expect(await stored()).toHaveLength(0)
  })

  it('waits while offline and goes on once the connection is back', async () => {
    await clear()
    const wfs = server({ points: gridPoints(4) })
    online.value = false
    const run = downloaderOf(wfs.fetchImpl).download(layer(), area)
    await new Promise((resolve) => setTimeout(resolve, 2300))
    expect(wfs.asked).toHaveLength(0)
    online.value = true
    expect(await run).toMatchObject({ total: 4, done: 4 })
  })

  it('reads the features of a viewport back, the way the map shows them', async () => {
    const areas = await db.query<{ id: string }>(
      `SELECT DISTINCT offline_map_id AS id FROM _ps_offline_wfs_features WHERE vector_layer_id = $1`,
      [LAYER],
    )
    // a viewport west of Bern holds two of the four grid points
    const rows = await db.query(offlineWfsFeaturesSql, [
      LAYER,
      areas.rows.map((row) => row.id),
      7.45,
      46.9,
      7.6,
      47.0,
    ])
    expect(rows.rows).toHaveLength(2)
    const feature = offlineWfsFeature(rows.rows[0] as never)
    expect(feature).toMatchObject({
      type: 'Feature',
      geometry: { type: 'Point' },
    })
    expect(feature.id).toMatch(/^h[0-9a-f]{16}$/)
    expect(feature.properties).toMatchObject({ nr: expect.any(Number) })
  })
})
