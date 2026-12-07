import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'

// The desktop entry a checkout puts where the desktop looks, on Linux — the
// one the task manager titles the window by: written into a home of the
// test's, and taken away again.

const run = promisify(execFile)
const companion = process.cwd()
const script = join(companion, 'scripts', 'desktopEntry.mjs')
const NAME = 'ps-gis-companion'
const electron = join(companion, 'node_modules', 'electron', 'dist', 'electron')

let home: string | null = null
afterEach(async () => {
  if (home !== null) await rm(home, { recursive: true, force: true })
  home = null
})

/** the script's, with a home of its own: XDG_DATA_HOME is where it looks */
const desktopEntry = async (...args: string[]) => {
  home ??= await mkdtemp(join(tmpdir(), 'ps-companion-entry-'))
  const { stdout } = await run(process.execPath, [script, ...args], {
    env: { ...process.env, XDG_DATA_HOME: home },
  })
  return stdout
}

const entryOf = () => join(home!, 'applications', `${NAME}.desktop`)

describe('the desktop entry of a checkout', () => {
  // The entry is Linux's: on another system the script has nothing to put,
  // and the three that run it are not made
  if (process.platform === 'linux') {
    it('is put where the desktop looks, starting the built shell of this checkout', async () => {
      expect(await desktopEntry('--', '--no-sandbox')).toContain(
        'the desktop entry is at',
      )
      const entry = await readFile(entryOf(), 'utf8')
      expect(entry).toContain('Name=PS GIS companion\n')
      // the window asks for this name as its class and app id (src/main/index.ts)
      expect(entry).toContain(`StartupWMClass=${NAME}\n`)
      // quoted only where a space or one of Exec's reserved characters needs it
      expect(entry).toContain(`Exec=${electron} ${companion} --no-sandbox\n`)
      expect(entry).toContain(`Icon=${join(companion, 'build', 'icon.png')}\n`)
      expect(existsSync(join(companion, 'build', 'icon.png'))).toBe(true)
      // the binary itself is not looked for: where none is downloaded, the
      // entry still names it — the continuous integration downloads none
    })

    it('takes only what it is given for Electron — and nothing without `--`', async () => {
      await desktopEntry()
      expect(await readFile(entryOf(), 'utf8')).toContain(
        `Exec=${electron} ${companion}\n`,
      )
    })

    it('is taken away on request — and quietly where there was none', async () => {
      expect(await desktopEntry('--remove')).toContain(
        'there was no desktop entry',
      )
      await desktopEntry('--')
      expect(await desktopEntry('--remove')).toContain(
        'took the desktop entry away',
      )
      await expect(readFile(entryOf())).rejects.toMatchObject({
        code: 'ENOENT',
      })
    })
  }

  it('is the one the window is titled by: the main process names it, and the entry names the class', async () => {
    const index = await readFile(
      join(companion, 'src', 'main', 'index.ts'),
      'utf8',
    )
    expect(index).toContain(`app.setDesktopName('${NAME}.desktop')`)
    const entry = await readFile(
      join(companion, 'build', `${NAME}.desktop`),
      'utf8',
    )
    // as an installer's entry is, which the packaging tool makes under that
    // name (test/packaging.test.ts): the executable, the icon and the class
    // are its name
    expect(entry).toContain(`Exec=${NAME}\n`)
    expect(entry).toContain(`Icon=${NAME}\n`)
    expect(entry).toContain(`StartupWMClass=${NAME}\n`)
    expect(entry).toContain('Name=PS GIS companion\n')
  })
})
