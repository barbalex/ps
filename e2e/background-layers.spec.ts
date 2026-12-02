import { test, expect, type Page } from '@playwright/test'
import { login } from './helpers.ts'

const PLACES_URL =
  '/data/projects/018cfcf7-6424-7000-a100-851c5cc2c878/subprojects/018cfd27-ee92-7000-b678-e75497d6c60e/places'
const COLOUR = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const GREY = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const DARK = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
const IMAGERY = 'dddddddd-dddd-dddd-dddd-dddddddddddd'
const TLM = '22222222-2222-2222-2222-222222222222'
const BERN = '46.948,7.447'

const visit = (page: Page, id?: string, centre = BERN, zoom = 12) =>
  page.goto(
    `${PLACES_URL}?panes=map&c=${centre}&z=${zoom}${id ? `&layers=${id}` : ''}`,
  )
const tiles = (page: Page, source: string) =>
  page.locator(`img.leaflet-tile-loaded[data-tile-url*="${source}"]`)
const pick = (page: Page, name: string) =>
  page
    .locator('.map-layers-drawer')
    .getByRole('button', { name, exact: true })
    .click()

test.use({ locale: 'de-CH' })

test.beforeEach(async ({ page }) => {
  // Distinct solid colours make the actual painted outline testable without
  // comparing snapshots of a live provider's changing cartography.
  await page.route(
    /^https:\/\/(?:wmts\.geo\.admin\.ch|(?:[a-z]\.)?(?:basemaps\.cartocdn\.com|tile\.openstreetmap\.org)|ibasemaps-api\.arcgis\.com)\//,
    (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="${route.request().url().includes('wmts.geo.admin.ch') ? '#ff0000' : '#00ff00'}"/></svg>`,
      }),
  )
  await login(page, 'test@test.ch', 'test-test-2026')
})

test('all eight backgrounds draw their Swiss map in Bern; transparent maps keep their underlay', async ({
  page,
}) => {
  await visit(page, COLOUR)
  let outsideRequests = 0
  page.on('request', (req) => {
    if (
      /tile\.openstreetmap\.org|basemaps\.cartocdn\.com|ibasemaps-api\.arcgis\.com/.test(
        req.url(),
      )
    )
      outsideRequests++
  })
  for (const [label, source] of [
    ['Landeskarte farb', 'pixelkarte-farbe/'],
    ['Landeskarte grau', 'pixelkarte-grau/'],
    ['Landeskarte dunkel', 'pixelkarte-grau/'],
    ['Landeskarte Winter', 'pixelkarte-farbe-winter/'],
    ['Luftbild', 'ch.swisstopo.swissimage/'],
  ]) {
    await pick(page, label)
    await expect(tiles(page, source).first()).toBeVisible()
  }
  expect(outsideRequests).toBe(0)
  await expect(page.locator('.leaflet-control-attribution')).toContainText(
    'swisstopo',
  )
  await expect(page).toHaveURL(new RegExp(`layers=${IMAGERY}(&|$)`))

  for (const [label, source, under] of [
    ['TLM-Karte farb', 'swisstlm3d-karte-farbe/', 'tile.openstreetmap.org'],
    ['TLM-Karte grau', 'swisstlm3d-karte-grau/', 'light_all/'],
    [
      'Relief (Leichte Basiskarte)',
      'leichte-basiskarte_reliefschattierung/',
      'light_all/',
    ],
  ]) {
    await pick(page, label)
    await expect(tiles(page, source).first()).toBeVisible()
    await expect(tiles(page, under).first()).toBeVisible()
  }
})

test('theme changes invert the Swiss grey map; an explicit choice persists', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await visit(page)
  const inverted = page
    .locator('.ps-offline-tiles-inverted')
    .filter({ has: tiles(page, 'pixelkarte-grau/') })
  await expect(inverted).toHaveCSS('filter', 'invert(1)', { timeout: 60_000 })
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(tiles(page, 'pixelkarte-grau/').first()).toBeVisible()
  await expect(inverted).toHaveCount(0)

  await pick(page, 'Landeskarte dunkel')
  await expect(inverted).toHaveCSS('filter', 'invert(1)')
  expect(
    await page.evaluate(() => localStorage.getItem('mapLayerSortingAtom')),
  ).toContain(DARK)
  await page.reload()
  await expect(inverted).toHaveCSS('filter', 'invert(1)', { timeout: 60_000 })
  await pick(page, 'Landeskarte farb')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(tiles(page, 'pixelkarte-farbe/').first()).toBeVisible()
})

test('outside Switzerland a shared imagery link draws Esri when configured, otherwise OSM', async ({
  page,
}) => {
  await visit(page, IMAGERY, '48.857,2.352')
  const attribution = page.locator('.leaflet-control-attribution')
  await expect(attribution).toContainText(/Powered by Esri|OpenStreetMap/, {
    timeout: 90_000,
  })
  const esri = (await attribution.innerText()).includes('Powered by Esri')
  await expect(
    tiles(
      page,
      esri ? 'ibasemaps-api.arcgis.com' : 'tile.openstreetmap.org',
    ).first(),
  ).toBeVisible()
  await expect(tiles(page, 'wmts.geo.admin.ch')).toHaveCount(0)
  await pick(page, 'Landeskarte grau')
  await expect(page).toHaveURL(new RegExp(`layers=${GREY}(&|$)`))
  await expect(tiles(page, 'light_all/').first()).toBeVisible()
  await expect(attribution).not.toContainText('Powered by Esri')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page).toHaveURL(new RegExp(`layers=${DARK}(&|$)`))
  await expect(tiles(page, 'dark_all/').first()).toBeVisible()
})

test('both sources draw the same border tile; only the Swiss side is painted by the opaque cover', async ({
  page,
}) => {
  await visit(page, COLOUR, '47.59,7.62', 11)
  // Basel (CH) and Lörrach (DE) both lie on tile 1067/715 at z11.
  const swiss = tiles(page, '3857/11/1067/715.jpeg')
  await expect(swiss).toBeVisible({ timeout: 60_000 })
  await expect(
    tiles(page, 'tile.openstreetmap.org/11/1067/715.png'),
  ).toBeVisible()
  const tile = await swiss.boundingBox()
  expect(tile).not.toBeNull()
  const { x, y } = tile!
  const image = await page.screenshot({
    style:
      '.leaflet-control-container, .map-layers-drawer, .leaflet-overlay-pane { visibility: hidden !important }',
  })
  const pixels = await page.evaluate(
    async ({ image, x, y }) => {
      const blob = await (await fetch(`data:image/png;base64,${image}`)).blob()
      const bitmap = await createImageBitmap(blob)
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      return [
        [44, 170],
        [155, 45],
      ].map(([dx, dy]) =>
        Array.from(
          ctx.getImageData(Math.round(x + dx), Math.round(y + dy), 1, 1).data,
        ).slice(0, 3),
      )
    },
    { image: image.toString('base64'), x, y },
  )
  expect(pixels).toEqual([
    [255, 0, 0],
    [0, 255, 0],
  ])
})

test('the transparent cover starts at z9 and leaves the source in place', async ({
  page,
}) => {
  const requests: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('swisstlm3d-karte-farbe')) requests.push(req.url())
  })
  await visit(page, TLM, BERN, 8)
  await expect(tiles(page, 'tile.openstreetmap.org/8/').first()).toBeVisible({
    timeout: 60_000,
  })
  await visit(page, TLM, BERN, 9)
  await expect(
    tiles(page, 'swisstlm3d-karte-farbe/default/current/3857/9/').first(),
  ).toBeVisible()
  await expect(tiles(page, 'tile.openstreetmap.org/9/').first()).toBeVisible()
  expect(requests.some((url) => url.includes('/3857/8/'))).toBe(false)
})
