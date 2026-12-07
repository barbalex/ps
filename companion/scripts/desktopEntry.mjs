import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

/**
 * The companion's desktop entry, put where the desktop looks — for a
 * checkout, on Linux.
 *
 * A window manager titles a window by the desktop entry whose name is the
 * window's class (src/main/index.ts: app.setDesktopName) — so the task
 * manager says "PS GIS companion", not "electron". An installer's entry is
 * made by the packaging tool under that name (build/electron-builder.yml);
 * build/ps-gis-companion.desktop says what it is, and from a checkout this
 * puts a copy where the desktop keeps a user's own entries,
 * `$XDG_DATA_HOME/applications` — `~/.local/share/applications` —, with Exec
 * starting the built shell of this checkout (`npm run build` makes it) and
 * Icon its rose:
 *
 *   npm run desktop:entry -- --no-sandbox    what follows `--` reaches Electron
 *   npm run desktop:entry -- --remove        takes the entry away again
 *
 * Nothing of the desktop's is changed besides that one file.
 */

/** the name of the entry, the window's class and app id — one with the other */
const NAME = 'ps-gis-companion'

const companion = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)

if (process.platform !== 'linux') {
  console.log('a desktop entry is a Linux thing: nothing to put here')
} else {
  const applications = join(
    process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'),
    'applications',
  )
  const entry = join(applications, `${NAME}.desktop`)

  if (args.includes('--remove')) {
    const wasThere = await stat(entry).then(
      () => true,
      () => false,
    )
    if (wasThere) await rm(entry)
    console.log(
      wasThere ?
        `took the desktop entry away: ${entry}`
      : `there was no desktop entry to take away: ${entry}`,
    )
  } else {
    // the arguments are the shell's; `npm run` passes what follows its `--`
    const forElectron = args.filter((arg) => arg !== '--')
    /** Desktop Entry's Exec quotes what holds a space or one of its reserved characters */
    const quoted = (arg) =>
      /[\s"<>'\\&|;$*?#()`~]/.test(arg) ?
        `"${arg.replaceAll('"', '\\"')}"`
      : arg
    const exec = [
      quoted(join(companion, 'node_modules', 'electron', 'dist', 'electron')),
      quoted(companion),
      ...forElectron.map(quoted),
    ].join(' ')
    const written = (
      await readFile(join(companion, 'build', `${NAME}.desktop`), 'utf8')
    )
      .replace(/^Exec=.*$/m, `Exec=${exec}`)
      .replace(/^Icon=.*$/m, `Icon=${join(companion, 'build', 'icon.png')}`)
    await mkdir(applications, { recursive: true })
    await writeFile(entry, written)
    console.log(
      `the desktop entry is at ${entry}: the task manager titles the window "PS GIS companion" from the next start.`,
    )
    console.log(
      'it starts the built shell of this checkout (npm run build); npm run desktop:entry -- --remove takes it away.',
    )
  }
}
