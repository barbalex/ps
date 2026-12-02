import { describe, expect, it } from 'vitest'

import {
  fillTileTemplate,
  normalizeTemplate,
  secretValues,
  sourceKeyOfTemplate,
  tileKeyOf,
} from '../../src/modules/offlineMaps/tileKeys.ts'

const carto = (subdomain: string, style: string, key: string) =>
  `https://${subdomain}.basemaps.cartocdn.com/${style}/{z}/{x}/{y}{r}.png?key=${key}`

describe('offline maps: tile keys', () => {
  it('is one source through every subdomain and after a key rotation', () => {
    const a = sourceKeyOfTemplate(carto('a', 'light_all', 'key-one'))
    expect(sourceKeyOfTemplate(carto('d', 'light_all', 'key-one'))).toBe(a)
    expect(sourceKeyOfTemplate(carto('b', 'light_all', 'key-two'))).toBe(a)
    expect(sourceKeyOfTemplate(carto('a', 'dark_all', 'key-one'))).not.toBe(a)
    // a template without its subdomain placeholder is the same source
    expect(
      sourceKeyOfTemplate(
        'https://basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=key-two',
      ),
    ).toBe(a)
  })

  it('keeps the parameters that select other tiles', () => {
    const base =
      'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/{time}/3857/{z}/{x}/{y}.jpeg'
    expect(sourceKeyOfTemplate(base.replace('{time}', 'current'))).not.toBe(
      sourceKeyOfTemplate(base.replace('{time}', '20240101')),
    )
    expect(
      normalizeTemplate('https://tiles.example.org/a/{z}/{x}/{y}.png?b=2&a=1'),
    ).toBe('tiles.example.org/a/{z}/{x}/{y}.png?a=1&b=2')
  })

  it('strips only the values of secret parameters', () => {
    expect(
      normalizeTemplate(
        'https://tiles.example.org/{z}/{x}/{y}.png?token=abc&api_key=def&style=x',
      ),
    ).toBe('tiles.example.org/{z}/{x}/{y}.png?api_key=&style=x&token=')
    // told by the name, whatever its case
    expect(
      normalizeTemplate('https://tiles.example.org/{z}/{x}/{y}.png?KEY=abc'),
    ).toBe('tiles.example.org/{z}/{x}/{y}.png?key=')
    expect(
      secretValues(
        'https://tiles.example.org/{z}/{x}/{y}.png?token=abc&style=x',
      ),
    ).toEqual(['abc'])
    expect(secretValues('not a url')).toEqual([])
  })

  it('keys a tile by source, coordinates and retina variant', () => {
    const source = 'tabc'
    expect(tileKeyOf(source, { z: 16, x: 34_160, y: 23_069 }, false)).toBe(
      'tabc|16/34160/23069',
    )
    expect(tileKeyOf(source, { z: 16, x: 34_160, y: 23_069 }, true)).toBe(
      'tabc|16/34160/23069|r',
    )
  })

  it('fills a template the way Leaflet does', () => {
    // Leaflet picks the subdomain by |x + y| modulo the list's length
    const template = 'https://{s}.host.org/{z}/{x}/{y}{r}.png?key=abc'
    expect(fillTileTemplate(template, { z: 5, x: 1, y: 2 }, 'abcd')).toBe(
      'https://d.host.org/5/1/2.png?key=abc',
    )
    expect(fillTileTemplate(template, { z: 5, x: 2, y: 2 }, 'ab')).toBe(
      'https://a.host.org/5/2/2.png?key=abc',
    )
    // without subdomains Leaflet's default abc applies
    expect(
      fillTileTemplate('https://h.org/{s}/{z}', { z: 0, x: 0, y: 0 }),
    ).toBe('https://h.org/a/0')
  })
})
