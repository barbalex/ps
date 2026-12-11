import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { ensureUser, grantRoles, login, psql } from './helpers.ts'

test('a level-2 place offers only its configured child geometry scopes in its list and form', async ({
  page,
}) => {
  const project = randomUUID(),
    sub = randomUUID(),
    parent = randomUUID()
  const place = randomUUID(),
    sibling = randomUUID(),
    view = randomUUID()
  const check = randomUUID(),
    otherKind = randomUUID(),
    otherPlace = randomUUID()
  const email = `child-geometry-${project}@example.com`
  const password = 'e2e-test-password-123'
  const userId = await ensureUser({ email, password, name: 'Child geometries' })
  const geometry = 'ST_ForceCollection(ST_SetSRID(ST_Point(7,46),4326))'
  try {
    psql(`SET electric.syncing=true;
      INSERT INTO projects(project_id,name) VALUES ('${project}','Child geometries');
      INSERT INTO subprojects(subproject_id,project_id) VALUES ('${sub}','${project}');
      INSERT INTO places(place_id,subproject_id) VALUES ('${parent}','${sub}');
      INSERT INTO places(place_id,subproject_id,parent_id,level) VALUES
        ('${place}','${sub}','${parent}',2), ('${sibling}','${sub}','${parent}',2);
      INSERT INTO table_views(table_view_id,project_id,table_name,name_plural_en,filter) VALUES
        ('${view}','${project}','checks','Field surveys','[{"data.kind":{"$eq":"survey"}},{"data.kind":{"$eq":"repeat"}}]');
      INSERT INTO place_levels(project_id,level,checks,actions,table_views) VALUES
        ('${project}',2,false,true,'{"${view}":true}');
      INSERT INTO checks(check_id,place_id,data,geometry) VALUES
        ('${check}','${place}','{"kind":"survey"}',${geometry}),
        ('${otherKind}','${place}','{"kind":"other"}',${geometry}),
        ('${otherPlace}','${sibling}','{"kind":"repeat"}',${geometry});`)
    await grantRoles({
      email,
      userId,
      projectId: project,
      role: 'design',
      subprojectIds: [sub],
      placeIds: [parent, place, sibling],
    })
    await page.addInitScript(() => localStorage.setItem('language', '"en"'))
    await login(page, email, password)
    const url = `/data/projects/${project}/subprojects/${sub}/places/${parent}/places/${place}`
    const tools = page.getByRole('button', {
      name: 'Import or export child table geometries',
    })
    const surveys = page.getByRole('group', { name: 'Field surveys' })
    const listFilter = encodeURIComponent(
      JSON.stringify([{ 'data.kind': { $eq: 'other' } }]),
    )
    await page.goto(`${url}?panes=data&f-tableView-${view}=${listFilter}`)
    await tools.click({ timeout: 60_000 })
    await expect(
      page.getByRole('group', { name: 'Checks', exact: true }),
    ).toHaveCount(0)
    await expect(
      page
        .getByRole('group', { name: 'Actions', exact: true })
        .getByRole('menuitem', { name: 'Import geometries' }),
    ).toBeDisabled()
    await surveys.getByRole('menuitem', { name: 'Export geometries' }).click()
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('menuitem', { name: 'GeoJSON', exact: true }).click(),
    ])
    expect(download.suggestedFilename()).toBe('Field_surveys.geojson')
    const file = JSON.parse(await readFile((await download.path())!, 'utf8'))
    expect(
      file.features.map(
        (f: { properties: { check_id: string } }) => f.properties.check_id,
      ),
    ).toEqual([check])

    await page.goto(`${url}/place?panes=data`)
    await tools.click()
    await surveys.getByRole('menuitem', { name: 'Import geometries' }).click()
    const dialog = page.getByRole('dialog', {
      name: 'Import geometries: Field surveys',
    })
    file.features[0].properties.check_id = otherKind
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'outside-view.geojson',
      mimeType: 'application/geo+json',
      buffer: Buffer.from(JSON.stringify(file)),
    })
    await dialog.getByRole('button', { name: 'Import geometries' }).click()
    await expect(dialog.getByRole('alert')).toContainText(otherKind)
    file.features[0].properties.check_id = check
    file.features[0].geometry = { type: 'Point', coordinates: [9, 47] }
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'survey.geojson',
      mimeType: 'application/geo+json',
      buffer: Buffer.from(JSON.stringify(file)),
    })
    await dialog.getByLabel('Existing features').selectOption('replace')
    await dialog.getByRole('button', { name: 'Import geometries' }).click()
    await expect(dialog.getByRole('status')).toContainText('1')
    expect(
      psql(`SELECT ST_XMin(geometry) FROM checks WHERE check_id='${check}'`),
    ).toBe('9')
    await dialog.getByRole('button', { name: 'Close' }).click()
    await page.goto(`${url}/actions?panes=data`)
    await expect(
      page.locator('.list-view .list-container').first(),
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: /^(Import|Export) geometries$/ }),
    ).toHaveCount(0)
  } finally {
    psql(
      `SET electric.syncing=true; DELETE FROM projects WHERE project_id='${project}'; DELETE FROM users WHERE user_id='${userId}' AND email='${email}';`,
    )
  }
})

test('bulk geometry targets follow the owner, configured level and saved view', async ({
  page,
}) => {
  const project = randomUUID(),
    otherProject = randomUUID()
  const sub = randomUUID(),
    otherSub = randomUUID(),
    externalSub = randomUUID()
  const branches = [sub, sub, otherSub, externalSub].map((subId) => ({
    subId,
    parent: randomUUID(),
    child: randomUUID(),
    parentAction: randomUUID(),
    childAction: randomUUID(),
  }))
  const [selected, sibling, cousin] = branches
  const view = randomUUID()
  const email = `geometry-scopes-${project}@example.com`
  const password = 'e2e-test-password-123'
  const userId = await ensureUser({ email, password, name: 'Geometry scopes' })
  const geometry = 'ST_ForceCollection(ST_SetSRID(ST_Point(7,46),4326))'
  try {
    psql(`SET electric.syncing=true;
      INSERT INTO projects(project_id,name) VALUES ('${project}','Scopes'), ('${otherProject}','Other project');
      INSERT INTO subprojects(subproject_id,project_id) VALUES
        ('${sub}','${project}'), ('${otherSub}','${project}'), ('${externalSub}','${otherProject}');
      INSERT INTO table_views(table_view_id,project_id,table_name,name_plural_en,filter)
        VALUES ('${view}','${project}','places','Tagged','[{"data.tag":{"$eq":"yes"}}]');
      INSERT INTO place_levels(project_id,level,name_plural_en,actions,checks,table_views) VALUES
        ('${project}',1,'Regions',true,false,'{"${view}":true}'),
        ('${project}',2,'Sites',true,false,'{"${view}":true}');
      ${branches
        .map(
          (b) => `
        INSERT INTO places(place_id,subproject_id,parent_id,level,data,geometry) VALUES
          ('${b.parent}','${b.subId}',NULL,1,'{"tag":"yes"}',${geometry}),
          ('${b.child}','${b.subId}','${b.parent}',2,'{"tag":"${b === sibling ? 'no' : 'yes'}"}',${geometry});
        INSERT INTO actions(action_id,place_id,geometry) VALUES
          ('${b.parentAction}','${b.parent}',${geometry}), ('${b.childAction}','${b.child}',${geometry});`,
        )
        .join('\n')}`)
    for (const [projectId, subprojectIds] of [
      [project, [sub, otherSub]],
      [otherProject, [externalSub]],
    ] as const)
      await grantRoles({
        email,
        userId,
        projectId,
        role: 'design',
        subprojectIds: [...subprojectIds],
        placeIds: branches
          .filter((b) => subprojectIds.some((s) => s === b.subId))
          .flatMap((b) => [b.parent, b.child]),
      })
    await page.addInitScript(() => localStorage.setItem('language', '"en"'))
    await login(page, email, password)
    const projectUrl = `/data/projects/${project}`
    const subUrl = `${projectUrl}/subprojects/${sub}`
    const placeUrl = `${subUrl}/places/${selected.parent}`
    const tools = page.getByRole('button', {
      name: 'Import or export child table geometries',
    })
    for (const [url, label, key, expected] of [
      [
        projectUrl,
        '2 · Sites: Tagged',
        'place_id',
        [selected.child, cousin.child],
      ],
      [
        `${projectUrl}/project`,
        '1 · Regions: Tagged',
        'place_id',
        [selected.parent, sibling.parent, cousin.parent],
      ],
      [
        subUrl,
        '2 · Sites: Actions',
        'action_id',
        [selected.childAction, sibling.childAction],
      ],
      [
        `${subUrl}/subproject`,
        '2 · Sites',
        'place_id',
        [selected.child, sibling.child],
      ],
      [placeUrl, '1 · Regions: Actions', 'action_id', [selected.parentAction]],
      [
        `${placeUrl}/place`,
        '2 · Sites: Actions',
        'action_id',
        [selected.childAction],
      ],
    ] as const) {
      await page.goto(`${url}?panes=data`)
      await tools.click({ timeout: 60_000 })
      await expect(page.getByRole('group', { name: /: Checks$/ })).toHaveCount(
        0,
      )
      if (url.startsWith(placeUrl))
        await expect(
          page.getByRole('group', { name: '1 · Regions', exact: true }),
        ).toHaveCount(0)
      await page
        .getByRole('group', { name: label, exact: true })
        .getByRole('menuitem', { name: 'Export geometries' })
        .click()
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('menuitem', { name: 'GeoJSON', exact: true }).click(),
      ])
      const file = JSON.parse(await readFile((await download.path())!, 'utf8'))
      expect(
        file.features
          .map((f: { properties: Record<string, string> }) => f.properties[key])
          .sort(),
      ).toEqual([...expected].sort())
    }
    await tools.click()
    await page
      .getByRole('group', { name: '2 · Sites: Actions', exact: true })
      .getByRole('menuitem', { name: 'Import geometries' })
      .click()
    const dialog = page.getByRole('dialog')
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'sibling.geojson',
      mimeType: 'application/geo+json',
      buffer: Buffer.from(
        JSON.stringify({
          type: 'Feature',
          properties: { action_id: sibling.childAction },
          geometry: { type: 'Point', coordinates: [9, 47] },
        }),
      ),
    })
    await dialog.getByRole('button', { name: 'Import geometries' }).click()
    await expect(dialog.getByRole('alert')).toContainText(sibling.childAction)
  } finally {
    psql(`SET electric.syncing=true; DELETE FROM projects WHERE project_id IN ('${project}','${otherProject}');
      DELETE FROM users WHERE user_id='${userId}' AND email='${email}';`)
  }
})

test('download and reimport the same place UUID and geometry in every export format', async ({
  page,
}) => {
  const id = randomUUID()
  const sub = randomUUID(),
    place = randomUUID()
  const email = `export-${id}@example.com`
  const password = 'e2e-test-password-123'
  const userId = await ensureUser({ email, password, name: 'Geometry export' })
  const area = 'ST_Multi(ST_MakeEnvelope(7,46,8,47,4326))'
  psql(
    `SET electric.syncing=true; INSERT INTO projects(project_id,name) VALUES ('${id}','Export test');
     INSERT INTO subprojects(subproject_id,project_id,name) VALUES ('${sub}','${id}','Survey');
     INSERT INTO places(place_id,subproject_id,geometry,data) VALUES ('${place}','${sub}',ST_ForceCollection(${area}),'{"survey":"Alpha & Beta"}');`,
  )
  try {
    await grantRoles({
      email,
      userId,
      projectId: id,
      role: 'design',
      subprojectIds: [sub],
      placeIds: [place],
    })
    await page.addInitScript(() => localStorage.setItem('language', '"en"'))
    await login(page, email, password)
    await page.goto(`/data/projects/${id}/subprojects/${sub}?panes=data`)
    const tools = page.getByRole('button', {
      name: 'Import or export child table geometries',
    })
    const places = page.getByRole('group', { name: 'Populations', exact: true })
    for (const [label, ext] of [
      ['GeoJSON', 'geojson'],
      ['GeoPackage', 'gpkg'],
      ['CSV (WKT)', 'csv'],
      ['KML', 'kml'],
    ]) {
      await tools.click({ timeout: 60_000 })
      await places.getByRole('menuitem', { name: 'Export geometries' }).click()
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 30_000 }),
        page.getByRole('menuitem', { name: label, exact: true }).click(),
      ])
      expect(download.suggestedFilename()).toBe(`Populations.${ext}`)
      const bytes = await readFile((await download.path())!)
      if (ext === 'geojson')
        expect(
          JSON.parse(bytes.toString()).features[0].properties,
        ).toMatchObject({
          place_id: place,
          data_survey: 'Alpha & Beta',
          subproject_id: sub,
          subproject_id_label: 'Survey',
        })
      psql(
        `SET electric.syncing=true; UPDATE places SET geometry=NULL WHERE place_id='${place}';`,
      )
      await tools.click()
      await places.getByRole('menuitem', { name: 'Import geometries' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.locator('input[type=file]').setInputFiles({
        name: download.suggestedFilename(),
        mimeType: 'application/octet-stream',
        buffer: bytes,
      })
      await expect(dialog.getByLabel('Target object UUID')).toHaveValue(
        'place_id',
      )
      for (const column of [
        'data_survey',
        'subproject_id_label',
        'name',
        'updated_at',
      ])
        await expect(
          dialog
            .getByLabel('Target object UUID')
            .locator(`option[value="${column}"]`),
        ).toHaveCount(1)
      await dialog.getByLabel('Existing features').selectOption('replace')
      await dialog.getByRole('button', { name: 'Import geometries' }).click()
      await expect(dialog.getByRole('status')).toContainText('1')
      expect(
        psql(
          `SELECT ST_Equals(geometry,${area}) FROM places WHERE place_id='${place}'`,
        ),
      ).toBe('t')
      await dialog.getByRole('button', { name: 'Close' }).click()
    }
  } finally {
    psql(
      `SET electric.syncing=true; DELETE FROM projects WHERE project_id='${id}'; DELETE FROM users WHERE user_id='${userId}' AND email='${email}';`,
    )
  }
})
