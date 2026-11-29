import { expect, test } from '@playwright/test'
import { login } from './helpers.ts'

/**
 * In a narrow header the user menu sits in the hamburger menu, whose popover
 * unmounts its content when it closes — on the very click that opens a dialog.
 * The dialogs therefore belong to the header (UserDialogs), not to the menu.
 */

test.use({ locale: 'de-CH' })

const ENTRIES: [entry: RegExp, dialog: string][] = [
  [/Passkeys verwalten/, 'Passkeys'],
  [/Passwort (ändern|setzen)/, 'Passwort'],
  [/2FA (de)?aktivieren/, 'Zwei-Faktor-Authentifizierung'],
  // opened only, never confirmed
  [/Abmelden/, 'Abmeldung bestätigen'],
]

test('the user menu opens its dialogs from inside the hamburger menu', async ({
  page,
}) => {
  await login(page, 'test@test.ch', 'test-test-2026')
  await page.setViewportSize({ width: 380, height: 800 })

  const userMenuButton = page.getByRole('button', {
    name: 'Benutzermenü öffnen',
  })
  // narrow enough for the header to fold the user menu into the hamburger
  await expect(userMenuButton).toBeHidden()

  for (const [entry, dialog] of ENTRIES) {
    await page.locator('button[class*="topHeaderHamburgerButton"]').click()
    await userMenuButton.click()
    await page.getByRole('menuitem', { name: entry }).click()

    const open = page.getByRole('dialog')
    await expect(open).toContainText(dialog)
    // the way back a user takes who changed their mind
    await page.keyboard.press('Escape')
    await expect(open).toHaveCount(0)
  }
})
