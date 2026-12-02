import outline from './swissOutline.json'
import type { TileCoords, TileRange } from './tileMath.ts'

// swissBOUNDARIES3D, © swisstopo, national boundary CH (including the two
// foreign enclaves). Bundled so the mask works on first render offline.
// api3.geo.admin.ch/rest/services/api/MapServer/ch.swisstopo.swissboundaries3d-land-flaeche.fill/CH?sr=4326&geometryFormat=geojson
// OGR topology-preserving simplify 0.00015 degrees, rounded to 5 decimals.
export const swissRings = outline.map((ring) =>
  ring.map(([lng, lat]) => ({
    x: (lng + 180) / 360,
    y: (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2,
  })),
)

type Point = { x: number; y: number }
type Edge = [Point, Point]
type Span = [number, number]
const edges: Edge[] = swissRings.flatMap((ring) =>
  ring
    .slice(1)
    .map((b, i): Edge => (ring[i].y < b.y ? [ring[i], b] : [b, ring[i]])),
)
const minY = Math.min(...edges.map(([a]) => a.y))
const maxY = Math.max(...edges.map(([, b]) => b.y))
// Index edges by latitude so counting a large area takes work proportional
// to its rows and the nearby border, not its potentially millions of tiles.
const binSize = 32768
const bins = new Map<number, Edge[]>()
for (const edge of edges) {
  for (
    let i = Math.floor(edge[0].y * binSize);
    i <= Math.floor(edge[1].y * binSize);
    i++
  ) {
    if (!bins.has(i)) bins.set(i, [])
    bins.get(i)!.push(edge)
  }
}

const union = (spans: Span[]) => {
  const result: Span[] = []
  for (const [lo, hi] of spans.sort((a, b) => a[0] - b[0])) {
    const last = result.at(-1)
    if (last && last[1] + 1 >= lo) last[1] = Math.max(last[1], hi)
    else result.push([lo, hi])
  }
  return result
}

type Row = { covered: Span[]; border: Span[] }
const rows = new Map<string, Row>()
const empty: Row = { covered: [], border: [] }
const rowAt = (z: number, y: number): Row => {
  const n = 2 ** z
  const top = y / n
  const bottom = (y + 1) / n
  if (bottom < minY || top > maxY) return empty
  const key = `${z}/${y}`
  const cached = rows.get(key)
  if (cached) return cached
  const mid = (top + bottom) / 2
  const crossings: number[] = []
  const touched: Span[] = []
  for (const [a, b] of n >= binSize ?
    (bins.get(Math.floor(top * binSize)) ?? [])
  : edges) {
    if (b.y < top || a.y > bottom) continue
    const xAt = (v: number) =>
      n * (a.x + ((b.x - a.x) * (v - a.y)) / (b.y - a.y))
    const x1 = a.y === b.y ? n * a.x : xAt(Math.max(a.y, top))
    const x2 = a.y === b.y ? n * b.x : xAt(Math.min(b.y, bottom))
    touched.push([Math.floor(Math.min(x1, x2)), Math.floor(Math.max(x1, x2))])
    if (a.y <= mid && mid < b.y) crossings.push(xAt(mid))
  }
  // Every intersecting tile either touches a boundary or lies between an
  // even/odd pair of scanline crossings (including the holes).
  const border = union(touched)
  const spans = [...border]
  crossings.sort((a, b) => a - b)
  for (let i = 0; i + 1 < crossings.length; i += 2) {
    spans.push([Math.floor(crossings[i]), Math.floor(crossings[i + 1])])
  }
  const row = { covered: union(spans), border }
  if (rows.size >= 4096) rows.clear()
  rows.set(key, row)
  return row
}

export const swissTile = ({ z, x, y }: TileCoords) => {
  const { covered, border } = rowAt(z, y)
  const includes = ([lo, hi]: Span) => lo <= x && x <= hi
  return (
    border.some(includes) ? 'border'
    : covered.some(includes) ? 'inside'
    : 'outside'
  )
}

export const swissCounts = (range: TileRange, z: number) => {
  const size = (spans: Span[]) =>
    spans.reduce(
      (sum, [lo, hi]) =>
        sum +
        Math.max(0, Math.min(hi, range.maxX) - Math.max(lo, range.minX) + 1),
      0,
    )
  let cover = 0
  let border = 0
  for (
    let y = Math.max(range.minY, Math.floor(minY * 2 ** z));
    y <= Math.min(range.maxY, Math.floor(maxY * 2 ** z));
    y++
  ) {
    const row = rowAt(z, y)
    cover += size(row.covered)
    border += size(row.border)
  }
  return { cover, inside: cover - border }
}

// Enumerate only the requested part. A large foreign viewport can include
// a Swiss overview tile without needing *any* of its millions of fine tiles.
export const swissTilesOfRange = (
  range: TileRange,
  z: number,
  cover: boolean,
) => {
  const tiles: TileCoords[] = []
  const add = (y: number, lo: number, hi: number) => {
    for (let x = Math.max(range.minX, lo); x <= Math.min(range.maxX, hi); x++) {
      tiles.push({ x, y, z })
    }
  }
  const first =
    cover ? Math.max(range.minY, Math.floor(minY * 2 ** z)) : range.minY
  const last =
    cover ? Math.min(range.maxY, Math.floor(maxY * 2 ** z)) : range.maxY
  for (let y = first; y <= last; y++) {
    const row = rowAt(z, y)
    if (cover) {
      for (const [lo, hi] of row.covered) add(y, lo, hi)
    } else {
      let start = range.minX
      for (const [lo, hi] of row.covered) {
        add(y, start, lo - 1)
        start = Math.max(start, hi + 1)
      }
      add(y, start, range.maxX)
      for (const [lo, hi] of row.border) add(y, lo, hi)
    }
  }
  return tiles
}
