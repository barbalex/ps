import { expect, test, type Page } from '@playwright/test'
import {
  ensureProjectFixture,
  ensureUser,
  grantRoles,
  login,
  psql,
} from './helpers.ts'

/**
 * The global search (global-search-proposal.md): the palette in the header
 * runs one query over the rows the browser holds and opens the form of the
 * hit that is chosen. It reads the local database only, so it works offline.
 */

const E2E_EMAIL = process.env.E2E_EMAIL ?? 'zcode-globalsearch@test.ch'
const E2E_PASSWORD = process.env.E2E_PASSWORD ?? 'e2e-test-password-123'

const id = (n: number) =>
  `e5f60000-0000-4000-8000-${String(n).padStart(12, '0')}`
const PROJECT_ID = id(1)
const PLACE_LEVEL_ID = id(2)
const SUBPROJECT_ID = id(3)
const PLACE_ID = id(4)
const CHILD_ID = id(5)
const CHECK_2015 = id(6)
const CHECK_2016 = id(7)
const CHECK_ON_CHILD = id(8)

const PLACE_URL = `/data/projects/${PROJECT_ID}/subprojects/${SUBPROJECT_ID}/places/${PLACE_ID}`
const CHILD_CHECK_URL = `${PLACE_URL}/places/${CHILD_ID}/checks/${CHECK_ON_CHILD}/check`

// the app's language follows the browser; the names are German or English
const SEARCH = /^(Suchen|Search)$/

test.beforeAll(async () => {
  const userId = await ensureUser({
    email: E2E_EMAIL,
    password: E2E_PASSWORD,
    name: 'E2E Global Search',
  })
  await ensureProjectFixture({
    projectId: PROJECT_ID,
    projectName: 'e2e global search',
    placeLevelId: PLACE_LEVEL_ID,
    subprojectId: SUBPROJECT_ID,
    subprojectName: 'Aesch Art',
    placeId: PLACE_ID,
    placeName: 'Aesch',
  })
  psql(`
    SET electric.syncing TO 'true';

    INSERT INTO places (place_id, subproject_id, parent_id, level, name, label)
    VALUES ('${CHILD_ID}', '${SUBPROJECT_ID}', '${PLACE_ID}', 2, 'Aesch Süd', 'Aesch Süd')
    ON CONFLICT DO NOTHING;

    INSERT INTO checks (check_id, place_id, date)
    VALUES ('${CHECK_2015}', '${PLACE_ID}', '2015-03-19'),
           ('${CHECK_2016}', '${PLACE_ID}', '2016-05-20'),
           ('${CHECK_ON_CHILD}', '${CHILD_ID}', '2015-04-01')
    ON CONFLICT DO NOTHING;

    -- labels follow names, as the seeds configure it
    UPDATE projects SET places_label_by = 'name'
    WHERE project_id = '${PROJECT_ID}' AND places_label_by IS DISTINCT FROM 'name';
    UPDATE places SET label = name
    WHERE place_id IN ('${PLACE_ID}', '${CHILD_ID}') AND label IS DISTINCT FROM name;
  `)
  // each level explicitly: a project role inserted the way fixtures are
  // does not cascade, and the data pane needs the subproject and the places
  await grantRoles({
    email: E2E_EMAIL,
    userId,
    projectId: PROJECT_ID,
    role: 'own',
    subprojectIds: [SUBPROJECT_ID],
    placeIds: [PLACE_ID, CHILD_ID],
  })
})

test.beforeEach(async () => {
  // a failed earlier run may have left the place renamed
  psql(`
    SET electric.syncing TO 'true';
    UPDATE places SET name = 'Aesch', label = 'Aesch'
    WHERE place_id = '${PLACE_ID}' AND name <> 'Aesch';
  `)
})

/** Open the place form and wait for the sync to have delivered its name. */
const openPlaceForm = async (page: Page, url = `${PLACE_URL}/place`) => {
  await page.goto(url)
  await expect(page.locator('input[name="name"]')).toHaveValue('Aesch', {
    timeout: 180_000,
  })
}

/** Open the palette through the header and return its dialog. */
const openSearch = async (page: Page) => {
  // the header renders once the data is there, so wait for it. It is in the
  // bar on a phone too: the MenuBar folds its children into the hamburger
  // from the right, and the search is its first child
  const button = page.getByRole('button', { name: SEARCH })
  await expect(button).toBeVisible({ timeout: 60_000 })
  await button.click()
  const dialog = page.getByRole('dialog', { name: SEARCH })
  await expect(dialog).toBeVisible()
  return dialog
}

test('finds a place by its name, typed without its accent, and opens its form', async ({
  page,
}) => {
  await login(page, E2E_EMAIL, E2E_PASSWORD)
  await openPlaceForm(page)

  const dialog = await openSearch(page)
  await dialog.getByRole('combobox').fill('aesch sud')
  // one word finds the place itself and the check below it; an option's
  // name is its label followed by the names above it
  const place = dialog.getByRole('option', { name: /^Aesch Süd/ })
  await expect(place).toBeVisible()
  await expect(place).toContainText('Aesch Art / Aesch')
  await expect(
    dialog.getByRole('option', { name: /^2015\.04\.01/ }),
  ).toBeVisible()

  await place.click()
  await expect(page).toHaveURL(new RegExp(`/places/${CHILD_ID}/place$`))
  await expect(dialog).toHaveCount(0)
})

test('narrows to the rows of a place in one year and opens one of them', async ({
  page,
}) => {
  await login(page, E2E_EMAIL, E2E_PASSWORD)
  await openPlaceForm(page)

  const dialog = await openSearch(page)
  await dialog.getByRole('combobox').fill('aesch 2015')
  // the checks are labelled by their date; the second line names the place
  await expect(
    dialog.getByRole('option', { name: '2015.04.01' }),
  ).toContainText('Aesch Art / Aesch / Aesch Süd')
  await expect(dialog.getByRole('option', { name: '2015.03.19' })).toBeVisible()
  await expect(dialog.getByRole('option', { name: '2016.05.20' })).toHaveCount(
    0,
  )

  await dialog.getByRole('option', { name: '2015.04.01' }).click()
  await expect(page).toHaveURL(new RegExp(`${CHILD_CHECK_URL}$`))
  await expect(dialog).toHaveCount(0)
})

test('says so when nothing matches, and asks for more than one letter', async ({
  page,
}) => {
  await login(page, E2E_EMAIL, E2E_PASSWORD)
  await openPlaceForm(page)

  const dialog = await openSearch(page)
  const input = dialog.getByRole('combobox')
  await input.fill('x')
  await expect(
    dialog.getByText(/Mindestens 2 Zeichen|At least 2 characters/),
  ).toBeVisible()
  await input.fill('nirgendwo')
  await expect(dialog.getByText(/Keine Resultate|No results/)).toBeVisible()
  await expect(dialog.getByRole('option')).toHaveCount(0)
})

test('opens with / and Ctrl+K, but not while typing in a field', async ({
  page,
}) => {
  await login(page, E2E_EMAIL, E2E_PASSWORD)
  await openPlaceForm(page)

  // the form focuses its first field, where "/" is text: leave it first
  await page.evaluate(() =>
    (document.activeElement as HTMLElement | null)?.blur(),
  )
  await page.keyboard.press('/')
  const dialog = page.getByRole('dialog', { name: SEARCH })
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  await page.keyboard.press('Control+k')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  // a "/" belongs in the name field, not in a shortcut
  const name = page.locator('input[name="name"]')
  await name.click()
  await name.press('End')
  await page.keyboard.type('/')
  await expect(name).toHaveValue('Aesch/')
  await expect(dialog).toHaveCount(0)
  // and put the name back
  await name.fill('Aesch')
  await name.press('Tab')
  await expect(name).toHaveValue('Aesch')
})

test('works offline', async ({ page, context }) => {
  await login(page, E2E_EMAIL, E2E_PASSWORD)
  await openPlaceForm(page)

  // A route's components are fetched on first use, and the router reloads
  // the page when that fails. So the check's route is loaded while still
  // online — through the app, in this document: a page load would have the
  // new document fetch the modules again. After that the search needs
  // nothing from the network.
  const online = await openSearch(page)
  await online.getByRole('combobox').fill('aesch 2015')
  await online.getByRole('option', { name: /^2015\.04\.01/ }).click()
  await expect(page).toHaveURL(new RegExp(`${CHILD_CHECK_URL}$`))
  await page.goBack()
  await expect(page.locator('input[name="name"]')).toHaveValue('Aesch')

  await context.setOffline(true)
  try {
    const dialog = await openSearch(page)
    await dialog.getByRole('combobox').fill('aesch 2015')
    await expect(
      dialog.getByRole('option', { name: /^2015\.04\.01/ }),
    ).toBeVisible()
    await dialog.getByRole('option', { name: /^2015\.04\.01/ }).click()
    await expect(page).toHaveURL(new RegExp(`${CHILD_CHECK_URL}$`))
    await expect(dialog).toHaveCount(0)
  } finally {
    await context.setOffline(false)
  }
})

test('moves through the hits with the arrow keys', async ({ page }) => {
  await login(page, E2E_EMAIL, E2E_PASSWORD)
  await openPlaceForm(page)

  const dialog = await openSearch(page)
  const input = dialog.getByRole('combobox')
  await input.fill('aesch 2015')
  await expect(dialog.getByRole('option', { name: '2015.03.19' })).toBeVisible()
  // Enter takes the hit the arrows are on: down, down, up
  await input.press('ArrowDown')
  await input.press('ArrowDown')
  await input.press('ArrowUp')
  await input.press('Enter')
  await expect(page).toHaveURL(/\/checks\/[^/]+\/check$/)
  await expect(dialog).toHaveCount(0)
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the search opens the form in the data pane, from the map too', async ({
    page,
  }) => {
    await login(page, E2E_EMAIL, E2E_PASSWORD)
    await openPlaceForm(page)
    // the map as the only pane: a form opened now would not be on screen
    await page.goto(`${PLACE_URL}/place?panes=map`)
    await expect(page).toHaveURL(/panes=map/)

    const dialog = await openSearch(page)
    await dialog.getByRole('combobox').fill('aesch 2015')
    await dialog.getByRole('option', { name: '2015.04.01' }).click()

    await expect(page).toHaveURL(new RegExp(`${CHILD_CHECK_URL}`))
    expect(new URL(page.url()).searchParams.get('panes')).toBe('data')
    // the data pane is on screen, with the check's form in it
    await expect(dialog).toHaveCount(0)
    await expect(
      page.getByRole('heading', { name: /^(Check|Kontrolle)$/ }),
    ).toBeVisible()
    await expect(page.getByText('2015.04.01').first()).toBeVisible()
  })
})

test('upgrades a browser database that predates the search column', async ({
  page,
}) => {
  await login(page, E2E_EMAIL, E2E_PASSWORD)
  await openPlaceForm(page)

  // turn this browser's database into one from before searchText.sql: no
  // column, no triggers of its own, and no stamp that says the schema is
  // current — then load the app again
  await page.evaluate(async () => {
    await window.__pglite_db__!.exec(`
      DO $$ DECLARE t record; BEGIN
        FOR t IN SELECT tgname, tgrelid::regclass AS rel FROM pg_trigger
                 WHERE tgname LIKE '%search_text%' LOOP
          EXECUTE format('DROP TRIGGER %I ON %s', t.tgname, t.rel);
        END LOOP;
      END $$;
      -- CASCADE for the views the live extension keeps per mounted query:
      -- they select every column. A database from before the column has
      -- no such view.
      ALTER TABLE places DROP COLUMN search_text CASCADE;
      ALTER TABLE checks DROP COLUMN search_text CASCADE;
      ALTER TABLE actions DROP COLUMN search_text CASCADE;
      ALTER TABLE check_reports DROP COLUMN search_text CASCADE;
      ALTER TABLE action_reports DROP COLUMN search_text CASCADE;
      DELETE FROM _ps_local_meta WHERE key = 'sql_init_sources_hash';
    `)
  })
  await openPlaceForm(page)

  // the column is back, and the rows that were already local are filled
  const filled = await page.evaluate(async () => {
    const db = window.__pglite_db__!
    const scalar = async (sql: string) =>
      (await db.query<{ ok: boolean }>(sql)).rows[0]?.ok
    return {
      places: await scalar(
        'SELECT count(*) > 0 AND count(*) = count(search_text) AS ok FROM places',
      ),
      checks: await scalar(
        "SELECT count(*) > 0 AND bool_and(search_text LIKE '%aesch%') AS ok FROM checks",
      ),
    }
  })
  expect(filled).toEqual({ places: true, checks: true })

  const dialog = await openSearch(page)
  await dialog.getByRole('combobox').fill('aesch 2015')
  await expect(dialog.getByRole('option', { name: '2015.04.01' })).toBeVisible()
})
