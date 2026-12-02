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
 * Offline maps (see offline-maps-proposal.md):
 * - the download view of the layer drawer downloads the current view's tiles
 *   of a project tile layer into the browser's offline maps store,
 * - with "load maps from this device only" the layer answers from the store:
 *   no tile request leaves the browser, and a level beyond the download is
 *   scaled up from a stored parent,
 * - offline, the map does the same by itself,
 * - the "Downloaded" tab refreshes an area (a 304 renews it) and removes it.
 *
 * The tile server is routed in the page: the dev stack serves plain http,
 * and the route counts what the browser asks for. The store is read through
 * IndexedDB directly.
 */

const E2E_EMAIL =
  process.env.E2E_EMAIL ?? `e2e-offline-maps-${Date.now()}@test.ch`
const E2E_PASSWORD = process.env.E2E_PASSWORD ?? 'e2e-test-password-123'

const E2E_PROJECT_ID = '62000000-0000-7000-8000-000000000001'
const E2E_PLACE_LEVEL_ID = '62000000-0000-7000-8000-000000000002'
const E2E_SUBPROJECT_ID = '62000000-0000-7000-8000-000000000003'
const E2E_PLACE_ID = '62000000-0000-7000-8000-000000000004'
const E2E_TILE_LAYER_ID = '62000000-0000-7000-8000-000000000005'
const E2E_PRESENTATION_ID = '62000000-0000-7000-8000-000000000006'

const TILE_URL = 'http://localhost:5176/e2e-tiles/{z}/{x}/{y}.png'
const OSM_LAYER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
// Bern: a view at z12 is about 11 km wide
const CENTER = '46.948,7.447'
const MAP_URL = `/data/projects/${E2E_PROJECT_ID}`

type StoreSnapshot = {
  regions: {
    name: string
    status: string
    total: number
    done: number
    failed: number
    layers: { level: number; template: string }[]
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
    name: 'E2E Offline Maps',
  })

  await ensureProjectFixture({
    projectId: E2E_PROJECT_ID,
    projectName: 'e2e_offline_maps_project',
    placeLevelId: E2E_PLACE_LEVEL_ID,
    subprojectId: E2E_SUBPROJECT_ID,
    subprojectName: 'e2e_offline_maps_subproject',
    placeId: E2E_PLACE_ID,
    placeName: 'e2e offline maps population',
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

    -- a project tile layer the project allows to download
    INSERT INTO tile_layers (tile_layer_id, project_id, label, url_template, offline_allowed)
    VALUES ('${E2E_TILE_LAYER_ID}', '${E2E_PROJECT_ID}', 'e2e offline tiles', '${TILE_URL}', TRUE)
    ON CONFLICT (tile_layer_id) DO NOTHING;
    UPDATE tile_layers
    SET url_template = '${TILE_URL}', offline_allowed = TRUE, offline_max_days = NULL, offline_max_zoom = NULL, offline_max_tiles = NULL
    WHERE tile_layer_id = '${E2E_TILE_LAYER_ID}';

    INSERT INTO layer_presentations (layer_presentation_id, tile_layer_id, project_id, active, opacity_percent, grayscale, transparent, max_zoom, min_zoom)
    VALUES ('${E2E_PRESENTATION_ID}', '${E2E_TILE_LAYER_ID}', '${E2E_PROJECT_ID}', TRUE, 100, FALSE, TRUE, 19, 0)
    ON CONFLICT (layer_presentation_id) DO NOTHING;
  `)
}

// the tile server: one png for every tile, an etag so a refresh can 304
const tileRoute = async (page: Page, png: Buffer) => {
  const requests = { tiles: 0, conditional: 0, urls: [] as string[], osm: 0 }
  await page.route(
    /\/e2e-tiles\/|^https:\/\/wmts\.geo\.admin\.ch\//,
    async (route) => {
      requests.tiles++
      requests.urls.push(route.request().url())
      const request = route.request()
      if (request.headers()['if-none-match']) {
        requests.conditional++
        return route.fulfill({ status: 304 })
      }
      return route.fulfill({
        status: 200,
        contentType: 'image/png',
        headers: {
          etag: '"e2e-tile"',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'ETag',
        },
        body: png,
      })
    },
  )
  // the backgrounds must not reach the network either
  await page.route(
    /^(https?:\/\/)([a-z]\.)?(basemaps\.cartocdn\.com|tile\.openstreetmap\.org)/,
    (route) => {
      if (route.request().url().includes('tile.openstreetmap.org'))
        requests.osm++
      return route.fulfill({ status: 200, contentType: 'image/png', body: png })
    },
  )
  return requests
}

test.describe('offline maps', () => {
  test.beforeAll(async () => {
    await ensureE2eData()
  })

  test('the download view downloads the view, the device serves it, a refresh renews it and removal frees it', async ({
    page,
    context,
  }) => {
    test.setTimeout(300_000)
    const png = await readFile('public/icon_192.png')
    const requests = await tileRoute(page, png)
    await login(page, E2E_EMAIL, E2E_PASSWORD)

    // a fresh browser context: nothing downloaded from an earlier run
    await page.goto(
      `${MAP_URL}?panes=map&layers=${OSM_LAYER_ID},${E2E_PRESENTATION_ID}&c=${CENTER}&z=12`,
    )

    // the layer draws from the network
    const map = page.locator('#map')
    await expect(map.locator('img.leaflet-tile-loaded').first()).toBeVisible({
      timeout: 120_000,
    })
    // the layer's rows arrive with the initial sync of a fresh user: wait
    // for its tiles, not only for the background's
    await expect
      .poll(
        () => requests.urls.filter((url) => url.includes('/e2e-tiles/')).length,
        { timeout: 120_000 },
      )
      .toBeGreaterThan(0)
    const colourTiles = map.locator(
      'img.leaflet-tile-loaded[data-tile-url*="wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/"]',
    )
    await expect(colourTiles.first()).toBeVisible()
    expect(requests.osm).toBe(0)
    const beforeDownload = requests.tiles

    // the drawer's section leads into the download view
    const drawer = page.locator('.map-layers-drawer')
    await drawer
      .getByRole('button', { name: 'Download map area', exact: true })
      .dispatchEvent('click')
    await expect(page).toHaveURL(/leftMapDrawerTab=offline-maps/)
    await expect(
      drawer.getByRole('tab', { name: 'Download', exact: true }),
    ).toHaveAttribute('aria-selected', 'true')

    // Both the project layer and the Swiss part of the background download.
    for (const label of ['e2e offline tiles', 'National map, colour']) {
      const checkbox = page.getByRole('checkbox', {
        name: label,
        exact: true,
      })
      await expect(checkbox).toBeChecked()
      const row = drawer
        .locator('div[class*="_layer_"]')
        .filter({ has: checkbox })
      if (label === 'National map, colour') {
        await expect(row).toContainText(/OpenStreetMap.*outside Switzerland/i)
      }
      for (let i = 0; i < 5; i++) {
        await row.getByRole('button', { name: 'Lower the level' }).click()
      }
      await expect(row.getByText('up to level 12')).toBeVisible()
    }
    await expect(drawer.getByText(/Total: \d+ tiles/)).toBeVisible()

    await drawer.getByRole('button', { name: 'Download', exact: true }).click()
    // the view switches to what is downloaded once the download runs
    await expect(
      drawer.getByRole('tab', { name: 'Downloaded', exact: true }),
    ).toHaveAttribute('aria-selected', 'true', { timeout: 30_000 })
    await expect(drawer.getByText('e2e offline tiles · Level 12')).toBeVisible({
      timeout: 60_000,
    })
    await expect
      .poll(async () => (await readStore(page)).regions[0]?.status, {
        timeout: 60_000,
      })
      .toBe('ready')

    // the download fetched what was not on screen yet
    expect(requests.tiles).toBeGreaterThan(beforeDownload)
    const stored = await readStore(page)
    expect(stored.regions).toHaveLength(1)
    expect(stored.regions[0].layers.map(({ level }) => level)).toEqual([12, 12])
    expect(stored.regions[0].layers.map(({ template }) => template)).toEqual(
      expect.arrayContaining([
        TILE_URL,
        expect.stringContaining('ch.swisstopo.pixelkarte-farbe/'),
      ]),
    )
    expect(stored.regions[0].failed).toBe(0)
    expect(stored.tiles).toBe(stored.regions[0].total)
    expect(stored.tiles).toBeGreaterThan(10)
    const downloadedAt = stored.regions[0].last_refreshed_at
    // the device only: every tile of the layer comes from the store
    const networkBefore = requests.tiles
    await drawer
      .getByRole('switch', { name: 'Load maps from this device only' })
      .click()
    await expect(colourTiles.first()).toHaveAttribute('src', /^blob:/)
    await page.waitForTimeout(1000)
    expect(requests.tiles).toBe(networkBefore)
    expect(await map.locator('img.leaflet-tile-missing').count()).toBe(0)

    // one level beyond the download: the stored parents, scaled up
    await page.goto(
      `${MAP_URL}?panes=map&layers=${OSM_LAYER_ID},${E2E_PRESENTATION_ID}&c=${CENTER}&z=13&leftMapDrawerTab=offline-maps`,
    )
    await expect(
      map.locator('img.leaflet-tile.offline-tile-scaled').first(),
    ).toBeVisible({
      timeout: 60_000,
    })
    await page.waitForTimeout(1000)
    // nothing is asked for the map — only the download view's probe, one
    // tile at zoom 0, since the view mounted again with the reload
    const afterReload = requests.urls.slice(networkBefore)
    expect(afterReload.every((url) => /\/0\/0\/0\.(png|jpeg)$/.test(url))).toBe(
      true,
    )
    // the pill names the state and the area
    const devicePill = page
      .getByRole('status')
      .filter({ hasText: 'device only' })
    await expect(devicePill).toContainText('«')

    // a click on the pill is not a click on the map: the button works and the
    // info tool stays shut
    await devicePill.getByRole('button', { name: 'Downloaded maps' }).click()
    await expect(
      page
        .locator('.map-layers-drawer')
        .getByRole('tab', { name: 'Downloaded', exact: true }),
    ).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('.map-info-drawer')).toBeHidden()

    // offline, the map does the same by itself: two failed probes make the
    // state offline, the layers redraw from the store and ask for nothing
    await drawer
      .getByRole('switch', { name: 'Load maps from this device only' })
      .click()
    await page.waitForTimeout(500)
    await context.setOffline(true)
    const offlineRequests = requests.tiles
    const pill = page.getByRole('status').filter({ hasText: 'Offline' })
    await expect(pill).toBeVisible({ timeout: 60_000 })
    await expect(pill).toContainText('«')
    await page.waitForTimeout(1500)
    expect(requests.tiles).toBe(offlineRequests)
    await expect(map.locator('img.leaflet-tile-loaded').first()).toBeVisible()
    expect(await map.locator('img.leaflet-tile-missing').count()).toBe(0)
    await context.setOffline(false)

    // back online with a loaded page: the refresh renews the area with a 304
    await page.goto(
      `${MAP_URL}?panes=map&layers=${OSM_LAYER_ID},${E2E_PRESENTATION_ID}&c=${CENTER}&z=12&leftMapDrawerTab=offline-maps`,
    )
    const tabDownloaded = page
      .locator('.map-layers-drawer')
      .getByRole('tab', { name: 'Downloaded', exact: true })
    if ((await tabDownloaded.getAttribute('aria-selected')) !== 'true') {
      await tabDownloaded.click()
    }
    const conditionalBefore = requests.conditional
    await page
      .locator('.map-layers-drawer')
      .getByRole('button', { name: 'Refresh' })
      .click()
    await expect
      .poll(async () => (await readStore(page)).regions[0].last_refreshed_at, {
        timeout: 60_000,
      })
      .toBeGreaterThan(downloadedAt as number)
    expect(requests.conditional - conditionalBefore).toBe(stored.tiles)

    // removal frees the store
    await page
      .locator('.map-layers-drawer')
      .getByRole('button', { name: 'Remove' })
      .click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Remove' })
      .click()
    await expect
      .poll(async () => readStore(page), { timeout: 30_000 })
      .toEqual({ regions: [], tiles: 0 })
    await expect(page.getByText('No map area downloaded yet.')).toBeVisible()
  })
})
