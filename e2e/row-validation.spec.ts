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
const toValidateSwitch = 'Show the view «To validate» in the tree'
test.afterEach(() => {
  psql(
    `SET electric.syncing = true; DELETE FROM projects WHERE project_id='${projectId}'`,
  )
})

test('appoint a reader, choose a view, and review matching checks and unassigned observations', async ({
  page,
  browser,
}, testInfo) => {
  const placeLevelId = randomUUID(),
    subprojectId = randomUUID(),
    placeId = randomUUID()
  const viewId = randomUUID(),
    importId = randomUUID(),
    oldId = randomUUID(),
    obsId = randomUUID()
  const match = randomUUID(),
    other = randomUUID()
  const existingCheck = randomUUID(),
    decidedWhileOffline = randomUUID()
  const childPlace = randomUUID(),
    returnedCheck = randomUUID()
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
    INSERT INTO observations(observation_id,observation_import_id,label) VALUES ('${oldId}','${importId}','Earlier observation');
    INSERT INTO checks(check_id,place_id,data) VALUES
      ('${existingCheck}','${placeId}','{"kind":"survey"}'),
      ('${decidedWhileOffline}','${placeId}','{"kind":"survey"}');`)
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
    // the view is project configuration: a validator who only reads is not offered it
    await expect(
      settings.getByRole('switch', { name: toValidateSwitch }),
    ).toHaveCount(0)
    await settings.getByRole('button', { name: 'Close' }).click()
    await expect
      .poll(() =>
        psql(`SELECT validate_observations AND NOT validate_checks AND validate_table_views->>'${viewId}'='true'
      FROM projects JOIN place_levels USING (project_id) WHERE place_level_id='${placeLevelId}'`),
      )
      .toBe('t')
    psql(`SELECT set_config('request.jwt.claims','{"user_id":"${designer}"}',false);
      INSERT INTO checks(check_id,place_id,data) VALUES ('${match}','${placeId}','{"kind":"survey"}'), ('${other}','${placeId}','{"kind":"other"}');
      INSERT INTO place_levels(project_id,level,name_singular_en,table_views,validate_table_views)
        VALUES ('${projectId}',2,'Plot','{"${viewId}":true}','{"${viewId}":true}');
      INSERT INTO places(place_id,subproject_id,parent_id,level,name)
        VALUES ('${childPlace}','${subprojectId}','${placeId}',2,'Child plot');
      INSERT INTO checks(check_id,place_id,data) VALUES ('${returnedCheck}','${childPlace}','{"kind":"survey"}');
      UPDATE checks SET validation_state='returned',validation_comment='Please explain the count'
        WHERE check_id='${returnedCheck}';
      INSERT INTO observations(observation_id,observation_import_id,label) VALUES ('${obsId}','${importId}','New observation');`)
    await reviewer.goto(`${project}/subprojects?panes=tree,data`)
    await expect(
      reviewer
        .locator('.list-container')
        .getByRole('img', { name: '2 to validate' }),
    ).toBeVisible()

    await reviewer.goto(`${subproject}/subproject?panes=tree,data`)
    await reviewer
      .getByRole('button', { name: 'Validation queue', exact: true })
      .click()
    await expect(
      reviewer.getByRole('heading', { name: 'Validation queue (3)' }),
    ).toBeVisible()
    const queue = reviewer.getByRole('list', {
      name: 'Validation queue',
      exact: true,
    })
    await expect(queue.getByRole('listitem')).toHaveCount(3)
    const desktopViewport = reviewer.viewportSize()
    await reviewer.setViewportSize({ width: 390, height: 844 })
    const stateControl = reviewer.getByRole('combobox', {
      name: 'Validation state',
    })
    const tableControl = reviewer.getByRole('combobox', {
      name: 'Table',
      exact: true,
    })
    await expect
      .poll(async () => {
        const stateBox = await stateControl.boundingBox()
        const tableBox = await tableControl.boundingBox()
        return (
          !!stateBox &&
          !!tableBox &&
          stateBox.x + stateBox.width <= 390 &&
          stateBox.y + stateBox.height <= tableBox.y
        )
      })
      .toBe(true)
    if (desktopViewport) await reviewer.setViewportSize(desktopViewport)
    await reviewer
      .getByRole('combobox', { name: 'Validation state' })
      .selectOption('returned')
    await expect(queue.getByRole('listitem')).toHaveCount(1)
    await expect(queue).toContainText('Please explain the count')
    await reviewer
      .getByRole('combobox', { name: 'Table', exact: true })
      .selectOption('checks')
    await reviewer
      .getByRole('textbox', { name: 'Search label or place' })
      .fill('Child plot')
    await queue.getByRole('link').click()
    await expect(reviewer).toHaveURL(
      new RegExp(
        `/places/${placeId}/places/${childPlace}/table-views/${viewId}/checks/${returnedCheck}`,
      ),
    )
    await reviewer
      .getByRole('button', { name: 'Validate', exact: true })
      .click()
    await expect
      .poll(() =>
        psql(
          `SELECT validation_state FROM checks WHERE check_id='${returnedCheck}'`,
        ),
      )
      .toBe('validated')
    await expect(
      reviewer.getByRole('button', { name: 'Next record to validate' }),
    ).toBeDisabled()
    await reviewer
      .getByRole('button', { name: 'Back to validation queue' })
      .click()
    await expect(
      reviewer.getByText('No open validations for this selection.'),
    ).toBeVisible()
    await expect(
      reviewer.getByRole('textbox', { name: 'Search label or place' }),
    ).toHaveValue('Child plot')
    await reviewer
      .getByRole('textbox', { name: 'Search label or place' })
      .fill('')
    await reviewer
      .getByRole('combobox', { name: 'Table', exact: true })
      .selectOption('')
    await reviewer
      .getByRole('combobox', { name: 'Validation state' })
      .selectOption('open')
    await expect(queue.getByRole('listitem')).toHaveCount(2)
    await queue.locator(`a[href*="${match}"]`).click()
    await reviewer
      .getByRole('button', { name: 'Next record to validate' })
      .click()
    await expect(reviewer).toHaveURL(
      new RegExp(`/observations-to-assess/${obsId}`),
    )
    await reviewer
      .getByRole('button', { name: 'Back to validation queue' })
      .click()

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

    psql(`SELECT set_config('request.jwt.claims','{"user_id":"${designer}"}',false);
      UPDATE checks SET validation_state='returned',validation_comment='Please explain the count'
        WHERE check_id='${returnedCheck}';
      UPDATE observations SET validation_state='to_validate' WHERE observation_id='${obsId}';`)
    await reviewer.goto(`${subproject}/validation?panes=data`)
    await expect(queue.getByRole('listitem')).toHaveCount(2)
    await reviewer
      .getByRole('textbox', { name: 'Search label or place' })
      .fill('New observation')
    await expect(queue.getByRole('listitem')).toHaveCount(1)
    await context.setOffline(true)
    reviewer.once('dialog', (dialog) => dialog.accept())
    await reviewer
      .getByRole('button', { name: 'Validate all shown (1)' })
      .click()
    await expect(
      reviewer.getByText('No open validations for this selection.'),
    ).toBeVisible()
    expect(
      psql(
        `SELECT validation_state FROM observations WHERE observation_id='${obsId}'`,
      ),
    ).toBe('to_validate')
    await context.setOffline(false)
    await expect
      .poll(() =>
        psql(
          `SELECT validation_state FROM observations WHERE observation_id='${obsId}'`,
        ),
      )
      .toBe('validated')
    expect(
      psql(
        `SELECT validation_state FROM checks WHERE check_id='${returnedCheck}'`,
      ),
    ).toBe('returned')
    await reviewer
      .getByRole('textbox', { name: 'Search label or place' })
      .fill('')
    await expect(queue.getByRole('listitem')).toHaveCount(1)
    reviewer.once('dialog', (dialog) => dialog.accept())
    await reviewer
      .getByRole('button', { name: 'Validate all shown (1)' })
      .click()
    await expect
      .poll(() =>
        psql(
          `SELECT validation_state FROM checks WHERE check_id='${returnedCheck}'`,
        ),
      )
      .toBe('validated')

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
    psql(`SELECT set_config('request.jwt.claims','{"user_id":"${designer}"}',false);
      UPDATE checks SET validation_state='returned',validation_comment='Review again'
        WHERE check_id='${returnedCheck}';`)
    await reviewer.goto(`${subproject}/validation?panes=data`)
    await expect(queue.getByRole('listitem')).toHaveCount(1)
    await expect(
      reviewer.getByRole('button', { name: /Validate all shown/ }),
    ).toHaveCount(0)

    // the designer shows the "To validate" view on level 1 with one switch
    psql(`SELECT set_config('request.jwt.claims','{"user_id":"${designer}"}',false);
      UPDATE checks SET validation_state='to_validate' WHERE check_id='${match}';`)
    await page.goto(`${project}/project?panes=data`)
    await page
      .getByRole('button', { name: 'Configure validation' })
      .click({ timeout: 120_000 })
    const configure = page.getByRole('dialog', {
      name: 'Configure validation',
    })
    const showView = configure
      .getByRole('switch', { name: toValidateSwitch })
      .first()
    await showView.click()
    await expect(showView).toBeChecked()
    const toValidateViewOn = () =>
      psql(`SELECT tv.table_view_id FROM table_views tv JOIN place_levels pl USING (project_id)
        WHERE tv.project_id='${projectId}' AND tv.table_name='checks'
          AND tv.filter='[{"validation_state":{"$eq":"to_validate"}}]'::jsonb
          AND pl.level=1 AND pl.table_views->>tv.table_view_id::text='true'`)
    await expect.poll(toValidateViewOn).toMatch(/^[0-9a-f-]{36}$/)
    const toValidateId = toValidateViewOn()
    await configure.getByRole('button', { name: 'Close' }).click()
    await page.goto(`${subproject}/places/${placeId}/place?panes=tree,data`)
    await expect(
      page
        .locator(
          `a[class*="contentLink"][href*="/table-views/${toValidateId}/checks"]`,
        )
        .first(),
    ).toContainText('To validate (1)', { timeout: 60_000 })

    await page.goto(`${project}/table-views/checks/${toValidateId}?panes=data`)
    await expect(
      page.getByRole('combobox', { name: 'Field', exact: true }),
    ).toHaveText('Validation state')
    const filterValue = page.getByRole('combobox', {
      name: 'Value',
      exact: true,
    })
    await expect(filterValue).toHaveText('To validate')
    for (const [label, state] of [
      ['Returned', 'returned'],
      ['To validate', 'to_validate'],
    ]) {
      await filterValue.click()
      await page.getByRole('option', { name: label, exact: true }).click()
      await expect
        .poll(() =>
          JSON.parse(
            psql(
              `SELECT filter FROM table_views WHERE table_view_id='${toValidateId}'`,
            ),
          ),
        )
        .toEqual([{ validation_state: { $eq: state } }])
    }

    await page.goto(`${project}/project?panes=data`)
    await page.getByRole('button', { name: 'Configure validation' }).click()
    await expect(
      configure.getByRole('switch', { name: 'View: To validate', exact: true }),
    ).toHaveCount(0)
    const levelSwitches = configure.getByRole('switch', {
      name: toValidateSwitch,
    })
    await expect(levelSwitches).toHaveCount(2)
    await levelSwitches.nth(1).click()
    await expect(levelSwitches.nth(1)).toBeChecked()
    await levelSwitches.nth(0).click()
    await expect(levelSwitches.nth(0)).not.toBeChecked()
    await expect
      .poll(() =>
        psql(`SELECT string_agg(table_views->>'${toValidateId}', ',' ORDER BY level)
          FROM place_levels WHERE project_id='${projectId}'`),
      )
      .toBe('false,true')
    expect(
      psql(`SELECT count(*) FROM table_views WHERE project_id='${projectId}'
        AND table_name='checks' AND filter='[{"validation_state":{"$eq":"to_validate"}}]'::jsonb`),
    ).toBe('1')
    expect(
      psql(`SELECT bool_and(table_views->>'${viewId}'='true') FROM place_levels
        WHERE project_id='${projectId}'`),
    ).toBe('t')

    const checksEnrollment = configure.getByRole('group', {
      name: /: Checks$/,
      exact: false,
    })
    await expect(checksEnrollment).toContainText(
      'Existing records without a validation state: 2',
    )
    const cancelEnrollment = page
      .waitForEvent('dialog')
      .then(async (dialog) => {
        expect(dialog.message()).toContain('Mark 2 existing records')
        await dialog.dismiss()
      })
    await Promise.all([
      cancelEnrollment,
      checksEnrollment
        .getByRole('button', { name: 'Submit for validation', exact: true })
        .click(),
    ])
    await expect(checksEnrollment).toContainText(
      'Existing records without a validation state: 2',
    )
    await expect(
      checksEnrollment.getByRole('button', {
        name: 'Submit for validation',
        exact: true,
      }),
    ).toBeEnabled()
    await page.screenshot({
      path: testInfo.outputPath('enrollment-desktop.png'),
      animations: 'disabled',
    })
    const enrollmentViewport = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 844 })
    await checksEnrollment.scrollIntoViewIfNeeded()
    await expect
      .poll(async () => {
        const box = await checksEnrollment.boundingBox()
        return !!box && box.x >= 0 && box.x + box.width <= 390
      })
      .toBe(true)
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForFunction(
      () => document.documentElement.dataset.theme === 'dark',
    )
    await page.screenshot({
      path: testInfo.outputPath('enrollment-mobile-dark.png'),
      animations: 'disabled',
    })
    await page.emulateMedia({ colorScheme: 'light' })
    if (enrollmentViewport) await page.setViewportSize(enrollmentViewport)

    await page.context().setOffline(true)
    // The support fallback must still use the guarded RPC for enrollment.
    await page.evaluate(() =>
      localStorage.setItem('ps-apply-operations', 'off'),
    )
    page.once('dialog', (dialog) => dialog.accept())
    await checksEnrollment
      .getByRole('button', { name: 'Submit for validation', exact: true })
      .click()
    await expect(checksEnrollment.getByRole('status')).toContainText(
      '2 of 2 records included',
    )
    expect(
      psql(
        `SELECT count(*) FROM checks WHERE check_id IN ('${existingCheck}', '${decidedWhileOffline}') AND validation_state IS NULL`,
      ),
    ).toBe('2')
    psql(`SELECT set_config('request.jwt.claims','{"user_id":"${designer}"}',false);
      UPDATE checks SET validation_state='returned',validation_comment='Decided on another device'
        WHERE check_id='${decidedWhileOffline}';`)
    await page.context().setOffline(false)
    await expect
      .poll(() =>
        psql(
          `SELECT validation_state FROM checks WHERE check_id='${existingCheck}'`,
        ),
      )
      .toBe('to_validate')
    await expect(
      page.getByText(
        'A record was changed after you looked at it. Please review it again.',
      ),
    ).toBeVisible()
    expect(
      psql(
        `SELECT validation_state || ':' || validation_comment FROM checks WHERE check_id='${decidedWhileOffline}'`,
      ),
    ).toBe('returned:Decided on another device')
    await page.evaluate(() => localStorage.removeItem('ps-apply-operations'))
    const observationsEnrollment = configure.getByRole('group', {
      name: 'Validate observations in this project',
      exact: true,
    })
    page.once('dialog', (dialog) => dialog.accept())
    await observationsEnrollment
      .getByRole('button', { name: 'Mark as validated', exact: true })
      .click()
    await expect(observationsEnrollment.getByRole('status')).toContainText(
      '1 of 1 records included',
    )
    await expect
      .poll(() =>
        psql(
          `SELECT validation_state FROM observations WHERE observation_id='${oldId}'`,
        ),
      )
      .toBe('validated')
    expect(
      psql(
        `SELECT validation_state IS NULL FROM checks WHERE check_id='${other}'`,
      ),
    ).toBe('t')
    expect(
      psql(
        `SELECT validation_state FROM checks WHERE check_id='${returnedCheck}'`,
      ),
    ).toBe('returned')
  } finally {
    await context.close()
  }
})
