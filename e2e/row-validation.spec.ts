import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import {
  ensureProjectFixture,
  ensureUser,
  grantRoles,
  login,
  psql,
} from './helpers.ts'

const projectId = randomUUID()
test.afterEach(() => {
  psql(
    `SET electric.syncing = true; DELETE FROM projects WHERE project_id='${projectId}'`,
  )
})

test('appoint a reader, choose a view, and review matching checks and unassigned observations', async ({
  page,
  browser,
}) => {
  const placeLevelId = randomUUID(),
    subprojectId = randomUUID(),
    placeId = randomUUID()
  const viewId = randomUUID(),
    importId = randomUUID(),
    oldId = randomUUID(),
    obsId = randomUUID()
  const match = randomUUID(),
    other = randomUUID()
  const password = 'e2e-test-password-123'
  const project = `/data/projects/${projectId}`
  const subproject = `${project}/subprojects/${subprojectId}`
  await ensureProjectFixture({
    projectId,
    placeLevelId,
    subprojectId,
    placeId,
    projectName: 'Validation fixture',
    subprojectName: 'Validation area',
    placeName: 'Sample plot',
  })
  const accounts = {
    design: 'validation-design@test.ch',
    'read-all': 'validation-reader@test.ch',
  }
  for (const [role, email] of Object.entries(accounts)) {
    const userId = await ensureUser({ email, password, name: role })
    await grantRoles({
      email,
      userId,
      projectId,
      role,
      subprojectIds: [subprojectId],
      placeIds: [placeId],
    })
  }
  const reader = psql(
    `SELECT project_user_id FROM project_users WHERE project_id='${projectId}' AND email='${accounts['read-all']}'`,
  )
  const designer = psql(
    `SELECT auth_user_id FROM project_users WHERE project_id='${projectId}' AND email='${accounts.design}'`,
  )
  psql(`SELECT set_config('request.jwt.claims','{"user_id":"${designer}"}',false);
    INSERT INTO table_views(table_view_id,project_id,table_name,name_plural_en,filter)
      VALUES ('${viewId}','${projectId}','checks','Surveys','[{"data.kind":{"$eq":"survey"}}]');
    UPDATE place_levels SET table_views='{"${viewId}":true}' WHERE place_level_id='${placeLevelId}';
    INSERT INTO observation_imports(observation_import_id,subproject_id) VALUES ('${importId}','${subprojectId}');
    INSERT INTO observations(observation_id,observation_import_id,label) VALUES ('${oldId}','${importId}','Earlier observation');`)
  await page.addInitScript(() => localStorage.setItem('language', '"en"'))
  await login(page, accounts.design, password)
  await page.goto(`${project}/users/${reader}?panes=data`)
  await page
    .getByRole('switch', { name: 'Validator', exact: true })
    .click({ timeout: 120_000 })
  const setup = page.getByRole('dialog', { name: 'Configure validation' })
  await expect(setup).toBeVisible()
  await expect(
    setup.getByRole('switch', {
      name: 'Validate observations in this project',
    }),
  ).not.toBeChecked()
  await setup.getByRole('button', { name: 'Close' }).click()
  await expect
    .poll(() =>
      psql(
        `SELECT is_validator FROM project_users WHERE project_user_id='${reader}'`,
      ),
    )
    .toBe('t')

  const context = await browser.newContext({ ignoreHTTPSErrors: true })
  try {
    const reviewer = await context.newPage()
    await reviewer.addInitScript(() => localStorage.setItem('language', '"en"'))
    await login(reviewer, accounts['read-all'], password)
    await reviewer.goto(`${project}/project?panes=data`)
    await reviewer
      .getByRole('button', { name: 'Configure validation' })
      .click({ timeout: 120_000 })
    const settings = reviewer.getByRole('dialog', {
      name: 'Configure validation',
    })
    const viewScope = settings.getByRole('switch', { name: 'View: Surveys' })
    await viewScope.click()
    await expect(viewScope).toBeChecked()
    const observationScope = settings.getByRole('switch', {
      name: 'Validate observations in this project',
    })
    await observationScope.click()
    await expect(observationScope).toBeChecked()
    await settings.getByRole('button', { name: 'Close' }).click()
    await expect
      .poll(() =>
        psql(`SELECT validate_observations AND NOT validate_checks AND validate_table_views->>'${viewId}'='true'
      FROM projects JOIN place_levels USING (project_id) WHERE place_level_id='${placeLevelId}'`),
      )
      .toBe('t')
    psql(`SELECT set_config('request.jwt.claims','{"user_id":"${designer}"}',false);
      INSERT INTO checks(check_id,place_id,data) VALUES ('${match}','${placeId}','{"kind":"survey"}'), ('${other}','${placeId}','{"kind":"other"}');
      INSERT INTO observations(observation_id,observation_import_id,label) VALUES ('${obsId}','${importId}','New observation');`)
    await reviewer.goto(`${project}/subprojects?panes=tree,data`)
    await expect(
      reviewer
        .locator('.list-container')
        .getByRole('img', { name: '2 to validate' }),
    ).toBeVisible()
    await reviewer.goto(
      `${subproject}/places/${placeId}/table-views/${viewId}/checks?panes=tree,data`,
    )
    const bulk = reviewer.getByRole('button', {
      name: 'Validate all shown (1)',
    })
    reviewer.once('dialog', (dialog) => dialog.accept())
    await bulk.click()
    await expect
      .poll(() =>
        psql(`SELECT validation_state FROM checks WHERE check_id='${match}'`),
      )
      .toBe('validated')
    expect(
      psql(
        `SELECT validation_state IS NULL FROM checks WHERE check_id='${other}'`,
      ),
    ).toBe('t')

    await reviewer.goto(
      `${subproject}/observations-to-assess/${obsId}?panes=data`,
    )
    await reviewer
      .getByRole('button', { name: 'Validate', exact: true })
      .click()
    await expect
      .poll(() =>
        psql(
          `SELECT validation_by FROM observations WHERE observation_id='${obsId}' AND place_id IS NULL`,
        ),
      )
      .toBe(accounts['read-all'])
    await reviewer.goto(`${subproject}/observations-to-assess?panes=tree,data`)
    const list = reviewer.locator('.list-container')
    await expect(
      list.getByText('Earlier observation', { exact: true }),
    ).toBeVisible()
    await reviewer
      .getByRole('combobox', { name: 'Validation state' })
      .selectOption('validated')
    await expect(
      list.getByText('New observation', { exact: true }),
    ).toBeVisible()
    await expect(
      list.getByText('Earlier observation', { exact: true }),
    ).toHaveCount(0)

    await reviewer.goto(
      `${subproject}/observations-to-assess/${oldId}?panes=data`,
    )
    const validate = reviewer.getByRole('button', {
      name: 'Validate',
      exact: true,
    })
    await expect(validate).toBeVisible()
    await page.getByRole('switch', { name: 'Validator', exact: true }).click()
    await expect(validate).toHaveCount(0, { timeout: 45_000 })
    expect(
      psql(
        `SELECT validation_state FROM observations WHERE observation_id='${obsId}'`,
      ),
    ).toBe('validated')
    expect(
      psql(
        `SELECT validate_observations FROM projects WHERE project_id='${projectId}'`,
      ),
    ).toBe('t')
  } finally {
    await context.close()
  }
})
