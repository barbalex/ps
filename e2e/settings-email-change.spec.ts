import { expect, test, type Page } from '@playwright/test'
import { ensureUser, login, psql } from './helpers.ts'

/**
 * Changing the login e-mail on the settings page: the dialog's two steps on
 * the real auth server — a code to the current address, then one to the new
 * one — and nothing written before the second. The codes go out by mail; the
 * plugin stores them in plain text as well, so the test reads them from
 * auth_verifications. The account is the test's own; every run starts with
 * it on E2E_EMAIL and leaves it there.
 */

const E2E_EMAIL = 'zcode-emailchange@test.ch'
const NEW_EMAIL = 'zcode-emailchange-new@test.ch'
const E2E_PASSWORD = 'e2e-test-password-123'

test.use({ locale: 'de-CH' })

let userId = ''

const accountInDb = () =>
  psql(
    `SELECT email || '|' || email_verified::text FROM users WHERE user_id = '${userId}'`,
  )

// the auth server writes the row itself: a connection without a session may
// do the same, as the seeds do
const setEmailInDb = (email: string) =>
  psql(`UPDATE users SET email = '${email}' WHERE user_id = '${userId}'`)

/**
 * the code the auth server stored for an identifier, once it is there: it is
 * sent by mail after the row is written, and the test gets ahead of neither
 */
const codeFor = async (identifier: string) => {
  const read = () =>
    psql(
      `SELECT split_part(value, ':', 1) FROM auth_verifications WHERE identifier = '${identifier}'`,
    )
  let code = ''
  await expect
    .poll(
      async () => {
        code = read()
        return code
      },
      { timeout: 30_000 },
    )
    .toMatch(/^\d{6}$/)
  return code
}

const dialog = (page: Page) => page.getByRole('dialog')
const emailRow = (page: Page) =>
  page.getByRole('listitem').filter({ hasText: 'E-Mail-Adresse' })

test.beforeAll(async () => {
  userId = await ensureUser({
    email: E2E_EMAIL,
    password: E2E_PASSWORD,
    name: 'E2E E-mail Change',
  })
  // a run that was cut short may have left the account on the other address
  setEmailInDb(E2E_EMAIL)
  psql(
    `DELETE FROM auth_verifications WHERE identifier LIKE '%${E2E_EMAIL}' OR identifier LIKE '%${NEW_EMAIL}'`,
  )
})

test.afterAll(() => {
  setEmailInDb(E2E_EMAIL)
})

test('the dialog changes the address with a code to each address', async ({
  page,
}) => {
  await login(page, E2E_EMAIL, E2E_PASSWORD)
  await page.goto('/data/settings')

  // the e-mail is one of the sign-in rows, with the current address
  await expect(emailRow(page)).toContainText(E2E_EMAIL)
  await emailRow(page)
    .getByRole('button', { name: 'ändern', exact: true })
    .click()

  // nothing is sent for an address that is none, or the current one
  const newAddress = dialog(page).getByLabel('Neue E-Mail-Adresse', {
    exact: true,
  })
  const send = dialog(page).getByRole('button', {
    name: 'Code senden',
    exact: true,
  })
  const alert = dialog(page).getByRole('alert')
  await newAddress.fill('keine-adresse')
  await send.click()
  await expect(alert).toHaveText('Das ist keine E-Mail-Adresse.')
  await newAddress.fill(E2E_EMAIL)
  await send.click()
  await expect(alert).toHaveText('Das ist bereits deine E-Mail-Adresse.')
  expect(
    psql(
      `SELECT count(*) FROM auth_verifications WHERE identifier LIKE '%${NEW_EMAIL}'`,
    ),
  ).toBe('0')

  // step 1: the current address gets its code
  await newAddress.fill(NEW_EMAIL)
  await send.click()
  await expect(dialog(page)).toContainText(
    `Wir haben einen Code an ${E2E_EMAIL} geschickt`,
  )
  const currentCode = await codeFor(`email-verification-otp-${E2E_EMAIL}`)

  // step 2: that code lets the new address get its own; nothing changed yet
  const code = dialog(page).getByLabel('Code', { exact: true })
  await code.fill(currentCode)
  await dialog(page)
    .getByRole('button', { name: 'Weiter', exact: true })
    .click()
  await expect(dialog(page)).toContainText(
    `Wir haben einen Code an ${NEW_EMAIL} geschickt`,
  )
  expect(accountInDb()).toBe(`${E2E_EMAIL}|true`)
  const newCode = await codeFor(`change-email-otp-${userId}:${NEW_EMAIL}`)

  // step 3: the new address's code writes it
  await code.fill(newCode)
  await dialog(page)
    .getByRole('button', { name: 'E-Mail-Adresse ändern', exact: true })
    .click()
  await expect(dialog(page)).toContainText(
    `Deine E-Mail-Adresse ist jetzt ${NEW_EMAIL}`,
  )
  expect(accountInDb()).toBe(`${NEW_EMAIL}|true`)

  // the dialog closes on its own; the page knows the address at once
  await expect(dialog(page)).toHaveCount(0, { timeout: 10_000 })
  await expect(emailRow(page)).toContainText(NEW_EMAIL)
  // and so does the session this browser is signed in with
  const session = await page.evaluate(async () => {
    const response = await fetch('http://localhost:3003/api/me', {
      credentials: 'include',
    })
    return response.ok ?
        ((await response.json()) as { user?: { email?: string } } | null)
      : null
  })
  expect(session?.user?.email).toBe(NEW_EMAIL)
})

test('the new address signs in, the old one does not any more', async ({
  page,
}) => {
  // the account as the dialog leaves it
  setEmailInDb(NEW_EMAIL)
  try {
    await login(page, NEW_EMAIL, E2E_PASSWORD)
    await expect(page).toHaveURL(/\/data\/projects/)

    await page.context().clearCookies()
    await page.goto('/auth')
    await page.fill('#email', E2E_EMAIL)
    await page.fill('#password', E2E_PASSWORD)
    await page.click('button[type="submit"]')
    // refused: the sign-in page stays
    await expect(page).toHaveURL(/\/auth/, { timeout: 30_000 })
  } finally {
    setEmailInDb(E2E_EMAIL)
  }
})
