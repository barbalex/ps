import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  AUTOSTART_ENTRY,
  createStartUp,
  entryText,
  openedBySystem,
  type LoginItems,
} from '../../src/main/startUp.ts'

// Whether the companion starts with the computer (src/main/startUp.ts): off
// by default, the user's choice (local-postgis-sync-proposal.md, §6). Linux:
// an entry of the freedesktop autostart specification, over directories of
// this test's own; macOS and Windows: the login item, as a stand-in keeps it.

const EXECUTABLE = '/opt/PS GIS companion/ps-gis-companion'
const NAMED = {
  executable: EXECUTABLE,
  name: 'PS GIS companion',
  icon: 'ps-gis-companion',
}

let home: string
let xdg: string
beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'ps-start-up-home-'))
  xdg = await mkdtemp(join(tmpdir(), 'ps-start-up-xdg-'))
})
afterAll(async () => {
  await rm(home, { recursive: true, force: true })
  await rm(xdg, { recursive: true, force: true })
})

/** the switch on Linux, over this test's directories */
const onLinux = (changes: { xdgConfigHome?: string } = {}) =>
  createStartUp({ platform: 'linux', home, ...NAMED, ...changes })
/** where the desktop looks: the directory it names, else at home */
const theEntry = () => join(xdg, 'autostart', AUTOSTART_ENTRY)
const ownEntry = () => join(home, '.config', 'autostart', AUTOSTART_ENTRY)
/** the entry, as the companion writes it */
const written = () => entryText(NAMED)

describe('the entry a desktop starts at login', () => {
  it('is written as the specification says — the executable quoted, and the companion hidden', () => {
    expect(written()).toBe(
      [
        '[Desktop Entry]',
        'Type=Application',
        'Name=PS GIS companion',
        'Comment=Keeps the copy of your promote-species.app data on this computer synchronized',
        'Comment[de]=Hält die Kopie deiner Daten von promote-species.app auf diesem Computer synchron',
        'Comment[fr]=Garde synchronisée la copie de tes données de promote-species.app sur cet ordinateur',
        'Comment[it]=Mantiene sincronizzata la copia dei tuoi dati di promote-species.app su questo computer',
        `Exec="${EXECUTABLE}" --hidden`,
        'Icon=ps-gis-companion',
        'Terminal=false',
        'X-GNOME-Autostart-enabled=true',
        '',
      ].join('\n'),
    )
    // a quote in a path is escaped, as the specification says
    expect(
      entryText({
        ...NAMED,
        executable: '/opt/a "quoted" one/ps-gis-companion',
      }),
    ).toContain('Exec="/opt/a \\"quoted\\" one/ps-gis-companion" --hidden')
  })

  it('is off where none was written — and nothing is known before it was read', async () => {
    const startUp = onLinux({ xdgConfigHome: xdg })
    expect(startUp.on).toBeNull()
    expect(await startUp.read()).toBe(false)
    expect(startUp.on).toBe(false)
    // asked for nothing: no directory was made
    expect(await readdir(xdg)).toEqual([])
  })

  it('is on once written — where the desktop looks for it, which it names or not', async () => {
    const named = onLinux({ xdgConfigHome: xdg })
    expect(await named.set(true)).toBe(true)
    expect(named.on).toBe(true)
    expect(await readFile(theEntry(), 'utf8')).toBe(written())

    // no directory named: the one at home
    const own = onLinux()
    await own.set(true)
    expect(await readFile(ownEntry(), 'utf8')).toBe(written())

    // a directory named relatively is none: the specification wants an absolute one
    await onLinux({ xdgConfigHome: 'config' }).set(true)
    expect(await readdir(home)).toEqual(['.config'])

    // turned off: the entry is gone, and what it said with it
    expect(await named.set(false)).toBe(false)
    expect(named.on).toBe(false)
    expect(await readdir(join(xdg, 'autostart'))).toEqual([])
  })

  it('is off where the desktop turned it off in its own way — and on again once turned on from here', async () => {
    await mkdir(join(xdg, 'autostart'), { recursive: true })
    const startUp = onLinux({ xdgConfigHome: xdg })

    // GNOME's own switch, and the specification's — the value's case is not its own
    for (const turned of [
      'Hidden=true',
      'Hidden=TRUE',
      'X-GNOME-Autostart-enabled=false',
      'X-GNOME-Autostart-enabled=False',
    ]) {
      await writeFile(theEntry(), `${written()}\n${turned}\n`)
      expect(await startUp.read(), turned).toBe(false)
    }
    // a key of another group is not the entry's
    await writeFile(theEntry(), `${written()}\n[Other Action]\nHidden=true\n`)
    expect(await startUp.read()).toBe(true)
    // a key is named as it is: another one says nothing
    await writeFile(theEntry(), `${written()}\nhidden=true\n`)
    expect(await startUp.read()).toBe(true)

    // on from here: written anew, without what the desktop put into it
    expect(await startUp.set(true)).toBe(true)
    expect(await readFile(theEntry(), 'utf8')).toBe(written())
  })

  it('turned off, takes only its own file', async () => {
    await mkdir(join(xdg, 'autostart'), { recursive: true })
    const another = join(xdg, 'autostart', 'another-app.desktop')
    await writeFile(theEntry(), written())
    await writeFile(another, '[Desktop Entry]\nType=Application\n')
    const startUp = onLinux({ xdgConfigHome: xdg })
    await startUp.read()
    await startUp.set(false)
    expect((await readdir(join(xdg, 'autostart'))).sort()).toEqual([
      'another-app.desktop',
    ])
    expect(await readFile(another, 'utf8')).toBe(
      '[Desktop Entry]\nType=Application\n',
    )
    await rm(another)
  })

  it('is written nowhere relative: where it goes must be known', () => {
    expect(() =>
      createStartUp({ platform: 'linux', ...NAMED, xdgConfigHome: 'config' }),
    ).toThrow(/not known/)
  })
})

/** the app's login item as a stand-in keeps it: what it was asked, and what it answers */
const withLoginItem = (platform: 'darwin' | 'win32') => {
  const kept = { openAtLogin: false }
  const asked: [what: string, options: unknown][] = []
  const loginItems: LoginItems = {
    get: (options) => {
      asked.push(['get', options ?? null])
      return { openAtLogin: kept.openAtLogin }
    },
    set: (settings) => {
      asked.push(['set', settings])
      kept.openAtLogin = settings.openAtLogin
    },
  }
  const startUp = createStartUp({ platform, ...NAMED, loginItems })
  return { startUp, asked, kept }
}

describe('the login item of the app', () => {
  it('is asked on a Mac — without an argument to start by, for the system opens the app', async () => {
    const { startUp, asked, kept } = withLoginItem('darwin')
    expect(await startUp.read()).toBe(false)
    expect(await startUp.set(true)).toBe(true)
    expect(kept.openAtLogin).toBe(true)
    expect(await startUp.set(false)).toBe(false)
    expect(asked).toEqual([
      ['get', null],
      ['set', { openAtLogin: true }],
      ['get', null],
      ['set', { openAtLogin: false }],
      ['get', null],
    ])
  })

  it('is asked on Windows with --hidden, both ways', async () => {
    const { startUp, asked } = withLoginItem('win32')
    expect(await startUp.set(true)).toBe(true)
    expect(await startUp.read()).toBe(true)
    expect(asked).toEqual([
      ['set', { openAtLogin: true, args: ['--hidden'] }],
      ['get', { args: ['--hidden'] }],
      ['get', { args: ['--hidden'] }],
    ])
  })

  it('is asked of nothing where no stand-in is handed in', () => {
    // a platform with a login item, and none to ask: not from here
    expect(() => createStartUp({ platform: 'win32', ...NAMED })).toThrow(
      /login item/,
    )
  })
})

describe('a start by the system', () => {
  it('is one with --hidden on the command line — or a Mac saying its login item opened the app', () => {
    expect(openedBySystem([EXECUTABLE], false)).toBe(false)
    expect(openedBySystem([EXECUTABLE, '--hidden'], false)).toBe(true)
    expect(openedBySystem([EXECUTABLE], true)).toBe(true)
    expect(openedBySystem([], false)).toBe(false)
    // what looks like it is not it
    expect(openedBySystem([EXECUTABLE, '--hidden=yes'], false)).toBe(false)
  })
})
