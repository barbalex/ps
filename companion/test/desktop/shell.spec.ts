import {
  _electron as electron,
  expect,
  test,
  type Page,
} from '@playwright/test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { acquireLock, lockHolder } from '../../src/agent/lock.ts'
import type { CompanionView } from '../../src/main/bridge.ts'
import type { CompanionApi } from '../../src/main/preload.ts'

/**
 * The shell as built — the tray, the window and the agent in a process of
 * its own — started as a user starts it, against the development stack
 * (CLAUDE.md). It takes the window's place on the desktop while it runs.
 *
 *   npm run build && npm run test:desktop    PS_PASSWORD: the dev sign-in
 *   PS_DESKTOP_NO_SANDBOX=1                  where Chromium's sandbox cannot
 *                                            start (README, The shell)
 *
 * Each test starts the shell over a data directory of its own (PS_DATA_DIR)
 * and with a profile of its own: a companion that is already running is
 * neither met nor touched.
 */

const companionDir = process.cwd()
/** the agent's own words (src/agent/main.ts), here as the window shows them */
const noPassword =
  "set PS_PASSWORD to the password of the user PS_EMAIL names (the development stack's: CLAUDE.md, Dev login)"

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** the shell over directories of its own, as `npm run shell` starts it */
const startShell = async (
  scratch: string,
  env: Record<string, string | undefined> = {},
) => {
  const dataDir = join(scratch, 'data')
  const app = await electron.launch({
    args: [
      `--user-data-dir=${join(scratch, 'profile')}`,
      // a development checkout's Electron: its sandbox helper is not setuid
      ...(process.env.PS_DESKTOP_NO_SANDBOX === '1' ? ['--no-sandbox'] : []),
      companionDir,
    ],
    env: Object.entries({
      ...process.env,
      ...env,
      PS_DATA_DIR: dataDir,
    }).reduce<Record<string, string>>((kept, [name, value]) => {
      if (value !== undefined) kept[name] = value
      return kept
    }, {}),
  })
  return { app, dataDir }
}

/** what the main process tells the window right now */
const viewOf = (page: Page): Promise<CompanionView> =>
  page.evaluate(() =>
    (globalThis as unknown as { companion: CompanionApi }).companion.view(),
  )

/** the window of the shell, once it is there */
const itsWindow = async (
  app: Awaited<ReturnType<typeof startShell>>['app'],
) => {
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  return page
}

const quitShell = async (
  app: Awaited<ReturnType<typeof startShell>>['app'],
) => {
  const closed = app.waitForEvent('close')
  await app.evaluate(({ app }) => app.quit())
  await closed
}

const isVisible = (app: Awaited<ReturnType<typeof startShell>>['app']) =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.isVisible(),
  )

/** how often the shell wrote down that the agent did not start */
const refusals = (page: Page): Promise<number> =>
  page
    .evaluate(async () =>
      (globalThis as unknown as { companion: CompanionApi }).companion.logs(
        100,
      ),
    )
    .then(
      (lines) =>
        lines.filter((line) => line.text.includes('! Not started')).length,
    )

test.describe('the shell as built', () => {
  test.skip(!process.env.PS_PASSWORD, noPassword)

  test('shows the agent’s state, pauses and resumes, outlives its window, and ends cleanly', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ps-companion-shell-'))
    const { app, dataDir } = await startShell(scratch)
    try {
      const page = await itsWindow(app)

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
        calls: [
          'logs',
          'onView',
          'openDataDirectory',
          'pause',
          'quit',
          'restart',
          'resume',
          'stop',
          'view',
        ],
      })
      // nothing for it to fetch: the policy as built
      expect(
        await page
          .locator('meta[http-equiv="Content-Security-Policy"]')
          .getAttribute('content'),
      ).toContain("connect-src 'none'")
      expect(
        await page
          .locator('meta[http-equiv="Content-Security-Policy"]')
          .getAttribute('content'),
      ).not.toContain('unsafe')

      // the agent starts, syncs and reports; the window says so
      const state = page.locator('.state')
      await expect(state).toHaveText('Up to date', { timeout: 180_000 })
      await page.screenshot({
        path: test.info().outputPath('window-up-to-date.png'),
      })
      const up = await viewOf(page)
      expect(up.supervisor.phase).toBe('running')
      expect(up.app).toMatchObject({ dataDir, version: '0.0.1' })
      const port = up.supervisor.status!.port
      expect(port).toBeGreaterThan(1024)

      // a GIS connects with what the window shows: host and port
      const shown = page.locator('.card--connections')
      await expect(shown).toContainText('127.0.0.1')
      await expect(shown).toContainText(String(port))
      const uri = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`
      const { Client } = await import('pg')
      const gis = new Client({ connectionString: uri })
      await gis.connect()
      expect((await gis.query('select 1 as one')).rows).toEqual([{ one: 1 }])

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
      await page.screenshot({
        path: test.info().outputPath('window-paused.png'),
      })
      // the database and the socket stay: a GIS keeps its connection
      expect((await gis.query('select 1 as one')).rows).toEqual([{ one: 1 }])
      await gis.end()

      // resuming: the shapes are read anew, and the status is what it was
      await page.getByRole('button', { name: 'Resume syncing' }).click()
      await expect(state).toHaveText('Up to date', { timeout: 60_000 })

      // closing the window is not quitting: the agent goes on serving
      const agent = up.supervisor.status!.pid
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]!.close(),
      )
      await expect.poll(() => isVisible(app)).toBe(false)
      expect(app.process().exitCode).toBeNull()
      expect(isAlive(agent)).toBe(true)
      expect(await lockHolder(dataDir)).toBe(agent)

      // and the window comes back, told as before
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]!.show(),
      )
      await expect.poll(() => isVisible(app)).toBe(true)
      await expect(state).toHaveText('Up to date')

      // quitting ends the agent first; the lock on the data directory goes
      await quitShell(app)
      await expect.poll(() => isAlive(agent), { timeout: 30_000 }).toBe(false)
      expect(await lockHolder(dataDir)).toBeNull()
    } finally {
      await app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })

  test('says why the agent did not start, and does not try again on its own', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ps-companion-refused-'))
    const { app } = await startShell(scratch, {
      PS_PASSWORD: undefined,
    })
    try {
      const page = await itsWindow(app)
      const state = page.locator('.state')
      // the state in the badge, the agent's reason in a line of its own
      await expect(state).toHaveText('Not started')
      await expect(page.locator('.why')).toHaveText(noPassword)
      await expect(
        page.getByText(
          'The agent did not start, and is not started again on its own.',
        ),
      ).toBeVisible()
      // not started again on its own
      await page.waitForTimeout(3_000)
      expect(await viewOf(page)).toMatchObject({
        supervisor: { phase: 'refused', restarts: 0, status: null },
      })

      // asked to, it is started once more — and says the same again
      expect(await refusals(page)).toBe(1)
      await page.getByRole('button', { name: 'Restart agent' }).click()
      await expect.poll(() => refusals(page), { timeout: 30_000 }).toBe(2)
      await expect(state).toHaveText('Not started')
      await expect(page.locator('.why')).toHaveText(noPassword)
      expect(await viewOf(page)).toMatchObject({
        supervisor: { phase: 'refused', restarts: 0 },
      })
      await quitShell(app)
    } finally {
      await app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })

  test('says so while another agent holds the data directory, and starts anew once it is gone', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'ps-companion-held-'))
    // this test is the other agent: it holds the data directory before the
    // shell comes
    const release = await acquireLock(join(scratch, 'data'))
    const { app, dataDir } = await startShell(scratch)
    try {
      const page = await itsWindow(app)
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
      await quitShell(app)
    } finally {
      await release()
      await app.close().catch(() => undefined)
      await rm(scratch, { recursive: true, force: true })
    }
  })
})
