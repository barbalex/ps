import { expect, test, type Page } from '@playwright/test'
import { login } from './helpers.ts'

/**
 * The docs list marks the document that is open — the row that is
 * aria-current="page" (Row's isActive) — so that it stands out from the other
 * rows in either theme. From 1040px up the list stands beside the document;
 * on a phone it is shown on the index only, where nothing is open.
 *
 * The docs' way back is the header's "Zurück": to the page they were opened
 * from, in the same tab or — from the app — in a tab of their own
 * (modules/docsReturn.ts).
 */

test.use({ locale: 'de-CH', viewport: { width: 1400, height: 900 } })

// the open document's row: the one element of the page that is aria-current
const currentRow = (page: Page) => page.locator('[aria-current="page"]')

// the docs' way back, in their header on every screen size
const backButton = (page: Page) =>
  page.getByRole('button', { name: 'Zurück', exact: true })

// the header's book icon: on the public pages and in the docs it is named
// after the docs alone
const docsButton = (page: Page) =>
  page.getByRole('button', { name: 'Dokumentation', exact: true })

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

test('a long title wraps fully inside its row in the docs sidebar', async ({ page }) => {
  await openDocs(page, 'spreadsheet-analysis')
  const row = currentRow(page)
  await row.scrollIntoViewIfNeeded()
  const layout = await row.evaluate((face) => {
    const range = document.createRange()
    range.selectNodeContents(face.querySelector('span')!)
    const lines = [...range.getClientRects()]
    const bounds = face.closest('.row')!.getBoundingClientRect()
    return {
      lines: lines.length,
      fits: lines.every(line => line.left >= bounds.left && line.right <= bounds.right &&
        line.top >= bounds.top && line.bottom <= bounds.bottom),
    }
  })
  expect(layout.lines).toBeGreaterThan(1)
  expect(layout.fits).toBe(true)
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

test('"Zurück" leads back to the page the docs were opened from', async ({
  page,
}) => {
  await page.goto('/')
  await docsButton(page).click()
  await expect(page).toHaveURL(/\/docs$/)
  await expect(backButton(page)).toBeVisible()
  // inside the docs the book icon is the way to the list, not a second back
  await expect(docsButton(page)).toHaveCount(1)

  await backButton(page).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(backButton(page)).toHaveCount(0)

  // the browser's back button into the docs: the way back is still known
  await page.goBack()
  await expect(page).toHaveURL(/\/docs$/)
  await expect(backButton(page)).toBeVisible()
  await backButton(page).click()
  await expect(page).toHaveURL(/\/$/)
})

test('opened from a link or a bookmark, the docs have no page to go back to', async ({
  page,
}) => {
  await openDocs(page, 'configuration')
  await expect(backButton(page)).toHaveCount(0)
  // the book icon still leads to the list
  await docsButton(page).click()
  await expect(page).toHaveURL(/\/docs$/)
})

test('a link to another document opens it in the same tab', async ({
  page,
}) => {
  await openDocs(page, 'configuration')
  const link = page.locator('.doc a[href^="/docs/"]').first()
  // the build gives every link its own tab; a plain click is kept in this one
  await expect(link).toHaveAttribute('target', '_blank')
  const pages = page.context().pages().length
  const href = await link.getAttribute('href')

  await link.click()
  await expect(page).toHaveURL(new RegExp(`${href}$`))
  expect(page.context().pages().length).toBe(pages)
})

// the desktop companion's page (local-postgis-sync-proposal.md, §14): listed
// with the user docs, and reached from a tile on the home page. Its links
// name no version and no tag — the repository's releases answer with the
// current one
const RELEASE = 'https://github.com/barbalex/ps/releases/latest/download/'
const INSTALLERS = [
  'ps-gis-companion-win-x64.exe',
  'ps-gis-companion-mac-arm64.dmg',
  'ps-gis-companion-linux-amd64.deb',
  'ps-gis-companion-linux-x86_64.rpm',
]

const desktopGisTitle = 'Geometrien mit dem eigenen GIS bearbeiten'

test('the page for editing geometries with one’s own GIS is listed, and opens', async ({
  page,
}) => {
  await page.goto('/docs')
  await rowFace(page, desktopGisTitle).click()
  await expect(page).toHaveURL(/\/docs\/desktop-gis$/)
  await expectCurrentRow(page, desktopGisTitle, LIGHT)

  const doc = page.locator('.doc')
  await expect(doc.getByRole('heading', { level: 1 })).toHaveText(
    desktopGisTitle,
  )
  // one link per system, straight to the installer
  for (const file of INSTALLERS) {
    await expect(
      doc.getByRole('link', { name: file, exact: true }),
    ).toHaveAttribute('href', `${RELEASE}${file}`)
  }
})

test('the tile on the home page leads to the page, in a tab of its own', async ({
  page,
}) => {
  await page.goto('/')
  const tile = page.getByRole('heading', { level: 3, name: desktopGisTitle })
  await expect(tile).toBeVisible()
  // where the proposal puts it: after "Zeitmaschine", in its neighbours' form
  const names = (await page.locator('h3').allTextContents()).map((name) =>
    name.trim(),
  )
  expect(names.indexOf(desktopGisTitle)).toBe(names.indexOf('Zeitmaschine') + 1)
  expect(names[names.indexOf(desktopGisTitle) + 1]).toBe(
    'Daten mit deinem Lieblingswerkzeug auswerten',
  )

  const analysis = page.getByRole('link', { name: 'Zur Anleitung für die Datenauswertung' })
  const guideOpened = page.waitForEvent('popup')
  await analysis.click()
  const guide = await guideOpened
  await expect(guide).toHaveURL(/\/docs\/spreadsheet-analysis$/)
  await expect(guide.locator('.doc h1')).toHaveText('Daten mit deinem Lieblingswerkzeug auswerten')
  await guide.close()

  const link = page.getByRole('link', {
    name: 'Anleitung und Download',
    exact: true,
  })
  await expect(link).toHaveAttribute('href', '/docs/desktop-gis')
  // the tab opens during the click: it is expected before it
  const popupPromise = page.waitForEvent('popup')
  await link.click()
  const popup = await popupPromise
  await expect(popup).toHaveURL(/\/docs\/desktop-gis$/)
  // the docs page has headings of its own beside the document
  await expect(
    popup.locator('.doc').getByRole('heading', { level: 1 }),
  ).toHaveText(desktopGisTitle)
  await expectCurrentRow(popup, desktopGisTitle, LIGHT)
})

test('the code signing policy is listed, opens, and is linked from the home page and the GIS page', async ({
  page,
}) => {
  // the SignPath Foundation, which signs the Windows installer for free, asks
  // for the policy on the home page, under its term
  const policy = 'Code-Signatur-Richtlinie'
  await page.goto('/')
  const link = page.getByRole('link', { name: policy, exact: true })
  await expect(link).toHaveAttribute('href', '/docs/code-signing-policy')
  const popupPromise = page.waitForEvent('popup')
  await link.click()
  const popup = await popupPromise
  await expect(popup).toHaveURL(/\/docs\/code-signing-policy$/)
  const doc = popup.locator('.doc')
  await expect(doc.getByRole('heading', { level: 1 })).toHaveText(policy)
  // the Foundation's sentence, with its two links
  await expect(
    doc.getByRole('link', { name: 'SignPath.io' }).first(),
  ).toHaveAttribute('href', 'https://signpath.io')
  await expect(
    doc.getByRole('link', { name: 'SignPath Foundation' }).first(),
  ).toHaveAttribute('href', 'https://signpath.org')

  // listed with the documents
  await page.goto('/docs')
  await rowFace(page, policy).click()
  await expect(page).toHaveURL(/\/docs\/code-signing-policy$/)
  await expectCurrentRow(page, policy, LIGHT)

  // and reached from the page that hands the installers out — which says,
  // as the Foundation asks of a download page, that the project uses it for
  // code signing
  await page.goto('/docs/desktop-gis')
  const gis = page.locator('.doc')
  await expect(
    gis.getByRole('link', { name: 'SignPath Foundation' }),
  ).toHaveAttribute('href', 'https://signpath.org')
  await expect(gis).toContainText(
    'Dieses Projekt nutzt die SignPath Foundation für die Codesignatur.',
  )
  await expect(
    gis.getByRole('link', { name: policy, exact: true }),
  ).toHaveAttribute('href', '/docs/code-signing-policy')
})

test('on a phone the way back is the arrow alone, beside the home link', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto('/')
  await docsButton(page).click()
  await expect(page).toHaveURL(/\/docs$/)

  const back = backButton(page)
  await expect(back).toBeVisible()
  // no room for the label there: the title link is hidden at that width too
  await expect(back.locator('span')).toBeHidden()
  await expect(back.locator('svg')).toBeVisible()
})

test.describe('from the app', () => {
  const EMAIL = 'test@test.ch'
  const PASSWORD = 'test-test-2026'

  const listRows = (page: Page) => page.locator('.list-container .row')

  // a fresh profile builds its local database first: the rows come long
  // after the url does
  const appReady = (page: Page) =>
    expect(listRows(page).first()).toBeVisible({ timeout: 240_000 })

  test('the docs open in a tab of their own, and "Zurück" leads back to the app as it was', async ({
    page,
  }) => {
    await login(page, EMAIL, PASSWORD)
    await appReady(page)
    const appUrl = page.url()

    // the tab opens during the click: it is expected before it
    const popupPromise = page.waitForEvent('popup')
    await docsButton(page).click()
    const popup = await popupPromise
    await expect(popup).toHaveURL(/\/docs$/)
    await expect(backButton(popup)).toBeVisible()
    // the app's tab did not move
    expect(page.url()).toBe(appUrl)

    const closed = popup.waitForEvent('close')
    // the click closes its own page, which playwright reports as an error
    await backButton(popup)
      .click()
      .catch(() => undefined)
    await closed
    expect(popup.isClosed()).toBe(true)

    // the app was not left, so nothing was built again: no spinner, the rows
    // are on screen at once
    expect(page.url()).toBe(appUrl)
    await expect(listRows(page).first()).toBeVisible()
    await expect(page.locator('.list-view .fui-Spinner')).toHaveCount(0)
  })

  test('with the app\'s tab gone, "Zurück" opens its page in the docs tab', async ({
    page,
  }) => {
    await login(page, EMAIL, PASSWORD)
    await appReady(page)

    const popupPromise = page.waitForEvent('popup')
    await docsButton(page).click()
    const popup = await popupPromise
    await expect(popup).toHaveURL(/\/docs$/)
    await page.close()

    await backButton(popup).click()
    await expect(popup).toHaveURL(/\/data\/projects/)
    // the app boots in this tab now
    await expect(listRows(popup).first()).toBeVisible({ timeout: 120_000 })
  })
})
