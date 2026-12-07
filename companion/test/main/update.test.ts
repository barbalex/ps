import { describe, expect, it } from 'vitest'

import {
  askReleases,
  isNewer,
  newestOf,
  versionOf,
  type Fetch,
  type Release,
} from '../../src/main/update.ts'

/** the installers as build/electron-builder.yml names them */
const MAC = 'ps-gis-companion-mac-arm64.dmg'
const WINDOWS = 'ps-gis-companion-win-x64.exe'
const DEB = 'ps-gis-companion-linux-amd64.deb'
const RPM = 'ps-gis-companion-linux-x86_64.rpm'

/** where the repository keeps a release's page and its files */
const AT = 'https://github.com/barbalex/ps/releases'

/** what the service tells of one release */
const published = (tag: string, files: string[] = [], more: object = {}) => ({
  tag_name: tag,
  draft: false,
  prerelease: false,
  html_url: `${AT}/tag/${tag}`,
  assets: files.map((name) => ({
    name,
    browser_download_url: `${AT}/download/${tag}/${name}`,
  })),
  ...more,
})

/** what a newer release is, as the window is told of it */
const newer: Release = {
  version: '0.1.1',
  address: `${AT}/download/companion-v0.1.1/${WINDOWS}`,
}

/** a service that answers with `answer` — and remembers what it was asked */
const service = (answer: unknown, status = 200) => {
  const asked: { url: string; headers: Record<string, string> }[] = []
  const fetch: Fetch = async (url, init) => {
    asked.push({ url, headers: init.headers })
    return { ok: status < 400, status, json: async () => answer }
  }
  return { fetch, asked }
}

describe('the version a tag names', () => {
  it('is the three numbers a companion’s tag holds', () => {
    expect(versionOf('companion-v0.1.0')).toEqual([0, 1, 0])
    expect(versionOf('companion-v2.0.13')).toEqual([2, 0, 13])
  })

  it('is none for every other tag', () => {
    for (const tag of [
      'v0.1.0',
      'companion-0.1.0',
      'companion-v0.1',
      'companion-v0.1.0-beta.1',
      'companion-v0.1.0.1',
      'ps-v0.1.0',
      '',
    ]) {
      expect(versionOf(tag), tag).toBeNull()
    }
  })
})

describe('whether a release is newer than the companion', () => {
  it('number by number, the first that differs decides', () => {
    expect(isNewer([0, 1, 1], '0.1.0')).toBe(true)
    expect(isNewer([0, 2, 0], '0.1.9')).toBe(true)
    expect(isNewer([1, 0, 0], '0.9.9')).toBe(true)
    expect(isNewer([0, 1, 0], '0.1.0')).toBe(false)
    expect(isNewer([0, 1, 0], '0.1.1')).toBe(false)
    expect(isNewer([0, 9, 9], '1.0.0')).toBe(false)
  })

  it('is said of nothing where the companion’s own version is not three numbers', () => {
    expect(isNewer([9, 0, 0], '0.1.0-beta.1')).toBe(false)
  })
})

describe('the newest release that is newer than the companion', () => {
  it('is the one with the highest version — not the first of the list', () => {
    const list = [
      published('companion-v0.1.1', [WINDOWS]),
      published('companion-v0.2.0', [WINDOWS]),
      published('companion-v0.1.5', [WINDOWS]),
    ]
    expect(newestOf(list, '0.1.0', 'win32-x64')?.version).toBe('0.2.0')
  })

  it('counts a pre-release — the pilot’s are — and no draft, and no other tag', () => {
    const list = [
      published('companion-v0.3.0', [WINDOWS], { draft: true }),
      published('v9.9.9', [WINDOWS]),
      published('backend-v8.0.0'),
      'not a release',
      null,
      published('companion-v0.1.0', [WINDOWS], { prerelease: true }),
    ]
    expect(newestOf(list, '0.0.9', 'win32-x64')?.version).toBe('0.1.0')
  })

  it('is none where none is newer', () => {
    expect(
      newestOf(
        [published('companion-v0.1.0'), published('companion-v0.0.9')],
        '0.1.0',
        'linux-x64',
      ),
    ).toBeNull()
    expect(newestOf([], '0.1.0', 'linux-x64')).toBeNull()
  })

  it('is not had from an answer that is not the list', () => {
    for (const answer of [null, undefined, 'releases', { releases: [] }, 404]) {
      expect(() => newestOf(answer, '0.1.0', 'linux-x64')).toThrow(
        'not the list',
      )
    }
  })
})

describe('where a newer release is had', () => {
  const list = (files: string[], more: object = {}) => [
    published('companion-v0.1.1', files, more),
  ]

  it('on Windows and on macOS: the installer of the system, straight from the release', () => {
    expect(newestOf(list([DEB, WINDOWS, MAC]), '0.1.0', 'win32-x64')).toEqual({
      version: '0.1.1',
      address: `${AT}/download/companion-v0.1.1/${WINDOWS}`,
    })
    expect(
      newestOf(list([DEB, WINDOWS, MAC]), '0.1.0', 'darwin-arm64'),
    ).toEqual({
      version: '0.1.1',
      address: `${AT}/download/companion-v0.1.1/${MAC}`,
    })
    // the other system’s installer is not offered
    expect(newestOf(list([MAC]), '0.1.0', 'win32-x64')?.address).toBe(
      `${AT}/tag/companion-v0.1.1`,
    )
  })

  it('on Linux: the release’s page — deb or rpm is the package manager’s choice', () => {
    expect(newestOf(list([DEB, RPM]), '0.1.0', 'linux-x64')).toEqual({
      version: '0.1.1',
      address: `${AT}/tag/companion-v0.1.1`,
    })
  })

  it('is an address the window may open — never one from elsewhere', () => {
    const elsewhere = {
      assets: [
        {
          name: WINDOWS,
          browser_download_url:
            'https://evil.example.org/ps-gis-companion-win-x64.exe',
        },
        {
          name: WINDOWS,
          browser_download_url:
            'http://github.com/barbalex/ps/releases/download/x/y.exe',
        },
      ],
      html_url:
        'https://github.com.example.org/barbalex/ps/releases/tag/companion-v0.1.1',
    }
    expect(
      newestOf(
        [published('companion-v0.1.1', [], elsewhere)],
        '0.1.0',
        'win32-x64',
      ),
    ).toEqual({
      version: '0.1.1',
      address: AT,
    })
  })
})

describe('asking the service', () => {
  it('asks the repository’s releases, as GitHub asks to be asked', async () => {
    const { fetch, asked } = service([published('companion-v0.1.1', [WINDOWS])])
    expect(
      await askReleases({ own: '0.1.0', system: 'win32-x64', fetch }),
    ).toEqual(newer)
    expect(asked).toHaveLength(1)
    expect(asked[0]?.url).toBe(
      'https://api.github.com/repos/barbalex/ps/releases?per_page=30',
    )
    expect(asked[0]?.headers).toEqual({
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    })
  })

  it('throws where the list was not had — the rate limit’s 403 too', async () => {
    for (const status of [403, 404, 429, 500]) {
      const { fetch } = service([], status)
      await expect(
        askReleases({ own: '0.1.0', system: 'win32-x64', fetch }),
      ).rejects.toThrow(`the releases were not had: ${status}`)
    }
  })
})
