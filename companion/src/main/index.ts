import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { caddyRootCert } from '../agent/caddy.ts'
import { createApp, type App } from './app.ts'
import { CHANNELS, type CompanionView } from './bridge.ts'
import { registerIpc } from './ipc.ts'
import { createLog, lineSplitter, type Log } from './logs.ts'
import { APP_NAME } from './state.ts'
import { createSupervisor, type AgentProcess } from './supervisor.ts'
import { createTray, type TrayHandle } from './tray.ts'
import { createWindow } from './window.ts'

/**
 * The Electron main process of the desktop companion — phase B of
 * local-postgis-sync-proposal.md, §6: a tray, a window, and the agent in a
 * process of its own. It holds no database: the agent alone opens the local
 * database and listens on loopback. This starts it, speaks the local
 * protocol to it (src/agent/protocol.ts), and shows what it reports.
 *
 *   npm run desktop       from the sources, as `npm start` runs the agent
 *   PS_PASSWORD=…         the development stack's sign-in (README)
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
 * The agent as the supervisor sees it: Electron's own binary as the Node it
 * brings — one runtime for both — started with a channel, its output to the
 * log. It runs from its files as the script does; nothing of it is bundled.
 * Where it keeps the database is its own choice (README) — unless
 * PS_DATA_DIR says: the development check of the shell runs against a
 * directory of its own.
 */
const spawnAgent = (log: Log): AgentProcess => {
  const shapeUrl =
    process.env.PS_ELECTRIC_URL ?? 'https://localhost:3001/v1/shape'
  // The development stack's certificate, where it is the one spoken to. The
  // agent as a script starts itself again to get it (caddy.ts); here it is
  // set before it starts — the channel would not survive a second start.
  const cert = process.env.NODE_EXTRA_CA_CERTS ? null : caddyRootCert(shapeUrl)
  const child = spawn(
    process.execPath,
    [
      agentEntry,
      ...(process.env.PS_DATA_DIR ?
        ['--data-dir', process.env.PS_DATA_DIR]
      : []),
    ],
    {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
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

const start = () => {
  const log = createLog({ file: join(userData, 'logs', 'agent.log') })
  const supervisor = createSupervisor(() => spawnAgent(log))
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

  const window = createWindow({
    preload: join(here, '..', 'preload', 'index.cjs'),
    icon,
    url: process.env.ELECTRON_RENDERER_URL,
    page: join(here, '..', 'renderer', 'index.html'),
    title: APP_NAME,
  })
  window.once('ready-to-show', () => window.show())
  const showWindow = () => {
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }

  companion = createApp({
    supervisor,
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
    },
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
