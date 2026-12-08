import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'

/**
 * Whether the companion starts with the computer — off by default, and the
 * user's choice (local-postgis-sync-proposal.md, §6: "disabled by default").
 * Without Electron: a test hands in directories and a login item of its own,
 * and index.ts hands in the real ones.
 *
 * Linux: an entry of the freedesktop autostart specification, in
 * `$XDG_CONFIG_HOME/autostart` — `~/.config/autostart` where the desktop
 * names none —, which the desktop starts at every login. The companion
 * writes it, and reads it as the desktop left it: one the user turned off
 * in the desktop's own settings (GNOME Tweaks, KDE's Autostart page) carries
 * `Hidden=true` or `X-GNOME-Autostart-enabled=false`, and is off.
 *
 * macOS and Windows: the app's login item, as Electron keeps it — handed in
 * as `loginItems`, for only the main process may ask for it. Windows starts
 * the companion with `--hidden`, as the Linux entry does; a Mac opens the
 * app, and says in its login item whether it did.
 */

/** the entry's file name: the companion's own, as its installer's entry is named */
export const AUTOSTART_ENTRY = 'ps-gis-companion.desktop'
/** what starts the companion without a window (index.ts) */
const HIDDEN = '--hidden'

/** what the entry says of itself — a desktop shows it beside the name —, in the companion's languages */
const COMMENTS = {
  en: 'Keeps the copy of your promote-species.app data on this computer synchronized',
  de: 'Hält die Kopie deiner Daten von promote-species.app auf diesem Computer synchron',
  fr: 'Garde synchronisée la copie de tes données de promote-species.app sur cet ordinateur',
  it: 'Mantiene sincronizzata la copia dei tuoi dati di promote-species.app su questo computer',
} as const

/** the entry as a desktop reads it */
export const entryText = ({
  executable,
  name,
  icon,
}: {
  executable: string
  name: string
  icon: string
}): string =>
  [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${name}`,
    `Comment=${COMMENTS.en}`,
    `Comment[de]=${COMMENTS.de}`,
    `Comment[fr]=${COMMENTS.fr}`,
    `Comment[it]=${COMMENTS.it}`,
    // quoted, for a path may hold spaces — an installer's "PS GIS companion"
    `Exec="${executable.replaceAll('"', '\\"')}" ${HIDDEN}`,
    `Icon=${icon}`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n')

/** the entry's keys, in its main group: a later line says over an earlier one */
const keysOfEntry = (text: string): Map<string, string> => {
  const keys = new Map<string, string>()
  let main = false
  for (const line of text.split('\n')) {
    const named = /^\s*\[([^\]]*)\]\s*$/.exec(line)
    if (named !== null) {
      main = named[1] === 'Desktop Entry'
      continue
    }
    const at = line.indexOf('=')
    // keys are as the specification spells them
    if (!main || at < 1) continue
    keys.set(line.slice(0, at).trim(), line.slice(at + 1).trim())
  }
  return keys
}

/** whether the desktop turned the entry off in its own way */
const turnedOff = (text: string): boolean => {
  const keys = keysOfEntry(text)
  return (
    keys.get('Hidden')?.toLowerCase() === 'true' ||
    keys.get('X-GNOME-Autostart-enabled')?.toLowerCase() === 'false'
  )
}

const isMissing = (error: unknown): boolean =>
  (error as { code?: unknown }).code === 'ENOENT'

/** how the switch stands, and how it is turned: one platform's way */
type Way = {
  read(): Promise<boolean>
  set(on: boolean): Promise<boolean>
}

const throughEntry = ({
  home,
  xdgConfigHome,
  executable,
  name,
  icon,
}: {
  home: string
  xdgConfigHome: string | undefined
  executable: string
  name: string
  icon: string
}): Way => {
  // as the specification says: an absolute directory, else the one at home
  const config =
    xdgConfigHome !== undefined && isAbsolute(xdgConfigHome) ?
      xdgConfigHome
    : join(home, '.config')
  const path = join(config, 'autostart', AUTOSTART_ENTRY)
  return {
    async read() {
      let text: string
      try {
        text = await readFile(path, 'utf8')
      } catch (error) {
        // no entry: off. Anything else is the error it is
        if (isMissing(error)) return false
        throw error
      }
      return !turnedOff(text)
    },
    async set(on) {
      if (!on) {
        await rm(path, { force: true })
        return false
      }
      await mkdir(dirname(path), { recursive: true })
      // written in one step, where it belongs (keptFile.ts)
      const partial = `${path}.tmp`
      await writeFile(partial, entryText({ executable, name, icon }))
      await rename(partial, path)
      return true
    },
  }
}

/** the app's login item on macOS and Windows, as Electron keeps it (index.ts) */
export type LoginItems = {
  get(options?: { args?: string[] }): { openAtLogin: boolean }
  set(settings: { openAtLogin: boolean; args?: string[] }): void
}

const throughLoginItem = (loginItems: LoginItems, hidden: boolean): Way => {
  // asked of the item as it was set, or it would not be found
  const stand = () =>
    (hidden ? loginItems.get({ args: [HIDDEN] }) : loginItems.get()).openAtLogin
  return {
    read: async () => stand(),
    async set(on) {
      loginItems.set({ openAtLogin: on, ...(hidden ? { args: [HIDDEN] } : {}) })
      return stand()
    },
  }
}

export type StartUpOptions = {
  platform: NodeJS.Platform
  /** the executable that starts the companion: its own, as it runs */
  executable: string
  /** what a desktop calls the entry, and the icon it shows with it */
  name: string
  icon: string
  /** Linux: where the entry goes — the directory the desktop names, and the home directory */
  home?: string
  xdgConfigHome?: string
  /** macOS and Windows: the app's login item, as Electron keeps it */
  loginItems?: LoginItems
}

export type StartUp = {
  /** the switch as it was last read — null where it was not read, or could not be */
  readonly on: boolean | null
  /** reads the switch where it stands */
  read(): Promise<boolean>
  /** turns it on or off, and says how it stands then */
  set(on: boolean): Promise<boolean>
}

export const createStartUp = (options: StartUpOptions): StartUp => {
  let known: boolean | null = null
  let way: Way
  if (options.platform === 'linux') {
    // nothing relative: where the entry goes is known absolutely, or not at all
    const named =
      options.xdgConfigHome !== undefined && isAbsolute(options.xdgConfigHome)
    if (options.home === undefined && !named) {
      throw new Error(
        'where the autostart entry goes is not known: no configuration directory and no home directory were given',
      )
    }
    way = throughEntry({
      home: options.home ?? '',
      xdgConfigHome: options.xdgConfigHome,
      executable: options.executable,
      name: options.name,
      icon: options.icon,
    })
  } else if (options.loginItems === undefined) {
    throw new Error(
      `on ${options.platform} the login item is the main process's to keep — hand it in (index.ts)`,
    )
  } else {
    way = throughLoginItem(options.loginItems, options.platform === 'win32')
  }
  return {
    get on() {
      return known
    },
    async read() {
      known = await way.read()
      return known
    },
    async set(on) {
      known = await way.set(on)
      return known
    },
  }
}

/**
 * Whether this start was the system's — the autostart entry on Linux, the
 * login item on macOS and Windows —, and not a person's: the companion then
 * keeps its window closed while there is a tray and a sign-in (index.ts).
 * `--hidden` is what the entry carries. A Mac says of its login item only
 * once, at the first asking — that answer is handed in.
 */
export const openedBySystem = (
  argv: readonly string[],
  wasOpenedAtLogin: boolean,
): boolean => argv.includes(HIDDEN) || wasOpenedAtLogin
