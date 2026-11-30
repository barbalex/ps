import { test, expect, type Page } from '@playwright/test'
import {
  ensureProjectFixture,
  ensureUser,
  grantRoles,
  login,
  psql,
} from './helpers.ts'

/**
 * OGC API – Features: a designer publishes a vector layer from the layer
 * form and reads the collection with a service credential created there;
 * a writer of the same project gets no such section. The service itself is
 * tests/oapif.test.ts; this is the way through the app.
 */

const DESIGNER_EMAIL = process.env.E2E_EMAIL ?? 'zcode-oapif-designer@test.ch'
const DESIGNER_PASSWORD = process.env.E2E_PASSWORD ?? 'e2e-test-password-123'
const WRITER_EMAIL = 'zcode-oapif-writer@test.ch'
const WRITER_PASSWORD = 'e2e-test-password-123'

const PROJECT_ID = 'a0b0c0d0-0000-7000-8000-00000000e3f1'
const PLACE_LEVEL_ID = 'a0b0c0d0-0000-7000-8000-00000000e3f2'
const SUBPROJECT_ID = 'a0b0c0d0-0000-7000-8000-00000000e3f3'
const PLACE_ID = 'a0b0c0d0-0000-7000-8000-00000000e3f4'
const LAYER_ID = 'a0b0c0d0-0000-7000-8000-00000000e3f5'
const GEOM_IDS = [
  'a0b0c0d0-0000-7000-8000-00000000e3f6',
  'a0b0c0d0-0000-7000-8000-00000000e3f7',
]
const BASE_URL = `/data/projects/${PROJECT_ID}`
const PUBLICATIONS_URL = `${BASE_URL}/vector-layers/${LAYER_ID}/publications`
const SERVICE_URL = 'http://localhost:3003/ogc'

// publications, credentials and geoms of a failed earlier run
const reset = () =>
  psql(`
    SET session_replication_role = replica;
    DELETE FROM vector_layer_publications WHERE vector_layer_id IN (SELECT vector_layer_id FROM vector_layers WHERE project_id = '${PROJECT_ID}');
    DELETE FROM oapif.project_credentials WHERE project_id = '${PROJECT_ID}';
    DELETE FROM vector_layer_geoms WHERE vector_layer_id = '${LAYER_ID}';
    SET session_replication_role = DEFAULT;
  `)

test.beforeAll(async () => {
  const designerId = await ensureUser({
    email: DESIGNER_EMAIL,
    password: DESIGNER_PASSWORD,
    name: 'E2E OGC API Designer',
  })
  const writerId = await ensureUser({
    email: WRITER_EMAIL,
    password: WRITER_PASSWORD,
    name: 'E2E OGC API Writer',
  })
  await ensureProjectFixture({
    projectId: PROJECT_ID,
    projectName: 'e2e ogc api features',
    placeLevelId: PLACE_LEVEL_ID,
    subprojectId: SUBPROJECT_ID,
    subprojectName: 'e2e part',
    placeId: PLACE_ID,
    placeName: 'e2e place',
  })
  reset()
  psql(`
    SET electric.syncing TO 'true';
    INSERT INTO vector_layers (vector_layer_id, project_id, type, name, label_en, properties)
    VALUES ('${LAYER_ID}', '${PROJECT_ID}', 'upload', 'e2e_upload', 'E2e Upload', '["Name", "art"]')
    ON CONFLICT (vector_layer_id) DO UPDATE SET properties = EXCLUDED.properties, label_en = EXCLUDED.label_en;
    INSERT INTO vector_layer_geoms (vector_layer_geom_id, vector_layer_id, geometry, properties)
    VALUES
      ('${GEOM_IDS[0]}', '${LAYER_ID}', ST_ForceCollection(ST_SetSRID(ST_MakePoint(8, 47), 4326)), '{"Name": "First", "art": "A"}'),
      ('${GEOM_IDS[1]}', '${LAYER_ID}', ST_ForceCollection(ST_SetSRID(ST_MakePoint(9, 48), 4326)), '{"Name": "Second", "art": "B"}')
    ON CONFLICT (vector_layer_geom_id) DO NOTHING;
    UPDATE places SET geometry = ST_ForceCollection(ST_SetSRID(ST_MakePoint(8.5, 47.5), 4326))
    WHERE place_id = '${PLACE_ID}';
  `)
  await grantRoles({
    email: DESIGNER_EMAIL,
    userId: designerId,
    projectId: PROJECT_ID,
    role: 'design',
  })
  await grantRoles({
    email: WRITER_EMAIL,
    userId: writerId,
    projectId: PROJECT_ID,
    role: 'write-all',
  })
})

test.afterAll(() => {
  reset()
})

/** what a GIS sends: the credential as HTTP Basic auth */
const gisWith = (
  request: import('@playwright/test').APIRequestContext,
  username: string,
  secret: string,
) => ({
  get: (url: string) =>
    request.get(url, {
      headers: {
        Authorization: `Basic ${Buffer.from(`${username}:${secret}`).toString('base64')}`,
      },
    }),
})

const openLayerForm = async (page: Page, email: string, password: string) => {
  await login(page, email, password)
  await page.goto(PUBLICATIONS_URL)
  // the layer form with its sections; the sync of this small project settles quickly
  await expect(
    page.getByRole('heading', { name: /^Publications \(\d+\)$/ }),
  ).toBeVisible({ timeout: 60_000 })
}

test('a designer publishes a layer and a GIS reads it with a credential created in the form', async ({
  page,
  request,
}) => {
  await openLayerForm(page, DESIGNER_EMAIL, DESIGNER_PASSWORD)
  await expect(
    page.getByRole('heading', { name: 'Publications (0)' }),
  ).toBeVisible({ timeout: 60_000 })

  // a new publication opens in its form, with every property of the layer chosen
  await page.getByRole('button', { name: 'new', exact: true }).last().click()
  await page.waitForURL(
    /\/publications\/[0-9a-f-]+\/vector-layer-publication(\?.*)?$/,
    { timeout: 30_000 },
  )
  const publicationId = page
    .url()
    .match(
      /\/publications\/([0-9a-f-]+)\/vector-layer-publication(?:\?.*)?$/,
    )?.[1]
  expect(publicationId).toBeTruthy()
  const properties = page
    .getByRole('heading', { name: 'Properties', exact: true })
    .locator('..')
  await expect(
    properties.getByRole('checkbox', { name: 'Name', exact: true }),
  ).toBeChecked()
  await expect(
    properties.getByRole('checkbox', { name: 'art', exact: true }),
  ).toBeChecked()
  // the layer's kind decides what is offered: an upload has no list to filter
  await expect(
    page.getByRole('heading', { name: 'Rows', exact: true }),
  ).toHaveCount(0)

  // the access section: the service's address, and a credential to open the collection with
  const access = page
    .getByRole('heading', { name: 'Access', exact: true })
    .locator('..')
  await expect(
    access.locator('code', { hasText: SERVICE_URL }).first(),
  ).toBeVisible({ timeout: 30_000 })
  await access.locator('input[name="new-credential-label"]').fill('E2e GIS')
  await access
    .getByRole('button', { name: 'New credential', exact: true })
    .click()
  const shown = access
    .locator('code')
    .filter({ hasText: /^[A-Za-z0-9_-]{12,}$/ })
  await expect(shown).toHaveCount(2, { timeout: 30_000 }) // the username and the secret; the addresses contain : and /
  const texts = await shown.allTextContents()
  const username = texts.find((text) => text.startsWith('ps_'))
  const secret = texts.find((text) => /^[A-Za-z0-9_-]{43}$/.test(text))
  expect(username).toBeTruthy()
  expect(secret).toBeTruthy()
  // the list of credentials names it, without its secret
  await expect(access.getByText('E2e GIS', { exact: true })).toBeVisible()

  // the publication is a queued write: once the server has it, the service serves the collection
  // what a GIS sends: the credential as HTTP Basic auth
  const gis = {
    get: (url: string) =>
      request.get(url, {
        headers: {
          Authorization: `Basic ${Buffer.from(`${username}:${secret}`).toString('base64')}`,
        },
      }),
  }
  let collections: { collections: { id: string; title: string }[] } | undefined
  for (
    let attempt = 0;
    attempt < 30 &&
    !collections?.collections.some((c) => c.id === publicationId);
    attempt++
  ) {
    const response = await gis.get(`${SERVICE_URL}/collections`)
    expect(response.status()).toBe(200)
    collections = await response.json()
    if (!collections.collections.some((c) => c.id === publicationId))
      await page.waitForTimeout(1000)
  }
  expect(collections?.collections.map((collection) => collection.id)).toEqual([
    publicationId,
  ])

  const items = await gis.get(
    `${SERVICE_URL}/collections/${publicationId}/items`,
  )
  expect(items.status()).toBe(200)
  const { features, numberMatched } = await items.json()
  expect(numberMatched).toBe(2)
  expect(
    features.map(
      (feature: { properties: { Name: string } }) => feature.properties.Name,
    ),
  ).toEqual(['First', 'Second'])

  // back in the list, the publication shows under its label
  await page.goto(PUBLICATIONS_URL)
  await expect(
    page.getByRole('heading', { name: 'Publications (1)' }),
  ).toBeVisible({ timeout: 60_000 })
})

test('a writer of the project gets no publications section, list or form', async ({
  page,
}) => {
  await login(page, WRITER_EMAIL, WRITER_PASSWORD)
  // the layer form: the section is not rendered at all
  await page.goto(`${BASE_URL}/vector-layers/${LAYER_ID}/vector-layer`)
  await expect(
    page.getByRole('heading', { name: 'Properties', exact: true }),
  ).toHaveCount(0)
  await page.waitForTimeout(3000)
  await expect(
    page.getByRole('heading', { name: /^Publications/ }),
  ).toHaveCount(0)
  // the list's address offers nothing to add: the server would only refuse it
  await page.goto(PUBLICATIONS_URL)
  await page.waitForTimeout(3000)
  await expect(
    page.getByRole('button', { name: 'new', exact: true }),
  ).toHaveCount(0)
  await expect(
    page.getByRole('heading', { name: 'Access', exact: true }),
  ).toHaveCount(0)
})

test('the designer publishes the filter currently set on the list, and the service honours it', async ({
  page,
  request,
}) => {
  const placesLayer = psql(
    `SELECT vector_layer_id FROM vector_layers WHERE project_id = '${PROJECT_ID}' AND own_table = 'places' AND own_table_level = 1`,
  )
  // the designer has a filter on the places list: the URL keeps it, as in the app
  const filter = encodeURIComponent('[{"name": "nomatch"}]')
  await login(page, DESIGNER_EMAIL, DESIGNER_PASSWORD)
  await page.goto(
    `${BASE_URL}/vector-layers/${placesLayer}/publications?f-places1=${filter}`,
  )
  await expect(
    page.getByRole('heading', { name: /^Publications \(\d+\)$/ }),
  ).toBeVisible({ timeout: 60_000 })
  await page.getByRole('button', { name: 'new', exact: true }).last().click()
  await page.waitForURL(/vector-layer-publication(\?.*)?$/, { timeout: 30_000 })
  const publicationId = page
    .url()
    .match(
      /\/publications\/([0-9a-f-]+)\/vector-layer-publication(?:\?.*)?$/,
    )?.[1]
  expect(publicationId).toBeTruthy()

  // the form offers the list's filter; taking it over shows what it says
  const rows = page
    .getByRole('heading', { name: 'Rows', exact: true })
    .locator('..')
  const apply = rows.getByRole('checkbox', {
    name: 'Apply current filter',
    exact: true,
  })
  await expect(apply).toBeEnabled()
  await apply.click()
  await expect(
    rows.getByText('name contains nomatch', { exact: true }),
  ).toBeVisible()

  // a credential, created in the form
  const access = page
    .getByRole('heading', { name: 'Access', exact: true })
    .locator('..')
  await access
    .locator('input[name="new-credential-label"]')
    .fill('E2e GIS filter')
  await access
    .getByRole('button', { name: 'New credential', exact: true })
    .click()
  const shown = access
    .locator('code')
    .filter({ hasText: /^[A-Za-z0-9_-]{12,}$/ })
  await expect(shown).toHaveCount(2, { timeout: 30_000 })
  const texts = await shown.allTextContents()
  const gis = gisWith(
    request,
    texts.find((t) => t.startsWith('ps_'))!,
    texts.find((t) => /^[A-Za-z0-9_-]{43}$/.test(t))!,
  )

  // the place's geometry meets no such name: the filtered collection is empty
  const count = async () => {
    const items = await gis.get(
      `${SERVICE_URL}/collections/${publicationId}/items`,
    )
    expect(items.status()).toBe(200)
    return (await items.json()).numberMatched
  }
  await expect.poll(count, { timeout: 60_000 }).toBe(0)

  // without the filter the collection serves the place
  await rows
    .getByRole('button', { name: 'Remove the filter', exact: true })
    .click()
  await expect(
    rows.getByText('No filter set: the collection serves every row.', {
      exact: true,
    }),
  ).toBeVisible()
  await expect.poll(count, { timeout: 60_000 }).toBe(1)
})
