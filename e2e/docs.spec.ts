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

test('the open document is the current row, and the row follows the document', async ({
  page,
}) => {
  await openDocs(page, 'configuration')
  await expectCurrentRow(page, 'Konfiguration', LIGHT)

  await rowFace(page, 'Offline arbeiten').click()
  await expect(page).toHaveURL(/\/docs\/offline$/)

  await expectCurrentRow(page, 'Offline arbeiten', LIGHT)
})

test('a theme switch during the session keeps the current row told apart', async ({
  page,
}) => {
  await openDocs(page, 'configuration')

  // the appearance button cycles: like system > light > dark. Like the
  // system is light here, so the second click is the switch to dark
  const appearance = appearanceButton(page)
  await appearance.click()
  await appearance.click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expectCurrentRow(page, 'Konfiguration', DARK)

  // dark > like system: back to light, without a reload
  await appearance.click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expectCurrentRow(page, 'Konfiguration', LIGHT)
})

test.describe('in the dark theme', () => {
  test.use({ colorScheme: 'dark' })

  test('the current row is told apart as well', async ({ page }) => {
    await openDocs(page, 'configuration')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    await expectCurrentRow(page, 'Konfiguration', DARK)
  })
})
