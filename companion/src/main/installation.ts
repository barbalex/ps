import { join } from 'node:path'

/**
 * What an installed companion is told by where it runs — and a checkout is
 * not (local-postgis-sync-proposal.md, §12, B, the fourth part). Three
 * things differ, and nothing else:
 *
 * - the addresses: a checkout speaks to the development stack; an installed
 *   companion to the app itself, at the web application's own addresses —
 *   held to them by the parity test (tests/companionParity.test.ts);
 * - the data directory: a checkout keeps it in its own folder (`data/`). An
 *   installed companion cannot write where the program lies — only an
 *   administrator can, and an update replaces it — and keeps it where the
 *   system keeps a user's application data;
 * - only an installed companion looks for a newer release (update.ts).
 *
 * Each address, and the directory, is overridden by its variable wherever
 * the companion runs. That is how the shell's check runs a packaged app
 * against the development stack (test/desktop/shell.spec.ts).
 *
 *   PS_AUTH_URL        the auth server: the sign-in, and the hour's token
 *   PS_ELECTRIC_URL    the sync service's shape endpoint
 *   PS_POSTGREST_URL   PostgREST, where the edits go
 *   PS_APP_ORIGIN      an Origin the auth server trusts
 *   PS_DATA_DIR        another data directory
 */

export type Addresses = {
  auth: string
  shape: string
  postgrest: string
  appOrigin: string
}

/** the development stack's, as the agent's script names them too (src/agent/main.ts) */
const DEVELOPMENT: Addresses = {
  auth: 'http://localhost:3003',
  shape: 'https://localhost:3001/v1/shape',
  postgrest: 'http://localhost:3002',
  appOrigin: 'http://localhost:5176',
}

/**
 * The app's own — the web application's, one for one: src/modules/
 * constants.ts and src/modules/authClient.ts.
 */
const PRODUCTION: Addresses = {
  auth: 'https://auth.promote-species.app',
  shape: 'https://sync.promote-species.app/v1/shape',
  postgrest: 'https://api.promote-species.app',
  appOrigin: 'https://promote-species.app',
}

type Env = Record<string, string | undefined>

/** what a variable says, where it says something: blank is as good as unset */
const said = (value: string | undefined): string | null => value?.trim() || null

/** the addresses a companion speaks to: its variable's, else its own */
export const addressesOf = (
  installed: boolean,
  env: Env = process.env,
): Addresses => {
  const own = installed ? PRODUCTION : DEVELOPMENT
  return {
    auth: said(env.PS_AUTH_URL) ?? own.auth,
    shape: said(env.PS_ELECTRIC_URL) ?? own.shape,
    postgrest: said(env.PS_POSTGREST_URL) ?? own.postgrest,
    appOrigin: said(env.PS_APP_ORIGIN) ?? own.appOrigin,
  }
}

/** what the system is, and what it told about itself */
export type System = {
  platform: string
  /** the user's home directory */
  home: string
  /** Linux: XDG_DATA_HOME, where the desktop set it */
  xdgDataHome?: string
  /** Windows: LOCALAPPDATA, where the system set it */
  localAppData?: string
}

/**
 * Where the system keeps a user's application data — in the system's own
 * spelling, whatever system this runs on. On Windows the local one and not
 * the profile's roaming one: a database grows to gigabytes, and must not
 * travel with a login.
 */
export const dataHomeOf = ({
  platform,
  home,
  xdgDataHome,
  localAppData,
}: System): string => {
  if (platform === 'win32')
    return said(localAppData) ?? `${home}\\AppData\\Local`
  if (platform === 'darwin') return `${home}/Library/Application Support`
  return said(xdgDataHome) ?? `${home}/.local/share`
}

/** an installed companion's data directory, under the name it keeps its user data in */
export const installedDataDir = (system: System): string =>
  join(dataHomeOf(system), 'ps-companion', 'data')
