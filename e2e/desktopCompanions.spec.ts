import { createHash, randomBytes } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { ensureUser, login, psql } from './helpers.ts'

/**
 * The desktop companions of an account on the settings page: the ones signed
 * in are listed, and signing one out ends it on the auth server. The
 * companions are signed in through the real flow before the browser runs —
 * the consent included, played by requests. The account is the test's own;
 * every run starts with it signed in nowhere.
 */

const E2E_EMAIL = 'zcode-companions@test.ch'
const E2E_PASSWORD = 'e2e-test-password-123'
const AUTH = 'http://localhost:3003'
const APP = 'http://localhost:5176'
const REDIRECT_URI = 'http://127.0.0.1:43123/callback'

test.use({ locale: 'de-CH' })

/** a companion signing in as the test's account: its credential is what it is left with */
const signInCompanion = async (name: string): Promise<string> => {
  // the session lives in the cookie the response sets, not in its body
  const signedIn = await fetch(`${AUTH}/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: APP },
    body: JSON.stringify({ email: E2E_EMAIL, password: E2E_PASSWORD }),
  })
  if (!signedIn.ok) throw new Error(`sign-in failed: ${signedIn.status}`)
  const cookie = signedIn.headers
    .getSetCookie()
    .map((set) => set.split(';')[0])
    .join('; ')

  const verifier = randomBytes(32).toString('base64url')
  const state = randomBytes(24).toString('base64url')
  const asked = new URLSearchParams({
    client_id: 'ps-companion',
    redirect_uri: REDIRECT_URI,
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    device_name: name,
  })
  const consentPage = await fetch(`${AUTH}/auth/desktop/authorize?${asked}`, {
    headers: { cookie },
  })
  const form = new URLSearchParams(
    [
      ...(await consentPage.text()).matchAll(
        /name="(device_id|code|state)" value="([^"]*)"/g,
      ),
    ].map(([, key, value]) => [key, value]),
  )
  // the user allows it, from the page they were sent
  const allowed = await fetch(`${AUTH}/auth/desktop/authorize`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      cookie,
      'content-type': 'application/x-www-form-urlencoded',
      origin: AUTH,
    },
    body: new URLSearchParams([...form, ['choice', 'allow']]).toString(),
  })
  const code = new URL(allowed.headers.get('location') ?? '').searchParams.get(
    'code',
  )
  const exchanged = await fetch(`${AUTH}/auth/desktop/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_id: 'ps-companion',
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: REDIRECT_URI,
    }),
  })
  const { refresh_token: credential } = (await exchanged.json()) as {
    refresh_token: string
  }
  if (!credential) throw new Error(`the exchange failed: ${exchanged.status}`)
  return credential
}

/** whether the auth server still renews a companion's credential */
const isSignedIn = async (credential: string): Promise<boolean> =>
  (
    await fetch(`${AUTH}/auth/desktop/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_id: 'ps-companion',
        grant_type: 'refresh_token',
        refresh_token: credential,
      }),
    })
  ).status === 200

/** every run starts with the account signed in on no computer */
const startSignedOutEverywhere = async () => {
  await ensureUser({
    email: E2E_EMAIL,
    password: E2E_PASSWORD,
    name: 'E2E Companions',
  })
  psql(
    `UPDATE auth_desktop_devices SET revoked_at = now()
     WHERE revoked_at IS NULL
       AND user_id = (SELECT user_id FROM users WHERE email = '${E2E_EMAIL}')`,
  )
}

const openSettings = async (page: Page) => {
  await page.getByRole('button', { name: 'Einstellungen', exact: true }).click()
  await expect(page).toHaveURL(/\/data\/settings/)
}

test('the settings list the signed-in companions; signing one out ends it', async ({
  page,
}) => {
  await startSignedOutEverywhere()
  const office = await signInCompanion('Büro-PC')
  const laptop = await signInCompanion('Laptop')

  await login(page, E2E_EMAIL, E2E_PASSWORD)
  await openSettings(page)

  await expect(
    page.getByRole('heading', { name: 'Desktop-Companions' }),
  ).toBeVisible()
  const list = page.locator('#desktopCompanions')
  await expect(list.getByRole('listitem')).toHaveCount(2)
  await expect(list).toContainText('Büro-PC')
  await expect(list).toContainText('Laptop')

  // cancelled first: nothing happens
  const row = list.getByRole('listitem').filter({ hasText: 'Laptop' })
  await row.getByRole('button', { name: 'Abmelden' }).click()
  const dialog = page.getByRole('dialog', { name: 'Companion abmelden' })
  await expect(dialog).toContainText('«Laptop» wird abgemeldet.')
  await dialog.getByRole('button', { name: 'Abbrechen' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await isSignedIn(laptop)).toBe(true)

  // then confirmed
  await row.getByRole('button', { name: 'Abmelden' }).click()
  await page.locator('#desktopCompanionSignOutConfirmBtn').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await expect(list).toContainText('Büro-PC')
  await expect(list).not.toContainText('Laptop')

  // ended on the auth server — and only that one
  expect(await isSignedIn(laptop)).toBe(false)
  expect(await isSignedIn(office)).toBe(true)
})

test('signed in on no computer, the settings say so', async ({ page }) => {
  await startSignedOutEverywhere()
  await login(page, E2E_EMAIL, E2E_PASSWORD)
  await openSettings(page)

  await expect(
    page.getByText('Noch kein Companion angemeldet.', { exact: true }),
  ).toBeVisible()
  await expect(page.locator('#desktopCompanions')).toHaveCount(0)
})
