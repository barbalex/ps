import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { ensureUser, grantRoles, login, psql } from './helpers.ts'

// The import of a project dump, end to end. One user exports a project that
// has what a dump used to leave out — a table view with its field group and
// form design, a tile layer — and a record with a validation discussion,
// which used to make the import fail. The original gone from the server, a
// second user imports the file: the rows go up through apply_operations and
// the sync brings them back.
test('a project dump imports with its views, tile layers and a discussed record', async ({
  page,
  browser,
}, testInfo) => {
  // the export's file dialog, then the import's check and upload
  test.setTimeout(600_000)
  const project = randomUUID(),
    level = randomUUID(),
    group = randomUUID(),
    view = randomUUID(),
    design = randomUUID(),
    tile = randomUUID(),
    sub = randomUUID(),
    place = randomUUID()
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
    name: 'Project export',
  })
  const importerId = await ensureUser({
    ...importer,
    name: 'Project import',
  })
  const importerAccount = randomUUID()
  try {
    psql(`SET electric.syncing=true;
      INSERT INTO accounts (account_id, user_id, email, type)
        VALUES ('${randomUUID()}', '${exporterId}', '${exporter.email}', 'free'),
               ('${importerAccount}', '${importerId}', '${importer.email}', 'free');
      INSERT INTO projects (project_id, name, account_id, places_label_by)
        VALUES ('${project}', 'To hand over',
          (SELECT account_id FROM accounts WHERE user_id = '${exporterId}'), 'name');
      INSERT INTO place_levels (place_level_id, project_id, level, name_singular_de, name_plural_de, table_views)
        VALUES ('${level}', '${project}', 1, 'Population', 'Populationen', '{"${view}": true}');
      INSERT INTO field_groups (field_group_id, project_id, table_name, name)
        VALUES ('${group}', '${project}', 'places', 'Kern');
      INSERT INTO table_views (table_view_id, project_id, table_name, name_plural_de, field_group_id)
        VALUES ('${view}', '${project}', 'places', 'Wiesen', '${group}');
      INSERT INTO form_designs (form_design_id, project_id, table_name, table_view_id, active, design)
        VALUES ('${design}', '${project}', 'places', '${view}', true, '{"rows":[]}');
      INSERT INTO tile_layers (tile_layer_id, project_id, label, url_template)
        VALUES ('${tile}', '${project}', 'OSM', 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png');
      INSERT INTO subprojects (subproject_id, project_id, name)
        VALUES ('${sub}', '${project}', 'Survey');
      INSERT INTO places (place_id, subproject_id, level, name, validation_state, validation_discussion)
        VALUES ('${place}', '${sub}', 1, 'Kept', 'validated', '[{"text":"looked at"}]');`)
    await grantRoles({
      email: exporter.email,
      userId: exporterId,
      projectId: project,
      role: 'own',
      subprojectIds: [sub],
      placeIds: [place],
    })

    // exported once the browser has the rows; without the file picker the
    // export is a download
    await page.addInitScript(() => {
      localStorage.setItem('language', '"en"')
      delete (window as unknown as { showSaveFilePicker?: unknown })
        .showSaveFilePicker
    })
    await login(page, exporter.email, exporter.password)
    await page.goto(`/data/projects/${project}/project?panes=data`)
    await expect(
      page.getByRole('textbox', { name: 'Name', exact: true }),
    ).toHaveValue('To hand over', { timeout: 90_000 })
    await page
      .getByRole('button', { name: 'Export project', exact: true })
      .click()
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 60_000 }),
      page.getByRole('menuitem', { name: /^SQL dumpfile/ }).click(),
    ])
    expect(download.suggestedFilename()).toMatch(
      /^To_hand_over_\d{4}-\d{2}-\d{2}\.sql$/,
    )
    const file = testInfo.outputPath('project.sql')
    await download.saveAs(file)
    const dump = await (await import('node:fs/promises')).readFile(file, 'utf8')
    for (const table of [
      'field_groups',
      'table_views',
      'form_designs',
      'tile_layers',
    ]) {
      expect(dump).toContain(`\n-- ${table} (`)
    }
    expect(dump).not.toContain('filtered_views')

    // the original gone from the server: the same ids can come back
    psql(
      `SET electric.syncing=true; DELETE FROM projects WHERE project_id='${project}';`,
    )

    // the importer: another browser, one account — the upload starts as soon
    // as the file is chosen
    const context = await browser.newContext({
      baseURL: 'http://localhost:5176',
      ignoreHTTPSErrors: true,
    })
    try {
      const own = await context.newPage()
      await own.addInitScript(() => localStorage.setItem('language', '"en"'))
      await login(own, importer.email, importer.password)
      await own.goto('/data/projects')
      const importButton = own.getByRole('button', {
        name: 'Import from SQL dumpfile',
      })
      await expect(importButton).toBeVisible({ timeout: 60_000 })
      await importButton.click()
      await own
        .getByRole('dialog')
        .locator('input[type=file]')
        .setInputFiles(file)

      // uploaded, and said: the validated record counts as to validate again
      await expect(
        own.getByText('Project uploaded', { exact: true }),
      ).toBeVisible({
        timeout: 120_000,
      })
      await expect(
        own.getByText('Validations not carried over', { exact: true }),
      ).toBeVisible()
      await expect(
        own.getByText(/1 validated records count as to be validated/),
      ).toBeVisible()
      // streamed back
      await expect(
        own.getByText(/"To hand over" is now fully available/),
      ).toBeVisible({ timeout: 300_000 })

      // on the server: the importer's account, and what a dump used to lack
      expect(
        psql(`SELECT account_id FROM projects WHERE project_id='${project}'`),
      ).toBe(importerAccount)
      expect(
        psql(`SELECT
            (SELECT count(*) FROM field_groups WHERE project_id='${project}'),
            (SELECT count(*) FROM table_views WHERE project_id='${project}'),
            (SELECT count(*) FROM form_designs WHERE project_id='${project}'),
            (SELECT count(*) FROM tile_layers WHERE project_id='${project}'),
            (SELECT count(*) FROM vector_layers WHERE project_id='${project}' AND table_view_id='${view}')`),
      ).toBe('1|1|1|1|1')
      expect(
        psql(
          `SELECT name_plural_de FROM table_views WHERE table_view_id='${view}'`,
        ),
      ).toBe('Wiesen')
      // the discussion did not stop the import; the result is the server's
      expect(
        psql(
          `SELECT validation_discussion::text || '|' || coalesce(validation_state, 'null')
           FROM places WHERE place_id='${place}'`,
        ),
      ).toMatch(/^\[\]\|(null|to_validate)$/)
      await expect(
        own.locator(`a[href="/data/projects/${project}"]`).first(),
      ).toBeVisible()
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
