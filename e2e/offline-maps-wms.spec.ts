import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'

import {
  psql,
  ensureUser,
  grantRoles,
  ensureProjectFixture,
  login,
} from './helpers.ts'

/**
 * Offline maps for WMS layers (offline-maps-wms-wfs-proposal.md):
 * - the download view lists a WMS layer of a service the project allows,
 *   measured on a sample of its tiles, and downloads it like a tile layer —
 *   the queue asks for the very tiles the map layer requests,
 * - with "load maps from this device only" the WMS layer answers from the
 *   store, and offline by itself,
 * - online, the WMS is asked first: its pictures change,
 * - a tile the server answers with an exception report (status 200) is
 *   reported from the answer the loader already read, and the device answers,
 * - a changed layer configuration shows "Layer changed", and refreshing
 *   downloads the layer anew.
 *
 * The WMS server is routed in the page: the dev stack serves plain http, and
 * the route counts what the browser asks for. The store is read through
 * IndexedDB directly.
 */

const E2E_EMAIL =
  process.env.E2E_EMAIL ?? `e2e-offline-maps-wms-${Date.now()}@test.ch`
const E2E_PASSWORD = process.env.E2E_PASSWORD ?? 'e2e-test-password-123'

const E2E_PROJECT_ID = '64000000-0000-7000-8000-000000000001'
const E2E_PLACE_LEVEL_ID = '64000000-0000-7000-8000-000000000002'
const E2E_SUBPROJECT_ID = '64000000-0000-7000-8000-000000000003'
const E2E_PLACE_ID = '64000000-0000-7000-8000-000000000004'
const E2E_SERVICE_ID = '64000000-0000-7000-8000-000000000011'
const E2E_LAYER_ID = '64000000-0000-7000-8000-000000000012'
const E2E_PRESENTATION_ID = '64000000-0000-7000-8000-000000000013'

const WMS_URL = 'http://localhost:5176/e2e-wms-offline'
const LAYER_NAME = 'e2e:parzellen'
const LAYER_LABEL = 'e2e wms parzellen'
// Bern: a view at z12 is about 11 km wide
const CENTER = '46.948,7.447'
const MAP_URL = `/data/projects/${E2E_PROJECT_ID}`

const EXCEPTION =
  '<?xml version="1.0" encoding="UTF-8"?>' +
  '<ServiceExceptionReport version="1.3.0">' +
  '<ServiceException exceptionCode="LayerNotDefined">e2e: the layer is not defined</ServiceException>' +
  '</ServiceExceptionReport>'

type StoreSnapshot = {
  regions: {
    name: string
    status: string
    total: number
    done: number
    failed: number
    layers: {
      kind?: string
      label: string
      level: number
      sourceKey: string
      layerId?: string
      wms?: { layers: string; transparent: boolean }
    }[]
    last_refreshed_at: number | null
  }[]
  tiles: number
}

const readStore = (page: Page): Promise<StoreSnapshot> =>
  page.evaluate(
    async () =>
      new Promise((resolve, reject) => {
        const opening = indexedDB.open('ps-offline-maps')
        opening.onerror = () => reject(opening.error)
        opening.onsuccess = () => {
          const db = opening.result
          const tx = db.transaction(['regions', 'tiles'], 'readonly')
          const regions = tx.objectStore('regions').getAll()
          const tiles = tx.objectStore('tiles').count()
          tx.oncomplete = () => {
            db.close()
            resolve({ regions: regions.result, tiles: tiles.result })
          }
        }
      }),
  ) as Promise<StoreSnapshot>

async function ensureE2eData() {
  const userId = await ensureUser({
    email: E2E_EMAIL,
    password: E2E_PASSWORD,
    name: 'E2E Offline Maps WMS',
  })

  await ensureProjectFixture({
    projectId: E2E_PROJECT_ID,
    projectName: 'e2e_offline_maps_wms_project',
    placeLevelId: E2E_PLACE_LEVEL_ID,
    subprojectId: E2E_SUBPROJECT_ID,
    subprojectName: 'e2e_offline_maps_wms_subproject',
    placeId: E2E_PLACE_ID,
    placeName: 'e2e offline maps wms population',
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

    -- a WMS service the project allows to download, and one transparent layer
    -- the service's label is generated from its url
    INSERT INTO wms_services (wms_service_id, project_id, url, version, info_format, info_formats, image_format, image_formats, offline_allowed)
    VALUES ('${E2E_SERVICE_ID}', '${E2E_PROJECT_ID}', '${WMS_URL}', '1.3.0', 'application/json', '["application/json"]', 'image/png', '["image/png"]', TRUE)
    ON CONFLICT (wms_service_id) DO NOTHING;
    UPDATE wms_services
    SET url = '${WMS_URL}', version = '1.3.0', image_format = 'image/png', offline_allowed = TRUE, offline_max_days = NULL, offline_max_zoom = NULL, offline_max_tiles = NULL
    WHERE wms_service_id = '${E2E_SERVICE_ID}';

    INSERT INTO wms_layers (wms_layer_id, project_id, wms_service_id, wms_service_layer_name, label)
    VALUES ('${E2E_LAYER_ID}', '${E2E_PROJECT_ID}', '${E2E_SERVICE_ID}', '${LAYER_NAME}', '${LAYER_LABEL}')
    ON CONFLICT (wms_layer_id) DO NOTHING;
    UPDATE wms_layers
    SET wms_service_id = '${E2E_SERVICE_ID}', wms_service_layer_name = '${LAYER_NAME}', label = '${LAYER_LABEL}'
    WHERE wms_layer_id = '${E2E_LAYER_ID}';

    INSERT INTO layer_presentations (layer_presentation_id, project_id, wms_layer_id, active, opacity_percent, grayscale, transparent, max_zoom, min_zoom)
    VALUES ('${E2E_PRESENTATION_ID}', '${E2E_PROJECT_ID}', '${E2E_LAYER_ID}', TRUE, 100, FALSE, TRUE, 19, 0)
    ON CONFLICT (layer_presentation_id) DO NOTHING;
    UPDATE layer_presentations
    SET transparent = TRUE
    WHERE layer_presentation_id = '${E2E_PRESENTATION_ID}';
  `)
}

// the WMS server: one png for every GetMap tile, an etag so a refresh can
// 304 — or, on cue, an exception report with status 200
const wmsRoute = async (page: Page, png: Buffer) => {
  const requests = {
    getmap: 0,
    urls: [] as string[],
    // what the server answers from now on
    failing: false,
  }
  await page.route('**/e2e-wms-offline**', async (route) => {
    const request = route.request()
    if (!request.url().includes('GetMap')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ features: [] }),
      })
    }
    requests.getmap++
    requests.urls.push(request.url())
    if (new URL(request.url()).searchParams.get('crs') === 'EPSG:3857') {
      return route.fulfill({ contentType: 'text/xml', body: '<ServiceExceptionReport><ServiceException code="InvalidSRS">Unsupported CRS</ServiceException></ServiceExceptionReport>' })
    }
    if (requests.failing) {
      return route.fulfill({
        status: 200,
        contentType: 'text/xml',
        body: EXCEPTION,
      })
    }
    if (request.headers()['if-none-match']) {
      return route.fulfill({ status: 304 })
    }
    return route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: { etag: '"e2e-wms-tile"' },
      body: png,
    })
  })
  // the backgrounds must not reach the network either
  await page.route(
    /^(https?:\/\/)([a-z]\.)?(basemaps\.cartocdn\.com|tile\.openstreetmap\.org|wmts\.geo\.admin\.ch)/,
    (route) =>
      route.fulfill({ status: 200, contentType: 'image/png', body: png }),
  )
  return requests
}

test.describe('offline maps for WMS layers', () => {
  test.beforeAll(async () => {
    await ensureE2eData()
  })

  test('a WMS layer downloads, serves from the device, is asked first online, reports an exception, and follows a changed configuration', async ({
    page,
    context,
  }) => {
    test.setTimeout(360_000)
    const png = await readFile('public/icon_192.png')
    const requests = await wmsRoute(page, png)
    await login(page, E2E_EMAIL, E2E_PASSWORD)

    // a fresh browser context: nothing downloaded from an earlier run
    await page.goto(
      `${MAP_URL}?panes=map&layers=${E2E_PRESENTATION_ID}&c=${CENTER}&z=12`,
    )

    // the layer draws from the network, through the offline layer
    const map = page.locator('#map')
    const wmsTiles = map.locator(
      'img.leaflet-tile[data-tile-url*="e2e-wms-offline"]',
    )
    await expect(wmsTiles.first()).toBeVisible({ timeout: 120_000 })
    await expect
      .poll(
        () =>
          map
            .locator(
              'img.leaflet-tile-loaded[data-tile-url*="e2e-wms-offline"]',
            )
            .count(),
        {
          timeout: 120_000,
        },
      )
      .toBeGreaterThan(0)
    expect(await wmsTiles.first().getAttribute('src')).toMatch(/^blob:/)
    // the request is the one Leaflet makes for a WMS
    expect(requests.urls[0]).toContain('request=GetMap')
    expect(new URL(requests.urls[0]).searchParams.get('layers')).toBe(
      LAYER_NAME,
    )
    expect(new URL(requests.urls[0]).searchParams.get('transparent')).toBe(
      'true',
    )
    expect(new URL(requests.urls[0]).searchParams.get('bbox')).not.toBeNull()

    // the drawer's section leads into the download view
    const drawer = page.locator('.map-layers-drawer')
    await drawer
      .getByRole('button', { name: 'Download map area', exact: true })
      .dispatchEvent('click')
    await expect(page).toHaveURL(/leftMapDrawerTab=offline-maps/)
    await expect(
      drawer.getByRole('tab', { name: 'Download', exact: true }),
    ).toHaveAttribute('aria-selected', 'true')

    // the active WMS layer starts ticked, at level 17: lower it to 12 so the
    // download stays small. It names its service
    const layerBox = drawer.locator('div', { hasText: LAYER_LABEL }).last()
    await expect(layerBox.getByRole('checkbox')).toBeChecked()
    // it names its service's host
    await expect(drawer.getByText('WMS · localhost:5176')).toBeVisible()
    for (let i = 0; i < 5; i++) {
      await drawer.getByRole('button', { name: 'Lower the level' }).click()
    }
    await expect(drawer.getByText('up to level 12')).toBeVisible()
    await expect(drawer.getByText(/Total: \d+ tiles/)).toBeVisible()

    // the view measured the layer on a sample: five tiles of the view were
    // asked for before anything was downloaded
    await expect
      .poll(() => requests.getmap, { timeout: 60_000 })
      .toBeGreaterThanOrEqual(5)

    const beforeDownload = requests.getmap
    await drawer.getByRole('button', { name: 'Download', exact: true }).click()
    await expect(
      drawer.getByRole('tab', { name: 'Downloaded', exact: true }),
    ).toHaveAttribute('aria-selected', 'true', { timeout: 30_000 })
    await expect(drawer.getByText(`${LAYER_LABEL} · Level 12`)).toBeVisible({
      timeout: 60_000,
    })
    await expect
      .poll(async () => (await readStore(page)).regions[0]?.status, {
        timeout: 60_000,
      })
      .toBe('ready')

    // the download asked for the planned tiles, each as the map layer would
    const stored = await readStore(page)
    expect(stored.regions).toHaveLength(1)
    expect(stored.regions[0].layers[0]).toMatchObject({
      kind: 'wms',
      label: LAYER_LABEL,
      level: 12,
      layerId: E2E_LAYER_ID,
      wms: { layers: LAYER_NAME, transparent: true },
    })
    expect(stored.regions[0].failed).toBe(0)
    expect(stored.tiles).toBe(stored.regions[0].total)
    expect(stored.tiles).toBeGreaterThan(10)
    const downloadUrls = requests.urls.slice(beforeDownload)
    expect(downloadUrls.length).toBeGreaterThanOrEqual(stored.tiles)
    for (const url of downloadUrls) {
      const params = new URL(url).searchParams
      expect(params.get('request')).toBe('GetMap')
      expect(params.get('layers')).toBe(LAYER_NAME)
      expect(params.get('version')).toBe('1.3.0')
      expect(params.get('crs')).toBe('EPSG:4326')
      expect(params.get('bbox')).toMatch(/^[\d.,-]+$/)
    }

    // the device only: every tile of the layer comes from the store
    const networkBefore = requests.getmap
    await drawer
      .getByRole('switch', { name: 'Load maps from this device only' })
      .click()
    await page.waitForTimeout(1500)
    expect(requests.getmap).toBe(networkBefore)
    await expect(
      map
        .locator('img.leaflet-tile-loaded[data-tile-url*="e2e-wms-offline"]')
        .first(),
    ).toBeVisible()
    expect(await map.locator('img.leaflet-tile-missing').count()).toBe(0)

    // online again, the WMS is asked first: its pictures change
    await drawer
      .getByRole('switch', { name: 'Load maps from this device only' })
      .click()
    await expect
      .poll(() => requests.getmap, { timeout: 30_000 })
      .toBeGreaterThan(networkBefore)

    // offline, the map serves the layer from the device and asks for nothing.
    // The requests the online layer had started before the connection went
    // are still being counted: let them settle before the count is taken
    await context.setOffline(true)
    const pill = page.getByRole('status').filter({ hasText: 'Offline' })
    await expect(pill).toBeVisible({ timeout: 60_000 })
    await expect(pill).toContainText('«')
    await expect
      .poll(
        async () => {
          const before = requests.getmap
          await page.waitForTimeout(700)
          return requests.getmap - before
        },
        { timeout: 30_000 },
      )
      .toBe(0)
    const offlineRequests = requests.getmap
    await page.waitForTimeout(1500)
    expect(requests.getmap).toBe(offlineRequests)
    await expect(
      map
        .locator('img.leaflet-tile-loaded[data-tile-url*="e2e-wms-offline"]')
        .first(),
    ).toBeVisible({ timeout: 60_000 })
    expect(await map.locator('img.leaflet-tile-missing').count()).toBe(0)
    await context.setOffline(false)

    // the server fails: an exception report with status 200. The layer
    // reports it from the answer it already read — one retry per tile, no
    // third request for the body — and the device answers
    const tabDownloaded = drawer.getByRole('tab', {
      name: 'Downloaded',
      exact: true,
    })
    if ((await tabDownloaded.getAttribute('aria-selected')) !== 'true') {
      await tabDownloaded.click()
    }
    requests.failing = true
    // a change of state redraws the layer: online, it asks the server first
    const deviceOnly = drawer.getByRole('switch', {
      name: 'Load maps from this device only',
    })
    await deviceOnly.click()
    await page.waitForTimeout(500)
    const failingBefore = requests.getmap
    await deviceOnly.click()
    await expect(
      page.getByText("Fehler beim Laden der Bild-Karte 'e2e wms parzellen'"),
    ).toBeVisible({ timeout: 60_000 })
    await expect(page.getByText('e2e: the layer is not defined')).toBeVisible()
    await page.waitForTimeout(2000)
    const visible = await wmsTiles.count()
    expect(visible).toBeGreaterThan(0)
    expect(requests.getmap - failingBefore).toBeLessThanOrEqual(2 * visible + 2)
    // the stored tiles stand in for the ones the server did not deliver
    await expect
      .poll(() => map.locator('img.leaflet-tile-missing').count(), {
        timeout: 30_000,
      })
      .toBe(0)
    requests.failing = false

    // a changed configuration: the layer is no longer transparent
    psql(`
      SET electric.syncing TO 'true';
      UPDATE layer_presentations SET transparent = FALSE
      WHERE layer_presentation_id = '${E2E_PRESENTATION_ID}';
    `)
    await expect(drawer.getByText('Layer changed – refresh')).toBeVisible({
      timeout: 60_000,
    })
    const keyBefore = (await readStore(page)).regions[0].layers[0].sourceKey
    const refreshBefore = requests.getmap
    await drawer.getByRole('button', { name: 'Refresh' }).click()
    await expect
      .poll(async () => (await readStore(page)).regions[0]?.status, {
        timeout: 60_000,
      })
      .toBe('ready')
    const refreshed = (await readStore(page)).regions[0]
    expect(refreshed.layers[0].sourceKey).not.toBe(keyBefore)
    expect(refreshed.layers[0].wms?.transparent).toBe(false)
    expect(refreshed.failed).toBe(0)
    expect(requests.getmap).toBeGreaterThan(refreshBefore)
    // every request of the refresh asks as the layer of today
    for (const url of requests.urls.slice(refreshBefore)) {
      expect(new URL(url).searchParams.get('transparent')).toBe('false')
    }
    await expect(drawer.getByText('Layer changed – refresh')).toHaveCount(0)
    await psql(`
      SET electric.syncing TO 'true';
      UPDATE layer_presentations SET transparent = TRUE
      WHERE layer_presentation_id = '${E2E_PRESENTATION_ID}';
    `)

    // removal frees the store
    await drawer.getByRole('button', { name: 'Remove' }).click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Remove' })
      .click()
    await expect
      .poll(async () => readStore(page), { timeout: 30_000 })
      .toEqual({ regions: [], tiles: 0 })
  })
})
