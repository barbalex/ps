// Web mercator tile arithmetic for the offline maps. The projection is
// Leaflet's (EPSG:3857, 256 px tiles, pixel coordinates rounded), so a
// download enumerates exactly the tiles the map requests.

import type { OfflineBounds, TileArea } from './types.ts'
import { swissCounts, swissTile } from './swissTiles.ts'

export type SwissCoverRules = { firstLevel?: number; transparent?: boolean }

export const swissAreas = ({
  firstLevel = 0,
  transparent,
}: SwissCoverRules) => ({
  cover: { swiss: 'cover', firstLevel } as const,
  under: transparent ? undefined : ({ swiss: 'under', firstLevel } as const),
})

export type TileCoords = { z: number; x: number; y: number }

export type TileRange = {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

// a range that knows its zoom, for containment tests
export type ZoomedRange = TileRange & { zoom: number }

export const TILE_SIZE = 256

// beyond the mercator limits the projection is not defined
const MAX_LATITUDE = 85.0511287798066

const clampLatitude = (lat: number) =>
  Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat))

// pixel coordinates of a point at a zoom, rounded the way Leaflet rounds them
const projectX = (lng: number, zoom: number) =>
  Math.round(((lng + 180) / 360) * TILE_SIZE * 2 ** zoom)

const projectY = (lat: number, zoom: number) => {
  const sin = Math.sin((clampLatitude(lat) * Math.PI) / 180)
  const y =
    (0.5 - (0.25 * Math.log((1 + sin) / (1 - sin))) / Math.PI) *
    TILE_SIZE *
    2 ** zoom
  return Math.round(y)
}

// every tile that intersects a bounds at a zoom — the range Leaflet's
// _pxBoundsToTileRange gives for the same pixels
export const tileRange = (bounds: OfflineBounds, zoom: number): TileRange => {
  const minX = Math.floor(projectX(bounds.swLng, zoom) / TILE_SIZE)
  const maxX = Math.ceil(projectX(bounds.neLng, zoom) / TILE_SIZE) - 1
  const minY = Math.floor(projectY(bounds.neLat, zoom) / TILE_SIZE)
  const maxY = Math.ceil(projectY(bounds.swLat, zoom) / TILE_SIZE) - 1
  return {
    minX,
    maxX: Math.max(minX, maxX),
    minY,
    maxY: Math.max(minY, maxY),
  }
}

export const zoomedRange = (
  bounds: OfflineBounds,
  zoom: number,
): ZoomedRange => ({ ...tileRange(bounds, zoom), zoom })

export const rangeSize = (range: TileRange) =>
  (range.maxX - range.minX + 1) * (range.maxY - range.minY + 1)

// how many tiles two ranges share
export const sharedSize = (a: TileRange, b: TileRange) => {
  const width = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) + 1
  const height = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY) + 1
  return width > 0 && height > 0 ? width * height : 0
}

// Rectangle used by the original prototype, before national-outline clipping.
export const SWITZERLAND_BOUNDS: OfflineBounds = {
  swLat: 45.72,
  swLng: 5.82,
  neLat: 47.9,
  neLng: 10.63,
}

// a longitude's column and a latitude's row in the tile grid of level 0 —
// unrounded, the inverse of tileBounds
const columnOfLng = (lng: number) => (lng + 180) / 360
const rowOfLat = (lat: number) =>
  0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)

// a rectangle's edge that lies on a tile edge — or comes back from the
// projection a rounding away from it — counts as lying on it
const ON_EDGE = 1e-9

// the tiles at a zoom that overlap a bounds — those Leaflet's `bounds`
// option loads (LatLngBounds.overlaps: touching the rectangle is not
// overlapping it)
export const tileRangeOverlapping = (
  bounds: OfflineBounds,
  zoom: number,
): TileRange => {
  const n = 2 ** zoom
  const minX = Math.floor(columnOfLng(bounds.swLng) * n + ON_EDGE)
  const maxX = Math.ceil(columnOfLng(bounds.neLng) * n - ON_EDGE) - 1
  const minY = Math.floor(rowOfLat(bounds.neLat) * n + ON_EDGE)
  const maxY = Math.ceil(rowOfLat(bounds.swLat) * n - ON_EDGE) - 1
  return {
    minX,
    maxX: Math.max(minX, maxX),
    minY,
    maxY: Math.max(minY, maxY),
  }
}

// the tiles at a zoom that lie inside a bounds — those the offline tile
// layer's `outside` option leaves to a cover (LatLngBounds.contains: a tile
// whose edge lies on the rectangle's edge is inside)
export const tileRangeInside = (
  bounds: OfflineBounds,
  zoom: number,
): TileRange => {
  const n = 2 ** zoom
  const minX = Math.ceil(columnOfLng(bounds.swLng) * n - ON_EDGE)
  const maxX = Math.floor(columnOfLng(bounds.neLng) * n + ON_EDGE) - 1
  const minY = Math.ceil(rowOfLat(bounds.neLat) * n - ON_EDGE)
  const maxY = Math.floor(rowOfLat(bounds.swLat) * n + ON_EDGE) - 1
  return { minX, maxX, minY, maxY }
}

const inRange = (range: TileRange, coords: TileCoords) =>
  coords.x >= range.minX &&
  coords.x <= range.maxX &&
  coords.y >= range.minY &&
  coords.y <= range.maxY

// the tiles of a layer's area among an area's tiles
export const tileInArea = (coords: TileCoords, area: TileArea) =>
  'swiss' in area ?
    area.swiss === 'cover' ?
      coords.z >= area.firstLevel && swissTile(coords) !== 'outside'
    : coords.z < area.firstLevel || swissTile(coords) !== 'inside'
  : 'within' in area ?
    inRange(tileRangeOverlapping(area.within, coords.z), coords)
  : !inRange(tileRangeInside(area.outside, coords.z), coords)

// the tiles a layer takes of a range at a zoom: the range itself, or its
// share inside or outside a rectangle
export const tilesOfArea = (
  range: TileRange,
  zoom: number,
  area: TileArea | undefined,
) => {
  if (!area) return rangeSize(range)
  if ('swiss' in area) {
    const cover = area.swiss === 'cover'
    if (zoom < area.firstLevel) return cover ? 0 : rangeSize(range)
    const counts = swissCounts(range, zoom)
    return cover ? counts.cover : rangeSize(range) - counts.inside
  }
  const share =
    'within' in area ?
      sharedSize(range, tileRangeOverlapping(area.within, zoom))
    : rangeSize(range) - sharedSize(range, tileRangeInside(area.outside, zoom))
  return Math.max(0, share)
}

type Cell = { x: number; y: number }

const overlaps = (range: TileRange, cell: Cell, size = 1) =>
  cell.x <= range.maxX &&
  cell.x + size - 1 >= range.minX &&
  cell.y <= range.maxY &&
  cell.y + size - 1 >= range.minY

// does a tile belong to a range at its zoom: a tile of the same zoom when its
// cell is in it, a finer one when its ancestor is (it gets scaled up), a
// coarser one when the block of cells it covers reaches into it
export const coversTile = (range: ZoomedRange, coords: TileCoords) => {
  const shift = coords.z - range.zoom
  if (shift > 0) {
    return overlaps(range, { x: coords.x >> shift, y: coords.y >> shift })
  }
  if (shift === 0) return overlaps(range, coords)
  const size = 2 ** -shift
  return overlaps(range, { x: coords.x * size, y: coords.y * size }, size)
}

export const parentOf = (coords: TileCoords): TileCoords | null =>
  coords.z <= 0 ? null : { z: coords.z - 1, x: coords.x >> 1, y: coords.y >> 1 }

// the tile's ancestor a given number of levels up
export const ancestorOf = (coords: TileCoords, levels: number): TileCoords => ({
  z: coords.z - levels,
  x: coords.x >> levels,
  y: coords.y >> levels,
})

// where the tile sits inside an ancestor so many levels up, in pixels of the
// scaled ancestor image: the offset a scaled parent needs
export const offsetInAncestor = (coords: TileCoords, levels: number): Cell => {
  const mask = (1 << levels) - 1
  return {
    x: (coords.x & mask) * TILE_SIZE,
    y: (coords.y & mask) * TILE_SIZE,
  }
}

// geographic bounds of a tile
export const tileBounds = (coords: TileCoords): OfflineBounds => {
  const n = 2 ** coords.z
  const lng = (x: number) => (x / n) * 360 - 180
  const lat = (y: number) =>
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI
  return {
    swLat: lat(coords.y + 1),
    swLng: lng(coords.x),
    neLat: lat(coords.y),
    neLng: lng(coords.x + 1),
  }
}

// metres one pixel covers at a latitude and zoom
export const metresPerPixel = (lat: number, zoom: number) =>
  (2 * Math.PI * 6378137 * Math.cos((lat * Math.PI) / 180)) /
  (TILE_SIZE * 2 ** zoom)

// all tiles of a range
export const tilesOfRange = (range: TileRange, zoom: number): TileCoords[] => {
  const tiles: TileCoords[] = []
  for (let x = range.minX; x <= range.maxX; x++) {
    for (let y = range.minY; y <= range.maxY; y++) tiles.push({ z: zoom, x, y })
  }
  return tiles
}
