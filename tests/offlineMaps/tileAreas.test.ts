import { describe, expect, it } from 'vitest'

import {
  rangeSize,
  sharedSize,
  swissAreas,
  SWITZERLAND_BOUNDS,
  tileBounds,
  tileInArea,
  tileRange,
  tileRangeInside,
  tileRangeOverlapping,
  tilesOfArea,
  tilesOfRange,
} from '../../src/modules/offlineMaps/tileMath.ts'
import type { OfflineBounds } from '../../src/modules/offlineMaps/types.ts'

/**
 * A background is a pair: swisstopo's tiles cover Switzerland and the source
 * under them takes the rest (swisstopo-backgrounds-proposal.md). The map
 * divides the tiles with Leaflet's two tests — the `bounds` option of a tile
 * layer and the `outside` option of the offline tile layer — and a download
 * must fetch exactly the tiles the map shows. Leaflet does not load in node,
 * so its tests stand here on the geographic bounds of a tile:
 * LatLngBounds.overlaps is strict, LatLngBounds.contains includes the edges.
 */
const overlaps = (rect: OfflineBounds, tile: OfflineBounds) =>
  Math.max(rect.swLat, tile.swLat) < Math.min(rect.neLat, tile.neLat) &&
  Math.max(rect.swLng, tile.swLng) < Math.min(rect.neLng, tile.neLng)
const contains = (rect: OfflineBounds, tile: OfflineBounds) =>
  tile.swLat >= rect.swLat &&
  tile.neLat <= rect.neLat &&
  tile.swLng >= rect.swLng &&
  tile.neLng <= rect.neLng

// Switzerland with room around it: the border lies inside, and tiles far
// from it on every side
const around: OfflineBounds = { swLat: 44, swLng: 3, neLat: 49.5, neLng: 13 }
const geneva: OfflineBounds = {
  swLat: 46.1,
  swLng: 6.05,
  neLat: 46.3,
  neLng: 6.3,
}
const munich: OfflineBounds = {
  swLat: 48.05,
  swLng: 11.3,
  neLat: 48.25,
  neLng: 11.7,
}

describe('offline maps: the areas of a layer’s tiles', () => {
  it('distinguishes the national outline, its foreign enclaves and the rectangle’s blank corners', () => {
    const areas = swissAreas({})
    for (const [lat, lng, swiss] of [
      [46.948, 7.447, true], // Bern
      [46.203, 6.143, true], // Geneva
      [47.696, 8.689, false], // Büsingen (DE)
      [45.969, 8.971, false], // Campione d'Italia (IT)
      [47.8, 6.0, false], // inside the old rectangle, in France
    ] as const) {
      const { minX: x, minY: y } = tileRange(
        {
          swLat: lat,
          neLat: lat,
          swLng: lng,
          neLng: lng,
        },
        19,
      )
      expect(tileInArea({ x, y, z: 19 }, areas.cover), `${lat},${lng}`).toBe(
        swiss,
      )
      expect(tileInArea({ x, y, z: 19 }, areas.under!), `${lat},${lng}`).toBe(
        !swiss,
      )
    }
    for (const area of [areas.cover, areas.under!]) {
      expect(tileInArea({ x: 1067, y: 715, z: 11 }, area)).toBe(true) // Basel/Lörrach
    }
  })

  it('are the tiles Leaflet’s two tests pick, at every zoom', () => {
    for (const zoom of [0, 1, 3, 6, 8, 10, 12, 14]) {
      const tiles = tilesOfRange(tileRange(around, zoom), zoom)
      expect(tiles.length).toBeGreaterThan(0)
      for (const coords of tiles) {
        const bounds = tileBounds(coords)
        // the cover: the tiles overlapping Switzerland — the `bounds` option
        expect(
          tileInArea(coords, { within: SWITZERLAND_BOUNDS }),
          `${zoom}/${coords.x}/${coords.y} within`,
        ).toBe(overlaps(SWITZERLAND_BOUNDS, bounds))
        // the source under it: the tiles not inside — the `outside` option
        expect(
          tileInArea(coords, { outside: SWITZERLAND_BOUNDS }),
          `${zoom}/${coords.x}/${coords.y} outside`,
        ).toBe(!contains(SWITZERLAND_BOUNDS, bounds))
      }
    }
  })

  it('leave no tile to neither part', () => {
    let straddling = 0
    for (const coords of tilesOfRange(tileRange(around, 12), 12)) {
      const within = tileInArea(coords, { within: SWITZERLAND_BOUNDS })
      const outside = tileInArea(coords, { outside: SWITZERLAND_BOUNDS })
      expect(within || outside).toBe(true)
      // only a tile straddling the rectangle's edge is both
      if (within && outside) {
        straddling++
        expect(overlaps(SWITZERLAND_BOUNDS, tileBounds(coords))).toBe(true)
        expect(contains(SWITZERLAND_BOUNDS, tileBounds(coords))).toBe(false)
      }
    }
    expect(straddling).toBeGreaterThan(0)
  })

  it('give the tiles on the rectangle’s edge to the side they lie on', () => {
    const rect = tileBounds({ z: 3, x: 5, y: 4 })
    expect(tileInArea({ z: 3, x: 5, y: 4 }, { within: rect })).toBe(true)
    expect(tileInArea({ z: 3, x: 5, y: 4 }, { outside: rect })).toBe(false)
    // touching the rectangle is neither overlapping it nor being inside it
    for (const [x, y] of [
      [4, 4],
      [6, 4],
      [5, 3],
      [5, 5],
    ]) {
      expect(tileInArea({ z: 3, x, y }, { within: rect })).toBe(false)
      expect(tileInArea({ z: 3, x, y }, { outside: rect })).toBe(true)
    }
    // the finer tiles inside it all lie inside
    expect(tileInArea({ z: 5, x: 21, y: 17 }, { within: rect })).toBe(true)
    expect(tileInArea({ z: 5, x: 21, y: 17 }, { outside: rect })).toBe(false)
    expect(rangeSize(tileRangeOverlapping(rect, 3))).toBe(1)
    expect(rangeSize(tileRangeInside(rect, 3))).toBe(1)
    // the coarse tiles over it all reach beyond it
    for (const coords of tilesOfRange(tileRange(rect, 1), 1)) {
      expect(tileInArea(coords, { within: rect })).toBe(true)
      expect(tileInArea(coords, { outside: rect })).toBe(true)
    }
  })

  it('count a range’s share without listing its tiles', () => {
    for (const zoom of [4, 8, 12, 14]) {
      const range = tileRange(around, zoom)
      const listed = (area: Parameters<typeof tileInArea>[1]) =>
        tilesOfRange(range, zoom).filter((coords) => tileInArea(coords, area))
          .length
      expect(tilesOfArea(range, zoom, { within: SWITZERLAND_BOUNDS })).toBe(
        listed({ within: SWITZERLAND_BOUNDS }),
      )
      expect(tilesOfArea(range, zoom, { outside: SWITZERLAND_BOUNDS })).toBe(
        listed({ outside: SWITZERLAND_BOUNDS }),
      )
      expect(tilesOfArea(range, zoom, undefined)).toBe(rangeSize(range))
    }
  })

  it('give an area inside Switzerland no tile outside, and one outside none inside', () => {
    expect(
      tilesOfArea(tileRange(geneva, 14), 14, { outside: SWITZERLAND_BOUNDS }),
    ).toBe(0)
    expect(
      tilesOfArea(tileRange(geneva, 14), 14, { within: SWITZERLAND_BOUNDS }),
    ).toBeGreaterThan(0)
    expect(
      tilesOfArea(tileRange(munich, 14), 14, { within: SWITZERLAND_BOUNDS }),
    ).toBe(0)
    const total = tilesOfArea(tileRange(munich, 14), 14, undefined)
    expect(total).toBeGreaterThan(0)
    expect(
      tilesOfArea(tileRange(munich, 14), 14, { outside: SWITZERLAND_BOUNDS }),
    ).toBe(total)
  })

  it('share no tile between two ranges that lie apart', () => {
    const a = tileRange(geneva, 10)
    const b = tileRange(munich, 10)
    expect(sharedSize(a, b)).toBe(0)
    expect(sharedSize(a, a)).toBe(rangeSize(a))
  })
})
