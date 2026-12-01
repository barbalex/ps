// Web mercator tile arithmetic for the offline maps. The projection is
// Leaflet's (EPSG:3857, 256 px tiles, pixel coordinates rounded), so a
// download enumerates exactly the tiles the map requests.

import type { OfflineBounds } from './types.ts'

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
