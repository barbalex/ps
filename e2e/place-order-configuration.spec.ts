import { expect, test } from '@playwright/test'

import { ensureProjectFixture, ensureUser, grantRoles, login, psql } from './helpers.ts'

const email = process.env.E2E_EMAIL ?? `e2e-place-order-${Date.now()}@test.ch`
const password = process.env.E2E_PASSWORD ?? 'e2e-test-password-123'
const projectId = 'c0400000-0000-7000-8000-000000000001'
const subprojectId = 'c0400000-0000-7000-8000-000000000002'
const placeId = 'c0400000-0000-7000-8000-000000000003'
const levelId = 'c0400000-0000-7000-8000-000000000004'
const viewId = 'c0400000-0000-7000-8000-000000000008'
const otherPlaceId = 'c0400000-0000-7000-8000-000000000009'

test('place ordering lists each field name once and saves changes', async ({ page }) => {
  const userId = await ensureUser({ email, password, name: 'E2E Place Ordering' })
  await ensureProjectFixture({
    projectId,
    projectName: 'e2e_place_order',
    placeLevelId: levelId,
    subprojectId,
    subprojectName: 'e2e_place_order_subproject',
    placeId,
    placeName: 'e2e place',
  })
  psql(`
    SET electric.syncing TO 'true';
    UPDATE projects SET places_order_by = 'nummer', places_label_by = 'name' WHERE project_id = '${projectId}';
    UPDATE places SET name = 'A place', label = 'A place', data = '{"status_unklar":"10","nummer":1}' WHERE place_id = '${placeId}';
    INSERT INTO places (place_id, subproject_id, level, name, label, data)
    VALUES ('${otherPlaceId}', '${subprojectId}', 1, 'Z place', 'Z place', '{"status_unklar":"2","nummer":2}')
    ON CONFLICT (place_id) DO UPDATE SET data = EXCLUDED.data, label = EXCLUDED.label;
    UPDATE place_levels SET order_by = NULL WHERE place_level_id = '${levelId}';
    INSERT INTO table_views (table_view_id, project_id, table_name)
    VALUES ('${viewId}', '${projectId}', 'checks')
    ON CONFLICT (table_view_id) DO UPDATE SET order_by = NULL;
    INSERT INTO fields (field_id, project_id, table_name, level, name) VALUES
      ('c0400000-0000-7000-8000-000000000005', '${projectId}', 'places', 1, 'status_unklar'),
      ('c0400000-0000-7000-8000-000000000006', '${projectId}', 'places', 2, 'status_unklar'),
      ('c0400000-0000-7000-8000-000000000007', '${projectId}', 'places', 1, 'nummer')
    ON CONFLICT (field_id) DO NOTHING;
  `)
  await grantRoles({
    email,
    userId,
    projectId,
    role: 'design',
    subprojectIds: [subprojectId],
    placeIds: [placeId, otherPlaceId],
  })

  const duplicateKeyWarnings: string[] = []
  page.on('console', (message) => {
    if (message.text().includes('same key')) duplicateKeyWarnings.push(message.text())
  })
  await login(page, email, password)
  await page.goto(`/data/projects/${projectId}/configuration`)
  await expect(page.locator('[name="subproject_order_by"]')).toBeVisible({ timeout: 180_000 })
  await expect(page.getByText(/Places ordered by|Orte sortieren nach/)).toHaveCount(0)
  await page.goto(`/data/projects/${projectId}/place-levels/${levelId}`)
  const dropdown = page.getByRole('combobox', {
    name: /Add field|Feld hinzufügen/i,
  })
  await expect(dropdown).toBeVisible({ timeout: 180_000 })
  await expect.poll(
    () => page.evaluate(async (id) => {
      const db = (window as unknown as {
        __pglite_db__: { query: (sql: string, values: string[]) => Promise<{ rows: { n: number }[] }> }
      }).__pglite_db__
      return (await db.query('SELECT count(*)::int AS n FROM fields WHERE project_id = $1', [id])).rows[0]?.n
    }, projectId),
    { timeout: 120_000 },
  ).toBe(3)

  await expect(dropdown.locator('option[value="data:status_unklar"]')).toHaveCount(1)
  await dropdown.selectOption('data:status_unklar')
  const saved = () => psql(`SELECT order_by FROM place_levels WHERE place_level_id = '${levelId}'`)
  await expect.poll(saved, { timeout: 90_000 }).toBe('data:status_unklar')
  await dropdown.selectOption('data:nummer')
  await expect.poll(saved, { timeout: 90_000 }).toBe('data:status_unklar,data:nummer')
  const number = page.getByRole('listitem').filter({ has: page.getByText('nummer', { exact: true }) })
  await number.getByRole('button', { name: /Move up|Nach oben verschieben/ }).click()
  await expect.poll(saved, { timeout: 90_000 }).toBe('data:nummer,data:status_unklar')
  await number.getByRole('combobox').selectOption('desc')
  await expect.poll(saved, { timeout: 90_000 }).toBe('data:nummer DESC,data:status_unklar')
  await page.reload()
  await expect(number.getByRole('combobox')).toHaveValue('desc', { timeout: 120_000 })
  await number.getByRole('button', { name: /Remove|Entfernen/ }).click()
  await expect.poll(saved, { timeout: 90_000 }).toBe('data:status_unklar')

  await page.goto(`/data/projects/${projectId}/table-views/checks/${viewId}`)
  await expect(dropdown).toBeVisible({ timeout: 120_000 })
  await dropdown.selectOption('column:date')
  await expect.poll(
    () => psql(`SELECT order_by FROM table_views WHERE table_view_id = '${viewId}'`),
    { timeout: 90_000 },
  ).toBe('column:date')
  expect(saved()).toBe('data:status_unklar')
  expect(psql(`SELECT places_order_by FROM projects WHERE project_id = '${projectId}'`)).toBe('nummer')

  await page.goto(`/data/projects/${projectId}/subprojects/${subprojectId}/places`)
  await expect(page.locator('.list-container .row')).toHaveText([/Z place/, /A place/], { timeout: 120_000 })
  expect(duplicateKeyWarnings).toEqual([])
})
