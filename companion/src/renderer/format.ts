import type { EditView } from '../agent/protocol.ts'

/**
 * The window's small calculations — without React, so that a test can check
 * them in Node.
 */

/** a time of day, to the second, in the desktop's zone */
export const clock = (at: string | number): string => {
  const date = new Date(at)
  const two = (value: number) => String(value).padStart(2, '0')
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
}

/** how many seconds until a moment — a whole number, and at least one */
export const inSeconds = (until: number, now: number = Date.now()): number =>
  Math.max(1, Math.ceil((until - now) / 1000))

/**
 * What a GIS connects with: the agent listens on loopback, as the socket
 * server's defaults name it (companion/README.md, “A PostgreSQL
 * connection”). The port is the agent's, from its status.
 */
export const CONNECTION = {
  host: '127.0.0.1',
  database: 'postgres',
  user: 'postgres',
  password: 'postgres',
} as const

/** the same as one string, for a GIS that takes it — psql does */
export const connectionUri = (port: number): string =>
  `postgresql://${CONNECTION.user}:${CONNECTION.password}@${CONNECTION.host}:${port}/${CONNECTION.database}`

/** the schema a GIS loads its layers from; the others are the companion's own */
export const GIS_SCHEMA = 'gis'

/**
 * The layers a GIS loads — the views of that schema
 * (src/agent/sql/gis-schema.sql, fieldViews.ts), points, lines and polygons
 * for three of them. A view declares no key, and a GIS needs one: it is the
 * view's first column, which QGIS takes by itself
 * (scripts/qgis-browser-check.py). The parity test holds this list to the
 * schema's.
 */
export const GIS_LAYERS = [
  { name: 'places', shapes: ['points', 'lines', 'polygons'], key: 'place_id' },
  {
    name: 'actions',
    shapes: ['points', 'lines', 'polygons'],
    key: 'action_id',
  },
  { name: 'checks', shapes: ['points', 'lines', 'polygons'], key: 'check_id' },
  { name: 'projects', shapes: [], key: 'project_id' },
] as const

/** a layer's views, as a GIS lists them */
export const gisViews = (layer: (typeof GIS_LAYERS)[number]): string[] =>
  layer.shapes.length === 0 ?
    [layer.name]
  : layer.shapes.map((shape) => `${layer.name}_${shape}`)

/** a size in bytes, as a person reads it: bytes, kilobytes, megabytes, gigabytes */
export const sizeOf = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let size = bytes / 1024
  let unit = 0
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024
    unit += 1
  }
  return `${size < 10 ? size.toFixed(1) : Math.round(size)} ${units[unit]}`
}

/**
 * An edit as a GeoJSON feature, for the clipboard: the geometry the user
 * drew, to keep where the edit is discarded. Given as it came where it is
 * no GeoJSON — nothing of the user's is dropped for a format's sake.
 */
export const featureOf = (edit: EditView): string => {
  let geometry: unknown
  try {
    geometry = JSON.parse(edit.geojson)
  } catch {
    return edit.geojson
  }
  return JSON.stringify({
    type: 'Feature',
    geometry,
    properties: { table: edit.table, id: edit.rowId, label: edit.label },
  })
}

/**
 * What an error says, as the window shows it. The main process's refusals
 * reach the window wrapped by Electron (`Error invoking remote method
 * 'companion:pause': Error: …`): the wrapping goes, the reason stays.
 */
export const said = (error: unknown): string => {
  let message: string
  try {
    message = error instanceof Error ? error.message : String(error)
  } catch {
    message = '?'
  }
  return message.replace(
    /^Error invoking remote method '[^']+': (?:\w*Error: )?/,
    '',
  )
}
