import { test, expect, type Page } from '@playwright/test'
import type { CDPSession } from '@playwright/test'
import { ensureUser, grantRoles, login, psql } from './helpers.ts'

/**
 * Deleting in lists (components/shared/Row.tsx), gmail-style:
 *
 * - touch: swiping right shows a bin that turns red past the 30% threshold
 * - releasing below the threshold slides the row back, nothing deleted
 * - releasing past the threshold deletes: the row collapses (rows below
 *   slide up, the bin squishes) and the live query removes it
 * - desktop: hovering a row reveals a bin (same flow) and a checkbox that
 *   selects rows for a bulk delete from the header, with one undo for all
 *
 * Uses a dedicated fixture project (own role) so the delete never touches
 * shared dev data: two check reports on a level-2 place, one is deleted.
 * The gesture is real touch input through CDP, so React's touch handlers
 * on the row fire.
 */

const E2E_EMAIL = process.env.E2E_EMAIL ?? 'zcode-swipedelete@test.ch'
const E2E_PASSWORD = process.env.E2E_PASSWORD ?? 'e2e-test-password-123'

const PROJECT_ID = 'e2e00000-0000-7000-8000-000000000001'
const SUBPROJECT_ID = 'e2e00000-0000-7000-8000-000000000002'
const PLACE_LEVEL1_ID = 'e2e00000-0000-7000-8000-000000000003'
const PLACE_LEVEL2_ID = 'e2e00000-0000-7000-8000-000000000004'
const PLACE1_ID = 'e2e00000-0000-7000-8000-000000000005'
const PLACE2_ID = 'e2e00000-0000-7000-8000-000000000006'
const REPORT_2021_ID = 'e2e00000-0000-7000-8000-000000000007'
const REPORT_2022_ID = 'e2e00000-0000-7000-8000-000000000008'
// the 2020 report carries a quantity, so deleting it cascades and must
// trigger the confirm dialog
const REPORT_2020_ID = 'e2e00000-0000-7000-8000-000000000009'
const QUANTITY_ID = 'e2e00000-0000-7000-8000-00000000000a'
// a population with a child place: deleting it cascades, and the insert
// trigger re-creates its role rows when an undo puts it back
const PLACE3_ID = 'e2e00000-0000-7000-8000-00000000000b'
const PLACE4_ID = 'e2e00000-0000-7000-8000-00000000000c'

const subprojectUrl =
  `/data/projects/${PROJECT_ID}/subprojects/${SUBPROJECT_ID}`
const listUrl = `${subprojectUrl}/places/${PLACE1_ID}/places/${PLACE2_ID}/check-reports`

// the app follows the browser language; labels are generated from the year
test.use({ locale: 'de-DE', hasTouch: true })

test.beforeEach(async () => {
  const userId = await ensureUser({
    email: E2E_EMAIL,
    password: E2E_PASSWORD,
    name: 'E2E Swipe Delete',
  })
  psql(`
    SET electric.syncing TO 'true';

    INSERT INTO projects (project_id, name)
    VALUES ('${PROJECT_ID}', 'swipe delete e2e')
    ON CONFLICT DO NOTHING;

    INSERT INTO place_levels (place_level_id, project_id, level, name_singular_de, name_plural_de)
    VALUES
      ('${PLACE_LEVEL1_ID}', '${PROJECT_ID}', 1, 'Population', 'Populationen'),
      ('${PLACE_LEVEL2_ID}', '${PROJECT_ID}', 2, 'Teilpopulation', 'Teilpopulationen')
    ON CONFLICT DO NOTHING;

    INSERT INTO subprojects (subproject_id, project_id, name)
    VALUES ('${SUBPROJECT_ID}', '${PROJECT_ID}', 'swipe delete e2e subproject')
    ON CONFLICT DO NOTHING;

    INSERT INTO places (place_id, subproject_id, level, name)
    VALUES ('${PLACE1_ID}', '${SUBPROJECT_ID}', 1, 'swipe place 1')
    ON CONFLICT DO NOTHING;

    INSERT INTO places (place_id, subproject_id, parent_id, level, name)
    VALUES ('${PLACE2_ID}', '${SUBPROJECT_ID}', '${PLACE1_ID}', 2, 'swipe place 2')
    ON CONFLICT DO NOTHING;

    INSERT INTO places (place_id, subproject_id, level, name)
    VALUES ('${PLACE3_ID}', '${SUBPROJECT_ID}', 1, 'undo parent')
    ON CONFLICT DO NOTHING;

    INSERT INTO places (place_id, subproject_id, parent_id, level, name)
    VALUES ('${PLACE4_ID}', '${SUBPROJECT_ID}', '${PLACE3_ID}', 2, 'undo child')
    ON CONFLICT DO NOTHING;

    INSERT INTO check_reports (place_check_report_id, place_id, year)
    VALUES
      ('${REPORT_2021_ID}', '${PLACE2_ID}', 2021),
      ('${REPORT_2022_ID}', '${PLACE2_ID}', 2022),
      ('${REPORT_2020_ID}', '${PLACE2_ID}', 2020)
    ON CONFLICT DO NOTHING;

    INSERT INTO check_report_quantities
      (place_check_report_quantity_id, place_check_report_id, quantity_integer)
    VALUES ('${QUANTITY_ID}', '${REPORT_2020_ID}', 7)
    ON CONFLICT DO NOTHING;
  `)
  await grantRoles({
    email: E2E_EMAIL,
    userId,
    projectId: PROJECT_ID,
    role: 'own',
    // sync filters need a role row per level (see shapeDefinitions.mjs):
    // a project role alone does not sync subprojects/places
    subprojectIds: [SUBPROJECT_ID],
    placeIds: [PLACE1_ID, PLACE2_ID, PLACE3_ID, PLACE4_ID],
  })
})

/** Real touch gestures through the input pipeline (not synthetic DOM events). */
const makeTouch = (page: Page) => {
  let session: CDPSession | null = null
  const send = async (message: Parameters<CDPSession['send']>[0], args: object) => {
    session ??= await page.context().newCDPSession(page)
    await session.send(message, args)
  }
  return {
    start: (x: number, y: number) =>
      send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y }],
      }),
    move: (x: number, y: number) =>
      send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y }],
      }),
    end: () => send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }),
  }
}

/** full swipe right past the 30% threshold on the given row (deletes on release) */
const swipeRow = async (page: Page, rowLocator: ReturnType<Page['locator']>) => {
  const touch = makeTouch(page)
  const box = await rowLocator.boundingBox()
  if (!box) throw new Error('row has no bounding box')
  const y = box.y + box.height / 2
  await touch.start(box.x + 10, y)
  await touch.move(box.x + 10 + box.width * 0.2, y)
  await page.waitForTimeout(150)
  await touch.move(box.x + 10 + box.width * 0.6, y)
  await page.waitForTimeout(200) // let the bin's red filter transition settle
  await touch.end()
}

test('short swipe slides back, swipe past the red bin deletes with collapse', async ({
  page,
}) => {
  await login(page, E2E_EMAIL, E2E_PASSWORD)
  await page.goto(listUrl)

  const row2021 = page.locator('.list-container .row', { hasText: '2021' })
  const row2022 = page.locator('.list-container .row', { hasText: '2022' })
  await expect(row2021).toBeVisible({ timeout: 120_000 })
  await expect(row2022).toBeVisible()

  const touch = makeTouch(page)
  const bin = row2021.getByText('🗑️')
  await expect(bin).toHaveCount(1)

  // --- release below the threshold: nothing deleted, the row slides back ---
  let box = (await row2021.boundingBox())!
  let y = box.y + box.height / 2
  await touch.start(box.x + 10, y)
  await touch.move(box.x + 10 + box.width * 0.15, y)
  // let react commit the move, then the bin must be white
  // (chrome normalizes 100% to 1 in computed filters)
  await page.waitForTimeout(150)
  expect(await bin.evaluate((el) => getComputedStyle(el).filter)).toContain(
    'grayscale(1)',
  )
  await touch.end()
  await page.waitForTimeout(600) // slide-back transition
  await expect(row2021).toBeVisible()
  const settled = await row2021.evaluate((el) =>
    getComputedStyle(el.lastElementChild as Element).transform,
  )
  expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(settled)

  // --- release past the threshold: bin red, row collapses and is deleted ---
  const yBefore = (await row2022.boundingBox())!.y
  box = (await row2021.boundingBox())!
  y = box.y + box.height / 2
  await touch.start(box.x + 10, y)
  await touch.move(box.x + 10 + box.width * 0.2, y)
  await page.waitForTimeout(150)
  await touch.move(box.x + 10 + box.width * 0.6, y)
  // the filter transitions white->red over 0.2s: poll until it settled
  // (chrome normalizes 100% to 1 in computed filters)
  await expect
    .poll(() => bin.evaluate((el) => getComputedStyle(el).filter), {
      timeout: 2_000,
    })
    .toContain('grayscale(0)')
  await touch.end()
  // the row collapses (rows below slide up, the bin squishes) and the
  // live query unmounts it quickly — locator.evaluate auto-waits for the
  // element instead of throwing once it is gone, so short-circuit it with
  // a timeout and treat "gone" as fully collapsed
  await expect
    .poll(async () => {
      try {
        return await row2021.evaluate(
          (el) => el.getBoundingClientRect().height,
          undefined,
          { timeout: 300 },
        )
      } catch {
        return 0
      }
    }, { timeout: 5_000 })
    .toBeLessThan(51)
  await expect(row2021).toHaveCount(0, { timeout: 30_000 })
  const yAfter = (await row2022.boundingBox())!.y
  expect(yAfter).toBeLessThan(yBefore)

  // the undo bar is not mobile-only: it also slides up on desktop
  const desktopBar = page.getByTestId('undo-delete-bar')
  await expect(desktopBar).toBeVisible()
  await expect(desktopBar).toContainText('2021')
})

test.describe('mobile undo bar', () => {
  // isMobileView derives from window width (constants.mobileViewMaxWidth)
  test.use({ viewport: { width: 500, height: 800 } })

  test('undo restores the deleted row', async ({ page }) => {
    await login(page, E2E_EMAIL, E2E_PASSWORD)
    await page.goto(listUrl)

    const row2021 = page.locator('.list-container .row', { hasText: '2021' })
    const row2022 = page.locator('.list-container .row', { hasText: '2022' })
    await expect(row2021).toBeVisible({ timeout: 120_000 })
    await expect(row2022).toBeVisible()

    await swipeRow(page, row2021)
    await expect(row2021).toHaveCount(0, { timeout: 30_000 })

    // the undo bar slides up from the bottom, naming the deleted row
    const bar = page.getByTestId('undo-delete-bar')
    await expect(bar).toBeVisible()
    await expect(bar).toContainText('2021')

    // undo: the row comes back, the bar slides down
    await bar.getByRole('button').click()
    await expect(row2021).toBeVisible({ timeout: 30_000 })
    await expect(row2022).toBeVisible()
    await expect(bar).toHaveAttribute('data-visible', 'false', {
      timeout: 10_000,
    })
  })

  test('cascade confirm dialog guards child rows and undo restores them', async ({
    page,
  }) => {
    await login(page, E2E_EMAIL, E2E_PASSWORD)

    // warm-up: the quantity must have synced before the swipe, otherwise
    // the cascade capture sees no children and skips the dialog. its own
    // list is the ui-visible proof that it arrived.
    await page.goto(
      `${listUrl}/${REPORT_2020_ID}/quantities`,
    )
    await expect(
      page.locator('.list-container .row').first(),
    ).toBeVisible({ timeout: 120_000 })

    await page.goto(listUrl)
    // the 2020 report has a quantity: swiping it must ask before deleting
    const row2020 = page.locator('.list-container .row', { hasText: '2020' })
    await expect(row2020).toBeVisible({ timeout: 120_000 })

    await swipeRow(page, row2020)
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('2020')

    // cancel: the row slides back open, nothing deleted
    await dialog.getByRole('button', { name: 'Abbrechen' }).click()
    await expect(dialog).toBeHidden()
    await expect(row2020).toBeVisible()

    // confirm: the row goes away
    await swipeRow(page, row2020)
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Löschen' }).click()
    await expect(row2020).toHaveCount(0, { timeout: 30_000 })

    // undo restores the report and its quantity
    const bar = page.getByTestId('undo-delete-bar')
    await expect(bar).toBeVisible()
    await bar.getByRole('button').click()
    await expect(row2020).toBeVisible({ timeout: 30_000 })
  })
})

// desktop rows have no swipe: the bin and the checkbox sit in their own
// columns and fade in when the row is hovered
const binOf = (row: ReturnType<Page['locator']>) =>
  row.getByRole('button', { name: 'löschen' })
const checkboxOf = (row: ReturnType<Page['locator']>) =>
  row.getByRole('checkbox', { name: 'Auswählen' })
// Fluent's checkbox input stays transparent under its drawn box — its
// wrapper is what fades in and out
const checkboxBoxOf = (row: ReturnType<Page['locator']>) =>
  checkboxOf(row).locator('..')

test.describe('desktop list delete', () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false })

  test('hovering a row reveals its bin; it deletes like a swipe and undo restores', async ({
    page,
  }) => {
    await login(page, E2E_EMAIL, E2E_PASSWORD)
    // warm-up: the 2020 quantity must have synced, otherwise its cascade
    // capture sees no children and skips the dialog (see the mobile tests)
    await page.goto(`${listUrl}/${REPORT_2020_ID}/quantities`)
    await expect(page.locator('.list-container .row').first()).toBeVisible({
      timeout: 120_000,
    })
    await page.goto(listUrl)

    const row2021 = page.locator('.list-container .row', { hasText: '2021' })
    const row2020 = page.locator('.list-container .row', { hasText: '2020' })
    await expect(row2021).toBeVisible({ timeout: 120_000 })
    await expect(row2020).toBeVisible()

    // the controls hold their columns but stay invisible until hovered
    const bin = binOf(row2021)
    const checkbox = checkboxBoxOf(row2021)
    await expect(bin).toHaveCSS('opacity', '0')
    await expect(checkbox).toHaveCSS('opacity', '0')
    await row2021.hover()
    await expect(bin).toHaveCSS('opacity', '1')
    await expect(checkbox).toHaveCSS('opacity', '1')

    await bin.click()
    await expect(row2021).toHaveCount(0, { timeout: 30_000 })

    const bar = page.getByTestId('undo-delete-bar')
    await expect(bar).toBeVisible()
    await expect(bar).toContainText('2021')
    await bar.getByRole('button').click()
    await expect(row2021).toBeVisible({ timeout: 30_000 })

    // a row with children asks first; canceling slides it back open
    await row2020.hover()
    await binOf(row2020).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('2020')
    await dialog.getByRole('button', { name: 'Abbrechen' }).click()
    await expect(dialog).toBeHidden()
    await expect(row2020).toBeVisible()
  })

  test('checkboxes select rows for a bulk delete from the header; undo restores all', async ({
    page,
  }) => {
    await login(page, E2E_EMAIL, E2E_PASSWORD)
    // warm-up: see above
    await page.goto(`${listUrl}/${REPORT_2020_ID}/quantities`)
    await expect(page.locator('.list-container .row').first()).toBeVisible({
      timeout: 120_000,
    })
    await page.goto(listUrl)

    const row2020 = page.locator('.list-container .row', { hasText: '2020' })
    const row2021 = page.locator('.list-container .row', { hasText: '2021' })
    const row2022 = page.locator('.list-container .row', { hasText: '2022' })
    await expect(row2021).toBeVisible({ timeout: 120_000 })
    await expect(row2020).toBeVisible()
    await expect(row2022).toBeVisible()
    const header = page.locator('.list-view-header')
    const selectAll = header.getByRole('checkbox', { name: 'Alle auswählen' })

    // nothing selected: the normal header
    await expect(header).not.toContainText('ausgewählt')

    // selecting a row turns the header into a selection bar
    await row2021.hover()
    await checkboxOf(row2021).click()
    await expect(header).toContainText('1 ausgewählt')
    // the checkbox of a selected row stays visible
    await row2022.hover()
    await expect(checkboxBoxOf(row2021)).toHaveCSS('opacity', '1')
    await expect(checkboxOf(row2021)).toBeChecked()

    // select all, then clear
    await selectAll.click()
    await expect(header).toContainText('3 ausgewählt')
    await header.getByRole('button', { name: 'Auswahl aufheben' }).click()
    await expect(header).not.toContainText('ausgewählt')

    // shift-click selects the range from the last clicked row (2020 and
    // 2021 or 2021 and 2022 are neighbours, whichever way the list is
    // sorted): two rows, never all three
    await row2021.hover()
    await checkboxOf(row2021).click()
    await expect(header).toContainText('1 ausgewählt')
    await row2022.hover()
    await checkboxOf(row2022).click({ modifiers: ['Shift'] })
    await expect(header).toContainText('2 ausgewählt')
    await expect(checkboxOf(row2020)).not.toBeChecked()

    // the bulk delete sits behind the same confirm menu as the form
    // header's delete; a cascade asks again
    await selectAll.click()
    await expect(header).toContainText('3 ausgewählt')
    const deleteButton = header.getByRole('button', {
      name: '3 Einträge löschen',
    })
    await deleteButton.click()
    await page.getByRole('menuitem', { name: 'Ja' }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('3 Einträge')
    // cancel keeps the rows and the selection
    await dialog.getByRole('button', { name: 'Abbrechen' }).click()
    await expect(dialog).toBeHidden()
    await expect(row2020).toBeVisible()
    await expect(row2021).toBeVisible()
    await expect(row2022).toBeVisible()
    await expect(header).toContainText('3 ausgewählt')

    await deleteButton.click()
    await page.getByRole('menuitem', { name: 'Ja' }).click()
    await expect(dialog).toContainText('3 Einträge')
    await dialog.getByRole('button', { name: 'Löschen' }).click()
    await expect(row2020).toHaveCount(0, { timeout: 30_000 })
    await expect(row2021).toHaveCount(0)
    await expect(row2022).toHaveCount(0)
    // the selection is gone with its rows
    await expect(header).not.toContainText('ausgewählt')

    // one undo restores the whole selection, the cascaded quantity included.
    // first let the delete reach the server, so the undo has to restore the
    // rows there too instead of just dropping unsynced delete ops
    const reportsOnServer = () =>
      psql(
        `SELECT count(*) FROM check_reports WHERE place_check_report_id IN ('${REPORT_2020_ID}', '${REPORT_2021_ID}', '${REPORT_2022_ID}')`,
      )
    await expect.poll(reportsOnServer, { timeout: 60_000 }).toBe('0')

    const bar = page.getByTestId('undo-delete-bar')
    await expect(bar).toBeVisible()
    await expect(bar).toContainText('3 Einträge gelöscht')
    await bar.getByRole('button').click()
    await expect(row2020).toBeVisible({ timeout: 30_000 })
    await expect(row2021).toBeVisible()
    await expect(row2022).toBeVisible()
    // the undo restores level by level, parents first: wait for the
    // cascaded quantity to be back on the server before the full page load
    // below, which would cut a running undo short
    await expect
      .poll(
        () =>
          psql(
            `SELECT count(*) FROM check_report_quantities WHERE place_check_report_quantity_id = '${QUANTITY_ID}'`,
          ),
        { timeout: 60_000 },
      )
      .toBe('1')
    await expect.poll(reportsOnServer, { timeout: 60_000 }).toBe('3')
    await page.goto(`${listUrl}/${REPORT_2020_ID}/quantities`)
    await expect(page.locator('.list-container .row').first()).toBeVisible({
      timeout: 120_000,
    })
  })

  test.describe('in the dark theme', () => {
    test.use({ colorScheme: 'dark' })

    test('a row selected for the bulk delete is tinted, and only that row', async ({
      page,
    }) => {
      await login(page, E2E_EMAIL, E2E_PASSWORD)
      // warm-up: see above
      await page.goto(`${listUrl}/${REPORT_2020_ID}/quantities`)
      await expect(page.locator('.list-container .row').first()).toBeVisible({
        timeout: 120_000,
      })
      await page.goto(listUrl)

      const row2021 = page.locator('.list-container .row', { hasText: '2021' })
      const row2022 = page.locator('.list-container .row', { hasText: '2022' })
      await expect(row2021).toBeVisible({ timeout: 120_000 })
      await expect(row2022).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
      const contentOf = (row: ReturnType<Page['locator']>) =>
        row.locator('[class*="rowContent"]').first()
      const DARK_PAGE = 'rgb(41, 41, 41)'
      await expect(contentOf(row2021)).toHaveCSS(
        'background-color',
        DARK_PAGE,
      )

      await row2021.hover()
      await checkboxOf(row2021).click()

      // a tint of the light green the dark theme uses; the light theme's
      // green on the dark page was no tint at all
      await expect(contentOf(row2021)).toHaveCSS(
        'background-color',
        'rgba(103, 216, 101, 0.16)',
      )
      await expect(contentOf(row2022)).toHaveCSS(
        'background-color',
        DARK_PAGE,
      )
    })
  })
})

test.describe('undo a population with children', () => {
  // Deleting a place cascades its role rows; putting the place back makes
  // the insert trigger re-create them under new ids, on the client and on
  // the server. The undo must leave those to the trigger instead of
  // fighting them (place_roles_project_user_id_unique), and still bring
  // back everything else.
  test.use({ viewport: { width: 1280, height: 800 } })

  const onServer = (table: string, column: string, id: string) =>
    psql(`SELECT count(*) FROM ${table} WHERE ${column} = '${id}'`)
  const rolesOnServer = (placeId: string) =>
    psql(`SELECT count(*) FROM place_roles WHERE place_id = '${placeId}'`)

  // how the app names the parent: by its label, which is the id here
  // (no label fields), or by its name — it depends on how the row was
  // last written (fixture insert or a restore)
  const parentLabel = new RegExp(`undo parent|${PLACE3_ID}`)

  /** deletes the parent through its bin and confirms the cascade */
  const deleteParent = async (page: Page) => {
    const parent = page.locator('.list-container .row', {
      hasText: PLACE3_ID,
    })
    await expect(parent).toBeVisible({ timeout: 120_000 })
    await parent.hover()
    await parent.getByRole('button', { name: 'löschen' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(parentLabel)
    await dialog.getByRole('button', { name: 'Löschen' }).click()
    await expect(parent).toHaveCount(0, { timeout: 30_000 })
  }
  const undo = async (page: Page) => {
    const bar = page.getByTestId('undo-delete-bar')
    await expect(bar).toContainText(parentLabel)
    await bar.getByRole('button').click()
    await expect(
      page.locator('.list-container .row', { hasText: PLACE3_ID }),
    ).toBeVisible({ timeout: 30_000 })
  }

  test('undone right away: everything is back, nothing to restore on the server', async ({
    page,
  }) => {
    const errors: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    page.on('pageerror', (error) => errors.push(error.message))

    await login(page, E2E_EMAIL, E2E_PASSWORD)
    await page.goto(`${subprojectUrl}/places`)
    const rolesBefore = Number(await rolesOnServer(PLACE3_ID))
    expect(rolesBefore).toBeGreaterThan(0)

    await deleteParent(page)
    await undo(page)

    // the queued delete was dropped in time or compensated: either way the
    // server has both places again, with roles on the parent
    await expect.poll(() => onServer('places', 'place_id', PLACE3_ID), {
      timeout: 60_000,
    }).toBe('1')
    await expect.poll(() => onServer('places', 'place_id', PLACE4_ID), {
      timeout: 60_000,
    }).toBe('1')
    await expect.poll(() => rolesOnServer(PLACE3_ID), {
      timeout: 60_000,
    }).not.toBe('0')
    expect(errors.filter((text) => /undoDeleteRow|duplicate key/i.test(text)))
      .toEqual([])
  })

  test('undone after the delete synced: the server restores the cascade too', async ({
    page,
  }) => {
    const errors: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    page.on('pageerror', (error) => errors.push(error.message))

    await login(page, E2E_EMAIL, E2E_PASSWORD)
    await page.goto(`${subprojectUrl}/places`)

    await deleteParent(page)
    // let the delete reach the server, so the undo has to restore there
    await expect.poll(() => onServer('places', 'place_id', PLACE3_ID), {
      timeout: 60_000,
    }).toBe('0')
    await expect.poll(() => onServer('places', 'place_id', PLACE4_ID), {
      timeout: 60_000,
    }).toBe('0')
    await expect.poll(() => rolesOnServer(PLACE3_ID), {
      timeout: 60_000,
    }).toBe('0')

    await undo(page)

    // both places are back, and the trigger gave the parent its roles
    await expect.poll(() => onServer('places', 'place_id', PLACE3_ID), {
      timeout: 60_000,
    }).toBe('1')
    await expect.poll(() => onServer('places', 'place_id', PLACE4_ID), {
      timeout: 60_000,
    }).toBe('1')
    await expect.poll(() => rolesOnServer(PLACE3_ID), {
      timeout: 60_000,
    }).not.toBe('0')
    await expect.poll(() => rolesOnServer(PLACE4_ID), {
      timeout: 60_000,
    }).not.toBe('0')
    expect(errors.filter((text) => /undoDeleteRow|duplicate key/i.test(text)))
      .toEqual([])
  })
})
