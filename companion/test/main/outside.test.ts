import { describe, expect, it } from 'vitest'

import { GUIDE_AT, guideAddress } from '../../src/main/outside.ts'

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
      'mailto:someone@example.com',
      'arcgis-pro_en.md',
      '',
    ]) {
      expect(guideAddress(other)).toBeNull()
    }
  })
})
