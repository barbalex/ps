import { existsSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'

/** what a variable says, where it says something: blank is as good as unset */
const said = (value: string | undefined): string | null => value?.trim() || null

/** what the system is, and what it told about itself */
export type System = {
  platform: string
  /** the user's home directory */
  home: string
  /** XDG_DATA_HOME: where a desktop names its data directory — on every system, as Caddy reads it */
  xdgDataHome?: string
  /** Windows: AppData, where the system keeps a user's roaming data */
  appData?: string
}

/**
 * Where Caddy keeps its files, by Caddy's own rule (storage.go, AppDataDir):
 * what XDG_DATA_HOME names, on every system; else the system's place for a
 * user's data under Caddy's name — %AppData%\Caddy on Windows,
 * ~/Library/Application Support/Caddy on macOS, ~/.local/share/caddy
 * elsewhere. Null where Windows named no AppData.
 */
export const caddyDataDir = ({
  platform,
  home,
  xdgDataHome,
  appData,
}: System): string | null => {
  const named = said(xdgDataHome)
  if (named) return join(named, 'caddy')
  if (platform === 'win32') {
    const roaming = said(appData)
    return roaming ? join(roaming, 'Caddy') : null
  }
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'Caddy')
  }
  return join(home, '.local', 'share', 'caddy')
}

/**
 * The development stack's Electric proxy is HTTPS with Caddy's local
 * certificate. Node reads extra authorities at start only, so a process that
 * needs it gets it in its environment before it starts: the agent as a
 * script starts itself again with it (main.ts), and the Electron main
 * process sets it for the agent it starts (src/main/index.ts). A server
 * with a public certificate needs none of this.
 *
 * The root was looked for under ~/.local/share alone, which is Linux's place:
 * on macOS, where Caddy keeps it in Application Support, no agent trusted the
 * proxy, and every one stayed at "Syncing — 0 of 7 stages".
 */
export const caddyRootCert = (
  shapeUrl: string,
  system: System = {
    platform: platform(),
    home: homedir(),
    xdgDataHome: process.env.XDG_DATA_HOME,
    appData: process.env.AppData,
  },
): string | null => {
  if (new URL(shapeUrl).hostname !== 'localhost') return null
  const dir = caddyDataDir(system)
  if (dir === null) return null
  const root = join(dir, 'pki/authorities/local/root.crt')
  return existsSync(root) ? root : null
}
