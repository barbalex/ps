import { expect, test } from '@playwright/test'
import { ensureProjectFixture, ensureUser, grantRoles, login, psql } from './helpers.ts'

const projectId = 'c137e604-0000-4000-8000-000000000001'
const subprojectId = 'c137e604-0000-4000-8000-000000000002'
const placeId = 'c137e604-0000-4000-8000-000000000003'
const childId = 'c137e604-0000-4000-8000-000000000004'
const email = 'place-users-navigation@test.ch'
const password = 'e2e-test-password-123'
const parent = `/data/projects/${projectId}/subprojects/${subprojectId}/places/${placeId}`
const child = `${parent}/places/${childId}`

test('place Users follows each level’s subform or branch setting', async ({ page }) => {
  await ensureProjectFixture({
    projectId, subprojectId, placeId, projectName: 'Place users navigation',
    placeLevelId: 'c137e604-0000-4000-8000-000000000005',
    subprojectName: 'Navigation fixture', placeName: 'Parent',
  })
  psql(`
    SET electric.syncing TO 'true';
    UPDATE place_levels SET place_roles_in_place = false, name_singular_en = 'Population'
      WHERE project_id = '${projectId}' AND level = 1;
    INSERT INTO place_levels (place_level_id, project_id, level, name_singular_en, place_roles_in_place)
      VALUES ('c137e604-0000-4000-8000-000000000006', '${projectId}', 2, 'Subpopulation', true)
      ON CONFLICT DO NOTHING;
    INSERT INTO places (place_id, subproject_id, parent_id, level, name)
      VALUES ('${childId}', '${subprojectId}', '${placeId}', 2, 'Child') ON CONFLICT DO NOTHING;
  `)
  const userId = await ensureUser({ email, password, name: 'Place users navigation' })
  await grantRoles({ email, userId, projectId, role: 'design', subprojectIds: [subprojectId], placeIds: [placeId, childId] })
  psql(`
    SET electric.syncing TO 'true';
    UPDATE place_roles r SET label = '${email}' FROM project_users u
      WHERE r.project_user_id = u.project_user_id AND u.email = '${email}'
        AND r.place_id IN ('${placeId}', '${childId}');
  `)

  await page.addInitScript(() => localStorage.setItem('language', '"en"'))
  await login(page, email, password)
  const panes = '?panes=tree,data&designing=1'
  const active = page.locator('span[class*="contentLabel"]')
  const treeLink = (path: string) => page.locator(`a[class*="contentLink"][href^="${path}"]`).first()
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: /^Users \(/ }) })
  const parentForm = page.getByRole('heading', { name: 'Population', exact: true })

  await page.goto(`${child}/place${panes}`)
  await section.getByRole('heading', { level: 2 }).click({ timeout: 120_000 })
  await section.getByText(email, { exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`${child}/users/[0-9a-f-]+`))
  for (const reload of [false, true]) {
    if (reload) await page.reload()
    await expect(section.getByRole('heading', { name: /Subpopulation-User/i })).toBeVisible()
    await expect(active).toHaveText('Subpopulation')
    await expect(treeLink(`${child}/users`)).toHaveCount(0)
  }

  await page.goto(`${parent}/place${panes}`)
  await expect(parentForm).toBeVisible()
  await expect(section).toHaveCount(0)
  await treeLink(`${parent}/users`).click()
  await expect(active).toContainText('Users')
  await expect(parentForm).toHaveCount(0)
  await page.locator('.list-container').getByText(email, { exact: true }).click()
  await expect(page.getByRole('heading', { name: /Population-User/i })).toBeVisible()
  await expect(active).toHaveText(email)
  await expect(parentForm).toHaveCount(0)
})
