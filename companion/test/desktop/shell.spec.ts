import {
  _electron as electron,
  expect,
  test,
  type Page,
} from '@playwright/test'
import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Client } from 'pg'

import { acquireLock, lockHolder } from '../../src/agent/lock.ts'
import type { DataReport } from '../../src/agent/protocol.ts'
import type { CompanionView } from '../../src/main/bridge.ts'
import type { CompanionApi } from '../../src/main/preload.ts'
import { GIS_KEYS, GIS_SHAPES, sizeOf } from '../../src/renderer/format.ts'
import { texts } from '../../src/renderer/texts.ts'
import { STACK, packaged } from './stack.ts'

/**
 * The shell as built — the sign-in, the tray, the window and the agent in a
 * process of its own — started as a user starts it, against the development
 * stack (CLAUDE.md). It takes the window's place on the desktop while it
 * runs.
 *
 *   npm run build && npm run test:desktop    the development stack must run,
 *                                            the sync proxy included: the
 *                                            check does not start without it
 *   PS_DESKTOP_NO_SANDBOX=1                  where Chromium's sandbox cannot
 *                                            start (README, The shell)
 *   PS_DESKTOP_EXECUTABLE=<path>             a packaged companion instead of
 *                                            the checkout's Electron: what an
 *                                            installer unpacks (README, The
 *                                            shell)
 *
 * The sign-in is the browser's (local-postgis-sync-proposal.md, §8): the
 * tests take the browser's part. The address the shell opens is caught — its
 * `shell.openExternal` is replaced for the run — and played with requests
 * against the auth server: signed in as the preview user, the consent page
 * allowed, the companion's loopback address called back.
 *
 * Kept for the computer: Playwright starts Electron with
 * `--password-store=basic`, so that no test touches the desktop's key store.
 * The shells here ask for Electron's own choice instead (PS_PASSWORD_STORE,
 * src/main/index.ts): the sign-in is kept as a user's shell keeps it, with
 * the desktop's store. Where the desktop has none, the test that needs it is
 * skipped, and the session's sign-in only is a test of its own.
 *
 * Nothing of the desktop's own is touched either: where a Linux desktop
 * reads its autostart entries is a directory of each run (XDG_CONFIG_HOME,
 * src/main/startUp.ts), and the two dialogs of a file — where the waiting
 * edits are kept, which are brought back — are answered from here.
 *
 * Each test starts the shell over a data directory and a profile of its own
 * (PS_DATA_DIR): a companion that is already running is neither met nor
 * touched, and nothing of the desktop's own sign-in is read. And each speaks
 * English (PS_LANGUAGE, src/main/index.ts) — the words the tests read —,
 * whatever language the desktop speaks; the last two speak German and
 * French on purpose.
 */

const companionDir = process.cwd()
/**
 * The version the window says: the package's, which the main process reads
 * (`app.getVersion()`). A literal here went stale with the first release,
 * and this check runs in no workflow.
 */
const versionOfThePackage = async () =>
  (
    JSON.parse(await readFile(join(companionDir, 'package.json'), 'utf8')) as {
      version: string
    }
  ).version
const AUTH = STACK.auth
const APP = 'http://localhost:5176'
/** the development stack's preview user (CLAUDE.md, Dev login) */
const EMAIL = 'test@test.ch'
const PASSWORD = 'test-test-2026'

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

type Shell = Awaited<ReturnType<typeof startShell>>

/**
 * The shell over directories of its own, as `npm run shell` starts it — with
 * the desktop's own store for the sign-in (the head of this file).
 *
 * Where PS_DESKTOP_EXECUTABLE names a packaged companion, that one is started
 * — the same checks, against the same stack: a packaged companion speaks to
 * the app itself by default (src/main/installation.ts), so the development
 * stack's four addresses are handed to it here.
 *
 * Every directory this check makes holds a space in its name, as a Mac's does
 * ("Application Support"): the agent's database once failed on one.
 */
const startShell = async (
  scratch: string,
  env: Record<string, string | undefined> = {},
  args: readonly string[] = [],
) => {
  const dataDir = join(scratch, 'data')
  const app = await electron.launch({
    ...(packaged === null ? {} : { executablePath: packaged }),
    args: [
      `--user-data-dir=${join(scratch, 'profile')}`,
      // a development checkout's Electron: its sandbox helper is not setuid
      // — and an installer's, where a package manager did not install it
      ...(process.env.PS_DESKTOP_NO_SANDBOX === '1' ? ['--no-sandbox'] : []),
      // the checkout's Electron is told what to start; a packaged one knows
      ...(packaged === null ? [companionDir] : []),
      ...args,
    ],
    env: Object.entries({
      ...process.env,
      PS_LANGUAGE: 'en',
      PS_PASSWORD_STORE: 'auto',
      // where a Linux desktop reads its autostart entries (startUp.ts): a
      // directory of this run's own, so that none touches the desktop's
      XDG_CONFIG_HOME: join(scratch, 'config'),
      ...(packaged === null ?
        {}
      : {
          PS_AUTH_URL: AUTH,
          PS_ELECTRIC_URL: STACK.shape,
          PS_POSTGREST_URL: STACK.postgrest,
          PS_APP_ORIGIN: APP,
        }),
      ...env,
      PS_DATA_DIR: dataDir,
    }).reduce<Record<string, string>>((kept, [name, value]) => {
      if (value !== undefined) kept[name] = value
      return kept
    }, {}),
  })
  return { app, dataDir, userData: join(scratch, 'profile') }
}

/** what the main process tells the window right now */
const viewOf = (page: Page): Promise<CompanionView> =>
  page.evaluate(() =>
    (globalThis as unknown as { companion: CompanionApi }).companion.view(),
  )

/** what the main process says the local data holds right now */
const overviewOf = (page: Page): Promise<DataReport> =>
  page.evaluate(() =>
    (globalThis as unknown as { companion: CompanionApi }).companion.overview(),
  )

/**
 * A row of the account's, from the first layer that has one — found by its
 * key: the layers are one per project, subproject and place level, and named
 * as the app names them, but a layer's key is always its first column.
 */
const aRowOf = async <T extends Record<string, unknown>>(
  gis: Client,
  key: string,
  columns: string,
): Promise<(T & { view: string }) | undefined> => {
  const { rows: layers } = await gis.query<{ view: string }>(
    `SELECT c.relname AS view FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'gis' AND c.relkind = 'v'
       AND (SELECT a.attname FROM pg_attribute a
            WHERE a.attrelid = c.oid AND a.attnum = 1 AND NOT a.attisdropped) = $1
     ORDER BY 1`,
    [key],
  )
  for (const { view } of layers) {
    // made by ps_gis.identifier: a plain name, safe to quote as it is
    expect(view).toMatch(/^[a-z0-9_]+$/)
    const { rows } = await gis.query<T>(
      `SELECT ${columns} FROM gis."${view}" ORDER BY 1 LIMIT 1`,
    )
    if (rows.length > 0) return { ...rows[0]!, view }
  }
  return undefined
}

/** the window of the shell, once it is there */
const itsWindow = async (shell: Shell) => {
  const page = await shell.app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  return page
}

const quitShell = async (shell: Shell) => {
  const closed = shell.app.waitForEvent('close')
  await shell.app.evaluate(({ app }) => app.quit())
  await closed
}

const isVisible = (shell: Shell) =>
  shell.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.isVisible(),
  )

/**
 * What Electron keeps a secret with on this desktop. `basic_text` is Linux
 * without a secret service: a key that is the same on every computer, so
 * nothing is kept (vault.ts).
 */
const storeOf = (shell: Shell) =>
  shell.app.evaluate(({ safeStorage }) =>
    safeStorage.getSelectedStorageBackend(),
  )

/** whether a file is there */
const isThere = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

/** the entry a Linux desktop starts at login, as this run's shell writes it (startUp.ts) */
const autostartEntry = (scratch: string) =>
  join(scratch, 'config', 'autostart', 'ps-gis-companion.desktop')

/**
 * The desktop is not asked where a file goes, nor which one is read: its two
 * dialogs are answered here, with paths of the run's own — as its browser is
 * caught below. Where none is given for a dialog, it is answered with
 * nothing, as a person cancelling it.
 */
const answerTheDialogs = (
  shell: Shell,
  where: { saved?: string; opened?: string },
) =>
  shell.app.evaluate(
    ({ dialog }, answer: { saved?: string; opened?: string }) => {
      dialog.showSaveDialog = async () =>
        answer.saved === undefined ?
          { canceled: true, filePath: '' }
        : { canceled: false, filePath: answer.saved }
      dialog.showOpenDialog = async () =>
        answer.opened === undefined ?
          { canceled: true, filePaths: [] }
        : { canceled: false, filePaths: [answer.opened] }
    },
    where,
  )

/**
 * The browser is not opened: the address the shell would open is noted, in
 * the main process, where the shell decides it.
 */
const catchTheBrowser = (shell: Shell) =>
  shell.app.evaluate(({ shell }) => {
    const mine = globalThis as unknown as { opened?: string }
    mine.opened = undefined
    shell.openExternal = async (url: string) => {
      mine.opened = url
    }
  })

/** the address the shell opened the browser on */
const openedAddress = (shell: Shell) =>
  expect
    .poll(() =>
      shell.app.evaluate(
        () => (globalThis as unknown as { opened?: string }).opened ?? null,
      ),
    )
    .toBeTruthy()
    .then(async () =>
      shell.app.evaluate(
        () => (globalThis as unknown as { opened?: string }).opened ?? '',
      ),
    )

/**
 * The browser's part, with requests: signed in as the preview user, the
 * consent page allowed from itself, the companion called back on its own
 * address. What the browser saw on the way is returned. `reads` is the
 * language the browser says it reads (Accept-Language), where the test
 * plays a browser of another language.
 */
const browserAllows = async (address: string, reads?: string) => {
  const signedIn = await fetch(`${AUTH}/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: APP },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  })
  if (!signedIn.ok) throw new Error(`sign-in failed: ${signedIn.status}`)
  // the session lives in the cookie the response sets
  const cookie = signedIn.headers
    .getSetCookie()
    .map((set) => set.split(';')[0])
    .join('; ')

  const consent = await fetch(address, { headers: { cookie } })
  const page = await consent.text()
  const form = new URLSearchParams(
    [...page.matchAll(/name="(device_id|code|state)" value="([^"]*)"/g)].map(
      ([, key, value]) => [key, value],
    ),
  )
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
  const back = allowed.headers.get('location') ?? ''
  // the browser follows it to the companion, on this computer
  const landed = await fetch(back, {
    headers: reads === undefined ? {} : { 'accept-language': reads },
  })
  return {
    cookie,
    page,
    back,
    landed: await landed.text(),
    // the companion this sign-in made on the server — its own, to end later
    deviceId: form.get('device_id'),
  }
}

/** the companions the auth server knows of the preview user */
const devicesOf = async (cookie: string) =>
  (
    (await (
      await fetch(`${AUTH}/auth/desktop/devices`, {
        headers: { cookie, origin: APP },
      })
    ).json()) as { devices: { id: string; name: string }[] }
  ).devices

/**
 * Ends on the server the companion a test made — a test that does not sign
 * out leaves nothing of its run in the account.
 */
const revokeDevice = async (
  seen: { cookie: string; deviceId: string | null } | null,
) => {
  if (seen === null || seen.deviceId === null) return
  await fetch(`${AUTH}/auth/desktop/devices/${seen.deviceId}/revoke`, {
    method: 'POST',
    headers: {
      cookie: seen.cookie,
      origin: APP,
      'content-type': 'application/json',
    },
    body: '{}',
  })
}

/** what the companion is, as the window says it: a paragraph per part, the bold word plain */
const about = () => texts.whatItIs.map((part) => part.replaceAll('**', ''))

/** signs in from the window, and waits for the agent to come up */
const signInFromTheWindow = async (shell: Shell, page: Page) => {
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  const address = await openedAddress(shell)
  const seen = await browserAllows(address)
  await expect(page.locator('.signed-in')).toContainText(
    `Signed in as ${EMAIL}`,
    { timeout: 30_000 },
  )
  await expect(page.locator('.state')).toHaveText('Up to date', {
    timeout: 180_000,
  })
  return { address, ...seen }
}

test.describe('the shell as built', () => {
  test('is signed out at first; signing in brings the agent up, and signing out ends it', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ps companion-signin-'))
    const shell = await startShell(scratch)
    const { app, dataDir, userData } = shell
    try {
      const page = await itsWindow(shell)
      const state = page.locator('.state')

      // the window is what it should be: no Node in it, the bridge and
      // nothing else, and nothing for it to fetch
      expect(
        await page.evaluate(() => {
          const mine = globalThis as unknown as {
            require?: unknown
            process?: unknown
            companion?: Record<string, unknown>
          }
          return {
            require: typeof mine.require,
            process: typeof mine.process,
            bridge: typeof mine.companion,
            calls: Object.keys(mine.companion ?? {}).sort(),
          }
        }),
      ).toEqual({
        require: 'undefined',
        process: 'undefined',
        bridge: 'object',
        // the nineteen calls of the allowlist (bridge.ts): thirteen of
        // phases A and B, and phase C's — the report for support, the file
        // of kept edits both ways, the start with the computer, and the
        // working set both ways
        calls: [
          'bringEdits',
          'chooseSubprojects',
          'diagnostics',
          'discardEdit',
          'keepEdits',
          'logs',
          'onView',
          'openDataDirectory',
          'overview',
          'pause',
          'quit',
          'removeData',
          'restart',
          'resume',
          'signIn',
          'signOut',
          'startWithComputer',
          'stop',
          'subprojects',
          'view',
        ],
      })
      // nothing for it to fetch: the policy as built
      const policy = await page
        .locator('meta[http-equiv="Content-Security-Policy"]')
        .getAttribute('content')
      expect(policy).toContain("connect-src 'none'")
      expect(policy).not.toContain('unsafe')

      // nobody is signed in on this computer: said so, and no agent is started
      await expect(state).toHaveText('Signed out')
      await expect(page.locator('.why')).toHaveText(
        'Nobody is signed in on this computer.',
      )
      await expect(
        page.getByText(
          'Signing in opens the browser. Allow it there, and the companion makes the copy.',
        ),
      ).toBeVisible()
      // what it is: said before anything is asked
      await expect(page.locator('.about p')).toHaveText(about())
      expect(await viewOf(page)).toMatchObject({
        supervisor: { phase: 'signedOut', status: null, restarts: 0 },
        identity: { state: 'signed-out', why: 'never' },
      })
      await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(
        0,
      )

      await catchTheBrowser(shell)
      const seen = await signInFromTheWindow(shell, page)

      // the browser was sent to the auth server's consent page, which names
      // this computer, and came back to the companion on its own address
      const asked = new URL(seen.address)
      expect(`${asked.origin}${asked.pathname}`).toBe(
        `${AUTH}/auth/desktop/authorize`,
      )
      expect(asked.searchParams.get('client_id')).toBe('ps-companion')
      expect(seen.page).toContain('asks to sign in')
      expect(seen.page).toContain(EMAIL)
      expect(new URL(seen.back).pathname).toBe('/callback')
      expect(new URL(seen.back).hostname).toBe('127.0.0.1')
      expect(seen.landed).toContain('This page can be closed.')
      await page.screenshot({
        path: test.info().outputPath('window-signed-in.png'),
        // the whole window, rolled out: to look at every card at once
        fullPage: true,
      })

      // the agent runs for that account; the companion is signed in on the server
      const up = await viewOf(page)
      expect(up).toMatchObject({
        supervisor: { phase: 'running' },
        identity: { state: 'signed-in', user: { email: EMAIL } },
        app: { dataDir, version: await versionOfThePackage() },
      })
      expect(up.supervisor.status!.user!.email).toBe(EMAIL)
      const agent = up.supervisor.status!.pid
      const devices = await devicesOf(seen.cookie)
      expect(devices.map((device) => device.name)).toContain(
        (await import('node:os')).hostname().trim().slice(0, 60),
      )
      // the data is the account's
      expect(
        JSON.parse(await readFile(join(dataDir, 'owner.json'), 'utf8')),
      ).toMatchObject({ email: EMAIL })

      // a GIS connects with what the window shows: host and port
      const port = up.supervisor.status!.port
      const shown = page.locator('.card--connections')
      await expect(shown).toContainText('127.0.0.1')
      await expect(shown).toContainText(String(port))
      // and what to do with them: the way from QGIS, a card of its own right
      // under the values — open, as whoever does not know it finds it
      const how = page.locator('details.how')
      await expect(how).toContainText(texts.inQgis)
      // the rule the layers are named by, said in the card
      await expect(how).toContainText(texts.layersHow)
      await expect(how).toHaveJSProperty('open', true)
      // closed once, it stays closed — over a reload, in the window's storage
      await how.locator('summary').click()
      await expect(how).toHaveJSProperty('open', false)
      // the window hears of it in an event of its own, a moment after: what
      // it kept is waited for, or the reload outruns it
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem('how-to-connect')))
        .toBe('closed')
      await page.reload()
      await expect(page.locator('details.how')).toHaveJSProperty(
        'open',
        false,
        { timeout: 30_000 },
      )
      await page.locator('details.how summary').click()
      await expect(page.locator('details.how')).toHaveJSProperty('open', true)

      // the tester's guide: one of the window's two links out. The desktop's
      // browser is asked for exactly the address shown; the window stays
      // where it is
      await catchTheBrowser(shell)
      const guide = page.locator('details.how a', { hasText: 'English' })
      expect(await guide.getAttribute('href')).toBe(
        texts.testersGuide[0]!.address,
      )
      await guide.click()
      expect(await openedAddress(shell)).toBe(texts.testersGuide[0]!.address)
      await expect(page.locator('h1')).toHaveText(texts.title)
      await expect(state).toHaveText('Up to date')
      // said signed in too
      await expect(page.locator('.about p')).toHaveText(about())
      const { Client } = await import('pg')
      const gis = new Client({
        connectionString: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`,
      })
      await gis.connect()
      expect((await gis.query('select 1 as one')).rows).toEqual([{ one: 1 }])

      // the layers, as the agent reports them and the card lists them: one per
      // project, subproject and place level, named as the app names them — a
      // plain name that ends in its shape (a number, 2 or more, where two read
      // alike), 63 characters at most — each with the key a GIS asks for
      const { layers } = await overviewOf(page)
      expect(layers.length).toBeGreaterThan(1)
      expect(layers.map((layer) => layer.name)).toContain('projects')
      for (const { name, key } of layers) {
        expect(name.length, name).toBeLessThanOrEqual(63)
        expect(name, name).toMatch(/^[a-z0-9_]+$/)
        if (name !== 'projects') {
          expect(name, name).toMatch(
            new RegExp(`_(${GIS_SHAPES.join('|')})(_(?:[2-9]|[1-9][0-9]+))?$`),
          )
        }
        expect(Object.values(GIS_KEYS), name).toContain(key)
      }
      const listed = layers.map(
        (layer) => `${layer.name} (${texts.key(layer.key)})`,
      )
      await expect
        .poll(() => page.locator('details.how .layers li').allTextContents())
        .toEqual(listed)
      await page.screenshot({
        path: test.info().outputPath('window-layers.png'),
        fullPage: true,
      })

      // what is on this computer, as the agent lists it: the account's projects
      const held = await overviewOf(page)
      expect(held).toMatchObject({
        present: true,
        owner: { email: EMAIL },
        unsent: 0,
      })
      expect(held.projects.length).toBeGreaterThan(0)
      expect(held.bytes).toBeGreaterThan(0)
      const data = page.locator('.card--data')
      await expect(data).toContainText(sizeOf(held.bytes))
      await expect(data).toContainText(held.projects[0]!.name)
      await expect(data).toContainText(texts.removeData)

      // pausing: the agent reads no shape and sends no edit
      await page.getByRole('button', { name: 'Pause syncing' }).click()
      await expect(state).toHaveText('Paused')
      await expect
        .poll(
          async () =>
            JSON.parse(await readFile(join(dataDir, 'status.json'), 'utf8'))
              .paused,
        )
        .toBe(true)
      // the database and the socket stay: a GIS keeps its connection
      expect((await gis.query('select 1 as one')).rows).toEqual([{ one: 1 }])
      await gis.end()
      await page.getByRole('button', { name: 'Resume syncing' }).click()
      await expect(state).toHaveText('Up to date', { timeout: 60_000 })

      // closing the window is not quitting: the agent goes on serving, and
      // the window comes back, told as before
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]!.close(),
      )
      await expect.poll(() => isVisible(shell)).toBe(false)
      expect(isAlive(agent)).toBe(true)
      expect(await lockHolder(dataDir)).toBe(agent)
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]!.show(),
      )
      await expect.poll(() => isVisible(shell)).toBe(true)
      await expect(state).toHaveText('Up to date')

      // signing out ends the agent with the sign-in — here and on the server
      await page.getByRole('button', { name: 'Sign out', exact: true }).click()
      await expect(state).toHaveText('Signed out')
      await expect(page.locator('.why')).toHaveText('You signed out here.')
      await expect(page.locator('.signed-in')).toHaveCount(0)
      await expect(
        page.getByText('Signed out. The local database stays where it is.'),
      ).toBeVisible()
      await expect.poll(() => isAlive(agent), { timeout: 30_000 }).toBe(false)
      expect(await lockHolder(dataDir)).toBeNull()
      // what was kept of the sign-in is gone
      await expect
        .poll(() => isThere(join(userData, 'credential.bin')))
        .toBe(false)
      expect(await viewOf(page)).toMatchObject({
        supervisor: { phase: 'signedOut', status: null },
        identity: { state: 'signed-out', why: 'signed-out' },
      })
      // ended on the server: the companion is not among the account's any more
      expect((await devicesOf(seen.cookie)).length).toBe(devices.length - 1)
      // what is on disk stays: the data is the account's still
      expect(
        JSON.parse(await readFile(join(dataDir, 'owner.json'), 'utf8')),
      ).toMatchObject({ email: EMAIL })

      // and the window says so without an agent — one run of the agent comes
      // at it — and removes it when asked: by whose it is, what stays
      await expect(data).toContainText(held.projects[0]!.name, {
        timeout: 30_000,
      })
      await page.getByRole('button', { name: texts.removeData }).click()
      const ask = data.getByRole('alertdialog')
      await expect(ask).toContainText(texts.removeAsk(EMAIL))
      await expect(ask).not.toContainText(texts.removeAnew)
      await expect(ask).toContainText(texts.removeKeeps)
      await ask.getByRole('button', { name: texts.keepIt }).click()
      expect(await isThere(join(dataDir, 'owner.json'))).toBe(true)
      await page.getByRole('button', { name: texts.removeData }).click()
      await data
        .getByRole('button', { name: texts.removeIt, exact: true })
        .click()
      await expect(page.getByText(texts.removed, { exact: true })).toBeVisible()
      expect(await isThere(dataDir)).toBe(false)
      await expect(data).toHaveCount(0)
      // it signed nobody out, and nobody in
      expect(await viewOf(page)).toMatchObject({
        supervisor: { phase: 'signedOut', status: null },
        identity: { state: 'signed-out', why: 'signed-out' },
      })

      await quitShell(shell)
    } finally {
      await app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })

  test('lists a refused edit with the server’s words; its geometry can be kept, and it is discarded only when asked', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ps companion-edit-'))
    const shell = await startShell(scratch)
    const { app } = shell
    let seen: Awaited<ReturnType<typeof browserAllows>> | null = null
    try {
      const page = await itsWindow(shell)
      await catchTheBrowser(shell)
      seen = await signInFromTheWindow(shell, page)
      const address = `postgresql://postgres:postgres@127.0.0.1:${
        (await viewOf(page)).supervisor.status!.port
      }/postgres`
      const { Client } = await import('pg')
      const gis = new Client({ connectionString: address })
      await gis.connect()
      // an edit the server refused, as the outbox keeps one — for a place of
      // the account, found in the view a GIS loads
      const place = await aRowOf<{ place_id: string; name: string | null }>(
        gis,
        'place_id',
        'place_id::text, name',
      )
      expect(place, 'the account has a place with a geometry').toBeDefined()
      const WORDS = 'permission denied for table places — as the test wrote it'
      const edit = (
        await gis.query<{ id: string }>(
          `INSERT INTO ps_gis.geometry_edits
             (table_name, row_id, geometry, base_updated_at, state, message)
           SELECT 'places', place_id, geometry, now(), 'rejected', $1
           FROM gis."${place!.view}" WHERE place_id = $2::uuid
           RETURNING id::text AS id`,
          [WORDS, place!.place_id],
        )
      ).rows[0]!.id
      await gis.end()

      // the clipboard is the desktop's: what the window would write is caught here
      await page.evaluate(() => {
        const mine = globalThis as unknown as { copied?: string }
        mine.copied = undefined
        ;(
          navigator as unknown as {
            clipboard: { writeText(text: string): Promise<void> }
          }
        ).clipboard.writeText = async (text: string) => {
          mine.copied = text
        }
      })

      const edits = page.locator('.card--edits')
      await expect(edits).toContainText('1 refused by the server', {
        timeout: 30_000,
      })
      await expect(edits).toContainText(WORDS)
      if (place!.name !== null) await expect(edits).toContainText(place!.name)
      await page.screenshot({
        path: test.info().outputPath('window-refused-edit.png'),
        // the whole window, rolled out: to look at every card at once
        fullPage: true,
      })

      // the geometry is the user's: it can be kept, as GeoJSON
      await edits.getByRole('button', { name: texts.copyGeometry }).click()
      await expect(
        page.getByText(texts.geometryCopied, { exact: true }),
      ).toBeVisible()
      expect(
        await page.evaluate(() =>
          JSON.parse((globalThis as unknown as { copied: string }).copied),
        ),
      ).toMatchObject({
        type: 'Feature',
        properties: { table: 'places', id: place!.place_id },
      })

      // discarded only when asked
      await edits
        .getByRole('button', { name: texts.discard, exact: true })
        .click()
      const ask = edits.getByRole('alertdialog')
      await expect(ask).toContainText(texts.discardAsk)
      await ask.getByRole('button', { name: texts.keepIt }).click()
      await expect(edits.getByRole('alertdialog')).toHaveCount(0)
      await edits
        .getByRole('button', { name: texts.discard, exact: true })
        .click()
      await edits.getByRole('button', { name: texts.discardIt }).click()
      await expect(
        page.getByText(texts.discarded, { exact: true }),
      ).toBeVisible()
      await expect(edits).not.toContainText(WORDS)
      await expect(edits).toContainText('0 refused by the server')

      // gone from the outbox
      const again = new Client({ connectionString: address })
      await again.connect()
      expect(
        (
          await again.query(
            'SELECT count(*)::int AS n FROM ps_gis.geometry_edits WHERE id::text = $1',
            [edit],
          )
        ).rows,
      ).toEqual([{ n: 0 }])
      await again.end()

      await page.getByRole('button', { name: 'Sign out', exact: true }).click()
      await expect(page.locator('.state')).toHaveText('Signed out')
      await quitShell(shell)
    } finally {
      await revokeDevice(seen)
      await app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })

  test('removes the local data on request — asked about the edit that waits — and the agent comes up anew', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ps companion-remove-'))
    const shell = await startShell(scratch)
    const { app, dataDir } = shell
    let seen: Awaited<ReturnType<typeof browserAllows>> | null = null
    try {
      const page = await itsWindow(shell)
      const state = page.locator('.state')
      await catchTheBrowser(shell)
      seen = await signInFromTheWindow(shell, page)
      const address = `postgresql://postgres:postgres@127.0.0.1:${
        (await viewOf(page)).supervisor.status!.port
      }/postgres`
      const first = JSON.parse(
        await readFile(join(dataDir, 'owner.json'), 'utf8'),
      ).since as string

      // an edit that waits: the sync is paused, so nothing is sent
      await page.getByRole('button', { name: 'Pause syncing' }).click()
      await expect(state).toHaveText('Paused')
      const { Client } = await import('pg')
      const gis = new Client({ connectionString: address })
      await gis.connect()
      const place = await aRowOf<{ place_id: string }>(
        gis,
        'place_id',
        'place_id::text',
      )
      expect(place, 'the account has a place with a geometry').toBeDefined()
      await gis.query(
        `INSERT INTO ps_gis.geometry_edits
           (table_name, row_id, geometry, base_updated_at)
         SELECT 'places', place_id, geometry, now()
         FROM gis."${place!.view}" WHERE place_id = $1::uuid`,
        [place!.place_id],
      )
      await gis.end()
      await expect(page.locator('.card--edits')).toContainText(
        '1 waiting to be sent — held while paused',
        { timeout: 30_000 },
      )

      // asked: what goes — the edit among it —, what stays
      const data = page.locator('.card--data')
      await data.getByRole('button', { name: texts.removeData }).click()
      const ask = data.getByRole('alertdialog')
      await expect(ask).toContainText(texts.removeAsk(null))
      await expect(ask).toContainText(texts.removeLoses(1))
      await expect(ask).toContainText(texts.removeAnew)
      await expect(ask).toContainText(texts.removeKeeps)
      // not the plain removal: the button says what it discards
      await expect(
        page.getByRole('button', { name: texts.removeIt, exact: true }),
      ).toHaveCount(0)
      await page.screenshot({
        path: test.info().outputPath('window-remove-asked.png'),
        // the whole window, rolled out: to look at every card at once
        fullPage: true,
      })
      await data
        .getByRole('button', { name: texts.removeDiscarding(1) })
        .click()
      await expect(page.getByText(texts.removed, { exact: true })).toBeVisible()

      // still signed in: the agent comes up over the empty directory, a new download
      await expect(state).toHaveText('Up to date', { timeout: 180_000 })
      const owner = JSON.parse(
        await readFile(join(dataDir, 'owner.json'), 'utf8'),
      )
      expect(owner).toMatchObject({ email: EMAIL })
      expect(Date.parse(owner.since)).toBeGreaterThan(Date.parse(first))
      expect(await overviewOf(page)).toMatchObject({ unsent: 0, edits: [] })

      await page.getByRole('button', { name: 'Sign out', exact: true }).click()
      await expect(state).toHaveText('Signed out')
      await quitShell(shell)
    } finally {
      await revokeDevice(seen)
      await app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })

  test('keeps the sign-in for the computer: it comes back signed in after a quit, and is signed out once it was ended on the server', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ps companion-return-'))
    const first = await startShell(scratch)
    try {
      // nothing to keep it in: the session's sign-in only, the test below
      test.skip(
        (await storeOf(first)) === 'basic_text',
        'this desktop has no secret service: nothing is kept of the sign-in',
      )
      const page = await itsWindow(first)
      await catchTheBrowser(first)
      const seen = await signInFromTheWindow(first, page)

      // kept for this computer: encrypted, the user's alone — and who it is,
      // next to it
      expect(
        JSON.parse(
          await readFile(join(first.userData, 'identity.json'), 'utf8'),
        ),
      ).toMatchObject({ user: { email: EMAIL } })
      const kept = await stat(join(first.userData, 'credential.bin'))
      expect(kept.mode & 0o777).toBe(0o600)
      expect(kept.size).toBeGreaterThan(0)
      expect(await viewOf(page)).toMatchObject({
        identity: {
          state: 'signed-in',
          user: { email: EMAIL },
          sessionOnly: false,
        },
      })

      // quitting ends the agent first; the lock on the data directory goes
      const agent = (await viewOf(page)).supervisor.status!.pid
      await quitShell(first)
      await expect.poll(() => isAlive(agent), { timeout: 30_000 }).toBe(false)
      expect(await lockHolder(first.dataDir)).toBeNull()

      // started again over the same profile: signed in without a browser
      const second = await startShell(scratch)
      try {
        const again = await itsWindow(second)
        await expect(again.locator('.signed-in')).toContainText(
          `Signed in as ${EMAIL}`,
        )
        await expect(again.locator('.state')).toHaveText('Up to date', {
          timeout: 180_000,
        })
        const view = await viewOf(again)
        expect(view.identity).toMatchObject({
          state: 'signed-in',
          user: { email: EMAIL },
          sessionOnly: false,
        })
        await quitShell(second)
      } finally {
        await second.app.close().catch(() => undefined)
      }

      // ended on the server — from the app's settings, for this companion
      // alone: the next start finds the sign-in gone, and says so
      const ended = await fetch(
        `${AUTH}/auth/desktop/devices/${seen.deviceId}/revoke`,
        {
          method: 'POST',
          headers: {
            cookie: seen.cookie,
            origin: APP,
            'content-type': 'application/json',
          },
          body: '{}',
        },
      )
      expect(ended.ok).toBe(true)
      const third = await startShell(scratch)
      try {
        const back = await itsWindow(third)
        // the credential is only refused when it is used: the agent starts,
        // asks for a token, and is told
        await expect(back.locator('.why')).toHaveText(
          'The sign-in ended: it was ended in the app’s settings, the password changed, or the companion was not used for ninety days.',
          { timeout: 60_000 },
        )
        await expect(back.locator('.state')).toHaveText('Signed out')
        expect(await viewOf(back)).toMatchObject({
          supervisor: { phase: 'signedOut', status: null },
          identity: { state: 'signed-out', why: 'ended' },
        })
        // nothing is kept of it
        await expect
          .poll(() => isThere(join(third.userData, 'credential.bin')))
          .toBe(false)
        await quitShell(third)
      } finally {
        await third.app.close().catch(() => undefined)
      }
    } finally {
      await first.app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })

  test('with no secure place for the sign-in, it is kept for the session only', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ps companion-session-'))
    // Linux without a secret service: Electron's fallback key is no secret
    const shell = await startShell(scratch, { PS_PASSWORD_STORE: 'basic' })
    const { app, userData } = shell
    let seen: Awaited<ReturnType<typeof signInFromTheWindow>> | null = null
    try {
      const page = await itsWindow(shell)
      await catchTheBrowser(shell)
      seen = await signInFromTheWindow(shell, page)

      // said in the window, and nothing written
      await expect(page.locator('.notice')).toHaveText(
        'Signed in for this session only: this computer has no secure place to keep the sign-in, so none is kept. Sign in again after the companion was ended.',
      )
      expect(await viewOf(page)).toMatchObject({
        identity: {
          state: 'signed-in',
          user: { email: EMAIL },
          sessionOnly: true,
        },
      })
      await page.screenshot({
        path: test.info().outputPath('window-session-only.png'),
      })
      for (const file of ['credential.bin', 'identity.json']) {
        await expect.poll(() => isThere(join(userData, file))).toBe(false)
      }
      await quitShell(shell)
    } finally {
      await revokeDevice(seen)
      await app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })

  test('refuses the data of another account, and wipes nothing', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ps companion-foreign-'))
    const shell = await startShell(scratch)
    const { app, dataDir } = shell
    try {
      // the data directory is someone else's
      await mkdir(dataDir, { recursive: true })
      const owner = {
        userId: '00000000-0000-7000-8000-000000000099',
        email: 'someone-else@example.com',
        name: 'Someone Else',
        since: '2026-12-05T10:00:00.000Z',
      }
      await writeFile(join(dataDir, 'owner.json'), JSON.stringify(owner))
      await writeFile(join(dataDir, 'the-data'), 'theirs')

      const page = await itsWindow(shell)
      await catchTheBrowser(shell)
      await page.getByRole('button', { name: 'Sign in', exact: true }).click()
      await browserAllows(await openedAddress(shell))

      // signed in, and the agent not started: it says whose data it is
      await expect(page.locator('.signed-in')).toContainText(
        `Signed in as ${EMAIL}`,
      )
      await expect(page.locator('.state')).toHaveText('Not started', {
        timeout: 60_000,
      })
      await expect(page.locator('.why')).toHaveText(
        `the data directory ${dataDir} holds the data of someone-else@example.com: sign in with that account, remove that data, or use another directory (--data-dir)`,
      )
      expect(await viewOf(page)).toMatchObject({
        supervisor: { phase: 'refused', status: null },
        identity: { state: 'signed-in', user: { email: EMAIL } },
      })
      // nothing is wiped
      expect(
        JSON.parse(await readFile(join(dataDir, 'owner.json'), 'utf8')),
      ).toEqual(owner)
      expect(await readFile(join(dataDir, 'the-data'), 'utf8')).toBe('theirs')

      // the way through: the other account's data is removed from the window,
      // asked — and by whose it is
      const data = page.locator('.card--data')
      await expect(data).toContainText('someone-else@example.com', {
        timeout: 30_000,
      })
      await data.getByRole('button', { name: texts.removeData }).click()
      const ask = data.getByRole('alertdialog')
      await expect(ask).toContainText(
        texts.removeAsk('someone-else@example.com'),
      )
      await expect(ask).toContainText(texts.removeAnew)
      await ask.getByRole('button', { name: texts.keepIt }).click()
      // kept: nothing went
      expect(await readFile(join(dataDir, 'the-data'), 'utf8')).toBe('theirs')
      await data.getByRole('button', { name: texts.removeData }).click()
      await data
        .getByRole('button', { name: texts.removeIt, exact: true })
        .click()
      await expect(page.getByText(texts.removed, { exact: true })).toBeVisible()
      expect(await isThere(join(dataDir, 'the-data'))).toBe(false)

      // the agent starts over the empty directory, as the account that is
      // signed in — and is not refused
      await expect(page.locator('.state')).toHaveText('Up to date', {
        timeout: 180_000,
      })
      await expect(page.locator('.why')).toHaveCount(0)
      expect(
        JSON.parse(await readFile(join(dataDir, 'owner.json'), 'utf8')),
      ).toMatchObject({ email: EMAIL })
      await page.getByRole('button', { name: 'Sign out', exact: true }).click()
      await expect(page.locator('.state')).toHaveText('Signed out')
      await quitShell(shell)
    } finally {
      await app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })

  test('says so while another agent holds the data directory, and starts anew once it is gone', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ps companion-held-'))
    // this test is the other agent: it holds the data directory before the
    // shell comes
    const release = await acquireLock(join(scratch, 'data'))
    const shell = await startShell(scratch)
    const { app, dataDir } = shell
    let seen: Awaited<ReturnType<typeof browserAllows>> | null = null
    try {
      const page = await itsWindow(shell)
      await catchTheBrowser(shell)
      await page.getByRole('button', { name: 'Sign in', exact: true }).click()
      seen = await browserAllows(await openedAddress(shell))

      const state = page.locator('.state')
      await expect(state).toHaveText('Not started', { timeout: 60_000 })
      await expect(page.locator('.why')).toHaveText(
        `another agent serves ${dataDir} (pid ${process.pid}) — stop it first`,
      )

      // the way out, once what holds the directory is gone
      await release()
      await page.getByRole('button', { name: 'Restart agent' }).click()
      await expect(state).toHaveText('Starting', { timeout: 30_000 })
      await expect(page.locator('.why')).toHaveCount(0)
      await expect(state).toHaveText('Up to date', { timeout: 180_000 })
      await quitShell(shell)
    } finally {
      await release()
      await revokeDevice(seen)
      await app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })

  test('ends on the signal a logout sends, signed out — with no agent to end first', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ps companion-signal-'))
    const shell = await startShell(scratch)
    const pid = shell.app.process().pid!
    try {
      const page = await itsWindow(shell)
      await expect(page.locator('.state')).toHaveText('Signed out')

      // SIGTERM to the shell's own process, as a logout sends it: a quit the
      // system asks for. It used to close the window and keep the app — the
      // quit asked again from inside the one cancelled here
      // (src/main/index.ts)
      const closed = shell.app.waitForEvent('close', { timeout: 30_000 })
      process.kill(pid, 'SIGTERM')
      await closed
      await expect.poll(() => isAlive(pid), { timeout: 30_000 }).toBe(false)
    } finally {
      await shell.app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })

  // The companion speaks the desktop's language (src/main/index.ts,
  // state.ts): the window starts in what its browser says and follows what
  // the main process decided; the pages the browser is shown follow the
  // browser itself.
  test('speaks German — signed out and signed in, with QGIS’s own labels', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ps companion-de-'))
    const shell = await startShell(scratch, { PS_LANGUAGE: 'de' })
    const { app, dataDir } = shell
    let seen: Awaited<ReturnType<typeof browserAllows>> | null = null
    try {
      const page = await itsWindow(shell)
      const state = page.locator('.state')

      // signed out: the badge, the reason, the way on — and English nowhere
      await expect(state).toHaveText('Abgemeldet', { timeout: 30_000 })
      await expect(page.locator('.why')).toHaveText(
        'Auf diesem Computer ist niemand angemeldet.',
      )
      expect(await page.getAttribute('html', 'lang')).toBe('de')
      expect(await viewOf(page)).toMatchObject({
        supervisor: { phase: 'signedOut', status: null },
        identity: { state: 'signed-out', why: 'never' },
        app: { language: 'de' },
      })
      const shown = await page.locator('body').innerText()
      expect(shown).not.toContain('Sign in')
      expect(shown).not.toContain('Signed out')
      await expect(page.locator('.about strong')).toHaveText('Geometrien')
      // the window is shown once it is ready to be — a moment after its
      // content is; the screenshot needs it on the desktop
      await expect.poll(() => isVisible(shell)).toBe(true)
      // the one line the main process wrote is in German too — the tray's
      // line, as it logs it
      await expect(page.locator('.card--log')).toContainText(
        '! Abgemeldet: Auf diesem Computer ist niemand angemeldet.',
      )
      await page.screenshot({
        path: test.info().outputPath('window-de-signed-out.png'),
        fullPage: true,
      })

      // a browser that reads German comes back to a German page
      await catchTheBrowser(shell)
      await page.getByRole('button', { name: 'Anmelden', exact: true }).click()
      seen = await browserAllows(await openedAddress(shell), 'de-CH,de;q=0.9')
      expect(seen.landed).toContain('<html lang="de">')
      expect(seen.landed).toContain('Diese Seite kann geschlossen werden.')
      await expect(page.locator('.signed-in')).toContainText(
        `Angemeldet als ${EMAIL}`,
        { timeout: 30_000 },
      )
      await expect(state).toHaveText('Aktuell', { timeout: 180_000 })

      // the way from QGIS: QGIS's own labels, as its German shows them
      const how = page.locator('details.how')
      await expect(how.locator('summary')).toHaveText('In QGIS')
      await expect(how).toContainText(
        'Layer ▸ Layer hinzufügen ▸ PostGIS-Layer hinzufügen…, dann Neu.',
      )
      // the buttons of the source-select window in the steps, the fields of
      // the connection window in the table under the step that opens it
      await expect(how).toContainText('Verbindung testen')
      await expect(how).toContainText('Hinzufügen')
      const fields = how.locator('table.window')
      await expect(fields).toContainText('Sitzungsrolle')
      await expect(fields).toContainText('der Reiter Basic')
      for (const field of [
        'Name',
        'Dienst',
        'SSL-Modus',
        'Authentifizierung',
      ]) {
        await expect(fields.locator('th', { hasText: field })).toHaveCount(1)
      }
      // every card in German: the sync, the connections, the edits, the data
      await expect(page.locator('.card--sync h2')).toHaveText('Synchronisation')
      await expect(page.locator('.card--connections h2')).toHaveText(
        'Verbindungen',
      )
      await expect(page.locator('.card--connections')).toContainText(
        'Verbindungsstring kopieren',
      )
      await expect(page.locator('.card--edits h2')).toHaveText('Änderungen')
      await expect(page.locator('.card--data h2')).toHaveText('Lokale Daten')
      await expect(page.locator('.card--log h2')).toHaveText('Log')
      await expect(
        page.getByRole('button', {
          name: 'Synchronisation anhalten',
          exact: true,
        }),
      ).toBeEnabled()
      await expect(
        page.getByRole('button', { name: 'Agent neu starten', exact: true }),
      ).toBeEnabled()
      await expect(page.locator('footer')).toContainText(
        `Datenverzeichnis: ${dataDir}`,
      )
      await page.screenshot({
        path: test.info().outputPath('window-de-signed-in.png'),
        fullPage: true,
      })

      // the way out, in German too
      await page.getByRole('button', { name: 'Abmelden', exact: true }).click()
      await expect(state).toHaveText('Abgemeldet')
      await expect(page.locator('.why')).toHaveText(
        'Du hast dich hier abgemeldet.',
      )
      await quitShell(shell)
    } finally {
      await revokeDevice(seen)
      await app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })

  test('speaks French where the desktop does — signed out', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ps companion-fr-'))
    const shell = await startShell(scratch, { PS_LANGUAGE: 'fr' })
    const { app } = shell
    try {
      const page = await itsWindow(shell)
      await expect(page.locator('.state')).toHaveText('Déconnecté', {
        timeout: 30_000,
      })
      await expect(page.locator('.why')).toHaveText(
        'Personne n’est connecté sur cet ordinateur.',
      )
      expect(await page.getAttribute('html', 'lang')).toBe('fr')
      await expect(
        page.getByRole('button', { name: 'Se connecter', exact: true }),
      ).toBeEnabled()
      await expect(page.locator('.about strong')).toHaveText('géométries')
      await expect(page.locator('h1')).toHaveText('PS GIS companion')
      const shown = await page.locator('body').innerText()
      expect(shown).not.toContain('Sign in')
      expect(shown).not.toContain('Signed out')
      expect(shown).not.toContain('companion enables you')
      await expect.poll(() => isVisible(shell)).toBe(true)
      await page.screenshot({
        path: test.info().outputPath('window-fr-signed-out.png'),
        fullPage: true,
      })
      await quitShell(shell)
    } finally {
      await app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })

  // the waiting edits, kept in a file and brought back (phase C; the
  // proposal's §10): the user's work survives the removal of the local data
  test('keeps the waiting edits in a file — the desktop saying where — and brings them back once the data was removed', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ps companion-kept-'))
    const shell = await startShell(scratch)
    const { app } = shell
    const kept = join(scratch, 'kept', 'ps-companion-edits.json')
    let seen: Awaited<ReturnType<typeof browserAllows>> | null = null
    try {
      const page = await itsWindow(shell)
      const state = page.locator('.state')
      await catchTheBrowser(shell)
      seen = await signInFromTheWindow(shell, page)
      const address = `postgresql://postgres:postgres@127.0.0.1:${
        (await viewOf(page)).supervisor.status!.port
      }/postgres`

      // an edit that waits: the sync is paused, so nothing is sent
      await page.getByRole('button', { name: 'Pause syncing' }).click()
      await expect(state).toHaveText('Paused')
      const { Client } = await import('pg')
      const gis = new Client({ connectionString: address })
      await gis.connect()
      const place = await aRowOf<{ place_id: string; geometry: string }>(
        gis,
        'place_id',
        'place_id::text, ST_AsText(geometry)::text AS geometry',
      )
      expect(place, 'the account has a place with a geometry').toBeDefined()
      await gis.query(
        `INSERT INTO ps_gis.geometry_edits
           (table_name, row_id, geometry, base_updated_at)
         SELECT 'places', place_id, geometry, now()
         FROM gis."${place!.view}" WHERE place_id = $1::uuid`,
        [place!.place_id],
      )
      await gis.end()
      const edits = page.locator('.card--edits')
      const waiting = '1 waiting to be sent — held while paused'
      await expect(edits).toContainText(waiting, { timeout: 30_000 })

      // kept in a file: the desktop says where — a directory of this run's
      await mkdir(join(scratch, 'kept'), { recursive: true })
      await answerTheDialogs(shell, { saved: kept })
      await edits.getByRole('button', { name: texts.keepEdits }).click()
      await expect(
        page.getByText(texts.keptEdits(1, kept), { exact: true }),
      ).toBeVisible()
      const document = JSON.parse(await readFile(kept, 'utf8')) as {
        kind: string
        version: number
        companion: string
        edits: { table: string; rowId: string; state: string }[]
      }
      expect(document).toMatchObject({ kind: 'ps-companion-edits', version: 1 })
      expect(document.companion).toBe(await versionOfThePackage())
      expect(document.edits).toEqual([
        expect.objectContaining({
          table: 'places',
          rowId: place!.place_id,
          state: 'pending',
        }),
      ])
      // keeping is not removing: the edit waits here still
      await expect(edits).toContainText(waiting)

      // the removal's ask knows of the file, and offers it first
      const data = page.locator('.card--data')
      await data.getByRole('button', { name: texts.removeData }).click()
      const ask = data.getByRole('alertdialog')
      await expect(ask).toContainText(texts.removeLoses(1))
      await expect(
        ask.getByRole('button', { name: texts.removeKeepFirst }),
      ).toBeVisible()
      await data
        .getByRole('button', { name: texts.removeDiscarding(1) })
        .click()
      await expect(page.getByText(texts.removed, { exact: true })).toBeVisible()
      await expect(state).toHaveText('Up to date', { timeout: 180_000 })
      expect(await overviewOf(page)).toMatchObject({ unsent: 0, edits: [] })

      // brought back: the desktop says which file — and it waits again, as it
      // did: the same geometry
      await page.getByRole('button', { name: 'Pause syncing' }).click()
      await expect(state).toHaveText('Paused')
      await answerTheDialogs(shell, { opened: kept })
      await edits.getByRole('button', { name: texts.bringEdits }).click()
      await expect(
        page.getByText(texts.broughtBack({ kept: 1, broken: 0 }), {
          exact: true,
        }),
      ).toBeVisible()
      await expect(edits).toContainText(waiting)
      expect(await overviewOf(page)).toMatchObject({ unsent: 1 })
      // the agent started anew over the empty directory, and may listen on
      // another port than it did: the window says the one it does — read of
      // it again (beside an installed companion the default port is taken,
      // and each start takes a free one)
      const back = new Client({
        connectionString: `postgresql://postgres:postgres@127.0.0.1:${
          (await viewOf(page)).supervisor.status!.port
        }/postgres`,
      })
      await back.connect()
      const { rows: outbox } = await back.query<{ geometry: string }>(
        'SELECT ST_AsText(geometry)::text AS geometry FROM ps_gis.geometry_edits',
      )
      await back.end()
      expect(outbox).toEqual([{ geometry: place!.geometry }])

      // sent at last, once the sync goes on: the server has it
      await page.getByRole('button', { name: 'Resume syncing' }).click()
      await expect(state).toHaveText('Up to date', { timeout: 180_000 })
      expect(await overviewOf(page)).toMatchObject({ unsent: 0, edits: [] })

      await page.getByRole('button', { name: 'Sign out', exact: true }).click()
      await expect(state).toHaveText('Signed out')
      await quitShell(shell)
    } finally {
      await revokeDevice(seen)
      await app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })

  // the working set (agent/workingSet.ts): which of a project's subprojects
  // the GIS offers — chosen in the window, and the layers follow with the
  // choice. Nothing is downloaded less: the rows stay
  test('offers in the GIS only the subprojects chosen for it — and every one again where the project is made whole', async () => {
    test.setTimeout(480_000)
    const scratch = await mkdtemp(join(tmpdir(), 'ps companion-working-set-'))
    const shell = await startShell(scratch)
    const { app } = shell
    let seen: Awaited<ReturnType<typeof browserAllows>> | null = null
    let gis: Client | null = null
    try {
      const page = await itsWindow(shell)
      const state = page.locator('.state')
      await catchTheBrowser(shell)
      seen = await signInFromTheWindow(shell, page)

      const { Client } = await import('pg')
      gis = new Client({
        connectionString: `postgresql://postgres:postgres@127.0.0.1:${
          (await viewOf(page)).supervisor.status!.port
        }/postgres`,
      })
      await gis.connect()

      // a project with layers, and more than one subproject to choose among —
      // in apflora they are species. One whose subprojects have nothing drawn
      // has no layer to offer
      const before = await overviewOf(page)
      const { rows: drawn } = await gis.query<{
        project_id: string
        n: number
      }>(
        `SELECT project_id::text AS project_id, count(*)::int AS n
         FROM ps_gis.gis_layers GROUP BY 1 ORDER BY 2 DESC, 1`,
      )
      const project = drawn
        .map(({ project_id }) =>
          before.projects.find(({ id }) => id === project_id),
        )
        .find((found) => found !== undefined && found.subprojects > 1)
      test.skip(
        project === undefined,
        'the account has no project with layers and more than one subproject to choose among',
      )
      const of = project!.subprojects
      const listed = await page.evaluate(
        (projectId) =>
          (
            globalThis as unknown as { companion: CompanionApi }
          ).companion.subprojects(projectId),
        project!.id,
      )
      expect(listed).toHaveLength(of)
      expect(listed.every(({ inGis }) => inGis)).toBe(true)
      /** what a GIS lists: the views of the gis schema — all but the column
       * list (gis.field_columns), which has no geometry and is no layer */
      const viewsNow = async () =>
        (
          await gis!.query<{ view: string }>(
            `SELECT c.relname AS view FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'gis' AND c.relkind = 'v'
               AND c.relname <> 'field_columns' ORDER BY 1`,
          )
        ).rows.map(({ view }) => view)
      /** the layers the registry knows of the project's own */
      const layersOfProject = async () =>
        (
          await gis!.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM ps_gis.gis_layers WHERE project_id = $1::uuid`,
            [project!.id],
          )
        ).rows[0]!.n
      /** the project's subprojects that have a layer, as the list gives them */
      const withALayer = async () => {
        const { rows: theirs } = await gis!.query<{ subproject_id: string }>(
          `SELECT DISTINCT subproject_id::text AS subproject_id
           FROM ps_gis.gis_layers WHERE project_id = $1::uuid ORDER BY 1`,
          [project!.id],
        )
        return theirs
          .map(({ subproject_id }) =>
            listed.findIndex(({ id }) => id === subproject_id),
          )
          .filter((at) => at >= 0)
      }
      const keptAt = (await withALayer())[0]
      expect(keptAt, 'a subproject of the project has a layer').toBeDefined()
      const whole = (await viewsNow()).length
      const own = await layersOfProject()
      expect(own).toBeGreaterThan(0)

      // the project's line in the card of the local data — by its name, and
      // not another's that begins the same
      const data = page.locator('.card--data')
      const line = data.locator('.project', {
        hasText: new RegExp(
          `^${project!.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(`,
        ),
      })
      await expect(line).toContainText(
        `(${texts.projectCounts(of, project!.places, null)})`,
      )

      // the picker opens under the project's line: every subproject by name, ticked
      await line.getByRole('button', { name: texts.chooseSubprojects }).click()
      let picker = line.locator('.picker')
      let boxes = picker.locator('input[type="checkbox"]')
      await expect(boxes).toHaveCount(of, { timeout: 30_000 })
      await expect(picker).toContainText(`${texts.inTheGis} — ${project!.name}`)
      await expect(
        picker.locator('input[type="checkbox"]:checked'),
      ).toHaveCount(of)
      for (const { name } of listed) await expect(picker).toContainText(name)
      await expect(picker).toContainText(texts.chosenOf(of, of))
      await expect(picker).toContainText(texts.choiceWhat)
      await page.screenshot({
        path: test.info().outputPath('window-working-set.png'),
        fullPage: true,
      })

      // one by one: one that has a layer stays, the others go
      for (let at = 0; at < of; at += 1) {
        if (at !== keptAt) await boxes.nth(at).uncheck()
      }
      await expect(picker).toContainText(texts.chosenOf(1, of))
      await picker
        .getByRole('button', { name: texts.apply, exact: true })
        .click()
      // said what it came to — and a GIS sees what the card says
      await expect(page.locator('.notice')).toHaveText(
        new RegExp(
          `^1 of ${of} subprojects in the GIS — [1-9][0-9]* layers? left\\.$`,
        ),
        { timeout: 30_000 },
      )
      await expect(line).toContainText(
        `(${texts.projectCounts(of, project!.places, 1)})`,
      )
      const reduced = await viewsNow()
      expect(reduced.length).toBeLessThan(whole)
      expect(await layersOfProject()).toBeGreaterThan(0)
      expect((await overviewOf(page)).layers.map(({ name }) => name)).toEqual(
        reduced,
      )
      // the rows are all there still
      const { rows: rowsNow } = await gis.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM subprojects WHERE project_id = $1::uuid`,
        [project!.id],
      )
      expect(rowsNow[0]!.n).toBe(of)

      // names pasted, the way for a species list: all of them — one written
      // otherwise —, and one found by none
      await line.getByRole('button', { name: texts.chooseSubprojects }).click()
      picker = line.locator('.picker')
      boxes = picker.locator('input[type="checkbox"]')
      await expect(
        picker.locator('input[type="checkbox"]:checked'),
      ).toHaveCount(1, { timeout: 30_000 })
      await picker
        .locator('textarea')
        .fill(
          [
            ...listed.map(({ name }, at) =>
              at === 0 ? `  ${name.toUpperCase()} ` : name,
            ),
            'No such subproject',
          ].join('\n'),
        )
      await picker.getByRole('button', { name: texts.chooseThem }).click()
      await expect(picker).toContainText(
        texts.pasted(of, ['No such subproject']),
      )
      await page.screenshot({
        path: test.info().outputPath('window-working-set-pasted.png'),
        fullPage: true,
      })
      await expect(picker).toContainText(texts.chosenOf(of, of))
      await picker
        .getByRole('button', { name: texts.apply, exact: true })
        .click()
      await expect(page.locator('.notice')).toHaveText(
        texts.choiceMade({
          chosen: null,
          of,
          dropped: 0,
          created: whole - reduced.length,
        }),
        { timeout: 30_000 },
      )
      await expect(line).toContainText(
        `(${texts.projectCounts(of, project!.places, null)})`,
      )
      expect(await viewsNow()).toHaveLength(whole)

      // none is a choice too — and it outlives the agent
      await line.getByRole('button', { name: texts.chooseSubprojects }).click()
      picker = line.locator('.picker')
      await expect(
        picker.locator('input[type="checkbox"]:checked'),
      ).toHaveCount(of, { timeout: 30_000 })
      await picker.getByRole('button', { name: texts.chooseNone }).click()
      await expect(picker).toContainText(texts.chosenOf(0, of))
      await picker
        .getByRole('button', { name: texts.apply, exact: true })
        .click()
      await expect(page.locator('.notice')).toHaveText(
        texts.choiceMade({ chosen: 0, of, dropped: own, created: 0 }),
        { timeout: 30_000 },
      )
      await expect(line).toContainText(
        `(${texts.projectCounts(of, project!.places, 0)})`,
      )
      expect(await layersOfProject()).toBe(0)
      expect(await viewsNow()).toHaveLength(whole - own)
      await gis!.end()
      gis = null

      // a search that finds nothing says so, and one that finds says how many —
      // and a cancelled choice changes nothing
      await line.getByRole('button', { name: texts.chooseSubprojects }).click()
      picker = line.locator('.picker')
      await picker.locator('input[type="search"]').fill('No such subproject')
      await expect(picker).toContainText(texts.noneFound)
      const searched = listed[0]!.name
      const found = listed.filter(({ name }) =>
        name.toLowerCase().includes(searched.toLowerCase()),
      ).length
      await picker.locator('input[type="search"]').fill(searched)
      await expect(picker).toContainText(texts.chooseFound(found))
      await expect(boxes).toHaveCount(found)
      await picker
        .getByRole('button', { name: texts.cancel, exact: true })
        .click()
      await expect(picker).toHaveCount(0)
      await expect(line).toContainText(
        `(${texts.projectCounts(of, project!.places, 0)})`,
      )

      // the agent started anew: the choice is where the data is, and outlives it
      const pidBefore = (await viewOf(page)).supervisor.status!.pid
      await page.getByRole('button', { name: 'Restart agent' }).click()
      await expect
        .poll(
          async () => {
            const status = (await viewOf(page)).supervisor.status
            return (
              status !== null &&
              status.pid !== pidBefore &&
              status.sync.upToDate
            )
          },
          { timeout: 180_000 },
        )
        .toBe(true)
      await expect(line).toContainText(
        `(${texts.projectCounts(of, project!.places, 0)})`,
        { timeout: 60_000 },
      )

      // whole again: every layer comes back
      await line.getByRole('button', { name: texts.chooseSubprojects }).click()
      picker = line.locator('.picker')
      await expect(
        picker.locator('input[type="checkbox"]:checked'),
      ).toHaveCount(0, { timeout: 30_000 })
      await picker.getByRole('button', { name: texts.chooseAll }).click()
      await expect(picker).toContainText(texts.chosenOf(of, of))
      await picker
        .getByRole('button', { name: texts.apply, exact: true })
        .click()
      await expect(page.locator('.notice')).toHaveText(
        texts.choiceMade({ chosen: null, of, dropped: 0, created: own }),
        { timeout: 30_000 },
      )
      await expect(line).toContainText(
        `(${texts.projectCounts(of, project!.places, null)})`,
      )
      // a GIS sees every layer again, as it saw them at first
      gis = new Client({
        connectionString: `postgresql://postgres:postgres@127.0.0.1:${
          (await viewOf(page)).supervisor.status!.port
        }/postgres`,
      })
      await gis.connect()
      const { rows: viewsAgain } = await gis!.query<{ view: string }>(
        `SELECT c.relname AS view FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'gis' AND c.relkind = 'v'
           AND c.relname <> 'field_columns' ORDER BY 1`,
      )
      await gis!.end()
      gis = null
      expect(viewsAgain.map(({ view }) => view)).toEqual(
        before.layers.map(({ name }) => name).sort(),
      )

      await page.getByRole('button', { name: 'Sign out', exact: true }).click()
      await expect(state).toHaveText('Signed out')
      await quitShell(shell)
    } finally {
      // a connection left open would be cut by the shell's end, and say so
      // louder than what went wrong
      await gis?.end().catch(() => undefined)
      await revokeDevice(seen)
      await app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })

  // a start by the system — the autostart entry's `--hidden` (startUp.ts): the
  // companion works on without a window, but the window is the way on where
  // nobody is signed in
  test('started by the system and signed out, shows its window at once', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ps companion-hidden-'))
    const shell = await startShell(scratch, {}, ['--hidden'])
    const { app } = shell
    try {
      const page = await itsWindow(shell)
      await expect(page.locator('.state')).toHaveText('Signed out', {
        timeout: 30_000,
      })
      await expect.poll(() => isVisible(shell)).toBe(true)
      // a start writes no entry, and a checkout offers no switch: it is
      // started by no desktop
      expect(await isThere(autostartEntry(scratch))).toBe(false)
      expect((await viewOf(page)).app.startWithComputer).toBe(
        packaged === null ? null : false,
      )
      if (packaged === null) {
        await expect(page.getByRole('checkbox')).toHaveCount(0)
      }
      await quitShell(shell)
    } finally {
      await app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })

  test('started by the system and signed in, works on without a window — which the tray opens', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ps companion-at-login-'))
    const first = await startShell(scratch)
    let seen: Awaited<ReturnType<typeof browserAllows>> | null = null
    try {
      // nothing to keep it in: the session's sign-in only, a test above
      test.skip(
        (await storeOf(first)) === 'basic_text',
        'this desktop has no secret service: nothing is kept of the sign-in',
      )
      const page = await itsWindow(first)
      await catchTheBrowser(first)
      seen = await signInFromTheWindow(first, page)
      await quitShell(first)

      // the next login: the entry starts the companion just so
      const second = await startShell(scratch, {}, ['--hidden'])
      try {
        const again = await itsWindow(second)
        await expect(again.locator('.state')).toHaveText('Up to date', {
          timeout: 180_000,
        })
        // the window stayed closed the whole while
        expect(await isVisible(second)).toBe(false)
        // and opens from the tray — the dock's way in is the same one
        second.app.evaluate(({ app }) => app.emit('activate'))
        await expect.poll(() => isVisible(second)).toBe(true)
        await quitShell(second)
      } finally {
        await second.app.close().catch(() => undefined)
      }
    } finally {
      await revokeDevice(seen)
      await first.app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })

  // the switch itself: an installed companion alone is offered it — a
  // checkout's executable is not what a desktop would start
  test('starts with the computer once it is told to: the entry is as a desktop reads it, honours what the desktop says, and is gone once it is not', async () => {
    test.skip(
      packaged === null,
      'a checkout is started by no desktop: an installed companion is needed (PS_DESKTOP_EXECUTABLE)',
    )
    const scratch = await mkdtemp(join(tmpdir(), 'ps companion-autostart-'))
    const entry = autostartEntry(scratch)
    const shell = await startShell(scratch)
    const { app } = shell
    try {
      const page = await itsWindow(shell)
      await expect(page.locator('.state')).toHaveText('Signed out', {
        timeout: 30_000,
      })
      const theSwitch = page.getByRole('checkbox', {
        name: texts.startWithComputer,
      })
      // off by default: nothing is written for a start alone
      await expect(theSwitch).not.toBeChecked()
      expect(await isThere(entry)).toBe(false)

      // on: the entry is there, as the specification says — the executable
      // quoted, and the companion hidden
      await theSwitch.check()
      await expect(theSwitch).toBeChecked()
      await expect.poll(() => isThere(entry)).toBe(true)
      expect((await readFile(entry, 'utf8')).split('\n')).toEqual(
        expect.arrayContaining([
          '[Desktop Entry]',
          'Type=Application',
          'Name=PS GIS companion',
          `Exec="${packaged}" --hidden`,
          'Icon=ps-gis-companion',
          'Terminal=false',
        ]),
      )
      expect(await viewOf(page)).toMatchObject({
        app: { startWithComputer: true },
      })

      // what a desktop does to an entry the user turns off in its own
      // settings is honoured — and on from here is written anew
      await quitShell(shell)
      await appendFile(entry, 'Hidden=true\n')
      const desktop = await startShell(scratch)
      try {
        const again = await itsWindow(desktop)
        const turn = again.getByRole('checkbox', {
          name: texts.startWithComputer,
        })
        await expect(turn).not.toBeChecked()
        await turn.check()
        await expect(turn).toBeChecked()
        expect(await readFile(entry, 'utf8')).not.toContain('Hidden')

        // off: its own file alone is gone
        await turn.uncheck()
        await expect(turn).not.toBeChecked()
        await expect.poll(() => isThere(entry)).toBe(false)
        await quitShell(desktop)
      } finally {
        await desktop.app.close().catch(() => undefined)
      }
    } finally {
      await app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })
})
