import { expect, test, type Page } from '@playwright/test'

/**
 * The docs list marks the document that is open — the row that is
 * aria-current="page" (Row's isActive) — so that it stands out from the other
 * rows in either theme. From 1040px up the list stands beside the document;
 * on a phone it is shown on the index only, where nothing is open.
 */

test.use({ locale: 'de-CH', viewport: { width: 1400, height: 900 } })

// the open document's row: the one element of the page that is aria-current
const currentRow = (page: Page) => page.locator('[aria-current="page"]')

// a row's face: the element inside .row that carries the tint
const rowFace = (page: Page, label: string) =>
  page
    .locator('.list-container .row', { hasText: label })
    .locator(':scope > div')
    .first()

const rowLabel = (page: Page, label: string) =>
  rowFace(page, label).locator('[class*="label"]')

const filterButton = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true })

// the header's appearance button, named after the mode it is in
const appearanceButton = (page: Page) =>
  page.getByRole('button', { name: /^Darstellung: / })

const openDocs = async (page: Page, docId: string) => {
  await page.goto(`/docs/${docId}`)
  await expect(currentRow(page)).toHaveCount(1)
}

// how the current row stands out
type Colours = { tint: string; bar: string; others: string }
const LIGHT: Colours = {
  tint: 'rgba(38, 82, 37, 0.16)',
  bar: 'rgba(38, 82, 37, 0.85) 3px 0px 0px 0px inset',
  others: 'rgb(255, 255, 255)',
}
const DARK: Colours = {
  tint: 'rgba(103, 216, 101, 0.16)',
  bar: 'rgba(103, 216, 101, 0.85) 3px 0px 0px 0px inset',
  others: 'rgb(41, 41, 41)',
}

const expectCurrentRow = async (
  page: Page,
  label: string,
  colours: Colours,
) => {
  // a tint of the app's green, a bar on the left edge and a bolder label
  const current = currentRow(page)
  await expect(current).toHaveText(label)
  await expect(current).toHaveCSS('background-color', colours.tint)
  await expect(current).toHaveCSS('box-shadow', colours.bar)
  await expect(current.locator('[class*="label"]')).toHaveCSS(
    'font-weight',
    '600',
  )
  // one row only: another keeps the list's colour
  await expect(current).toHaveCount(1)
  const other = label === 'Konfiguration' ? 'Offline arbeiten' : 'Konfiguration'
  await expect(rowFace(page, other)).toHaveCSS(
    'background-color',
    colours.others,
  )
}

// the plain filter buttons are written in the colour of the list's labels
const expectFilterLabelsFollowTheList = async (page: Page) => {
  const listText = await rowLabel(page, 'Konfiguration').evaluate(
    (element) => getComputedStyle(element).color,
  )
  await expect(filterButton(page, 'Inhaltlich')).toHaveCSS('color', listText)
  await expect(filterButton(page, 'Technisch')).toHaveCSS('color', listText)
}

test('the open document is the current row, and the row follows the document', async ({
  page,
}) => {
  await openDocs(page, 'configuration')
  await expectCurrentRow(page, 'Konfiguration', LIGHT)

  await rowFace(page, 'Offline arbeiten').click()
  await expect(page).toHaveURL(/\/docs\/offline$/)

  await expectCurrentRow(page, 'Offline arbeiten', LIGHT)
})

test("the type filter's plain buttons carry the list's text colour", async ({
  page,
}) => {
  await openDocs(page, 'configuration')
  await expectFilterLabelsFollowTheList(page)

  // the chosen filter is white on the app's green
  await expect(filterButton(page, 'Alle')).toHaveCSS(
    'color',
    'rgb(255, 255, 255)',
  )
})

test('a theme switch during the session keeps the current row and the labels readable', async ({
  page,
}) => {
  await openDocs(page, 'configuration')

  // the appearance button cycles: like system > light > dark. Like the
  // system is light here, so the second click is the switch to dark
  const appearance = appearanceButton(page)
  await appearance.click()
  await appearance.click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  // the browser's own colour scheme follows without a reload: the inline
  // style of the boot would otherwise keep the one the page loaded with
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark')

  await expectCurrentRow(page, 'Konfiguration', DARK)
  await expectFilterLabelsFollowTheList(page)

  // dark > like system: back to light, without a reload
  await appearance.click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light')

  await expectCurrentRow(page, 'Konfiguration', LIGHT)
  await expectFilterLabelsFollowTheList(page)
})

test.describe('in the dark theme', () => {
  test.use({ colorScheme: 'dark' })

  test('the current row is told apart as well', async ({ page }) => {
    await openDocs(page, 'configuration')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    await expectCurrentRow(page, 'Konfiguration', DARK)
  })

  test("the type filter's buttons are readable, hovered too", async ({
    page,
  }) => {
    await openDocs(page, 'configuration')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expectFilterLabelsFollowTheList(page)

    // hovered: a faint light — the light theme's grey would hide white text
    await filterButton(page, 'Technisch').hover()
    await expect(filterButton(page, 'Technisch')).toHaveCSS(
      'background-color',
      'rgba(255, 255, 255, 0.09)',
    )
    // the chosen filter keeps its green
    await filterButton(page, 'Alle').hover()
    await expect(filterButton(page, 'Alle')).toHaveCSS(
      'background-color',
      'rgba(38, 82, 37, 0.85)',
    )
  })
})
