import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { hostname } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { caddyRootCert } from '../agent/caddy.ts'
import type { ToldResult } from '../agent/protocol.ts'
import { createApp, type App } from './app.ts'
import { CHANNELS, type CompanionView } from './bridge.ts'
import { createIdentity, SignedOutError } from './identity.ts'
import { addressesOf, installedDataDir } from './installation.ts'
import { createRemoval } from './dataRemoval.ts'
import { registerIpc } from './ipc.ts'
import { createKeptFile } from './keptFile.ts'
import { createLog, lineSplitter, type Log } from './logs.ts'
import { APP_NAME, languageOf, speak, speakingNow } from './state.ts'
import { createStartUp, openedBySystem, type LoginItems } from './startUp.ts'
import { createSupervisor, type AgentProcess } from './supervisor.ts'
import { createTray, type TrayHandle } from './tray.ts'
import { askReleases } from './update.ts'
import { createElectronVault } from './vault.ts'
import { createWindow } from './window.ts'

/**
 * The Electron main process of the desktop companion — phase B of
 * local-postgis-sync-proposal.md, §6 and §8: a tray, a window, the sign-in,
 * and the agent in a process of its own. It holds no database: the agent
 * alone opens the local database and listens on loopback. It holds the
 * device credential (vault.ts, identity.ts): the agent asks it for the
 * session and for tokens over the channel. This starts the agent, speaks the
 * local protocol to it (src/agent/protocol.ts), and shows what it reports.
 *
 *   npm run desktop       from the sources, as `npm start` runs the agent
 *   PS_AUTH_URL           the auth server (the development stack's by default)
 *   PS_PASSWORD_STORE     which secret service keeps the key, on Linux (below)
 *   PS_DATA_DIR           another data directory than the package's `data/`
 *   PS_LANGUAGE           the language the companion speaks — en, de, fr, it
 *                         — instead of the desktop's
 *   --hidden              this start was the system's — the autostart entry
 *                         on Linux, the login item on Windows: the window
 *                         stays closed while someone is signed in and there
 *                         is a tray (startUp.ts)
 *
 * An installed companion — from an installer, not from a checkout — differs
 * in three things: it speaks to the app itself, it keeps its database where
 * the system keeps a user's data, and it looks for a newer release
 * (installation.ts, update.ts). The variables above override the first two
 * wherever it runs.
 */

// dist/main in a build and in development alike: electron-vite bundles there
const here = dirname(fileURLToPath(import.meta.url))
const packageDir = join(here, '..', '..')
const agentEntry = join(packageDir, 'src', 'agent', 'main.ts')
// the application's own rose (scripts/icons.py): the window's and the tray's
const icon = join(packageDir, 'build', 'icon.png')
const trayIcon = join(packageDir, 'build', 'tray.png')
const userData = app.getPath('userData')
/**
 * Whether this companion came from an installer: then it is one of the
 * releases, and what it speaks to and where it keeps its database are
 * installation.ts's — and not the development stack's, nor this package's
 * folder, which only an administrator can write where it is installed.
 */
const installed = app.isPackaged
const addresses = addressesOf(installed)
/** this computer, as installation.ts reads it */
const system = {
  platform: process.platform,
  home: app.getPath('home'),
  xdgDataHome: process.env.XDG_DATA_HOME,
  localAppData: process.env.LOCALAPPDATA,
}
/**
 * Where the agent keeps its database — PS_DATA_DIR, else the package's own
 * `data/` in a checkout (the script uses that too: the agent's own default),
 * and in an installed companion the system's place for a user's data. The
 * main process names it, and always hands it to the agent: so the window can
 * show what is there, and remove it, before any agent ran (app.ts,
 * dataRemoval.ts).
 */
const dataDir = resolve(
  process.env.PS_DATA_DIR?.trim() ||
    (installed ? installedDataDir(system) : join(packageDir, 'data')),
)

/**
 * Which secret service keeps the key of the sign-in (vault.ts), on Linux:
 * `auto` is Electron's own choice, `basic` is none — as the two runs of the
 * shell's check need it (test/desktop/shell.spec.ts).
 *
 * Playwright starts Electron with `--password-store=basic` — its loader
 * does, so that no test touches the desktop's key store — and appends it
 * last, where it wins over one given as an argument. Electron chooses the
 * store when it is first asked, after this process has started: `auto` takes
 * the switch away again, and the desktop's own store stands, as it does
 * without Playwright.
 */
const passwordStore = process.env.PS_PASSWORD_STORE?.trim()
if (passwordStore === 'auto') app.commandLine.removeSwitch('password-store')
else if (passwordStore === 'basic')
  app.commandLine.appendSwitch('password-store', 'basic')

/**
 * What the window is called on the desktop (Linux): a window manager titles
 * a window by the desktop entry its class matches — and the task manager
 * said "electron", the name of a checkout's binary. Since, the window asks
 * for `ps-gis-companion` as its class and as its Wayland app id. Nothing
 * else changes with it — not where the user data lives. An installer's entry
 * is made under that name (build/electron-builder.yml, from `desktopName` in
 * package.json, which says the same); a checkout puts a copy where the
 * desktop looks, once (`npm run desktop:entry`, README, "The shell") —
 * without one, the task manager says "ps-gis-companion".
 */
app.setDesktopName('ps-gis-companion.desktop')

/**
 * The agent as the supervisor sees it: Electron's own binary as the Node it
 * brings — one runtime for both — started with a channel, its output to the
 * log. It runs from its files as the script does; nothing of it is bundled.
 * The main process names the data directory (`dataDir`, below) and hands it
 * to the agent; the flags are the run's — none for the agent that serves,
 * `--inspect-data` or `--remove-data` for its one run over the directory
 * (dataRemoval.ts).
 */
const spawnAgent = (log: Log, flags: string[] = []): AgentProcess => {
  // The development stack's certificate, where it is the one spoken to. The
  // agent as a script starts itself again to get it (caddy.ts); here it is
  // set before it starts — the channel would not survive a second start.
  const cert =
    process.env.NODE_EXTRA_CA_CERTS ? null : caddyRootCert(addresses.shape)
  const child = spawn(
    process.execPath,
    [agentEntry, '--data-dir', dataDir, ...flags],
    {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        // the addresses are decided here (installation.ts): left alone, the
        // agent would take the development stack's for its own (main.ts)
        PS_AUTH_URL: addresses.auth,
        PS_ELECTRIC_URL: addresses.shape,
        PS_POSTGREST_URL: addresses.postgrest,
        PS_APP_ORIGIN: addresses.appOrigin,
        ...(cert ? { NODE_EXTRA_CA_CERTS: cert } : {}),
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    },
  )
  for (const [stream, pipe] of [
    ['stdout', child.stdout],
    ['stderr', child.stderr],
  ] as const) {
    if (pipe === null) continue
    const output: NonNullable<ChildProcess['stdout']> = pipe
    const lines = lineSplitter()
    output.setEncoding('utf8')
    output.on('data', (chunk: string) => {
      for (const line of lines(chunk)) log.line(stream, line)
    })
    output.on('end', () => {
      for (const line of lines('', true)) log.line(stream, line)
    })
  }
  return {
    pid: child.pid,
    on: ((event: string, listener: (...args: unknown[]) => void) => {
      child.on(event, listener as never)
      return child
    }) as AgentProcess['on'],
    send: (message) => child.send(message as never),
    kill: (signal) => child.kill(signal),
  } satisfies AgentProcess
}

let companion: App | null = null
/** the quit under way: the agent is ended, then the app goes */
let quitting: Promise<void> | null = null

const start = async () => {
  // the companion's language, before anything is made that says a word: the
  // desktop's, as Electron knows it once it is ready — or PS_LANGUAGE
  speak(languageOf(process.env.PS_LANGUAGE?.trim() || app.getLocale()))
  const log = createLog({ file: join(userData, 'logs', 'agent.log') })
  // the sign-in is the user's, made in the browser; the credential is kept
  // where the operating system can lock it — or not at all (vault.ts)
  const identity = createIdentity({
    authUrl: addresses.auth,
    // what this computer says it is, as the consent page shows it
    deviceName: hostname().trim().slice(0, 60) || 'companion',
    vault: await createElectronVault(userData),
    dir: userData,
    openExternal: (url) => shell.openExternal(url),
    fetch: (url, init) => fetch(url, init),
  })
  const supervisor = createSupervisor(() => spawnAgent(log), {
    // what the agent asks for (protocol.ts): the session, and the hour's token
    answer: async (what): Promise<ToldResult> => {
      try {
        if (what === 'session') {
          return { ok: true, result: await identity.session() }
        }
        return { ok: true, result: await identity.token() }
      } catch (error) {
        return error instanceof SignedOutError ?
            { ok: false, error: error.message, cause: 'signed-out' }
          : {
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            }
      }
    },
  })
  let tray: TrayHandle | null = null
  try {
    tray = createTray({
      icon: trayIcon,
      onClick: (id) => companion?.trayAction(id),
    })
  } catch (error) {
    // a desktop without a place for one: the window is the companion then
    console.warn('no tray:', error instanceof Error ? error.message : error)
  }

  // a Mac says of its login item whether it opened the app only once, at the
  // first asking (Electron) — so that is asked first of all
  const atLogin =
    process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin
  /** this start was the system's — the autostart entry, the login item —, and not a person's */
  const byTheSystem = openedBySystem(process.argv, atLogin)

  // the app's login item on macOS and Windows, as Electron keeps it (startUp.ts)
  const loginItems: LoginItems | undefined =
    process.platform === 'darwin' || process.platform === 'win32' ?
      {
        get: (options) => app.getLoginItemSettings(options),
        set: (settings) => app.setLoginItemSettings(settings),
      }
    : undefined
  /** whether the companion starts with the computer: installed companions alone are offered it */
  const startUp =
    installed ?
      createStartUp({
        platform: process.platform,
        home: app.getPath('home'),
        xdgConfigHome: process.env.XDG_CONFIG_HOME,
        // the executable that runs now: what the entry starts
        executable: process.execPath,
        name: APP_NAME,
        // as the installer's icon is named (electron-builder.yml)
        icon: 'ps-gis-companion',
        ...(loginItems === undefined ? {} : { loginItems }),
      })
    : undefined

  const window = createWindow({
    preload: join(here, '..', 'preload', 'index.cjs'),
    icon,
    url: process.env.ELECTRON_RENDERER_URL,
    page: join(here, '..', 'renderer', 'index.html'),
    title: APP_NAME,
  })
  /**
   * Whether the page is drawn: a window is shown at the earliest then. A
   * start by the system — the autostart entry on Linux, the login item on
   * macOS and Windows — leaves it closed where there is a tray: the
   * companion works on, and the window opens from there, or where nobody is
   * signed in (app.ts).
   */
  let ready = false
  window.once('ready-to-show', () => {
    ready = true
    if (!byTheSystem || tray === null) window.show()
  })
  const showWindow = () => {
    // asked for before the page is drawn: once it is
    if (!ready) {
      window.once('ready-to-show', showWindow)
      return
    }
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }

  companion = createApp({
    supervisor,
    identity,
    startedHidden: byTheSystem,
    // whether the companion starts with the computer: offered by an installed
    // companion alone, for a checkout is started by no desktop (startUp.ts)
    ...(startUp === undefined ? {} : { startUp }),
    // the agent's one run over the data directory, started as the agent is
    removal: createRemoval((flags) => spawnAgent(log, flags)),
    // the file the waiting edits are kept in: the desktop is asked where, and which (keptFile.ts)
    keptFile: createKeptFile({
      askWhere: (name) =>
        dialog
          .showSaveDialog(window, {
            defaultPath: name,
            filters: [{ name: 'JSON', extensions: ['json'] }],
          })
          // cancelled, or no file named: nothing
          .then((answer) =>
            answer.canceled || !answer.filePath ? null : answer.filePath,
          ),
      askWhich: () =>
        dialog
          .showOpenDialog(window, {
            properties: ['openFile'],
            filters: [{ name: 'JSON', extensions: ['json'] }],
          })
          .then((answer) => answer.filePaths[0] ?? null),
    }),
    dataDir,
    log,
    tray,
    showWindow,
    openPath: (path) => shell.openPath(path),
    quit: () => app.quit(),
    info: {
      version: app.getVersion(),
      electron: process.versions.electron ?? '',
      node: process.versions.node ?? '',
      platform: `${process.platform} ${process.arch}`,
      language: speakingNow(),
      installed,
    },
    // Only a companion from an installer is one of the releases: a
    // checkout's version is nobody's, so there nobody asks (update.ts)
    ...(installed ?
      {
        askForUpdate: () =>
          askReleases({
            own: app.getVersion(),
            system: `${process.platform}-${process.arch}`,
            fetch: (url, init) => fetch(url, init),
          }),
      }
    : {}),
    tell: (view: CompanionView) => {
      if (!window.isDestroyed()) window.webContents.send(CHANNELS.view, view)
    },
  })
  // only the companion's own window reaches a handler: no other page has one
  registerIpc(
    ipcMain,
    companion.bridge,
    (event) =>
      (event as { sender?: { id: number } }).sender?.id ===
      window.webContents.id,
  )
  companion.start()

  // Closing the window is not quitting: with a tray the companion goes on
  // syncing, and a GIS keeps its connection. Without one there is no way
  // back to the window, so closing it ends the app.
  window.on('close', (event) => {
    if (tray === null || quitting !== null) return
    event.preventDefault()
    window.hide()
  })
  app.on('window-all-closed', () => {
    if (tray === null) app.quit()
  })
  app.on('activate', showWindow)
}

// Quitting ends the agent first — as gently as it lets itself be — and then
// the app. The agent holds the database and the lock on its directory; left
// to notice its channel closing (main.ts), it ends the same way, only later.
app.on('before-quit', (event) => {
  if (quitting !== null || companion === null) return
  event.preventDefault()
  quitting = companion
    .prepareQuit()
    .catch((error: unknown) => console.error(error))
    // asked for again outside this quit, never inside it. A quit the system
    // asks for — SIGTERM at logout, the desktop's own Quit — is still on the
    // stack while this handler runs, and with no agent to end the promise is
    // done at once: asked again right there, Electron takes the answer of
    // the quit cancelled here — the window closed, the app stayed. Found
    // with SIGTERM to a signed-out shell
    .then(() => new Promise<void>((resolve) => setImmediate(resolve)))
    .then(() => app.quit())
})

// one companion per desktop session: a second start shows the window
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.show()
      window.focus()
    }
  })
  app
    .whenReady()
    .then(start)
    .catch((error: unknown) => {
      console.error(error)
      app.quit()
    })
}
