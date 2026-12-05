import { BrowserWindow, shell } from 'electron'
import { guideAddress } from './outside.ts'

/**
 * The companion's window: small, and separate from the web application
 * (local-postgis-sync-proposal.md, §6). It is sandboxed, with context
 * isolation and without Node; it reaches the main process through the one
 * bridge of preload.ts. Nothing opens a new window, and nothing navigates
 * away: the window shows the companion's own pages and no other. One link
 * leads out — to the tester's guide —, and the desktop's browser opens it.
 */

export type WindowOptions = {
  preload: string
  icon: string
  /** in development: the Vite server's; else `page` is loaded from disk */
  url: string | undefined
  page: string
  title: string
}

export const createWindow = ({
  preload,
  icon,
  url,
  page,
  title,
}: WindowOptions): BrowserWindow => {
  const window = new BrowserWindow({
    width: 760,
    height: 680,
    show: false,
    icon,
    title,
    autoHideMenuBar: true,
    webPreferences: {
      preload,
      // the Electron security recommendations, one by one
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
    },
  })
  // Nothing opens a new window from the companion's pages. The one link out
  // — to the tester's guide — goes to the desktop's browser, and nowhere
  // else (outside.ts says which address is the guide's)
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (guideAddress(url) !== null) {
      shell.openExternal(url).catch(() => undefined)
    }
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  if (url) void window.loadURL(url)
  else void window.loadFile(page)
  return window
}
