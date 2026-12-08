import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'

import {
  psql,
  ensureUser,
  grantRoles,
  ensureProjectFixture,
  login,
} from './helpers.ts'

/**
 * A WMS layer's info comes from a GetFeatureInfo request the server answers
 * per click — there is nothing stored to ask offline. While the app is
 * offline the map click skips those requests and says so once, instead of
 * an error per layer.
 *
 * The WMS server is routed in the page: the dev stack serves plain http, and
 * the route counts the feature-info requests.
 */

const E2E_EMAIL =
  process.env.E2E_EMAIL ?? `e2e-wms-info-offline-${Date.now()}@test.ch`
const E2E_PASSWORD = process.env.E2E_PASSWORD ?? 'e2e-test-password-123'

const PROJECT_ID = '63000000-0000-7000-8000-000000000001'
const PLACE_LEVEL_ID = '63000000-0000-7000-8000-000000000002'
const SUBPROJECT_ID = '63000000-0000-7000-8000-000000000003'
const PLACE_ID = '63000000-0000-7000-8000-000000000004'
const SERVICE_ID = '63000000-0000-7000-8000-000000000011'
const LAYER_ID = '63000000-0000-7000-8000-000000000012'
const PRESENTATION_ID = '63000000-0000-7000-8000-000000000013'

const WMS_URL = 'http://localhost:5176/e2e-wms'
const OSM_LAYER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const CENTER = '46.948,7.447'
const MAP_URL = `/data/projects/${PROJECT_ID}?panes=map&layers=${OSM_LAYER_ID},${PRESENTATION_ID}&c=${CENTER}&z=12`

async function ensureE2eData() {
  const userId = await ensureUser({
    email: E2E_EMAIL,
    password: E2E_PASSWORD,
    name: 'E2E WMS Info Offline',
  })

  await ensureProjectFixture({
    projectId: PROJECT_ID,
    projectName: 'e2e_wms_info_offline_project',
    placeLevelId: PLACE_LEVEL_ID,
    subprojectId: SUBPROJECT_ID,
    subprojectName: 'e2e_wms_info_offline_subproject',
    placeId: PLACE_ID,
    placeName: 'e2e wms info offline population',
  })

  await grantRoles({
    email: E2E_EMAIL,
    userId,
    projectId: PROJECT_ID,
    role: 'write-all',
    subprojectIds: [SUBPROJECT_ID],
    placeIds: [PLACE_ID],
  })

  psql(`
    SET electric.syncing TO 'true';

    INSERT INTO wms_services (wms_service_id, project_id, url, version, info_format, info_formats, image_format, image_formats)
    VALUES ('${SERVICE_ID}', '${PROJECT_ID}', '${WMS_URL}', '1.3.0', 'application/json', '["application/json"]', 'image/png', '["image/png"]')
    ON CONFLICT (wms_service_id) DO NOTHING;

    INSERT INTO wms_layers (wms_layer_id, project_id, wms_service_id, wms_service_layer_name, label)
    VALUES ('${LAYER_ID}', '${PROJECT_ID}', '${SERVICE_ID}', 'e2e:layer', 'e2e wms layer')
    ON CONFLICT (wms_layer_id) DO NOTHING;

    INSERT INTO layer_presentations (layer_presentation_id, project_id, wms_layer_id, active, opacity_percent, grayscale, transparent, max_zoom, min_zoom)
    VALUES ('${PRESENTATION_ID}', '${PROJECT_ID}', '${LAYER_ID}', TRUE, 100, FALSE, TRUE, 19, 0)
    ON CONFLICT (layer_presentation_id) DO NOTHING;
  `)
}

test.describe('WMS info offline', () => {
  test.beforeAll(async () => {
    await ensureE2eData()
  })

  test('a click on a WMS layer offline shows a hint instead of asking the server', async ({
    page,
    context,
  }) => {
    test.setTimeout(240_000)
    const png = await readFile('public/icon_192.png')
    const requests = { info: 0 }
    await page.route('**/e2e-wms**', (route) => {
      if (route.request().url().includes('GetFeatureInfo')) {
        requests.info++
        return route.fulfill({
          status: 200,
          contentType: 'text/xml',
          body: '<GetFeatureInfoResponse><Layer title="Forstreviere"><Feature id="15"><BoundingBox minx="8.9476" miny="46.9252" maxx="9.0811" maxy="47.0131" CRS="EPSG:4326"/></Feature></Layer></GetFeatureInfoResponse>',
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: png,
      })
    })
    await page.route(
      /^(https?:\/\/)([a-z]\.)?(basemaps\.cartocdn\.com|tile\.openstreetmap\.org)/,
      (route) =>
        route.fulfill({ status: 200, contentType: 'image/png', body: png }),
    )
    await login(page, E2E_EMAIL, E2E_PASSWORD)
    await page.goto(MAP_URL)

    // the layer's rows arrive with the initial sync: wait for its tiles
    const map = page.locator('#map .leaflet-container')
    await expect(
      map.locator('img.leaflet-tile-loaded[data-tile-url*="e2e-wms"]').first(),
    ).toBeVisible({ timeout: 120_000 })

    // online, a click asks the server
    const box = (await map.boundingBox())!
    const clickMap = () =>
      page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await clickMap()
    await expect.poll(() => requests.info).toBeGreaterThan(0)
    await expect(page.getByText(
      'Feature 15 found. The map service returned no further details about this feature.',
    )).toBeVisible()
    const asked = requests.info

    // offline — the header's cloud icon says so, after two failed probes.
    // The icon has no label of its own: it is the button right after
    // "Offline files", and its tooltip tells the state
    await context.setOffline(true)
    const cloud = page
      .getByRole('button', { name: 'Offline files' })
      .locator('xpath=following-sibling::*[1]')
    await expect
      .poll(
        async () => {
          await cloud.hover()
          const tooltip = page.getByRole('tooltip')
          const text = (await tooltip.allTextContents()).join(' ')
          return /offline/i.test(text)
        },
        { timeout: 60_000 },
      )
      .toBe(true)
    await page.mouse.move(0, 0)

    // the click asks nothing and says why, once
    const askedBefore = requests.info
    await clickMap()
    await expect(
      page.getByText('Info from WMS layers needs a connection'),
    ).toBeVisible()
    await page.waitForTimeout(1500)
    expect(requests.info).toBe(askedBefore)
    await expect(
      page.getByText('Fehler beim Laden der Informationen'),
    ).toHaveCount(0)
    expect(asked).toBeGreaterThan(0)
    await context.setOffline(false)
  })
})
