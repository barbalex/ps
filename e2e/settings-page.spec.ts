import { expect, test, type Locator, type Page } from '@playwright/test'
import { login } from './helpers.ts'

/**
 * The header's avatar button opens the settings page and, once there, goes
 * back. The page opens the signed-in user's dialogs, which belong to the
 * header (UserDialogs) — the passkey prompt opens one of them too.
 */

test.use({ locale: 'de-CH' })

const EMAIL = 'test@test.ch'
const PASSWORD = 'test-test-2026'

// the sign-in rows of the settings page and the dialog each of them opens
const ROWS: [row: RegExp, dialog: string][] = [
  [/Anmeldemethoden/, 'Anmeldemethoden'],
  [/Passwort/, 'Passwort'],
  [/Zwei-Faktor-Authentifizierung/, 'Zwei-Faktor-Authentifizierung'],
  [/Passkeys/, 'Passkeys'],
]

const SECTIONS = [
  'Anmeldung & Sicherheit',
  'Desktop-Companions',
  'App-Einstellungen',
  'Deine Daten',
  'Abmelden',
]

const settingsTitle = (page: Page) =>
  page.getByRole('heading', { name: 'Einstellungen', exact: true })

// the avatar button is named after what it does: open the settings, or go back
const avatarButton = (page: Page, name: 'Einstellungen' | 'Zurück') =>
  page.getByRole('button', { name, exact: true })

const openSettings = async (page: Page) => {
  await avatarButton(page, 'Einstellungen').click()
  await expect(page).toHaveURL(/\/data\/settings/)
}

/**
 * Clicks what sits at the end of the page: on a phone the sync toast stays a
 * minute in the bottom corner, right over it. It gets closed, as a user would.
 */
const clickAtPageEnd = async (page: Page, target: Locator) => {
  const close = page.getByRole('button', { name: 'Close', exact: true })
  for (let attempt = 0; attempt < 3; attempt += 1) {
    for (let left = await close.count(); left > 0; left -= 1) {
      await close.first().click()
      await expect(close).toHaveCount(left - 1)
    }
    try {
      await target.click({ timeout: 5000 })
      return
    } catch {
      // a toast came up in between: close it and try again
    }
  }
  await target.click()
}

test('the avatar button opens the settings page and goes back from it', async ({
  page,
}) => {
  await login(page, EMAIL, PASSWORD)
  await openSettings(page)

  await expect(settingsTitle(page)).toBeVisible()
  for (const section of SECTIONS) {
    await expect(page.getByRole('heading', { name: section })).toBeVisible()
  }
  // a button, no longer a menu
  await expect(page.getByRole('menuitem')).toHaveCount(0)

  await avatarButton(page, 'Zurück').click()
  await expect(page).toHaveURL(/\/data\/projects/)
})

test('opened directly, the avatar button leaves the settings for the start page', async ({
  page,
}) => {
  await login(page, EMAIL, PASSWORD)
  // a second tab has no page before the settings
  const tab = await page.context().newPage()
  await tab.goto('/data/settings')
  await expect(settingsTitle(tab)).toBeVisible()

  await avatarButton(tab, 'Zurück').click()
  await expect(tab).toHaveURL(/\/data\/projects/)
})

test('the settings page comes to the front when the map fills the screen', async ({
  page,
}) => {
  await login(page, EMAIL, PASSWORD)

  // show the map and maximize it: it now covers the data pane, whose toggle
  // is switched off
  const mapTab = page.getByRole('button', { name: 'Karte', exact: true })
  await mapTab.click()
  await mapTab.locator('svg').first().click()
  const dataTab = page.getByRole('button', { name: 'Daten', exact: true })
  await expect(dataTab).toBeDisabled()

  await openSettings(page)
  await expect(dataTab).toBeEnabled()
  await expect(settingsTitle(page)).toBeVisible()
})

test('on a phone the settings page takes over the single pane', async ({
  page,
}) => {
  await login(page, EMAIL, PASSWORD)
  await page.setViewportSize({ width: 380, height: 800 })
  // the map is the only pane on screen
  await page.goto('/data/projects?panes=map')
  await expect(settingsTitle(page)).toHaveCount(0)

  const settingsButton = avatarButton(page, 'Einstellungen')
  // narrow enough for the header to fold the button into the hamburger
  await expect(settingsButton).toBeHidden()
  await page.locator('button[class*="topHeaderHamburgerButton"]').click()
  await settingsButton.click()

  await expect(page).toHaveURL(/\/data\/settings.*panes=data/)
  await expect(settingsTitle(page)).toBeVisible()
})

test('the settings page opens the sign-in dialogs', async ({ page }) => {
  await login(page, EMAIL, PASSWORD)
  await openSettings(page)

  // opened only, never confirmed
  for (const [row, dialog] of ROWS) {
    // a list item has no accessible name, so the row is told by its text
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

test('the settings page asks before signing out', async ({ page }) => {
  await login(page, EMAIL, PASSWORD)
  await page.setViewportSize({ width: 380, height: 800 })

  const settingsButton = avatarButton(page, 'Einstellungen')
  // narrow enough for the header to fold the button into the hamburger
  await expect(settingsButton).toBeHidden()
  await page.locator('button[class*="topHeaderHamburgerButton"]').click()
  await settingsButton.click()
  await expect(settingsTitle(page)).toBeVisible()

  // opened only, never confirmed
  await clickAtPageEnd(
    page,
    page.getByRole('button', { name: 'Abmelden', exact: true }),
  )
  const open = page.getByRole('dialog')
  await expect(open).toContainText('Abmeldung bestätigen')
  await page.keyboard.press('Escape')
  await expect(open).toHaveCount(0)
})

test('deleting the account needs the e-mail address typed', async ({
  page,
}) => {
  await login(page, EMAIL, PASSWORD)
  await openSettings(page)
  await page.getByRole('button', { name: 'Konto löschen', exact: true }).click()

  const dialog = page.getByRole('dialog')
  const confirm = dialog.getByRole('button', {
    name: 'Konto dauerhaft löschen',
  })
  const address = dialog.getByRole('textbox')

  await expect(confirm).toBeDisabled()
  await address.fill('someone-else@test.ch')
  await expect(confirm).toBeDisabled()
  // the same address counts, whatever its case and surrounding space
  await address.fill(`  ${EMAIL.toUpperCase()}  `)
  await expect(confirm).toBeEnabled()

  // never confirmed: the account lives on
  await dialog.getByRole('button', { name: 'Abbrechen' }).click()
  await expect(dialog).toHaveCount(0)

  // a reopened dialog starts without the address
  await page.getByRole('button', { name: 'Konto löschen', exact: true }).click()
  await expect(address).toHaveValue('')
  await expect(confirm).toBeDisabled()
})
