import { describe, expect, it } from 'vitest'
import proj4 from 'proj4'

import {
  parseWfsHits,
  planWfsBoxes,
  splitWfsBox,
  WFS_MIN_FEATURES_PER_REQUEST,
  WFS_REQUEST_FEATURES,
  measureWfsArea,
  wfsBoxOf,
  wfsConfigHash,
  wfsConfigOf,
  wfsCountsFeatures,
  wfsCrsCode,
  wfsCrsOf,
  wfsCostOf,
  wfsFeatureBytes,
  wfsFeatureId,
  wfsFeaturesOf,
  wfsFeaturesPerRequest,
  wfsGetFeatureParams,
  type WfsBox,
} from '../../src/modules/offlineMaps/wfs.ts'

/**
 * WFS layers in the offline maps (offline-maps-wms-wfs-proposal.md, D7–D11):
 * the request per version, the count of a hits answer, the area fetched in
 * boxes, the id of a feature. The facts come from the spike of 2026-12-02
 * against two UMN MapServer services (src/modules/offlineMaps/wfs.ts).
 */

const LV95 =
  '+proj=somerc +lat_0=46.9524055555556 +lon_0=7.43958333333333 +k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs'

const config = wfsConfigOf({
  url: 'https://wfs.test/wfs',
  typeName: 'ms:parzellen',
  version: '2.0.0',
  infoFormat: 'application/json; subtype=geojson',
  defaultCrs: 'urn:ogc:def:crs:EPSG::2056',
})

const square = (edge = 1000): WfsBox => ({
  minX: 2_600_000,
  minY: 1_200_000,
  maxX: 2_600_000 + edge,
  maxY: 1_200_000 + edge,
})

describe('offline maps: the WFS config', () => {
  it('reads a CRS code in the urn form and the plain one', () => {
    expect(wfsCrsCode('urn:ogc:def:crs:EPSG::2056')).toBe('EPSG:2056')
    expect(wfsCrsCode('EPSG:2056')).toBe('EPSG:2056')
    expect(wfsCrsCode(null)).toBeNull()
    expect(wfsCrsOf(config)).toBe('EPSG:2056')
    expect(wfsCrsOf(wfsConfigOf({ url: 'u', typeName: 't' }))).toBe('EPSG:4326')
  })

  it('fills the gaps as the WFS layer does: 1.1.0, GeoJSON', () => {
    const bare = wfsConfigOf({ url: 'https://wfs.test/wfs', typeName: 'ms:a' })
    expect(bare).toEqual({
      url: 'https://wfs.test/wfs',
      typeName: 'ms:a',
      version: '1.1.0',
      outputFormat: 'application/json',
      crs: null,
    })
    // a service whose format is no json is still asked for GeoJSON
    expect(
      wfsConfigOf({ url: 'u', typeName: 't', infoFormat: 'text/xml' })
        .outputFormat,
    ).toBe('application/json')
    expect(
      wfsConfigOf({
        url: 'u',
        typeName: 't',
        infoFormat: 'application/json; subtype=geojson',
      }).outputFormat,
    ).toBe('application/json; subtype=geojson')
  })

  it('is hashed over what it asks: another type, another hash', () => {
    expect(wfsConfigHash(config)).not.toBe(
      wfsConfigHash({ ...config, typeName: 'ms:gebaeude' }),
    )
    expect(wfsConfigHash(config)).not.toBe(
      wfsConfigHash({ ...config, crs: null }),
    )
    expect(wfsConfigHash(config)).toBe(wfsConfigHash({ ...config }))
  })

  it('counts features since 1.1.0', () => {
    expect(wfsCountsFeatures('1.0.0')).toBe(false)
    expect(wfsCountsFeatures('1.1.0')).toBe(true)
    expect(wfsCountsFeatures('2.0.0')).toBe(true)
  })
})

describe('offline maps: the box of an area', () => {
  // a 10 km square around Bern, in WGS84
  const bounds = { swLat: 46.91, swLng: 7.4, neLat: 46.997, neLng: 7.54 }

  it('is the bounds in the service CRS, easting first', () => {
    const box = wfsBoxOf(bounds, LV95)
    const sw = proj4('EPSG:4326', LV95, [bounds.swLng, bounds.swLat])
    const ne = proj4('EPSG:4326', LV95, [bounds.neLng, bounds.neLat])
    expect(box).toEqual({
      minX: Math.min(sw[0], ne[0]),
      minY: Math.min(sw[1], ne[1]),
      maxX: Math.max(sw[0], ne[0]),
      maxY: Math.max(sw[1], ne[1]),
    })
    // LV95 around Bern
    expect(box.minX).toBeGreaterThan(2_590_000)
    expect(box.maxX).toBeLessThan(2_620_000)
    expect(box.maxY - box.minY).toBeCloseTo(9700, -2)
  })

  it('is the bounds themselves for a service in EPSG:4326', () => {
    expect(wfsBoxOf(bounds, null)).toEqual({
      minX: 7.4,
      minY: 46.91,
      maxX: 7.54,
      maxY: 46.997,
    })
  })

  it('splits in four quarters meeting in the centre', () => {
    const quarters = splitWfsBox(square())
    expect(quarters).toHaveLength(4)
    const xs = new Set(quarters.map((q) => `${q.minX}/${q.maxX}`))
    expect(xs).toEqual(new Set(['2600000/2600500', '2600500/2601000']))
    // the quarters cover the box exactly
    const area = quarters.reduce(
      (sum, q) => sum + (q.maxX - q.minX) * (q.maxY - q.minY),
      0,
    )
    expect(area).toBe(1000 * 1000)
  })
})

describe('offline maps: the GetFeature parameters', () => {
  it('speak 2.0: typeNames, count, startIndex', () => {
    expect(
      wfsGetFeatureParams(config, {
        box: square(),
        count: 500,
        startIndex: 100,
      }),
    ).toEqual({
      service: 'WFS',
      version: '2.0.0',
      request: 'GetFeature',
      typeNames: 'ms:parzellen',
      srsName: 'EPSG:2056',
      outputFormat: 'application/json; subtype=geojson',
      bbox: '2600000,1200000,2601000,1201000',
      count: '500',
      startIndex: '100',
    })
  })

  it('speak 1.1.0: typeName, maxFeatures', () => {
    const params = wfsGetFeatureParams(
      { ...config, version: '1.1.0', crs: null },
      { count: 100 },
    )
    expect(params).toMatchObject({
      typeName: 'ms:parzellen',
      maxFeatures: '100',
      srsName: 'EPSG:4326',
    })
    expect(params).not.toHaveProperty('typeNames')
    expect(params).not.toHaveProperty('count')
  })

  it('ask only the count with hits, in the box, with nothing to page', () => {
    const params = wfsGetFeatureParams(config, { box: square(), hits: true })
    expect(params.resultType).toBe('hits')
    expect(params.bbox).toBe('2600000,1200000,2601000,1201000')
    expect(params).not.toHaveProperty('count')
    expect(params).not.toHaveProperty('startIndex')
  })
})

describe('offline maps: the count of a hits answer', () => {
  it('is numberMatched in 2.0.0 and numberOfFeatures in 1.1.0', () => {
    // as the spike read them
    expect(
      parseWfsHits(
        '<wfs:FeatureCollection timeStamp="2026-12-02T02:10:22" numberMatched="1165" numberReturned="0"></wfs:FeatureCollection>',
      ),
    ).toBe(1165)
    expect(
      parseWfsHits(
        '<wfs:FeatureCollection timeStamp="2026-12-02T02:10:22" numberOfFeatures="1165"/>',
      ),
    ).toBe(1165)
    // 2.0 allows the count as an element
    expect(
      parseWfsHits(
        '<wfs:FeatureCollection><wfs:numberMatched>42</wfs:numberMatched></wfs:FeatureCollection>',
      ),
    ).toBe(42)
  })

  it('is unknown where the service says so, or answered something else', () => {
    expect(
      parseWfsHits('<wfs:FeatureCollection numberMatched="unknown"/>'),
    ).toBeNull()
    expect(parseWfsHits('<ows:ExceptionReport/>')).toBeNull()
    expect(parseWfsHits({ type: 'FeatureCollection' })).toBeNull()
    expect(parseWfsHits('')).toBeNull()
  })
})

describe('offline maps: features of an answer', () => {
  const polygon = (name: string, first = [1, 2]): GeoJSON.Feature => ({
    type: 'Feature',
    properties: { name },
    geometry: {
      type: 'Polygon',
      coordinates: [[[first, [3, 4], [5, 6], first]]],
    },
  })

  it('are the GeoJSON features with a geometry; nothing of another answer', () => {
    const features = wfsFeaturesOf({
      type: 'FeatureCollection',
      features: [polygon('a'), { type: 'Feature', properties: {} }, null],
    })
    expect(features).toHaveLength(1)
    expect(wfsFeaturesOf('<wfs:FeatureCollection/>')).toEqual([])
    expect(wfsFeaturesOf(undefined)).toEqual([])
  })

  it('keep the id of the service, or get a hash of their content', () => {
    expect(wfsFeatureId({ ...polygon('a'), id: 'xy.12' })).toBe('sxy.12')
    const withoutId = polygon('a')
    const id = wfsFeatureId(withoutId)
    expect(id).toMatch(/^h[0-9a-f]{16}$/)
    // the same feature, the same id; another one, another
    expect(wfsFeatureId(polygon('a'))).toBe(id)
    expect(wfsFeatureId(polygon('b'))).not.toBe(id)
    expect(wfsFeatureId(polygon('a', [9, 9]))).not.toBe(id)
    expect(wfsFeatureBytes(withoutId)).toBe(JSON.stringify(withoutId).length)
  })
})

describe('offline maps: the boxes an area is fetched in', () => {
  it('carry fewer features than asked, and fewer bytes: points many, polygons few', () => {
    expect(wfsFeaturesPerRequest(300)).toBe(WFS_REQUEST_FEATURES)
    // 13.6 KB a polygon, the spike's average: 16 MB worth
    expect(wfsFeaturesPerRequest(13_600)).toBe(1176)
    // a giant feature alone: never fewer than the minimum
    expect(wfsFeaturesPerRequest(5_000_000)).toBe(WFS_MIN_FEATURES_PER_REQUEST)
  })

  it('leave a box under the limit whole, and count it once', async () => {
    const asked: WfsBox[] = []
    const boxes = await planWfsBoxes(
      square(),
      async (box) => {
        asked.push(box)
        return 499
      },
      500,
    )
    expect(boxes).toEqual([square()])
    expect(asked).toEqual([square()])
  })

  it('split a box at the limit until every quarter is under it', async () => {
    // every feature sits in one patch of 50 × 50 m in the south-west
    // quarter: the boxes away from it are whole, the one on it is split
    // until the depth limit, the rest is not
    const onPatch = (box: WfsBox) =>
      box.minX <= 2_600_450 &&
      box.maxX >= 2_600_400 &&
      box.minY <= 1_200_450 &&
      box.maxY >= 1_200_400
    const boxes = await planWfsBoxes(
      square(),
      async (box) => (onPatch(box) ? 2000 : 100),
      500,
      3,
    )
    // 3 quarters of the root, 3 of the dense quarter, 3 of its dense
    // quarter, and the 4 the patch's box was cut into at the depth limit
    expect(boxes).toHaveLength(10)
    const sizes = boxes.map((box) => box.maxX - box.minX).sort((a, b) => a - b)
    expect(sizes).toEqual([125, 125, 125, 125, 250, 250, 250, 500, 500, 500])
    // the boxes still cover the area exactly once
    const area = boxes.reduce(
      (sum, box) => sum + (box.maxX - box.minX) * (box.maxY - box.minY),
      0,
    )
    expect(area).toBe(1000 * 1000)
  })

  it('stop at the depth limit where a service returns the most for every box', async () => {
    const boxes = await planWfsBoxes(square(), async () => 2000, 500, 2)
    expect(boxes).toHaveLength(16)
    expect(boxes.every((box) => box.maxX - box.minX === 250)).toBe(true)
  })

  it('take a box whose count is unknown as it is', async () => {
    const boxes = await planWfsBoxes(square(), async () => null, 500)
    expect(boxes).toEqual([square()])
  })
})

const measureBounds = { swLat: 46.91, swLng: 7.4, neLat: 46.997, neLng: 7.54 }

describe('offline maps: measuring an area for the view', () => {
  // a server in LV95: five points, counted with hits
  const points: [number, number][] = [
    [7.41, 46.92],
    [7.43, 46.92],
    [7.45, 46.93],
    [7.47, 46.94],
    [7.49, 46.95],
  ]
  const LV95 =
    '+proj=somerc +lat_0=46.9524055555556 +lon_0=7.43958333333333 +k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs'
  const server = (asked: string[]) =>
    (async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      asked.push(url.search)
      const inBox = points.filter(([, lat]) => lat >= 46.9 && lat <= 47.0)
      if (url.searchParams.get('resultType') === 'hits') {
        return new Response(
          `<wfs:FeatureCollection numberMatched="${inBox.length}"/>`,
          { headers: { 'content-type': 'text/xml' } },
        )
      }
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          crs: {
            type: 'name',
            properties: { name: 'urn:ogc:def:crs:EPSG::2056' },
          },
          features: inBox.map(([lng, lat]) => ({
            type: 'Feature',
            properties: { note: 'x'.repeat(300) },
            geometry: {
              type: 'Point',
              coordinates: proj4('EPSG:4326', LV95, [lng, lat]),
            },
          })),
        }),
        { headers: { 'content-type': 'application/json' } },
      )
    }) as typeof fetch

  it('counts, and measures what a feature weighs and takes', async () => {
    const asked: string[] = []
    const box = wfsBoxOf(measureBounds, LV95)
    const measure = await measureWfsArea(config, box, server(asked))
    expect(measure.count).toBe(5)
    expect(measure.bytesPerFeature).toBeGreaterThan(300)
    expect(measure.msPerFeature).toBeGreaterThanOrEqual(0)
    // the count, then the sample of twenty
    expect(asked).toHaveLength(2)
    expect(asked[0]).toContain('resultType=hits')
    expect(asked[1]).toContain('count=20')
    // what the area costs: one request after the other
    const cost = wfsCostOf(measure)
    expect(cost.bytes).toBeCloseTo(measure.bytesPerFeature! * 5, 5)
    expect(cost.seconds).toBeCloseTo((measure.msPerFeature! * 5) / 1000, 5)
  })

  it('measures nothing where the area holds none, and takes a 1.0.0 service uncounted', async () => {
    const asked: string[] = []
    const empty = (async (_input: RequestInfo | URL) =>
      new Response('<wfs:FeatureCollection numberMatched="0"/>', {
        headers: { 'content-type': 'text/xml' },
      })) as typeof fetch
    expect(await measureWfsArea(config, square(), empty)).toEqual({
      count: 0,
      bytesPerFeature: null,
      msPerFeature: null,
    })
    // 1.0.0: no hits, the sample alone
    const old = wfsConfigOf({ ...config, version: '1.0.0' })
    const measure = await measureWfsArea(old, square(), server(asked))
    expect(measure.count).toBeNull()
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain('maxFeatures=20')
  })

  it('throws where the service does not answer', async () => {
    const failing = (async () =>
      new Response('nope', { status: 503 })) as typeof fetch
    await expect(measureWfsArea(config, square(), failing)).rejects.toThrow(
      /503/,
    )
  })
})
