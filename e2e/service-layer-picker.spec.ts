import { test, expect } from '@playwright/test'
import {
  psql,
  ensureUser,
  grantRoles,
  ensureProjectFixture,
  login,
} from './helpers.ts'

/**
 * The layer picker of a WMS service filters as the user types
 * (components/shared/ServiceLayerPicker.tsx). A service like the federal one
 * lists several hundred layers; in the plain dropdown they were a list to
 * scroll. The picker shows the chosen layer's label, narrows the options by
 * label and by name, and closing it without a choice changes nothing.
 *
 * Capabilities are fetched when the user presses the button, never by the
 * app on its own: a service without layers on the device offers it.
 */

const E2E_EMAIL =
  process.env.E2E_EMAIL ?? `e2e-layer-picker-${Date.now()}@test.ch`
const E2E_PASSWORD = process.env.E2E_PASSWORD ?? 'e2e-test-password-123'

const PROJECT_ID = '76000000-0000-7000-8000-000000000001'
const OTHER_PROJECT_ID = '76000000-0000-7000-8000-000000000031'
const PLACE_LEVEL_ID = '76000000-0000-7000-8000-000000000002'
const SUBPROJECT_ID = '76000000-0000-7000-8000-000000000003'
const PLACE_ID = '76000000-0000-7000-8000-000000000004'
const SERVICE_ID = '76000000-0000-7000-8000-000000000011'
const LAYER_ID = '76000000-0000-7000-8000-000000000012'
// a service whose capabilities were never fetched
const NOT_LOADED_SERVICE_ID = '76000000-0000-7000-8000-000000000021'
const NOT_LOADED_LAYER_ID = '76000000-0000-7000-8000-000000000022'
const NOT_LOADED_LABEL = 'e2e layer not loaded'

const WMS_URL = 'http://localhost:5176/e2e-wms'
const NOT_LOADED_WMS_URL = 'http://localhost:5176/e2e-wms-not-loaded'
const LAYER_LABEL = 'e2e layer picker'
const MAP_URL = `/data/projects/${PROJECT_ID}?panes=map`
const OSM_LAYER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

// 300 layers of a name scheme, and three that stand out
const LAYER_COUNT = 303

// what the pressed button gets for the service that has no layers: a small
// WMS 1.3.0 document with two layers in EPSG:4326
const NOT_LOADED_CAPABILITIES = `<?xml version="1.0" encoding="UTF-8"?>
<WMS_Capabilities version="1.3.0" xmlns="http://www.opengis.net/wms" xmlns:xlink="http://www.w3.org/1999/xlink">
  <Service>
    <Name>WMS</Name>
    <Title>E2e WMS without layers</Title>
  </Service>
  <Capability>
    <Request>
      <GetMap>
        <Format>image/png</Format>
        <Format>image/jpeg</Format>
        <DCPType>
          <HTTP>
            <Get>
              <OnlineResource xlink:href="${NOT_LOADED_WMS_URL}"/>
            </Get>
          </HTTP>
        </DCPType>
      </GetMap>
    </Request>
    <Layer>
      <Title>E2e WMS without layers</Title>
      <CRS>EPSG:4326</CRS>
      <Layer queryable="1">
        <Name>e2e:fetched-1</Name>
        <Title>Fetched Layer One</Title>
        <CRS>EPSG:4326</CRS>
      </Layer>
      <Layer>
        <Name>e2e:fetched-2</Name>
        <Title>Fetched Layer Two</Title>
        <CRS>EPSG:4326</CRS>
      </Layer>
    </Layer>
  </Capability>
</WMS_Capabilities>`

async function ensureE2eData() {
  const userId = await ensureUser({
    email: E2E_EMAIL,
    password: E2E_PASSWORD,
    name: 'E2E Layer Picker',
  })

  await ensureProjectFixture({
    projectId: PROJECT_ID,
    projectName: 'e2e_layer_picker_project',
    placeLevelId: PLACE_LEVEL_ID,
    subprojectId: SUBPROJECT_ID,
    subprojectName: 'e2e_layer_picker_subproject',
    placeId: PLACE_ID,
    placeName: 'e2e layer picker population',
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

    INSERT INTO projects (project_id, name) VALUES ('${OTHER_PROJECT_ID}', 'e2e other service project')
    ON CONFLICT DO NOTHING;
    INSERT INTO wms_services (wms_service_id, project_id, url) VALUES
      ('76000000-0000-7000-8000-000000000032', '${OTHER_PROJECT_ID}', '${WMS_URL}'),
      ('76000000-0000-7000-8000-000000000033', '${OTHER_PROJECT_ID}', '${WMS_URL}-other-project')
    ON CONFLICT DO NOTHING;

    INSERT INTO wms_services (wms_service_id, project_id, url, version, image_format, image_formats)
    VALUES ('${SERVICE_ID}', '${PROJECT_ID}', '${WMS_URL}', '1.3.0', 'image/png', '["image/png"]')
    ON CONFLICT (wms_service_id) DO NOTHING;

    INSERT INTO wms_service_layers (wms_service_layer_id, wms_service_id, name, label)
    SELECT md5('picker-' || n)::uuid, '${SERVICE_ID}', 'e2e:layer-' || n, 'E2e Layer ' || n
    FROM generate_series(1, ${LAYER_COUNT - 3}) AS n
    WHERE NOT EXISTS (SELECT FROM wms_service_layers WHERE wms_service_id = '${SERVICE_ID}');

    INSERT INTO wms_service_layers (wms_service_layer_id, wms_service_id, name, label)
    VALUES
      (md5('picker-amph-1')::uuid, '${SERVICE_ID}', 'e2e:amphibien-1', 'Amphibienlaichgebiete Nord'),
      (md5('picker-amph-2')::uuid, '${SERVICE_ID}', 'e2e:amphibien-2', 'Amphibienlaichgebiete Süd'),
      (md5('picker-bln-1')::uuid, '${SERVICE_ID}', 'e2e:bln-1', 'BLN Gebiete')
    ON CONFLICT (wms_service_layer_id) DO NOTHING;

    -- a run leaves its choice behind: begin with no layer chosen again. Under
    -- the sync flag the duplicate guard cancels an insert of an existing id
    -- before ON CONFLICT can update it — so a plain UPDATE, stamped with the
    -- time: a browser that still holds the last run's edit keeps the newer
    -- row of its own
    INSERT INTO wms_layers (wms_layer_id, project_id, wms_service_id, label)
    VALUES ('${LAYER_ID}', '${PROJECT_ID}', '${SERVICE_ID}', '${LAYER_LABEL}')
    ON CONFLICT (wms_layer_id) DO NOTHING;

    UPDATE wms_layers
    SET wms_service_id = '${SERVICE_ID}', wms_service_layer_name = NULL,
      label = '${LAYER_LABEL}', updated_at = now()
    WHERE wms_layer_id = '${LAYER_ID}';

    -- the service without layers. A run leaves what its button fetched
    -- behind: begin without it again, on the server
    INSERT INTO wms_services (wms_service_id, project_id, url)
    VALUES ('${NOT_LOADED_SERVICE_ID}', '${PROJECT_ID}', '${NOT_LOADED_WMS_URL}')
    ON CONFLICT (wms_service_id) DO UPDATE SET url = EXCLUDED.url;

    DELETE FROM wms_service_layers WHERE wms_service_id = '${NOT_LOADED_SERVICE_ID}';

    INSERT INTO wms_layers (wms_layer_id, project_id, wms_service_id, label)
    VALUES ('${NOT_LOADED_LAYER_ID}', '${PROJECT_ID}', '${NOT_LOADED_SERVICE_ID}', '${NOT_LOADED_LABEL}')
    ON CONFLICT (wms_layer_id) DO NOTHING;

    UPDATE wms_layers
    SET wms_service_id = '${NOT_LOADED_SERVICE_ID}', wms_service_layer_name = NULL,
      label = '${NOT_LOADED_LABEL}', updated_at = now()
    WHERE wms_layer_id = '${NOT_LOADED_LAYER_ID}';
  `)
  await grantRoles({
    email: E2E_EMAIL,
    userId,
    projectId: OTHER_PROJECT_ID,
    role: 'read-all',
  })
}

test.use({ locale: 'de-CH' })

const chosenLayer = (layerId: string = LAYER_ID) =>
  psql(
    `SELECT coalesce(wms_service_layer_name, 'none') FROM wms_layers WHERE wms_layer_id = '${layerId}'`,
  )

test.describe('service layer picker', () => {
  test.beforeAll(async () => {
    await ensureE2eData()
  })

  test('filters the layers of a service as the user types and stores the choice', async ({
    page,
  }) => {
    test.setTimeout(240_000)
    await login(page, E2E_EMAIL, E2E_PASSWORD)
    await page.goto(`${MAP_URL}&layers=${OSM_LAYER_ID}`)

    const drawer = page.locator('.map-layers-drawer')
    await expect(drawer).toBeVisible({ timeout: 60_000 })

    // the inactive layer opens on its config tab: no layer is chosen yet
    await drawer.getByText(LAYER_LABEL, { exact: true }).click()
    const picker = drawer.getByRole('combobox', { name: /^Ebene \(\d+\)/ })
    await expect(picker).toBeVisible({ timeout: 20_000 })
    await expect(picker).toHaveAccessibleName(`Ebene (${LAYER_COUNT})`)
    await expect(picker).toHaveValue('')

    // the service is chosen in a filterable field too — a project starts
    // with several services. A search that matches nothing says so, and
    // closing keeps the service
    const service = drawer.getByRole('combobox', {
      name: 'Web Map Service (WMS)',
    })
    await expect(service).toHaveValue(WMS_URL)
    await service.click()
    await service.fill(WMS_URL)
    await expect(
      page.getByRole('option', { name: WMS_URL, exact: true }),
    ).toHaveCount(1)
    await expect(
      page.getByRole('option', {
        name: `${WMS_URL}-other-project`,
        exact: true,
      }),
    ).toHaveCount(0)
    await service.press('Escape')
    // typed into the closed field: the list opens, the service stands
    await service.fill('nothing-of-the-sort')
    await expect(service).toHaveAttribute('aria-expanded', 'true')
    await expect(
      page
        .locator(`[id="${await service.getAttribute('aria-controls')}"]`)
        .getByRole('option'),
    ).toHaveText('Kein WMS gefunden. Du kannst einen hinzufügen.')
    await service.press('Escape')
    await expect(service).toHaveValue(WMS_URL)
    // the layer still has its service (the picker below needs it) and the
    // server knows it too
    expect(
      await psql(
        `SELECT coalesce(wms_service_id::text, 'none') FROM wms_layers WHERE wms_layer_id = '${LAYER_ID}'`,
      ),
    ).toBe(SERVICE_ID)

    // opened, the list holds every layer (the drawer has comboboxes of its
    // own: count the options of this picker's list)
    await picker.click()
    await expect(picker).toHaveAttribute('aria-expanded', 'true')
    const options = page
      .locator(`[id="${await picker.getAttribute('aria-controls')}"]`)
      .getByRole('option')
    await expect(options).toHaveCount(LAYER_COUNT)

    // typing narrows the list, by label …
    await picker.fill('AMPHIB')
    await expect(options).toHaveCount(2)
    await expect(
      options.filter({ hasText: 'Amphibienlaichgebiete' }),
    ).toHaveCount(2)

    // … and by name, the identifier a power user knows
    await picker.fill('bln-1')
    await expect(options).toHaveCount(1)
    await expect(options).toHaveText('BLN Gebiete')

    // nothing matches
    await picker.fill('nothing-of-the-sort')
    await expect(options).toHaveCount(0)

    // closed without a choice: nothing is chosen, the input is empty again
    await picker.press('Escape')
    await expect(picker).toHaveAttribute('aria-expanded', 'false')
    await expect(picker).toHaveValue('')
    expect(await chosenLayer()).toBe('none')

    // a choice is shown, stored and synced
    await picker.click()
    await picker.fill('amphib')
    await page
      .getByRole('option', { name: 'Amphibienlaichgebiete Süd' })
      .click()
    await expect(picker).toHaveValue('Amphibienlaichgebiete Süd')
    await expect(picker).toHaveAttribute('aria-expanded', 'false')
    await expect
      .poll(() => chosenLayer(), { timeout: 30_000 })
      .toBe('e2e:amphibien-2')

    // the choice survives a reload; another one replaces it. A layer with a
    // chosen layer opens on its display tab: the config tab is one click away
    await page.reload()
    await expect(drawer).toBeVisible({ timeout: 60_000 })
    await drawer.getByText('Amphibienlaichgebiete Süd', { exact: true }).click()
    await drawer.getByRole('tab', { name: 'Config' }).click()
    await expect(picker).toHaveValue('Amphibienlaichgebiete Süd')
    await picker.click()
    await picker.fill('nord')
    // narrowing the list is no choice yet: the combobox reports its selection
    // cleared when the typed text leaves the chosen label — it must stand
    await expect(
      page.getByRole('option', { name: 'Amphibienlaichgebiete Nord' }),
    ).toBeVisible()
    expect(await chosenLayer()).toBe('e2e:amphibien-2')
    await page
      .getByRole('option', { name: 'Amphibienlaichgebiete Nord' })
      .click()
    await expect(picker).toHaveValue('Amphibienlaichgebiete Nord')
    await expect
      .poll(() => chosenLayer(), { timeout: 30_000 })
      .toBe('e2e:amphibien-1')

    // the clear icon (the span after the input) clears the choice for real
    await picker.locator('xpath=following-sibling::span[1]').click()
    await expect(picker).toHaveValue('')
    await expect.poll(() => chosenLayer(), { timeout: 30_000 }).toBe('none')
  })

  test('fetches the capabilities of a service only once the user presses the button', async ({
    page,
  }) => {
    test.setTimeout(240_000)
    // what the app asks of the service that has no layers — counted, to
    // prove that it asks for nothing on its own
    let capabilitiesRequests = 0
    await page.route(/\/e2e-wms-not-loaded\?/, async (route) => {
      capabilitiesRequests += 1
      await route.fulfill({
        contentType: 'text/xml',
        body:
          capabilitiesRequests === 1 ?
            NOT_LOADED_CAPABILITIES
          : NOT_LOADED_CAPABILITIES.replace(
              'Fetched Layer One',
              'Refreshed Layer One',
            ),
      })
    })
    await login(page, E2E_EMAIL, E2E_PASSWORD)
    await page.goto(`${MAP_URL}&layers=${OSM_LAYER_ID}`)

    const drawer = page.locator('.map-layers-drawer')
    await expect(drawer).toBeVisible({ timeout: 60_000 })

    await drawer.getByText(NOT_LOADED_LABEL, { exact: true }).click()
    const picker = drawer.getByRole('combobox', { name: 'Ebene', exact: true })
    await expect(picker).toBeVisible({ timeout: 20_000 })

    // nothing to pick — and the app has not tried on its own: long after a
    // load's sync, not one request. The form says what to do and offers it
    await page.waitForTimeout(5000)
    expect(capabilitiesRequests).toBe(0)
    await expect(
      drawer.getByText(
        'Die Ebenen dieses Dienstes sind noch nicht geladen. Fähigkeiten laden, um eine Ebene zu wählen.',
      ),
    ).toBeVisible()
    const fetchButton = drawer.getByRole('button', {
      name: 'Fähigkeiten laden',
    })
    await expect(fetchButton).toBeEnabled()

    // pressed: one request, and the layers it listed are there to choose
    await fetchButton.click()
    const loadedPicker = drawer.getByRole('combobox', { name: 'Ebene (2)' })
    await expect(loadedPicker).toBeVisible({ timeout: 20_000 })
    expect(capabilitiesRequests).toBe(1)
    await expect(fetchButton).toBeEnabled()

    await loadedPicker.click()
    await page.getByRole('option', { name: 'Fetched Layer One' }).click()
    await expect(loadedPicker).toHaveValue('Fetched Layer One')
    await expect
      .poll(() => chosenLayer(NOT_LOADED_LAYER_ID), { timeout: 30_000 })
      .toBe('e2e:fetched-1')

    // what one device fetched is the server's, for every device
    await expect
      .poll(
        () =>
          psql(
            `SELECT count(*) FROM wms_service_layers WHERE wms_service_id = '${NOT_LOADED_SERVICE_ID}'`,
          ),
        { timeout: 30_000 },
      )
      .toBe('2')

    await fetchButton.click()
    await expect(loadedPicker).toHaveValue('Refreshed Layer One')
    expect(capabilitiesRequests).toBe(2)
    await expect
      .poll(
        () =>
          psql(
            `SELECT label FROM wms_service_layers WHERE wms_service_id = '${NOT_LOADED_SERVICE_ID}' AND name = 'e2e:fetched-1'`,
          ),
        { timeout: 30_000 },
      )
      .toBe('Refreshed Layer One')
  })
})
