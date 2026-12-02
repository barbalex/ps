import { test, expect, type Page } from '@playwright/test'
import proj4 from 'proj4'

import {
  psql,
  ensureUser,
  grantRoles,
  ensureProjectFixture,
  login,
} from './helpers.ts'

/**
 * Offline maps for WFS layers (offline-maps-wms-wfs-proposal.md, D7–D10):
 * - the download view counts a WFS layer's features in the area and measures
 *   them, and the download stores them in the browser's table — in WGS84,
 *   from the service's CRS;
 * - with "load maps from this device only", and offline, the layer renders
 *   from that table and asks the service for nothing, zooms included;
 * - a click on a feature offline shows its properties and asks nothing.
 *
 * The WFS server is routed in the page and behaves as the spike found the
 * real ones to (src/modules/offlineMaps/wfs.ts): it answers in LV95 with
 * easting first, counts with resultType=hits, and sends no feature ids.
 * The browser's table is read through window.__pglite_db__.
 */

const E2E_EMAIL =
  process.env.E2E_EMAIL ?? `e2e-offline-maps-wfs-${Date.now()}@test.ch`
const E2E_PASSWORD = process.env.E2E_PASSWORD ?? 'e2e-test-password-123'

const E2E_PROJECT_ID = '65000000-0000-7000-8000-000000000001'
const E2E_PLACE_LEVEL_ID = '65000000-0000-7000-8000-000000000002'
const E2E_SUBPROJECT_ID = '65000000-0000-7000-8000-000000000003'
const E2E_PLACE_ID = '65000000-0000-7000-8000-000000000004'
const E2E_SERVICE_ID = '65000000-0000-7000-8000-000000000011'
const E2E_LAYER_ID = '65000000-0000-7000-8000-000000000012'
const E2E_PRESENTATION_ID = '65000000-0000-7000-8000-000000000013'

const WFS_URL = 'http://localhost:5176/e2e-wfs-offline'
const TYPE_NAME = 'ms:e2e_points'
const LAYER_LABEL = 'e2e wfs points'
const LAYER_NAME = 'e2e_wfs_points'
const OSM_LAYER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const CENTER = '46.948,7.447'
const MAP_URL = `/data/projects/${E2E_PROJECT_ID}`

// LV95, the CRS the service answers in
const LV95 =
  '+proj=somerc +lat_0=46.9524055555556 +lon_0=7.43958333333333 +k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs'

// six points around Bern, in WGS84
const POINTS: [number, number][] = [
  [7.43, 46.935],
  [7.45, 46.935],
  [7.46, 46.95],
  [7.44, 46.96],
  [7.47, 46.965],
  [7.42, 46.955],
]

type StoredRow = {
  feature_id: string
  coordinates: [number, number]
  nr: number
}

const readStored = (page: Page): Promise<StoredRow[]> =>
  page.evaluate(async (layerId) => {
    const db = (
      window as unknown as {
        __pglite_db__: { query(sql: string): Promise<{ rows: unknown[] }> }
      }
    ).__pglite_db__
    const result = await db.query(
      `
      SELECT feature_id,
        ST_AsGeoJSON(geometry)::json->'coordinates' AS coordinates,
        (properties->>'nr')::int AS nr
      FROM _ps_offline_wfs_features
      WHERE vector_layer_id = $1
      ORDER BY nr`,
      [layerId],
    )
    return result.rows as StoredRow[]
  }, E2E_LAYER_ID)

async function ensureE2eData() {
  const userId = await ensureUser({
    email: E2E_EMAIL,
    password: E2E_PASSWORD,
    name: 'E2E Offline Maps WFS',
  })

  await ensureProjectFixture({
    projectId: E2E_PROJECT_ID,
    projectName: 'e2e_offline_maps_wfs_project',
    placeLevelId: E2E_PLACE_LEVEL_ID,
    subprojectId: E2E_SUBPROJECT_ID,
    subprojectName: 'e2e_offline_maps_wfs_subproject',
    placeId: E2E_PLACE_ID,
    placeName: 'e2e offline maps wfs population',
  })

  await grantRoles({
    email: E2E_EMAIL,
    userId,
    projectId: E2E_PROJECT_ID,
    role: 'write-all',
    subprojectIds: [E2E_SUBPROJECT_ID],
    placeIds: [E2E_PLACE_ID],
  })

  psql(`
    SET electric.syncing TO 'true';

    -- a WFS service the project allows to download, in LV95
    INSERT INTO wfs_services (wfs_service_id, project_id, url, version, info_format, info_formats, default_crs, offline_allowed)
    VALUES ('${E2E_SERVICE_ID}', '${E2E_PROJECT_ID}', '${WFS_URL}', '2.0.0', 'application/json', '["application/json"]', 'urn:ogc:def:crs:EPSG::2056', TRUE)
    ON CONFLICT (wfs_service_id) DO NOTHING;
    UPDATE wfs_services
    SET url = '${WFS_URL}', version = '2.0.0', info_format = 'application/json', default_crs = 'urn:ogc:def:crs:EPSG::2056', offline_allowed = TRUE, offline_max_days = NULL
    WHERE wfs_service_id = '${E2E_SERVICE_ID}';

    -- a WFS layer of it, with one display, drawn unclustered
    INSERT INTO vector_layers (vector_layer_id, project_id, type, name, label_de, wfs_service_id, wfs_service_layer_name)
    VALUES ('${E2E_LAYER_ID}', '${E2E_PROJECT_ID}', 'wfs', '${LAYER_NAME}', '${LAYER_LABEL}', '${E2E_SERVICE_ID}', '${TYPE_NAME}')
    ON CONFLICT (vector_layer_id) DO NOTHING;
    UPDATE vector_layers
    SET wfs_service_id = '${E2E_SERVICE_ID}', wfs_service_layer_name = '${TYPE_NAME}', label_de = '${LAYER_LABEL}'
    WHERE vector_layer_id = '${E2E_LAYER_ID}';

    INSERT INTO vector_layer_displays (vector_layer_id)
    SELECT '${E2E_LAYER_ID}' WHERE NOT EXISTS (
      SELECT 1 FROM vector_layer_displays WHERE vector_layer_id = '${E2E_LAYER_ID}'
    );

    INSERT INTO layer_presentations (layer_presentation_id, project_id, vector_layer_id, active, opacity_percent, cluster_markers, max_zoom, min_zoom)
    VALUES ('${E2E_PRESENTATION_ID}', '${E2E_PROJECT_ID}', '${E2E_LAYER_ID}', TRUE, 100, FALSE, 19, 0)
    ON CONFLICT (layer_presentation_id) DO NOTHING;
    UPDATE layer_presentations
    SET active = TRUE, cluster_markers = FALSE
    WHERE layer_presentation_id = '${E2E_PRESENTATION_ID}';
  `)
}

// one level out again
const zoomOut = async (page: Page) => {
  const map = (await page.locator('#map').boundingBox())!
  await page.mouse.move(map.x + map.width / 2, map.y + map.height / 2)
  await page.mouse.wheel(0, 400)
  await page.waitForTimeout(1500)
}

// one level in, with the wheel over the map's centre
const zoomIn = async (page: Page) => {
  const map = (await page.locator('#map').boundingBox())!
  await page.mouse.move(map.x + map.width / 2, map.y + map.height / 2)
  await page.mouse.wheel(0, -400)
  await page.waitForTimeout(1500)
}

// the e2e user's id, for settings keyed by it
const userId = async () => {
  const id = psql(
    `SELECT user_id FROM users WHERE email = '${E2E_EMAIL}' LIMIT 1`,
  )
  return id
}

// the WFS server: counts with hits, answers GeoJSON in LV95, no ids
const wfsRoute = async (page: Page) => {
  const features = POINTS.map(([lng, lat], index) => ({
    xy: proj4('EPSG:4326', LV95, [lng, lat]),
    properties: { label: `e2e point ${index + 1}`, nr: index + 1 },
  }))
  const requests = { get: 0, hits: 0 }
  await page.route('**/e2e-wfs-offline**', async (route) => {
    const params = new URL(route.request().url()).searchParams
    // the app reads a service's capabilities when a project opens; the
    // stored fields are what the layer runs on, so nothing is answered there
    if (params.get('request') !== 'GetFeature') {
      return route.fulfill({
        status: 501,
        contentType: 'text/plain',
        body: 'the e2e WFS speaks GetFeature only',
      })
    }
    // the renderer asks with typeName, the download in the version's words
    expect(params.get('typeNames') ?? params.get('typeName')).toBe(TYPE_NAME)
    const bbox = params.get('bbox')?.split(',').map(Number) ?? []
    const inBox = features.filter(
      ({ xy }) =>
        bbox.length === 4 &&
        xy[0] >= bbox[0] &&
        xy[0] <= bbox[2] &&
        xy[1] >= bbox[1] &&
        xy[1] <= bbox[3],
    )
    if (params.get('resultType') === 'hits') {
      requests.hits++
      return route.fulfill({
        status: 200,
        contentType: 'text/xml',
        body: `<wfs:FeatureCollection numberMatched="${inBox.length}" numberReturned="0"/>`,
      })
    }
    requests.get++
    const count = Number(params.get('count') ?? Number.MAX_SAFE_INTEGER)
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        type: 'FeatureCollection',
        crs: {
          type: 'name',
          properties: { name: 'urn:ogc:def:crs:EPSG::2056' },
        },
        features: inBox.slice(0, count).map(({ xy, properties }) => ({
          type: 'Feature',
          properties,
          geometry: { type: 'Point', coordinates: xy },
        })),
      }),
    })
  })
  await page.route(
    /^(https?:\/\/)([a-z]\.)?(basemaps\.cartocdn\.com|tile\.openstreetmap\.org|wmts\.geo\.admin\.ch)/,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>',
      }),
  )
  return requests
}

test.describe('offline maps for WFS layers', () => {
  test.beforeAll(async () => {
    await ensureE2eData()
  })

  test('a WFS layer is counted, downloaded into the table, rendered from it when the connection is not online, and gives its info offline', async ({
    page,
    context,
  }) => {
    test.setTimeout(360_000)
    const requests = await wfsRoute(page)
    // the layer's clustering is a personal setting of the device (the
    // column's value is not synced): off, so every feature is drawn alone
    await context.addInitScript(
      (key) =>
        localStorage.setItem(
          'personalLayerClustering',
          JSON.stringify({ [key]: false }),
        ),
      `${await userId()}:${E2E_PRESENTATION_ID}`,
    )
    await login(page, E2E_EMAIL, E2E_PASSWORD)
    await page.goto(
      `${MAP_URL}?panes=map&layers=${OSM_LAYER_ID},${E2E_PRESENTATION_ID}&c=${CENTER}&z=12`,
    )

    // online the layer draws what the service gives for the viewport
    const pane = page.locator(`.leaflet-${LAYER_NAME}-pane`)
    const circles = pane.locator('path.leaflet-interactive')
    await expect(circles).toHaveCount(POINTS.length, { timeout: 120_000 })
    await expect.poll(() => requests.get).toBeGreaterThan(0)

    // the download view counts the area's features and measures them
    const drawer = page.locator('.map-layers-drawer')
    await drawer
      .getByRole('button', { name: 'Download map area', exact: true })
      .dispatchEvent('click')
    await expect(page).toHaveURL(/leftMapDrawerTab=offline-maps/)
    const row = drawer.locator('div', { hasText: LAYER_LABEL }).last()
    await expect(row.getByRole('checkbox')).toBeChecked()
    await expect(drawer.getByText('WFS · localhost:5176')).toBeVisible()
    await expect(drawer.getByText(/^6 features · /)).toBeVisible({
      timeout: 60_000,
    })
    // the WFS layer alone: no tile layer may be downloaded
    await expect(
      drawer.getByText(/^Total: 0 tiles, 6 features · /),
    ).toBeVisible()
    const counted = requests.hits

    await drawer.getByRole('button', { name: 'Download', exact: true }).click()
    await expect(
      drawer.getByRole('tab', { name: 'Downloaded', exact: true }),
    ).toHaveAttribute('aria-selected', 'true', { timeout: 30_000 })
    await expect(drawer.getByText(`${LAYER_LABEL} · 6 features`)).toBeVisible({
      timeout: 60_000,
    })
    // the download counted once more and fetched the area in one box
    expect(requests.hits).toBe(counted + 1)
    expect(requests.get).toBeGreaterThanOrEqual(4)

    // the features are in the browser's table, in WGS84, keyed by content
    const stored = await readStored(page)
    expect(stored).toHaveLength(POINTS.length)
    for (const [index, rowOf] of stored.entries()) {
      expect(rowOf.feature_id).toMatch(/^h[0-9a-f]{16}$/)
      expect(rowOf.coordinates[0]).toBeCloseTo(POINTS[index][0], 6)
      expect(rowOf.coordinates[1]).toBeCloseTo(POINTS[index][1], 6)
    }

    // online, a zoom asks the service anew — the control for what follows
    const beforeZoom = requests.get
    await zoomIn(page)
    await expect.poll(() => requests.get).toBeGreaterThan(beforeZoom)
    await zoomOut(page)

    // the device only: the layer renders from the table, and a zoom asks
    // for nothing
    const beforeDevice = requests.get
    await drawer
      .getByRole('switch', { name: 'Load maps from this device only' })
      .click()
    await expect.poll(() => requests.get).toBe(beforeDevice)
    await zoomIn(page)
    await expect(circles.first()).toBeVisible({ timeout: 60_000 })
    await page.waitForTimeout(1500)
    expect(requests.get).toBe(beforeDevice)
    expect(await circles.count()).toBeGreaterThan(0)
    expect(await circles.count()).toBeLessThanOrEqual(POINTS.length)
    await zoomOut(page)

    // back on the connection: the service is asked again
    await drawer
      .getByRole('switch', { name: 'Load maps from this device only' })
      .click()
    const beforeOnline = requests.get
    await zoomIn(page)
    await expect.poll(() => requests.get).toBeGreaterThan(beforeOnline)
    await zoomOut(page)
    await expect
      .poll(
        async () => {
          const before = requests.get
          await page.waitForTimeout(700)
          return requests.get - before
        },
        { timeout: 30_000 },
      )
      .toBe(0)

    // offline the same, by itself
    await context.setOffline(true)
    const pill = page.getByRole('status').filter({ hasText: 'Offline' })
    await expect(pill).toBeVisible({ timeout: 60_000 })
    await expect
      .poll(
        async () => {
          const before = requests.get
          await page.waitForTimeout(700)
          return requests.get - before
        },
        { timeout: 30_000 },
      )
      .toBe(0)
    const beforeOffline = requests.get
    await zoomIn(page)
    await expect(circles.first()).toBeVisible({ timeout: 60_000 })
    await page.waitForTimeout(1500)
    expect(requests.get).toBe(beforeOffline)
    await zoomOut(page)

    // a click on a feature shows its properties — from the rendered feature,
    // no request, no hint
    const box = (await circles.first().boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    const info = page.locator('.map-info-drawer')
    // the features under the click — one, or the neighbours within the
    // click's buffer — with their properties
    const features = info.getByText(/^e2e point \d$/)
    await expect(features.first()).toBeVisible({ timeout: 30_000 })
    expect(await features.count()).toBeGreaterThanOrEqual(1)
    await expect(info.getByText('nr', { exact: true }).first()).toBeVisible()
    await expect(
      page.getByText(
        'Outside the downloaded areas a WFS layer shows no info offline',
      ),
    ).toHaveCount(0)
    await page.waitForTimeout(1000)
    expect(requests.get).toBe(beforeOffline)
    await context.setOffline(false)

    // removal deletes the rows with the area
    await drawer.getByRole('button', { name: 'Remove' }).click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Remove' })
      .click()
    await expect.poll(() => readStored(page), { timeout: 30_000 }).toEqual([])
  })
})
