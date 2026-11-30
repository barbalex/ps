import { expect, test, type Page } from '@playwright/test'
import { login } from './helpers.ts'

/**
 * The user menu leads to the settings page, which opens the sign-in dialogs.
 * In a narrow header the menu sits in the hamburger menu, whose popover
 * unmounts its content when it closes — on the very click that navigates or
 * opens a dialog. The dialogs therefore belong to the header (UserDialogs),
 * not to the menu.
 */

test.use({ locale: 'de-CH' })

// the sign-in rows of the settings page and the dialog each of them opens
const ROWS: [row: RegExp, dialog: string][] = [
  [/Anmeldemethoden/, 'Anmeldemethoden'],
  [/Passwort/, 'Passwort'],
  [/Zwei-Faktor-Authentifizierung/, 'Zwei-Faktor-Authentifizierung'],
  [/Passkeys/, 'Passkeys'],
]

const settingsTitle = (page: Page) =>
  page.getByRole('heading', { name: 'Einstellungen', exact: true })

const openSettingsFromMenu = async (page: Page) => {
  await page.getByRole('button', { name: 'Benutzermenü öffnen' }).click()
  await page.getByRole('menuitem', { name: 'Einstellungen' }).click()
  await expect(page).toHaveURL(/\/data\/settings/)
}

test('the user menu leads to the settings page', async ({ page }) => {
  await login(page, 'test@test.ch', 'test-test-2026')
  await openSettingsFromMenu(page)

  await expect(settingsTitle(page)).toBeVisible()
  for (const section of [
    'Anmeldung & Sicherheit',
    'App-Einstellungen',
    'Deine Daten',
  ]) {
    await expect(page.getByRole('heading', { name: section })).toBeVisible()
  }

  // the sign-in entries live on the page, the menu only leads to it
  await page.getByRole('button', { name: 'Benutzermenü öffnen' }).click()
  await expect(page.getByRole('menuitem')).toHaveText([
    'Einstellungen',
    'Abmelden',
  ])
})

test('the settings page comes to the front when the map fills the screen', async ({
  page,
}) => {
  await login(page, 'test@test.ch', 'test-test-2026')

  // show the map and maximize it: it now covers the data pane, whose toggle
  // is switched off
  const mapTab = page.getByRole('button', { name: 'Karte', exact: true })
  await mapTab.click()
  await mapTab.locator('svg').first().click()
  const dataTab = page.getByRole('button', { name: 'Daten', exact: true })
  await expect(dataTab).toBeDisabled()

  await openSettingsFromMenu(page)
  await expect(dataTab).toBeEnabled()
  await expect(settingsTitle(page)).toBeVisible()
})

test('on a phone the settings page takes over the single pane', async ({
  page,
}) => {
  await login(page, 'test@test.ch', 'test-test-2026')
  await page.setViewportSize({ width: 380, height: 800 })
  // the map is the only pane on screen
  await page.goto('/data/projects?panes=map')
  await expect(settingsTitle(page)).toHaveCount(0)

  const userMenuButton = page.getByRole('button', {
    name: 'Benutzermenü öffnen',
  })
  // narrow enough for the header to fold the user menu into the hamburger
  await expect(userMenuButton).toBeHidden()
  await page.locator('button[class*="topHeaderHamburgerButton"]').click()
  await userMenuButton.click()
  await page.getByRole('menuitem', { name: 'Einstellungen' }).click()

  await expect(page).toHaveURL(/\/data\/settings.*panes=data/)
  await expect(settingsTitle(page)).toBeVisible()
})

test('the settings page opens the sign-in dialogs', async ({ page }) => {
  await login(page, 'test@test.ch', 'test-test-2026')
  await openSettingsFromMenu(page)

  // opened only, never confirmed. A list item has no accessible name, so
  // the row is told by its text
  for (const [row, dialog] of ROWS) {
    await page
      .getByRole('listitem')
      .filter({ hasText: row })
      .getByRole('button')
      .click()

    const open = page.getByRole('dialog')
    await expect(open).toContainText(dialog)
    // the way back a user takes who changed their mind
    await page.keyboard.press('Escape')
    await expect(open).toHaveCount(0)
  }
})

test('the user menu asks before signing out', async ({ page }) => {
  await login(page, 'test@test.ch', 'test-test-2026')
  await page.setViewportSize({ width: 380, height: 800 })

  const userMenuButton = page.getByRole('button', {
    name: 'Benutzermenü öffnen',
  })
  // narrow enough for the header to fold the user menu into the hamburger
  await expect(userMenuButton).toBeHidden()

  await page.locator('button[class*="topHeaderHamburgerButton"]').click()
  await userMenuButton.click()
  // opened only, never confirmed
  await page.getByRole('menuitem', { name: /Abmelden/ }).click()

  const open = page.getByRole('dialog')
  await expect(open).toContainText('Abmeldung bestätigen')
  await page.keyboard.press('Escape')
  await expect(open).toHaveCount(0)
})
