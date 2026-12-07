import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  addressesOf,
  dataHomeOf,
  installedDataDir,
} from '../../src/main/installation.ts'

/** what a checkout speaks to: the development stack */
const DEVELOPMENT = {
  auth: 'http://localhost:3003',
  shape: 'https://localhost:3001/v1/shape',
  postgrest: 'http://localhost:3002',
  appOrigin: 'http://localhost:5176',
}

/** what an installed companion speaks to: the app itself */
const PRODUCTION = {
  auth: 'https://auth.promote-species.app',
  shape: 'https://sync.promote-species.app/v1/shape',
  postgrest: 'https://api.promote-species.app',
  appOrigin: 'https://promote-species.app',
}

describe('what a companion is told by where it runs', () => {
  it('a checkout speaks to the development stack', () => {
    expect(addressesOf(false, {})).toEqual(DEVELOPMENT)
  })

  it('an installed companion speaks to the app itself — and to nothing of the development stack', () => {
    const own = addressesOf(true, {})
    expect(own).toEqual(PRODUCTION)
    for (const address of Object.values(own)) {
      expect(address).toMatch(/^https:\/\//)
      expect(address).not.toContain('localhost')
    }
  })

  it('each address is overridden by its variable, wherever the companion runs', () => {
    const said = {
      PS_AUTH_URL: 'https://auth.example.org',
      PS_ELECTRIC_URL: 'https://sync.example.org/v1/shape',
      PS_POSTGREST_URL: 'https://api.example.org',
      PS_APP_ORIGIN: 'https://app.example.org',
    }
    const own = {
      auth: said.PS_AUTH_URL,
      shape: said.PS_ELECTRIC_URL,
      postgrest: said.PS_POSTGREST_URL,
      appOrigin: said.PS_APP_ORIGIN,
    }
    expect(addressesOf(true, said)).toEqual(own)
    expect(addressesOf(false, said)).toEqual(own)
    // one of them leaves the others where they are: the shell's check points
    // a packaged app at the development stack's PostgREST, and nothing else
    expect(
      addressesOf(true, { PS_POSTGREST_URL: 'http://localhost:3002' }),
    ).toEqual({ ...PRODUCTION, postgrest: 'http://localhost:3002' })
  })

  it('a variable that says nothing is as good as one that is not set', () => {
    expect(
      addressesOf(false, { PS_AUTH_URL: '', PS_POSTGREST_URL: '  ' }),
    ).toEqual(DEVELOPMENT)
  })
})

describe('where an installed companion keeps its database', () => {
  const home = '/home/me'

  it('on Linux, where the desktop keeps a user’s data — and ~/.local/share where it names none', () => {
    expect(dataHomeOf({ platform: 'linux', home })).toBe(
      '/home/me/.local/share',
    )
    expect(
      dataHomeOf({ platform: 'linux', home, xdgDataHome: '/data/me' }),
    ).toBe('/data/me')
    expect(
      installedDataDir({ platform: 'linux', home, xdgDataHome: '/data/me' }),
    ).toBe(join('/data/me', 'ps-companion', 'data'))
  })

  it('on macOS, in Application Support', () => {
    expect(installedDataDir({ platform: 'darwin', home })).toBe(
      join('/home/me/Library/Application Support', 'ps-companion', 'data'),
    )
  })

  it('on Windows, in the local data — never the roaming profile’s', () => {
    const local = 'C:\\Users\\me\\AppData\\Local'
    const system = { platform: 'win32', home: 'C:\\Users\\me' }
    expect(installedDataDir({ ...system, localAppData: local })).toBe(
      join(local, 'ps-companion', 'data'),
    )
    // where the system did not name it: the place it always has
    expect(dataHomeOf(system)).toBe(local)
    expect(dataHomeOf({ ...system, localAppData: '' })).toBe(local)
  })
})
