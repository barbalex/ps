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

test('keeps a validation conversation across offline replies, resubmission and later decisions', async ({
  page: reviewer,
  browser,
}) => {
  test.setTimeout(240_000)
  const subprojectId = randomUUID(),
    placeId = randomUUID(),
    placeLevelId = randomUUID()
  const checkId = randomUUID()
  const password = 'e2e-test-password-123'
  await ensureProjectFixture({
    projectId,
    subprojectId,
    placeId,
    placeLevelId,
    projectName: 'Conversation fixture',
    subprojectName: 'Conversation area',
    placeName: 'Conversation plot',
  })
  const users: Record<string, string> = {}
  for (const role of ['design', 'write-all', 'read-all']) {
    const email = `validation-conversation-${role}@test.ch`
    const userId = await ensureUser({ email, password, name: role })
    users[role] = userId
    await grantRoles({
      email,
      userId,
      projectId,
      role,
      subprojectIds: [subprojectId],
      placeIds: [placeId],
    })
  }
  psql(`SELECT set_config('request.jwt.claims','{"user_id":"${users.design}"}',false);
    UPDATE place_levels SET validate_checks=true, check_files=true, check_files_in_check=true WHERE place_level_id='${placeLevelId}';
    UPDATE project_users SET is_validator=true WHERE project_id='${projectId}' AND auth_user_id='${users['read-all']}';
    INSERT INTO checks(check_id,place_id,data) VALUES ('${checkId}','${placeId}','{"count":12}');`)
  const url = `/data/projects/${projectId}/subprojects/${subprojectId}/places/${placeId}/checks/${checkId}?panes=data`
  const state = () =>
    psql(`SELECT validation_state FROM checks WHERE check_id='${checkId}'`)
  const count = (body: string) =>
    psql(
      `SELECT count(*) FROM checks c
       WHERE check_id='${checkId}' AND EXISTS (
         SELECT FROM jsonb_array_elements(c.validation_discussion) m
         WHERE m->>'body'='${body}')`,
    )
  const writerContext = await browser.newContext({ ignoreHTTPSErrors: true })
  const writer = await writerContext.newPage()
  let holdReviewSync = false
  const { promise: reviewSyncReleased, resolve: releaseReviewSync } =
    Promise.withResolvers<void>()
  await reviewer.route('**/v1/shape?**', async (route) => {
    if (new URL(route.request().url()).searchParams.get('table') !== 'checks') {
      await route.continue()
      return
    }
    const response = await route.fetch({ timeout: 120_000 })
    if (holdReviewSync) await reviewSyncReleased
    await route.fulfill({ response })
  })
  try {
    for (const [page, role] of [
      [reviewer, 'read-all'],
      [writer, 'write-all'],
    ] as const) {
      await page.addInitScript(() => localStorage.setItem('language', '"en"'))
      await login(page, `validation-conversation-${role}@test.ch`, password)
      await page.goto(url)
      await expect(
        page.getByRole('textbox', { name: 'Your reply', exact: true }),
      ).toBeVisible({ timeout: 120_000 })
    }
    const discussion = writer.getByRole('region', {
      name: 'Validation discussion',
    })
    await reviewer.getByRole('button', { name: 'Return', exact: true }).click()
    await reviewer
      .getByRole('textbox', { name: 'What needs to change?' })
      .fill('Does this include seedlings?')
    await reviewer
      .getByRole('button', { name: 'Return row', exact: true })
      .click()
    await expect.poll(state).toBe('returned')
    await expect(
      discussion.getByText('Does this include seedlings?', { exact: true }),
    ).toBeVisible()
    await expect(
      writer.getByRole('button', { name: 'Reply and resubmit', exact: true }),
    ).toBeDisabled()
    // Reproduce an already-open form after Syncer has gated live notifications.
    await reviewer.evaluate(async () => {
      const modulePath = '/src/modules/gateLiveNotifyTriggers.ts'
      const { gateLiveNotifyTriggers } = await import(modulePath)
      await gateLiveNotifyTriggers(window.__pglite_db__)
    })
    await writerContext.setOffline(true)
    await writer
      .getByRole('textbox', { name: 'Your reply', exact: true })
      .fill('It includes seedlings')
    await writer.getByRole('button', { name: 'Reply', exact: true }).click()
    await expect(
      discussion.getByText('Waiting to sync', { exact: false }),
    ).toBeVisible()
    await reviewer
      .getByRole('textbox', { name: 'Your reply', exact: true })
      .fill('Please check the photograph too')
    holdReviewSync = true
    const replyResponse = reviewer.waitForResponse((response) =>
      response.url().includes('/rpc/apply_operations'),
    )
    await reviewer.getByRole('button', { name: 'Reply', exact: true }).click()
    expect(await (await replyResponse).json()).toMatchObject([{ status: 'applied' }])
    await expect.poll(() => count('Please check the photograph too')).toBe('1')
    const reviewerDiscussion = reviewer.getByRole('region', {
      name: 'Validation discussion',
    })
    await expect.poll(() => reviewer.evaluate(() =>
      JSON.parse(localStorage.getItem('operationsQueueAtom') ?? '[]').length,
    )).toBe(0)
    const replySynced = () => reviewer.evaluate(async (id) => {
      const result = await window.__pglite_db__!.query<{ present: boolean }>(
        `SELECT validation_discussion @> '[{"body":"Please check the photograph too"}]'::jsonb
          AS present FROM checks WHERE check_id=$1`,
        [id],
      )
      return result.rows[0]?.present
    }, checkId)
    // The server accepted it, but Electric's echo is deliberately held back.
    expect(await replySynced()).toBe(false)
    await expect(
      reviewerDiscussion.getByText('Please check the photograph too', { exact: true }),
    ).toBeVisible()
    await expect(
      reviewerDiscussion.getByText('Waiting to sync', { exact: false }),
    ).toBeVisible()
    holdReviewSync = false
    releaseReviewSync()
    await expect.poll(replySynced).toBe(true)
    await expect(
      reviewerDiscussion.getByText('Waiting to sync', { exact: false }),
    ).toHaveCount(0)
    await expect(
      reviewerDiscussion.getByText('Please check the photograph too', { exact: true }),
    ).toHaveCount(1)
    await writerContext.setOffline(false)
    await expect
      .poll(() => count('It includes seedlings'), { timeout: 30_000 })
      .toBe('1')
    await expect(
      discussion.getByText('Please check the photograph too', { exact: true }),
    ).toBeVisible()
    expect(state()).toBe('returned')
    await writer
      .getByRole('textbox', { name: 'Your reply', exact: true })
      .fill('The photograph confirms the count')
    await writer
      .getByRole('button', { name: 'Reply and resubmit', exact: true })
      .click()
    await expect.poll(state).toBe('to_validate')
    await expect(
      reviewerDiscussion.getByText('The photograph confirms the count', { exact: true }),
    ).toBeVisible()
    const form = reviewer.locator('.form-container')
    const heading = form.getByRole('heading', { name: 'Validation', exact: true })
    const field = form.getByText('Relevant for reports', { exact: true })
    const files = form.getByRole('heading', { name: 'Files (0)', exact: true })
    await expect(heading.or(field).or(files)).toHaveText([
      'Validation', 'Relevant for reports', 'Files (0)',
    ])
    const stateLine = form.locator('p').filter({ hasText: /^State:/ })
    await expect(stateLine).toHaveText('State: To validate')
    await reviewer
      .getByRole('button', { name: 'Validate', exact: true })
      .click()
    await expect.poll(state).toBe('validated')
    const disclosure = form.getByRole('button', { name: 'Validated', exact: true })
    await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    await expect(field.or(disclosure).or(files)).toHaveText([
      'Relevant for reports', 'Validated', 'Files (0)',
    ])
    await expect(reviewerDiscussion).toBeHidden()
    await writer.getByRole('button', { name: 'Validated', exact: true }).click()
    await expect(
      discussion.getByText('Does this include seedlings?', { exact: true }),
    ).toBeVisible()
    await expect(
      discussion.getByText('The photograph confirms the count', {
        exact: true,
      }),
    ).toBeVisible()
    expect(
      psql(`SELECT data->>'count' FROM checks WHERE check_id='${checkId}'`),
    ).toBe('12')

    await disclosure.focus()
    await disclosure.press('Enter')
    await expect(reviewerDiscussion).toBeVisible()
    await expect(stateLine).toHaveCount(0)
    await reviewer.getByRole('button', { name: 'Return', exact: true }).click()
    await reviewer
      .getByRole('textbox', { name: 'What needs to change?' })
      .fill('One more question')
    await reviewer
      .getByRole('button', { name: 'Return row', exact: true })
      .click()
    await expect(
      discussion.getByText('One more question', { exact: true }),
    ).toBeVisible()
    await expect(heading.or(field)).toHaveText(['Validation', 'Relevant for reports'])
    await expect(stateLine).toHaveText('State: Returned')
    await writerContext.setOffline(true)
    await writer
      .getByRole('textbox', { name: 'Your reply', exact: true })
      .fill('Answer written offline')
    await writer
      .getByRole('button', { name: 'Reply and resubmit', exact: true })
      .click()
    await expect(
      discussion.getByText('Waiting to sync', { exact: false }),
    ).toBeVisible()
    await reviewer
      .getByRole('textbox', { name: 'Your reply', exact: true })
      .fill('New evidence changes the question')
    await reviewer.getByRole('button', { name: 'Reply', exact: true }).click()
    await expect
      .poll(() => count('New evidence changes the question'))
      .toBe('1')
    // Reload with the API held offline, but allow Vite to load its modules.
    await writerContext.route('**/rpc/apply_operations', (route) =>
      route.abort(),
    )
    await writerContext.setOffline(false)
    await writer.reload()
    await expect(
      discussion.getByText('Waiting to sync', { exact: false }),
    ).toBeVisible({ timeout: 120_000 })
    await writerContext.unroute('**/rpc/apply_operations')
    await expect(discussion.getByRole('alert')).toContainText(
      'The record or discussion changed',
      { timeout: 30_000 },
    )
    expect(state()).toBe('returned')
    expect(count('Answer written offline')).toBe('0')
    await writer.reload()
    await expect(discussion.getByRole('alert')).toContainText(
      'Answer written offline',
    )
    await discussion.getByRole('button', { name: 'Edit reply' }).click()
    await expect(
      writer.getByRole('textbox', { name: 'Your reply', exact: true }),
    ).toHaveValue('Answer written offline')
    await writer.getByRole('button', { name: 'Reply', exact: true }).click()
    await expect.poll(() => count('Answer written offline')).toBe('1')
    await expect(discussion.getByRole('alert')).toHaveCount(0)
    expect(state()).toBe('returned')
  } finally {
    releaseReviewSync()
    await reviewer.unrouteAll({ behavior: 'ignoreErrors' })
    await writerContext.close()
  }
})

test('reviews goals and inline goal and subproject reports in their own queues', async ({
  page,
  context,
}) => {
  const subprojectId = randomUUID(),
    placeId = randomUUID(),
    placeLevelId = randomUUID()
  const password = 'e2e-test-password-123'
  const project = `/data/projects/${projectId}`
  const subproject = `${project}/subprojects/${subprojectId}`
  await ensureProjectFixture({
    projectId,
    subprojectId,
    placeId,
    placeLevelId,
    projectName: 'Goal validation fixture',
    subprojectName: 'Goal validation area',
    placeName: 'Goal plot',
  })
  const users: Record<string, string> = {}
  for (const role of ['design', 'write-all', 'read-all']) {
    const email = `validation-goals-${role}@test.ch`
    const userId = await ensureUser({ email, password, name: role })
    users[role] = userId
    await grantRoles({
      email,
      userId,
      projectId,
      role,
      subprojectIds: [subprojectId],
      placeIds: [placeId],
    })
  }
  psql(`SELECT set_config('request.jwt.claims','{"user_id":"${users.design}"}',false);
    UPDATE project_users SET is_validator=true WHERE project_id='${projectId}' AND auth_user_id='${users['read-all']}';`)
  const goal = randomUUID()
  const tables = [
    {
      table: 'goals',
      key: 'goal_id',
      parentKey: 'subproject_id',
      parent: subprojectId,
      title: 'Goals',
      scopeTitle: 'Goals',
      path: `${subproject}/goals`,
      scope: `${subproject}/validation/goals`,
      existing: goal,
    },
    {
      table: 'goal_reports',
      key: 'goal_report_id',
      parentKey: 'goal_id',
      parent: goal,
      title: 'Goal Reports',
      scopeTitle: 'Goal Reports',
      path: `${subproject}/goals/${goal}/reports`,
      scope: `${subproject}/goals/${goal}/validation/goal_reports`,
      existing: randomUUID(),
    },
    {
      table: 'subproject_reports',
      key: 'subproject_report_id',
      parentKey: 'subproject_id',
      parent: subprojectId,
      title: 'Subproject Reports',
      // the subproject calls the list "Reports", and its validation list follows it
      scopeTitle: 'Reports',
      path: `${subproject}/reports`,
      scope: `${subproject}/validation/subproject_reports`,
      existing: randomUUID(),
    },
  ].map((item) => ({ ...item, pending: randomUUID() }))
  for (const { table, key, parentKey, parent, existing } of tables) {
    psql(`SELECT set_config('request.jwt.claims','{"user_id":"${users['write-all']}"}',false);
      INSERT INTO ${table}(${key},${parentKey},year${table === 'goal_reports' ? ',label' : ''})
      VALUES('${existing}','${parent}',2024${table === 'goal_reports' ? ",'2024'" : ''});`)
  }
  await page.addInitScript(() => localStorage.setItem('language', '"en"'))
  await login(page, 'validation-goals-read-all@test.ch', password)
  await page.goto(`${subproject}/subproject?panes=data`)
  await expect(page.getByRole('heading', { name: 'Reports (1)', exact: true }))
    .toBeVisible({ timeout: 120_000 })
  await expect(page.getByRole('heading', { name: /^Reports to validate/ }))
    .toHaveCount(0)
  await page.goto(`${project}/project?panes=data`)
  await page
    .getByRole('button', { name: 'Configure validation' })
    .click({ timeout: 120_000 })
  const settings = page.getByRole('dialog', { name: 'Configure validation' })
  for (const { table, key, title, existing } of tables) {
    const toggle = settings.getByRole('switch', { name: title, exact: true })
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await expect
      .poll(() =>
        psql(
          `SELECT validate_${table} FROM projects WHERE project_id='${projectId}'`,
        ),
      )
      .toBe('t')
    const enrollment = settings.getByRole('group', {
      name: title,
      exact: true,
    })
    await expect(enrollment).toContainText(
      'Existing records without a validation state: 1',
    )
    page.once('dialog', (dialog) => dialog.accept())
    await enrollment
      .getByRole('button', { name: 'Submit for validation', exact: true })
      .click()
    await expect
      .poll(() =>
        psql(
          `SELECT validation_state FROM ${table} WHERE ${key}='${existing}'`,
        ),
      )
      .toBe('to_validate')
  }
  await settings.getByRole('button', { name: 'Close' }).click()
  for (const { table, key, parentKey, parent, existing, pending } of tables) {
    psql(`SELECT set_config('request.jwt.claims','{"user_id":"${users['write-all']}"}',false);
      INSERT INTO ${table}(${key},${parentKey},year${table === 'goal_reports' ? ',label' : ''})
      VALUES('${pending}','${parent}',2025${table === 'goal_reports' ? ",'2025'" : ''});
      SELECT set_config('request.jwt.claims','{"user_id":"${users.design}"}',false);
      UPDATE ${table} SET validation_state='returned',validation_comment='Explain this record' WHERE ${key}='${existing}';`)
  }
  await page.goto(`${subproject}/validation?panes=tree,data`)
  await expect(
    page
      .getByRole('list', { name: 'Validation queue', exact: true })
      .getByRole('listitem'),
  ).toHaveCount(6, { timeout: 45_000 })
  for (const { table, key, scopeTitle, path, scope, pending, existing } of tables) {
    // The ordinary list, including the two inline lists, retains its marks and bulk review.
    await page.goto(`${path}?panes=tree,data`)
    const rowList = page
      .locator('.list-container')
      .filter({ has: page.locator('.row').filter({ hasText: '2025' }) })
    await expect(
      rowList.getByRole('img', { name: 'To validate', exact: true }),
    ).toHaveCount(1)
    await expect(
      rowList.getByRole('img', { name: 'Returned', exact: true }),
    ).toHaveCount(1)
    await expect(
      page.getByRole('button', { name: 'Validate all shown (2)' }).first(),
    ).toBeVisible()
    const scopeLink = page
      .locator(`a[class*="contentLink"][href*="${scope}"]`)
      .first()
    if (table === 'goals') {
      await expect(scopeLink).toContainText(`${scopeTitle} to validate (2)`)
      await scopeLink.click()
    } else {
      await expect(scopeLink).toHaveCount(0)
      const source = page.getByRole('heading', { name: `${scopeTitle} (2)`, exact: true })
      const inlineSection = source.locator('xpath=ancestor::section[1]/following-sibling::section[1]')
      await inlineSection.getByRole('heading', { name: `${scopeTitle} to validate (2)`, exact: true }).click()
      await expect(page).toHaveURL(new RegExp(scope))
      await expect(inlineSection.getByRole('listitem')).toHaveCount(2)
      await expect(inlineSection).toContainText('Explain this record')
      await page.reload()
      await expect(inlineSection.getByRole('listitem')).toHaveCount(2)
    }
    const queue = page.getByRole('list', {
      name: `${scopeTitle} to validate`,
      exact: true,
    })
    await expect(queue.getByRole('listitem')).toHaveCount(2)
    const labels = JSON.parse(
      psql(
        `SELECT json_agg(label ORDER BY label) FROM ${table} WHERE ${key} IN ('${existing}','${pending}')`,
      ),
    ) as string[]
    await expect(queue.locator('[class*="label"] [title]')).toHaveText(labels)
    await queue.locator(`a[href*="${pending}"]`).click()
    await expect(page).toHaveURL(new RegExp(`${path}/${pending}`))
    await expect(
      page.getByRole('button', { name: 'Validate', exact: true }),
    ).toBeVisible()
    if (table === 'goal_reports') await context.setOffline(true)
    await page.getByRole('button', { name: 'Validate', exact: true }).click()
    if (table === 'goal_reports') {
      await expect(
        page.getByRole('button', { name: 'Validate', exact: true }),
      ).toHaveCount(0)
      expect(
        psql(`SELECT validation_state FROM ${table} WHERE ${key}='${pending}'`),
      ).toBe('to_validate')
      await context.setOffline(false)
    }
    await expect
      .poll(() =>
        psql(`SELECT validation_state FROM ${table} WHERE ${key}='${pending}'`),
      )
      .toBe('validated')
    if (table === 'goals') {
      expect(
        psql(`SELECT name IS NULL FROM goals WHERE goal_id='${pending}'`),
      ).toBe('t')
    }
    await page.getByRole('button', { name: 'Next record to validate' }).click()
    await expect(page).toHaveURL(new RegExp(`${path}/${existing}`))
    await page.getByRole('button', { name: 'Back to validation queue' }).click()
    await expect(
      page.getByRole('heading', {
        name: `${scopeTitle} to validate (1)`,
        exact: true,
      }),
    ).toBeVisible({ timeout: 45_000 })
    await expect(queue.getByRole('listitem')).toHaveCount(1)
    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'Validate all shown (1)' }).click()
    await expect
      .poll(() =>
        psql(
          `SELECT validation_state FROM ${table} WHERE ${key}='${existing}'`,
        ),
      )
      .toBe('validated')
    await expect(queue).toHaveCount(0)
    psql(`SELECT set_config('request.jwt.claims','{"user_id":"${users['write-all']}"}',false);
      UPDATE ${table} SET data='{"note":"Correction"}' WHERE ${key}='${pending}';`)
    await expect(queue.getByRole('listitem')).toHaveCount(1)
    await queue.getByRole('link').click()
    await page.getByRole('button', { name: 'Validate', exact: true }).click()
    await expect
      .poll(() =>
        psql(`SELECT validation_state FROM ${table} WHERE ${key}='${pending}'`),
      )
      .toBe('validated')
  }

  psql(`SELECT set_config('request.jwt.claims','{"user_id":"${users.design}"}',false);
    UPDATE projects SET subproject_reports_in_subproject=false WHERE project_id='${projectId}';`)
  await page.goto(`${subproject}/reports?panes=tree,data`)
  const standaloneScope = `${subproject}/validation/subproject_reports`
  await page.locator(`a[class*="contentLink"][href*="${standaloneScope}"]`).click()
  await expect(page.getByRole('heading', {
    name: 'Reports to validate (0)', level: 1,
  })).toBeVisible()
})

test('reviews both report types and syncs quantity edits before reviewing again', async ({
  page,
}) => {
  const placeLevelId = randomUUID(),
    subprojectId = randomUUID(),
    placeId = randomUUID()
  const password = 'e2e-test-password-123'
  const project = `/data/projects/${projectId}`
  const place = `${project}/subprojects/${subprojectId}/places/${placeId}`
  await ensureProjectFixture({
    projectId,
    placeLevelId,
    subprojectId,
    placeId,
    projectName: 'Report validation fixture',
    subprojectName: 'Report validation area',
    placeName: 'Report plot',
  })
  const users: Record<string, string> = {}
  for (const role of ['design', 'write-all', 'read-all']) {
    const email = `validation-reports-${role}@test.ch`
    const userId = await ensureUser({ email, password, name: role })
    users[role] = userId
    await grantRoles({
      email,
      userId,
      projectId,
      role,
      subprojectIds: [subprojectId],
      placeIds: [placeId],
    })
  }
  psql(`SELECT set_config('request.jwt.claims','{"user_id":"${users.design}"}',false);
    UPDATE project_users SET is_validator=true
      WHERE project_id='${projectId}' AND auth_user_id='${users['read-all']}';`)
  const reports = [
    {
      table: 'check_reports',
      key: 'place_check_report_id',
      title: 'Check reports',
      route: 'check-reports',
    },
    {
      table: 'action_reports',
      key: 'place_action_report_id',
      title: 'Action Reports',
      route: 'action-reports',
    },
  ].map((report) => ({
    ...report,
    existing: randomUUID(),
    pending: randomUUID(),
    quantity: randomUUID(),
  }))
  for (const { table, key, existing } of reports) {
    psql(`SELECT set_config('request.jwt.claims','{"user_id":"${users['write-all']}"}',false);
      INSERT INTO ${table} (${key},place_id,year) VALUES ('${existing}','${placeId}',2024);`)
    expect(
      psql(
        `SELECT validation_state IS NULL FROM ${table} WHERE ${key}='${existing}'`,
      ),
    ).toBe('t')
  }
  await page.addInitScript(() => localStorage.setItem('language', '"en"'))
  await login(page, 'validation-reports-read-all@test.ch', password)
  await page.goto(`${project}/project?panes=data`)
  await page
    .getByRole('button', { name: 'Configure validation' })
    .click({ timeout: 120_000 })
  const settings = page.getByRole('dialog', { name: 'Configure validation' })
  for (const { table, key, title, existing } of reports) {
    const toggle = settings.getByRole('switch', { name: title, exact: true })
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await expect
      .poll(() =>
        psql(
          `SELECT validate_${table} FROM place_levels WHERE place_level_id='${placeLevelId}'`,
        ),
      )
      .toBe('t')
    const enrollment = settings.getByRole('group', {
      name: new RegExp(`: ${title}$`),
    })
    await expect(enrollment).toContainText(
      'Existing records without a validation state: 1',
    )
    page.once('dialog', (dialog) => dialog.accept())
    await enrollment
      .getByRole('button', { name: 'Submit for validation', exact: true })
      .click()
    await expect
      .poll(() =>
        psql(
          `SELECT validation_state FROM ${table} WHERE ${key}='${existing}'`,
        ),
      )
      .toBe('to_validate')
  }
  await settings.getByRole('button', { name: 'Close' }).click()

  for (const {
    table,
    key,
    title,
    route,
    existing,
    pending,
    quantity,
  } of reports) {
    const quantityTable = table.replace('_reports', '_report_quantities')
    const quantityKey = key.replace('_id', '_quantity_id')
    psql(`SELECT set_config('request.jwt.claims','{"user_id":"${users['write-all']}"}',false);
      INSERT INTO ${table} (${key},place_id,year) VALUES ('${pending}','${placeId}',2025);
      INSERT INTO ${quantityTable} (${quantityKey},${key},quantity_integer) VALUES ('${quantity}','${pending}',3);
      SELECT set_config('request.jwt.claims','{"user_id":"${users.design}"}',false);
      UPDATE ${table} SET validation_state='returned',validation_comment='Explain this report' WHERE ${key}='${existing}';`)
    await page.goto(`${place}/place?panes=tree,data`)
    const reportLink = page.locator(
      `a[class*="contentLink"][href^="${place}/${route}?"]`,
    )
    const reportRow = page.locator(
      `a[class*="contentLink"][href^="${place}/${route}/${existing}"]`,
    )
    await expect(reportLink).toContainText(`${title} (2)`)
    await expect(reportRow).toHaveCount(0)
    await reportLink
      .locator('../..')
      .getByRole('button', { name: 'toggle' })
      .click()
    await expect(reportRow).toBeVisible()
    await expect(reportLink).toContainText(`${title} (2)`)
    await reportLink.click()
    await expect(
      page.locator('span[class*="contentLabel"]').filter({ hasText: `${title} (2)` }),
    ).toBeVisible()
    const list = page.locator('.list-container')
    await expect(
      list.getByRole('img', { name: 'To validate', exact: true }),
    ).toHaveCount(1)
    await expect(
      list.getByRole('img', { name: 'Returned', exact: true }),
    ).toHaveCount(1)
    await expect(
      page.getByRole('button', { name: 'Validate all shown (2)' }),
    ).toBeVisible()
    const scopeLink = page
      .locator(`a[class*="contentLink"][href*="/validation/${table}"]`)
      .first()
    await expect(scopeLink).toContainText(`${title} to validate (2)`)
    await scopeLink.click()
    const queue = page.getByRole('list', {
      name: `${title} to validate`,
      exact: true,
    })
    await expect(queue.locator('[class*="label"] [title]')).toHaveText([
      '2024',
      '2025',
    ])
    await expect(queue).toContainText('Explain this report')
    await queue.locator(`a[href*="${pending}"]`).click()
    await expect(page).toHaveURL(new RegExp(`/${route}/${pending}`))
    await page.getByRole('button', { name: 'Validate', exact: true }).click()
    await expect
      .poll(() =>
        psql(`SELECT validation_state FROM ${table} WHERE ${key}='${pending}'`),
      )
      .toBe('validated')
    await page.getByRole('button', { name: 'Next record to validate' }).click()
    await expect(page).toHaveURL(new RegExp(`/${route}/${existing}`))
    await page.getByRole('button', { name: 'Back to validation queue' }).click()
    await expect(
      page.getByRole('heading', {
        name: `${title} to validate (1)`,
        exact: true,
      }),
    ).toBeVisible({ timeout: 45_000 })
    await expect(queue.getByRole('listitem')).toHaveCount(1)
    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'Validate all shown (1)' }).click()
    await expect
      .poll(() =>
        psql(
          `SELECT validation_state FROM ${table} WHERE ${key}='${existing}'`,
        ),
      )
      .toBe('validated')
    await expect(queue).toHaveCount(0)

    psql(`SELECT set_config('request.jwt.claims','{"user_id":"${users['write-all']}"}',false);
      UPDATE ${quantityTable} SET quantity_integer=9 WHERE ${quantityKey}='${quantity}';`)
    await expect(queue.getByRole('listitem')).toHaveCount(1)
    await expect
      .poll(() =>
        page.evaluate(
          async ({ quantityTable, quantityKey, quantity }) =>
            (
              await window.__pglite_db__!.query<{ quantity_integer: number }>(
                `SELECT quantity_integer FROM ${quantityTable} WHERE ${quantityKey}=$1`,
                [quantity],
              )
            ).rows[0]?.quantity_integer,
          { quantityTable, quantityKey, quantity },
        ),
      )
      .toBe(9)
    await queue.getByRole('link').click()
    await page.getByRole('button', { name: 'Validate', exact: true }).click()
    await expect
      .poll(() =>
        psql(`SELECT validation_state FROM ${table} WHERE ${key}='${pending}'`),
      )
      .toBe('validated')
  }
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
    await expect(
      reviewer
        .locator(`a[class*="contentLink"][href*="/validation/observations"]`)
        .first(),
    ).toContainText('Observations to validate (1)')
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

    // Scope nodes appear without creating a second table view.
    psql(`SELECT set_config('request.jwt.claims','{"user_id":"${designer}"}',false);
      UPDATE checks SET validation_state='to_validate' WHERE check_id='${match}';`)
    await page.goto(`${subproject}/places/${placeId}/place?panes=tree,data`)
    const scopeLink = page
      .locator(
        `a[class*="contentLink"][href*="/places/${placeId}/validation/${viewId}"]`,
      )
      .first()
    await expect(scopeLink).toContainText('Surveys to validate (1)', {
      timeout: 60_000,
    })
    await expect
      .poll(() =>
        scopeLink.evaluate((link) => {
          const previous = link.closest('[data-index]')?.previousElementSibling
          return previous
            ?.querySelector('a')
            ?.getAttribute('href')
            ?.split('?')[0]
        }),
      )
      .toBe(`${subproject}/places/${placeId}/table-views/${viewId}/checks`)
    await scopeLink.click()
    await expect(
      page.getByRole('heading', { name: 'Surveys to validate (1)' }),
    ).toBeVisible()
    await expect(
      page
        .locator('.crumb-label-text')
        .filter({ hasText: /^Surveys to validate \(1\)$/ }),
    ).toBeVisible()
    await page.goto(
      `${subproject}/places/${placeId}/places/${childPlace}/validation/${viewId}?panes=tree,data`,
    )
    const scopedQueue = page.getByRole('list', {
      name: 'Surveys to validate',
      exact: true,
    })
    await expect(scopedQueue.getByRole('listitem')).toHaveCount(1)
    await expect(scopedQueue).toContainText('Review again')
    await scopedQueue.getByRole('link').click()
    await expect(page).toHaveURL(
      new RegExp(`/table-views/${viewId}/checks/${returnedCheck}`),
    )
    await page.getByRole('button', { name: 'Back to validation queue' }).click()
    await expect(page).toHaveURL(
      new RegExp(`/places/${childPlace}/validation/${viewId}`),
    )
    await expect(scopedQueue.getByRole('listitem')).toHaveCount(1)

    psql(`SELECT set_config('request.jwt.claims','{"user_id":"${designer}"}',false);
      UPDATE place_levels SET validate_places=true,
        name_plural_en=CASE level WHEN 1 THEN 'Populations' ELSE 'Plots' END
        WHERE project_id='${projectId}';
      UPDATE places SET validation_state='to_validate' WHERE place_id='${placeId}';
      UPDATE places SET validation_state='returned',validation_comment='Check this plot' WHERE place_id='${childPlace}';`)
    await page.goto(`${subproject}/subproject?panes=tree,data`)
    const populationNode = page
      .locator(
        `a[class*="contentLink"][href*="/subprojects/${subprojectId}/validation/places"]`,
      )
      .first()
    await expect(populationNode).toContainText('Populations to validate (1)')
    await populationNode.click()
    await expect(
      page.getByRole('heading', { name: 'Populations to validate (1)' }),
    ).toBeVisible()
    await page
      .getByRole('list', { name: 'Populations to validate', exact: true })
      .getByRole('link')
      .click()
    await expect(page).toHaveURL(new RegExp(`/places/${placeId}/place`))
    const plotNode = page
      .locator(
        `a[class*="contentLink"][href*="/places/${placeId}/validation/places"]`,
      )
      .first()
    await expect(plotNode).toContainText('Plots to validate (1)')
    await plotNode.click()
    await expect(
      page.getByRole('heading', { name: 'Plots to validate (1)' }),
    ).toBeVisible()
    await expect(
      page.getByRole('list', { name: 'Plots to validate', exact: true }),
    ).toContainText('Check this plot')

    await page.goto(`${project}/project?panes=data`)
    await page.getByRole('button', { name: 'Configure validation' }).click()
    const configure = page.getByRole('dialog', { name: 'Configure validation' })
    await expect(
      configure.getByRole('switch', { name: /Show the view/ }),
    ).toHaveCount(0)
    const checksSwitch = configure
      .getByRole('switch', { name: 'Checks', exact: true })
      .first()
    await checksSwitch.click()
    await expect(checksSwitch).toBeChecked()
    await expect
      .poll(() =>
        psql(
          `SELECT validate_checks FROM place_levels WHERE project_id='${projectId}' AND level=1`,
        ),
      )
      .toBe('t')
    const settingsLevels = configure.locator('fieldset')
    await expect(settingsLevels).toHaveCount(2)
    const levelGap = await settingsLevels.evaluateAll(
      (levels) =>
        levels[1].getBoundingClientRect().top -
        levels[0].getBoundingClientRect().bottom,
    )
    expect(levelGap).toBeGreaterThanOrEqual(24)
    await configure.getByRole('button', { name: 'Close' }).click()
    await page.goto(
      `${subproject}/places/${placeId}/validation/checks?panes=tree,data`,
    )
    await expect(
      page.getByRole('heading', { name: 'Checks to validate (1)' }),
    ).toBeVisible()
    await expect(
      page
        .locator('.crumb-label-text')
        .filter({ hasText: /^Checks to validate \(1\)$/ }),
    ).toBeVisible()
    await page.goto(`${project}/project?panes=data`)
    await page.getByRole('button', { name: 'Configure validation' }).click()
    await checksSwitch.click()
    await expect
      .poll(() =>
        psql(
          `SELECT validate_checks FROM place_levels WHERE project_id='${projectId}' AND level=1`,
        ),
      )
      .toBe('f')
    expect(
      psql(
        `SELECT count(*) FROM table_views WHERE project_id='${projectId}' AND table_name='checks'`,
      ),
    ).toBe('1')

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

    await configure.getByRole('button', { name: 'Close' }).click()
    const actionIds = [randomUUID(), randomUUID(), randomUUID()].sort()
    psql(`SELECT set_config('request.jwt.claims','{"user_id":"${designer}"}',false);
      UPDATE place_levels SET actions=true,validate_actions=true WHERE place_level_id='${placeLevelId}';
      INSERT INTO actions(action_id,place_id,date) VALUES
        ('${actionIds[0]}','${placeId}','2026-01-01'),
        ('${actionIds[1]}','${placeId}','2024-01-01'),
        ('${actionIds[2]}','${placeId}','2025-01-01');
      UPDATE actions SET validation_state='returned',validation_comment='Check this action'
        WHERE action_id='${actionIds[1]}';`)
    const actionsUrl = `${subproject}/places/${placeId}/actions`
    await page.goto(`${actionsUrl}?panes=data`)
    const sourceLabels = page.locator('.list-container .row [class*="label"]')
    await expect(sourceLabels).toHaveText([
      '2024.01.01',
      '2025.01.01',
      '2026.01.01',
    ])
    const sourceOrder = await sourceLabels.allTextContents()
    await page.goto(
      `${subproject}/places/${placeId}/validation/actions?panes=data`,
    )
    const actionQueue = page.getByRole('list', {
      name: 'Actions to validate',
      exact: true,
    })
    await expect(actionQueue.getByRole('link')).toHaveCount(3)
    const reviewLabels = actionQueue.locator('[class*="label"] [title]')
    await expect(reviewLabels).toHaveText(sourceOrder)
    await actionQueue.getByRole('link').nth(1).click()
    await page.getByRole('button', { name: 'Validate', exact: true }).click()
    await expect
      .poll(() =>
        psql(
          `SELECT validation_state FROM actions WHERE action_id='${actionIds[2]}'`,
        ),
      )
      .toBe('validated')
    await page.getByRole('button', { name: 'Next record to validate' }).click()
    await expect(page).toHaveURL(new RegExp(`/actions/${actionIds[0]}`))
    await page.getByRole('button', { name: 'Back to validation queue' }).click()
    await expect(actionQueue.getByRole('link')).toHaveCount(2)
    await expect(reviewLabels).toHaveText([sourceOrder[0], sourceOrder[2]])
  } finally {
    await context.close()
  }
})
