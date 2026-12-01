import { describe, expect, it } from 'vitest'

import {
  ancestorOf,
  coversTile,
  metresPerPixel,
  offsetInAncestor,
  parentOf,
  rangeSize,
  tileBounds,
  tileRange,
  tilesOfRange,
  zoomedRange,
} from '../../src/modules/offlineMaps/tileMath.ts'
import type { OfflineBounds } from '../../src/modules/offlineMaps/types.ts'

// a square of edge km around a point on the Swiss plateau
const square = (km: number, lat = 47, lng = 7.45): OfflineBounds => {
  const dLat = km / 111.32 / 2
  const dLng = km / (111.32 * Math.cos((lat * Math.PI) / 180)) / 2
  return {
    swLat: lat - dLat,
    swLng: lng - dLng,
    neLat: lat + dLat,
    neLng: lng + dLng,
  }
}

const tenKm = square(10)

describe('offline maps: tile arithmetic', () => {
  it('counts the tiles of a 10 km square per level as the proposal states', () => {
    expect(rangeSize(tileRange(tenKm, 16))).toBe(625)
    expect(rangeSize(tileRange(tenKm, 17))).toBe(2_401)
    expect(rangeSize(tileRange(tenKm, 18))).toBe(9_409)
    expect(rangeSize(tileRange(tenKm, 19))).toBe(37_249)
    const all = (level: number) => {
      let sum = 0
      for (let z = 0; z <= level; z++) sum += rangeSize(tileRange(tenKm, z))
      return sum
    }
    expect(all(16)).toBe(882)
    expect(all(17)).toBe(3_283)
    expect(all(18)).toBe(12_692)
  })

  it('lists exactly the tiles that intersect the bounds', () => {
    const range = tileRange(tenKm, 14)
    const tiles = tilesOfRange(range, 14)
    expect(tiles).toHaveLength(rangeSize(range))
    for (const tile of tiles) {
      const b = tileBounds(tile)
      // every tile of the range touches the bounds...
      expect(b.swLng < tenKm.neLng && b.neLng > tenKm.swLng).toBe(true)
      expect(b.swLat < tenKm.neLat && b.neLat > tenKm.swLat).toBe(true)
    }
    // ... and the tiles just outside it do not
    const west = tileBounds({ z: 14, x: range.minX - 1, y: range.minY })
    expect(west.neLng <= tenKm.swLng).toBe(true)
  })

  it('inverts its own projection', () => {
    const coords = { z: 15, x: 16_500, y: 11_000 }
    const bounds = tileBounds(coords)
    const back = tileRange(bounds, 15)
    expect(back).toEqual({
      minX: coords.x,
      maxX: coords.x,
      minY: coords.y,
      maxY: coords.y,
    })
  })

  it('knows which tiles a downloaded range covers', () => {
    const covered = zoomedRange(tenKm, 17)
    const range = tileRange(tenKm, 17)
    const inside = { z: 17, x: range.minX + 1, y: range.minY + 1 }
    const outside = { z: 17, x: range.maxX + 5, y: range.maxY + 5 }
    expect(coversTile(covered, inside)).toBe(true)
    expect(coversTile(covered, outside)).toBe(false)
    // a finer tile is covered when its ancestor is: it gets scaled up
    expect(
      coversTile(covered, { z: 18, x: inside.x * 2, y: inside.y * 2 }),
    ).toBe(true)
    expect(
      coversTile(covered, { z: 19, x: inside.x * 4 + 3, y: inside.y * 4 + 2 }),
    ).toBe(true)
    expect(
      coversTile(covered, { z: 18, x: outside.x * 2, y: outside.y * 2 }),
    ).toBe(false)
    // a coarser tile is covered when the block it stands for reaches into the range
    expect(
      coversTile(covered, { z: 14, x: inside.x >> 3, y: inside.y >> 3 }),
    ).toBe(true)
    expect(coversTile(covered, { z: 10, x: 0, y: 0 })).toBe(false)
  })

  it('walks up the tile pyramid', () => {
    const tile = { z: 18, x: 33_001, y: 22_997 }
    expect(parentOf(tile)).toEqual({ z: 17, x: 16_500, y: 11_498 })
    expect(parentOf({ z: 0, x: 0, y: 0 })).toBeNull()
    expect(ancestorOf(tile, 3)).toEqual({ z: 15, x: 4_125, y: 2_874 })
    // the third quadrant of a parent two levels up
    expect(offsetInAncestor({ z: 18, x: 33_002, y: 22_998 }, 2)).toEqual({
      x: 512,
      y: 512,
    })
    expect(offsetInAncestor({ z: 18, x: 33_002, y: 22_999 }, 2)).toEqual({
      x: 512,
      y: 768,
    })
  })

  it('gives the metres per pixel the proposal states', () => {
    expect(metresPerPixel(47, 16).toFixed(2)).toBe('1.63')
    expect(metresPerPixel(47, 17).toFixed(2)).toBe('0.81')
    expect(metresPerPixel(47, 14).toFixed(1)).toBe('6.5')
  })

  it('clamps a range that falls apart at the date line', () => {
    const tiny: OfflineBounds = {
      swLat: 47,
      swLng: 7.45,
      neLat: 47,
      neLng: 7.45,
    }
    const range = tileRange(tiny, 10)
    expect(range.minX).toBeLessThanOrEqual(range.maxX)
    expect(range.minY).toBeLessThanOrEqual(range.maxY)
    expect(rangeSize(range)).toBe(1)
  })
})
