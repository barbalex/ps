import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, test, type BrowserContext } from '@playwright/test'
import {
  ensureProjectFixture,
  ensureUser,
  grantRoles,
  login,
  psql,
} from './helpers.ts'

// Run with a fresh `npm run build` and the local dev stack:
// PS_E2E_BUILT_APP=1 npx playwright test e2e/marker-symbols.spec.ts
test.skip(
  !process.env.PS_E2E_BUILT_APP,
  'Requires the production build in frontend/dist',
)

const email = 'e2e-marker-symbols@test.ch'
const password = 'e2e-test-password-123'
const id = (number: number) =>
  `dabcde00-0000-7000-8000-${String(number).padStart(12, '0')}`
const projectId = id(1),
  subprojectId = id(2),
  placeId = id(3)
const own = id(5),
  upload = id(6),
  ownDisplay = id(7),
  uploadedDisplay = id(8)
const map = `/data/projects/${projectId}/subprojects/${subprojectId}?panes=map&c=46.95%2C7.43&z=15&layers=`
const projectOrigin = 'http://localhost:5176'
const dist = resolve(process.env.PS_E2E_DIST ?? 'frontend/dist')
const assetDir = join(dist, 'assets/marker-symbols')
const markerAsset = '/assets/marker-symbols/'

test.beforeAll(async () => {
  const userId = await ensureUser({
    email,
    password,
    name: 'E2E Marker Symbols',
  })
  await ensureProjectFixture({
    projectId,
    subprojectId,
    placeId,
    placeLevelId: id(4),
    projectName: 'e2e marker symbols',
    subprojectName: 'Marker species',
    placeName: 'Marker site',
  })
  psql(`
    SET electric.syncing = 'true';
    UPDATE places SET geometry = ST_GeomFromText('GEOMETRYCOLLECTION(POINT(7.43 46.95))', 4326)
    WHERE place_id = '${placeId}';
    INSERT INTO vector_layers (vector_layer_id, project_id, type, name, own_table, own_table_level)
    VALUES ('${own}', '${projectId}', 'own', 'PetSites', 'places', 1),
           ('${upload}', '${projectId}', 'upload', 'RocketSites', NULL, NULL)
    ON CONFLICT DO NOTHING;
    INSERT INTO vector_layer_geoms (vector_layer_geom_id, vector_layer_id, geometry)
    VALUES ('${id(9)}', '${upload}', ST_GeomFromText('GEOMETRYCOLLECTION(POINT(7.431 46.951))', 4326))
    ON CONFLICT DO NOTHING;
    INSERT INTO layer_presentations (layer_presentation_id, vector_layer_id, project_id, active, cluster_markers)
    VALUES ('${id(10)}', '${own}', '${projectId}', FALSE, FALSE),
           ('${id(11)}', '${upload}', '${projectId}', FALSE, FALSE)
    ON CONFLICT DO NOTHING;
    INSERT INTO vector_layer_displays (vector_layer_display_id, vector_layer_id)
    VALUES ('${ownDisplay}', '${own}'), ('${uploadedDisplay}', '${upload}')
    ON CONFLICT DO NOTHING;
    UPDATE vector_layer_displays SET marker_type = 'marker',
      marker_symbol = CASE WHEN vector_layer_id = '${own}' THEN 'MdPets' ELSE 'MdRocketLaunch' END
    WHERE vector_layer_id IN ('${own}', '${upload}');
  `)
  await grantRoles({
    email,
    userId,
    projectId,
    subprojectIds: [subprojectId],
    placeIds: [placeId],
    role: 'design',
  })
})

test('only synced marker shards are downloaded, and both hidden layers render on a cold offline start', async ({
  playwright,
}, testInfo) => {
  const names = readdirSync(assetDir)
  const shards = names.filter((file) => file.startsWith('shard-'))
  expect(shards).toHaveLength(64)
  const needed = shards
    .filter((file) => {
      const trees = JSON.parse(readFileSync(join(assetDir, file), 'utf8'))
      return trees.MdPets || trees.MdRocketLaunch
    })
    .sort()
  expect(needed).toHaveLength(2)
  const downloads = new Set<string>()
  const profile = testInfo.outputPath('chromium-profile')
  // Test the production files, not Vite's development transforms. Count
  // requests at the server: page.on('request') would miss worker precaching.
  const { preview } = await import('vite')
  let denyNetwork = false
  const server = await preview({
    configFile: false,
    root: 'frontend',
    build: { outDir: dist },
    logLevel: 'silent',
    preview: {
      host: '127.0.0.1',
      port: 0,
      headers: { 'Cache-Control': 'no-store' },
    },
    plugins: [
      {
        name: 'observe-marker-downloads',
        configurePreviewServer(server) {
          server.middlewares.use((request, response, next) => {
            if (denyNetwork) {
              response.writeHead(503).end()
              return
            }
            const path = new URL(request.url!, projectOrigin).pathname
            if (path.startsWith(markerAsset))
              downloads.add(path.slice(markerAsset.length))
            next()
          })
        },
      },
    ],
  })
  const address = server.httpServer.address()
  if (!address || typeof address === 'string')
    throw new Error('No preview port')
  // Dev auth trusts localhost:5176. Remap that port for this Chromium only;
  // auth, PostgREST and Electric use their normal localhost ports. No external
  // hosts (or production services) are accessible to this profile.
  const launch = () =>
    playwright.chromium.launchPersistentContext(profile, {
      baseURL: projectOrigin,
      ignoreHTTPSErrors: true,
      args: [
        '--no-proxy-server',
        `--host-resolver-rules=MAP localhost:5176 127.0.0.1:${address.port}, MAP localhost 127.0.0.1, MAP * ~NOTFOUND`,
      ],
    })
  let context: BrowserContext | undefined
  const errors = new Set<string>()
  try {
    context = await launch()
    let page = await context.newPage()
    await page.goto('/auth')
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    expect([...downloads]).toEqual([])

    await login(page, email, password)
    await page.goto(map)
    await expect(
      page.getByRole('button', { name: 'RocketSites', exact: true }),
    ).toBeVisible({ timeout: 90_000 })
    await expect(
      page.locator('.leaflet-PetSites-pane, .leaflet-RocketSites-pane'),
    ).toHaveCount(0)
    await expect
      .poll(
        () =>
          page.evaluate(async () =>
            (await (await caches.open('marker-symbols')).keys())
              .map((key) => new URL(key.url).pathname.split('/').pop())
              .sort(),
          ),
        { timeout: 60_000 },
      )
      .toEqual(needed)
    expect([...downloads].sort()).toEqual(needed)

    const cdp = await context.newCDPSession(page)
    await cdp.send('Network.clearBrowserCache')
    await context.close()
    denyNetwork = true
    context = await launch()
    await context.setOffline(true)
    page = await context.newPage()
    page.on('pageerror', (error) => errors.add(error.message))
    page.on('requestfailed', (request) => {
      if (request.url().startsWith(`${projectOrigin}/assets/`))
        errors.add(request.url())
    })
    await page.goto(`${map}${id(10)}%2C${id(11)}`)
    await expect(page.locator('#map .leaflet-container')).toBeVisible({
      timeout: 150_000,
    })
    // Distinctive paths, not just "some SVG": the own layer falls back to
    // MdPlace and an uploaded layer to a Leaflet pin if its symbol is absent.
    const paw = 'svg path[d^="M17.34 14.86"]'
    const rocket = 'svg path[d^="M9.19 6.35"]'
    await expect(
      page.locator(`.leaflet-marker-icon.marker-icon-clickable ${paw}`),
    ).toBeAttached({ timeout: 90_000 })
    await expect(
      page.locator(`.leaflet-RocketSites-pane .leaflet-marker-icon ${rocket}`),
    ).toBeAttached()

    await context.setOffline(false)
    denyNetwork = false
    await page.goto(
      `/data/projects/${projectId}/vector-layers/${upload}/displays/${uploadedDisplay}/vector-layer-display?panes=data`,
    )
    const picker = page.locator('div[class*="symbolContainer"]')
    // Both MdOutlinePets and MdPets have this paw; the catalog is sorted.
    await picker.locator(paw).last().locator('..').click({ timeout: 60_000 })
    await expect
      .poll(() =>
        psql(
          `SELECT marker_symbol FROM vector_layer_displays WHERE vector_layer_display_id = '${uploadedDisplay}'`,
        ),
      )
      .toBe('MdPets')
    expect([...downloads].some((file) => file.startsWith('catalog-'))).toBe(
      true,
    )
  } catch (error) {
    const page = context?.pages().at(-1)
    if (page)
      await testInfo.attach('last page', {
        body: `${page.url()}\n${[...errors].join('\n')}\n${await page
          .locator('body')
          .innerText({ timeout: 3000 })
          .catch(() => '')}`,
      })
    throw error
  } finally {
    await context?.close()
    await server.close()
    rmSync(profile, { recursive: true, force: true })
  }
})
