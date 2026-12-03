import { expect, test } from '@playwright/test'

import { ensureProjectFixture, ensureUser, grantRoles, login, psql } from './helpers.ts'

const email = process.env.E2E_EMAIL ?? `e2e-place-order-${Date.now()}@test.ch`
const password = process.env.E2E_PASSWORD ?? 'e2e-test-password-123'
const projectId = 'c0400000-0000-7000-8000-000000000001'
const subprojectId = 'c0400000-0000-7000-8000-000000000002'
const placeId = 'c0400000-0000-7000-8000-000000000003'

test('place ordering lists each field name once and saves changes', async ({ page }) => {
  const userId = await ensureUser({ email, password, name: 'E2E Place Ordering' })
  await ensureProjectFixture({
    projectId,
    projectName: 'e2e_place_order',
    placeLevelId: 'c0400000-0000-7000-8000-000000000004',
    subprojectId,
    subprojectName: 'e2e_place_order_subproject',
    placeId,
    placeName: 'e2e place',
  })
  await grantRoles({
    email,
    userId,
    projectId,
    role: 'design',
    subprojectIds: [subprojectId],
    placeIds: [placeId],
  })
  psql(`
    SET electric.syncing TO 'true';
    UPDATE projects SET places_order_by = NULL WHERE project_id = '${projectId}';
    INSERT INTO fields (field_id, project_id, table_name, level, name) VALUES
      ('c0400000-0000-7000-8000-000000000005', '${projectId}', 'places', 1, 'status_unklar'),
      ('c0400000-0000-7000-8000-000000000006', '${projectId}', 'places', 2, 'status_unklar'),
      ('c0400000-0000-7000-8000-000000000007', '${projectId}', 'places', 1, 'nummer')
    ON CONFLICT (field_id) DO NOTHING;
  `)

  const duplicateKeyWarnings: string[] = []
  page.on('console', (message) => {
    if (message.text().includes('same key')) duplicateKeyWarnings.push(message.text())
  })
  await login(page, email, password)
  await page.goto(`/data/projects/${projectId}/configuration`)
  const dropdown = page.getByRole('combobox', {
    name: /Places ordered by|Orte sortieren nach/,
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

  await dropdown.click()
  await expect(page.getByRole('option', { name: 'status_unklar', exact: true })).toHaveCount(1)
  await page.getByRole('option', { name: 'status_unklar', exact: true }).click()
  await expect.poll(
    () => psql(`SELECT places_order_by FROM projects WHERE project_id = '${projectId}'`),
    { timeout: 90_000 },
  ).toBe('status_unklar')

  await dropdown.click()
  await page.getByRole('option', { name: 'nummer', exact: true }).click()
  await expect.poll(
    () => psql(`SELECT places_order_by FROM projects WHERE project_id = '${projectId}'`),
    { timeout: 90_000 },
  ).toBe('status_unklar,nummer')
  await page.reload()
  await expect(page.getByRole('button', { name: 'status_unklar remove' })).toBeVisible({ timeout: 120_000 })
  await expect(page.getByRole('button', { name: 'nummer remove' })).toBeVisible()
  await page.getByRole('button', { name: 'status_unklar remove' }).click()
  await expect.poll(
    () => psql(`SELECT places_order_by FROM projects WHERE project_id = '${projectId}'`),
    { timeout: 90_000 },
  ).toBe('nummer')
  expect(duplicateKeyWarnings).toEqual([])
})
