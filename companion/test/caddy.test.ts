import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { caddyDataDir, caddyRootCert } from '../src/agent/caddy.ts'

const SHAPE = 'https://localhost:3001/v1/shape'

describe('where Caddy keeps its files', () => {
  const home = '/home/me'

  it('on Linux, in ~/.local/share — and where XDG_DATA_HOME names', () => {
    expect(caddyDataDir({ platform: 'linux', home })).toBe(
      join(home, '.local', 'share', 'caddy'),
    )
    expect(
      caddyDataDir({ platform: 'linux', home, xdgDataHome: '/data/me' }),
    ).toBe(join('/data/me', 'caddy'))
  })

  it('on macOS, in Application Support — not under ~/.local/share', () => {
    expect(caddyDataDir({ platform: 'darwin', home })).toBe(
      join(home, 'Library', 'Application Support', 'Caddy'),
    )
    // what the desktop names comes first, there as everywhere
    expect(
      caddyDataDir({ platform: 'darwin', home, xdgDataHome: '/data/me' }),
    ).toBe(join('/data/me', 'caddy'))
  })

  it('on Windows, in %AppData% — and nowhere where the system named none', () => {
    const roaming = join('C:\\Users\\me', 'AppData', 'Roaming')
    const system = { platform: 'win32', home: 'C:\\Users\\me' }
    expect(caddyDataDir({ ...system, appData: roaming })).toBe(
      join(roaming, 'Caddy'),
    )
    expect(caddyDataDir(system)).toBeNull()
    // a variable that says nothing is as good as one that is not set
    expect(caddyDataDir({ ...system, appData: ' ' })).toBeNull()
  })
})

describe('the root of the development stack’s sync proxy', () => {
  const made: string[] = []
  /** a home directory of this run's, on macOS */
  const aHome = () => {
    const home = mkdtempSync(join(tmpdir(), 'ps companion-caddy-'))
    made.push(home)
    return home
  }
  afterEach(() => {
    for (const home of made) rmSync(home, { recursive: true, force: true })
  })
  const rootOf = (home: string) =>
    join(
      home,
      'Library',
      'Application Support',
      'Caddy',
      'pki',
      'authorities',
      'local',
      'root.crt',
    )

  it('is found on macOS where Caddy keeps it', () => {
    const home = aHome()
    mkdirSync(join(rootOf(home), '..'), { recursive: true })
    writeFileSync(rootOf(home), 'a root')
    expect(caddyRootCert(SHAPE, { platform: 'darwin', home })).toBe(
      rootOf(home),
    )
  })

  it('is none where Caddy made none', () => {
    expect(
      caddyRootCert(SHAPE, { platform: 'darwin', home: aHome() }),
    ).toBeNull()
  })

  it('is none for a server with a certificate of its own', () => {
    const home = aHome()
    mkdirSync(join(rootOf(home), '..'), { recursive: true })
    writeFileSync(rootOf(home), 'a root')
    expect(
      caddyRootCert('https://sync.example.org/v1/shape', {
        platform: 'darwin',
        home,
      }),
    ).toBeNull()
  })
})
