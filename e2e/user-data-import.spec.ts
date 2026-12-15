import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { ensureUser, grantRoles, login, psql } from './helpers.ts'

/** the import's file dialog, the file given, the report once it is there */
const importFile = async (page: Page, file: string) => {
  await page.goto('/data/settings')
  await page.getByRole('button', { name: 'Import data' }).click()
  await page.getByRole('dialog').locator('input[type=file]').setInputFiles(file)
  return page.getByRole('dialog')
}

// The import of a user data export, end to end: one user exports what they
// own; a second — who has no account yet — has the file checked, makes an
// account for it and imports it there. The file is loaded into a database
// of the import's own, in a worker with PostGIS; nothing but the server's
// write path and the sync bring the rows back.
//
// The ids are the file's. So, while the first user's project is still on the
// server, it is left out and said so; once that is gone the same file makes
// it under the second user; a third time there is nothing left.
test('a user data export is imported by another user, into a new account, once', async ({
  page,
  browser,
}, testInfo) => {
  // the file is checked three times, each in a database of its own
  test.setTimeout(900_000)
  const project = randomUUID(),
    level = randomUUID(),
    sub = randomUUID(),
    place = randomUUID(),
    account = randomUUID()
  const exporter = {
    email: `export-${project}@example.com`,
    password: 'e2e-test-password-123',
  }
  const importer = {
    email: `import-${project}@example.com`,
    password: 'e2e-test-password-123',
  }
  const exporterId = await ensureUser({
    ...exporter,
    name: 'Data export',
  })
  const importerId = await ensureUser({
    ...importer,
    name: 'Data import',
  })
  try {
    // the exporter's account, and a project of it — its places labelled by
    // their name, as a project made through the app has it
    psql(`SET electric.syncing=true;
      INSERT INTO accounts (account_id, user_id, email, type)
        VALUES ('${account}', '${exporterId}', '${exporter.email}', 'free');
      INSERT INTO projects (project_id, name, account_id, places_label_by)
        VALUES ('${project}', 'To hand over', '${account}', 'name');
      INSERT INTO place_levels (place_level_id, project_id, level, name_singular_de, name_plural_de)
        VALUES ('${level}', '${project}', 1, 'Population', 'Populationen');
      INSERT INTO subprojects (subproject_id, project_id, name)
        VALUES ('${sub}', '${project}', 'Survey');
      INSERT INTO places (place_id, subproject_id, level, name)
        VALUES ('${place}', '${sub}', 1, 'Kept');`)
    await grantRoles({
      email: exporter.email,
      userId: exporterId,
      projectId: project,
      role: 'own',
      subprojectIds: [sub],
      placeIds: [place],
    })

    // exported once the browser has the rows
    await page.addInitScript(() => localStorage.setItem('language', '"en"'))
    await login(page, exporter.email, exporter.password)
    await page.goto(`/data/projects/${project}/project?panes=data`)
    await expect(
      page.getByRole('textbox', { name: 'Name', exact: true }),
    ).toHaveValue('To hand over', { timeout: 90_000 })
    await page.goto('/data/settings')
    const exportButton = page.getByRole('button', {
      name: 'Download all data',
      exact: true,
    })
    await expect(exportButton).toBeVisible({ timeout: 60_000 })
    await exportButton.click()
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 120_000 }),
      page
        .getByRole('menuitem', { name: 'SQL file (.sql)', exact: true })
        .click(),
    ])
    expect(download.suggestedFilename()).toBe('arten-foerdern-owned.sql')
    const file = testInfo.outputPath('export.sql')
    await download.saveAs(file)

    // the importer: another browser, nothing of it yet, no account
    const context = await browser.newContext({
      baseURL: 'http://localhost:5176',
      ignoreHTTPSErrors: true,
    })
    try {
      const own = await context.newPage()
      await own.addInitScript(() => localStorage.setItem('language', '"en"'))
      await login(own, importer.email, importer.password)

      // checked first: what the file holds, before anything is written
      let report = await importFile(own, file)
      await expect(
        report.getByText(/Contains: 1 projects \(To hand over\)/),
      ).toBeVisible({ timeout: 300_000 })
      await expect(
        report.getByRole('button', { name: 'Import', exact: true }),
      ).toBeDisabled()
      await report.getByRole('button', { name: 'New account' }).click()
      const make = report.getByRole('button', { name: 'Import', exact: true })
      await expect(make).toBeEnabled({ timeout: 60_000 })
      await make.click()
      await own.waitForURL('**/data/projects', { timeout: 120_000 })

      // the project is the exporter's still: left out, and said so
      await expect(
        own.getByText(
          /1 projects existed already on the server and were not imported: To hand over/,
        ),
      ).toBeVisible()
      expect(
        psql(`SELECT account_id FROM projects WHERE project_id='${project}'`),
      ).toBe(account)
      expect(
        psql(
          `SELECT count(*) FROM project_roles pr JOIN project_users pu USING (project_user_id)
           WHERE pr.project_id='${project}' AND pu.email='${importer.email}'`,
        ),
      ).toBe('0')
      await expect(
        own.locator(`a[href="/data/projects/${project}"]`),
      ).toHaveCount(0)

      // the exporter's project gone from the server: the same file makes it,
      // into the account the first try was meant for
      psql(
        `SET electric.syncing=true; DELETE FROM projects WHERE project_id='${project}';`,
      )
      report = await importFile(own, file)
      await expect(
        report.getByText(/Contains: 1 projects \(To hand over\)/),
      ).toBeVisible({ timeout: 300_000 })
      const again = report.getByRole('button', {
        name: 'Import',
        exact: true,
      })
      await expect(again).toBeEnabled({ timeout: 60_000 })
      await again.click()
      await own.waitForURL('**/data/projects', { timeout: 120_000 })

      // on the server: a new account, the importer the owner
      const owner = psql(
        `SELECT account_id FROM projects WHERE project_id='${project}'`,
      )
      expect(owner).not.toBe(account)
      expect(
        psql(`SELECT user_id FROM accounts WHERE account_id='${owner}'`),
      ).toBe(importerId)
      expect(
        psql(
          `SELECT count(*) FROM project_roles pr JOIN project_users pu USING (project_user_id)
           WHERE pr.project_id='${project}' AND pr.role='own' AND pu.email='${importer.email}'`,
        ),
      ).toBe('1')
      // streamed back: the project, then its rows — the page says when
      await expect(
        own.getByText(
          /The imported data \(1 projects\) is now fully available/,
        ),
      ).toBeVisible({ timeout: 300_000 })
      await expect(
        own.locator(`a[href="/data/projects/${project}"]`).first(),
      ).toBeVisible()
      await own.goto(`/data/projects/${project}/subprojects/${sub}/places`)
      await expect(own.getByText('Kept', { exact: true })).toBeVisible({
        timeout: 300_000,
      })

      // the same file again: everything in it is there
      report = await importFile(own, file)
      await expect(
        report.getByText(/Everything in this file is already there/),
      ).toBeVisible({ timeout: 300_000 })
      await expect(
        report.getByRole('button', { name: 'Import', exact: true }),
      ).toHaveCount(0)
    } finally {
      await context.close()
    }
  } finally {
    psql(
      `SET electric.syncing=true;
       DELETE FROM projects WHERE project_id='${project}';
       DELETE FROM users WHERE user_id IN ('${exporterId}','${importerId}');`,
    )
  }
})
