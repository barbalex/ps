import { describe, expect, it } from 'vitest'

import {
  GUIDE_AT,
  RELEASES_AT,
  guideAddress,
  outsideAddress,
  releaseAddress,
} from '../../src/main/outside.ts'

describe('the one address the window may hand to the desktop’s browser', () => {
  it('is the tester’s guide, under the companion’s directory of the repository', () => {
    for (const file of ['arcgis-pro_en.md', 'arcgis-pro_de.md']) {
      expect(guideAddress(`${GUIDE_AT}${file}`)).toBe(`${GUIDE_AT}${file}`)
    }
    expect(guideAddress(GUIDE_AT)).toBe(GUIDE_AT)
  })

  it('is no other: not another scheme, host, account, repository or path', () => {
    for (const other of [
      'http://github.com/barbalex/ps/blob/main/companion/testing/arcgis-pro_en.md',
      'https://github.com/barbalex/ps/blob/main/companion/testing/../src/other.md',
      'https://github.com/barbalex/ps/blob/main/src/other.md',
      'https://github.com/barbalex/other/blob/main/companion/testing/x.md',
      'https://github.com/another/ps/blob/main/companion/testing/arcgis-pro_en.md',
      'https://github.com.example.org/barbalex/ps/blob/main/companion/testing/x.md',
      'https://barbalex@github.com.example.org/barbalex/ps/blob/main/companion/testing/x.md',
      'file:///etc/passwd',
      'mailto:someone@example.org',
      'arcgis-pro_en.md',
      '',
    ]) {
      expect(guideAddress(other)).toBeNull()
    }
  })
})

describe('the repository’s releases, the window’s other way out', () => {
  it('are the list, a release’s page, and one of its files', () => {
    for (const address of [
      RELEASES_AT,
      `${RELEASES_AT}/latest`,
      `${RELEASES_AT}/latest/download/ps-gis-companion-win-x64.exe`,
      `${RELEASES_AT}/tag/companion-v0.1.0`,
      `${RELEASES_AT}/download/companion-v0.1.0/ps-gis-companion-mac-arm64.dmg`,
    ]) {
      expect(releaseAddress(address), address).toBe(address)
    }
  })

  it('are no other: not another scheme, host, account or repository — nor the code beside them, nor a path that only begins the same', () => {
    for (const other of [
      'http://github.com/barbalex/ps/releases',
      'https://github.com/barbalex/other/releases/download/x/y.exe',
      'https://github.com/another/ps/releases/download/x/y.exe',
      'https://github.com/barbalex/ps/releases-other',
      'https://github.com/barbalex/ps/releases/../../another/ps/releases/download/x.exe',
      'https://github.com.example.org/barbalex/ps/releases/download/x.exe',
      // where GitHub keeps a file in the end: the browser is sent there, the window does not send it
      'https://objects.githubusercontent.com/github-production-release-asset/x',
      'https://github.com/barbalex/ps/blob/main/companion/testing/arcgis-pro_en.md',
      'https://github.com/barbalex/ps/blob/main/README.md',
      'file:///etc/passwd',
      '',
      'releases',
    ]) {
      expect(releaseAddress(other), other).toBeNull()
    }
  })
})

describe('the addresses the window may hand to the desktop’s browser', () => {
  it('are the guide’s and the releases’ — and none else', () => {
    expect(outsideAddress(`${GUIDE_AT}arcgis-pro_de.md`)).toBe(
      `${GUIDE_AT}arcgis-pro_de.md`,
    )
    expect(outsideAddress(`${RELEASES_AT}/latest`)).toBe(
      `${RELEASES_AT}/latest`,
    )
    expect(outsideAddress('https://promote-species.app')).toBeNull()
    expect(outsideAddress('')).toBeNull()
  })
})
