import { expect, test } from '@playwright/test'

import { ensureProjectFixture, ensureUser, grantRoles, login, psql } from './helpers.ts'

const email = process.env.E2E_EMAIL ?? `e2e-place-label-${Date.now()}@test.ch`
const password = process.env.E2E_PASSWORD ?? 'e2e-test-password-123'
const project = 'c0500000-0000-7000-8000-000000000001'
const subproject = 'c0500000-0000-7000-8000-000000000002'
const place = 'c0500000-0000-7000-8000-000000000003'
const firstLevel = 'c0500000-0000-7000-8000-000000000004'
const secondLevel = 'c0500000-0000-7000-8000-000000000005'
const secondPlace = 'c0500000-0000-7000-8000-000000000006'

test('place-level recipes display and save independently', async ({ page }) => {
  const userId = await ensureUser({ email, password, name: 'E2E Place Labels' })
  await ensureProjectFixture({
    projectId: project,
    projectName: 'e2e_place_labels',
    placeLevelId: firstLevel,
    subprojectId: subproject,
    subprojectName: 'e2e_place_labels_subproject',
    placeId: place,
    placeName: 'First',
  })
  psql(`
    SET electric.syncing TO 'true';
    UPDATE place_levels SET label_recipe = '[{"type":"field","value":"column:name"}]' WHERE place_level_id = '${firstLevel}';
    INSERT INTO place_levels(place_level_id, project_id, level, label_recipe)
    VALUES ('${secondLevel}', '${project}', 2, '[{"type":"separator","value":"second"}]')
    ON CONFLICT (place_level_id) DO UPDATE SET label_recipe = EXCLUDED.label_recipe;
    INSERT INTO places(place_id, parent_id, subproject_id, level, name, label)
    VALUES ('${secondPlace}', '${place}', '${subproject}', 2, 'Second', 'second')
    ON CONFLICT (place_id) DO UPDATE SET label = EXCLUDED.label;
    UPDATE places SET label = 'First' WHERE place_id = '${place}';
  `)
  await grantRoles({
    email, userId, projectId: project, role: 'design',
    subprojectIds: [subproject], placeIds: [place, secondPlace],
  })

  await login(page, email, password)
  await page.goto(`/data/projects/${project}/place-levels/${firstLevel}`)
  const target = page.locator('[class*="targetContainer"]').first()
  await expect(target.getByText(/Name \(Tabellenspalte\)|Name \(table column\)/)).toBeVisible({ timeout: 180_000 })
  const source = target.locator('[class*="fieldElement"]').first()
  const box = await source.boundingBox()
  if (!box) throw new Error('Recipe field is not visible')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(10, 10, { steps: 20 })
  await page.mouse.up()
  await page.getByRole('button', { name: /Änderungen anwenden|Apply changes/ }).click()
  await expect.poll(
    () => psql(`SELECT label_recipe::text FROM place_levels WHERE place_level_id = '${firstLevel}'`),
    { timeout: 90_000 },
  ).toBe('[]')
  await expect.poll(
    () => psql(`SELECT label FROM places WHERE place_id = '${place}'`),
    { timeout: 90_000 },
  ).toBe(place)
  expect(psql(`SELECT label FROM places WHERE place_id = '${secondPlace}'`)).toBe('second')

  await page.goto(`/data/projects/${project}/place-levels/${secondLevel}`)
  await expect(page.locator('[class*="targetContainer"] input')).toHaveValue('second', { timeout: 120_000 })
})
