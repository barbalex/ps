import { expect, test } from '@playwright/test'

import { ensureProjectFixture, ensureUser, grantRoles, login, psql } from './helpers.ts'

const email = process.env.E2E_EMAIL ?? `e2e-view-label-${Date.now()}@test.ch`
const password = process.env.E2E_PASSWORD ?? 'e2e-test-password-123'
const project = 'c0600000-0000-7000-8000-000000000001'
const subproject = 'c0600000-0000-7000-8000-000000000002'
const place = 'c0600000-0000-7000-8000-000000000003'
const level = 'c0600000-0000-7000-8000-000000000004'
const fieldView = 'c0600000-0000-7000-8000-000000000005'
const yearView = 'c0600000-0000-7000-8000-000000000006'

test('legacy view labels appear in the single recipe editor and can be changed', async ({ page }) => {
  const userId = await ensureUser({ email, password, name: 'E2E View Labels' })
  await ensureProjectFixture({
    projectId: project,
    projectName: 'e2e_view_labels',
    placeLevelId: level,
    subprojectId: subproject,
    subprojectName: 'e2e_view_labels_subproject',
    placeId: place,
    placeName: 'Place',
  })
  psql(`
    SET electric.syncing TO 'true';
    INSERT INTO fields(field_id, project_id, table_name, name, field_label)
    VALUES ('c0600000-0000-7000-8000-000000000007', '${project}', 'checks', 'typ', 'Typ')
    ON CONFLICT (field_id) DO NOTHING;
    INSERT INTO table_views(table_view_id, project_id, table_name, label_by, label_recipe)
    VALUES ('${fieldView}', '${project}', 'checks', '["typ"]', NULL),
           ('${yearView}', '${project}', 'checks', NULL, NULL)
    ON CONFLICT (table_view_id) DO NOTHING;
    UPDATE table_views SET label_by = '["typ"]', label_recipe = NULL WHERE table_view_id = '${fieldView}';
    UPDATE table_views SET label_by = NULL, label_recipe = NULL WHERE table_view_id = '${yearView}';
  `)
  await grantRoles({
    email, userId, projectId: project, role: 'design',
    subprojectIds: [subproject], placeIds: [place],
  })
  await login(page, email, password)
  await page.goto(`/data/projects/${project}/table-views/checks/${fieldView}`)
  const target = page.locator('[class*="targetContainer"]').first()
  await expect(target.getByText(/^(Jahr|Year)$/)).toBeVisible({ timeout: 180_000 })
  await expect(target.getByText('Typ', { exact: true })).toBeVisible()
  await expect(page.getByText(/Label rows with|Zeilen beschriften mit/)).toHaveCount(0)
  const separator = target.locator('input')
  await expect(separator).toHaveValue(': ')
  await separator.fill(' - ')
  await page.getByRole('button', { name: /Änderungen anwenden|Apply changes/ }).click()
  await expect.poll(
    () => psql(`SELECT to_json(label_recipe->1->>'value')::text FROM table_views WHERE table_view_id = '${fieldView}'`),
    { timeout: 90_000 },
  ).toBe('" - "')
  expect(psql(`SELECT label_recipe->2->>'default' FROM table_views WHERE table_view_id = '${fieldView}'`)).toBe('(kein Typ)')
  await page.reload()
  await expect(page.locator('[class*="targetContainer"] input')).toHaveValue(' - ', { timeout: 120_000 })

  await page.goto(`/data/projects/${project}/table-views/checks/${yearView}`)
  const yearTarget = page.locator('[class*="targetContainer"]').first()
  await expect(yearTarget.getByText(/^(Jahr|Year)$/)).toBeVisible({ timeout: 120_000 })
  await expect(yearTarget.locator('input')).toHaveCount(0)
  await expect(yearTarget.getByText('Typ', { exact: true })).toHaveCount(0)
})
