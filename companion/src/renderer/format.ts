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
 * How the layers of that schema are named (src/agent/sql/gis-schema.sql,
 * fieldViews.ts): one per project, subproject and place level — the project's
 * name, then the subproject's, then the level's as that project configured
 * it — for each shape the rows have;
 * `projects` is the project areas. Which exist is the agent's to say: the
 * overview lists them. A view declares no key, and a GIS needs one: it is the
 * view's first column, which QGIS takes by itself (scripts/qgis-browser-check.py).
 * The parity test holds the views to this: the shape at the end of every
 * name, and the key of its table first.
 */
export const GIS_SHAPES = ['points', 'lines', 'polygons'] as const

/** the column that is the key of a table's layers */
export const GIS_KEYS = {
  projects: 'project_id',
  places: 'place_id',
  actions: 'action_id',
  checks: 'check_id',
} as const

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

/**
 * What a choice of the window's says once it is done: what it says of itself
 * — a string it returns —, else what was given for it. Null says nothing.
 */
export const noticeOf = (
  cameOfIt: unknown,
  given: string | null,
): string | null => (typeof cameOfIt === 'string' ? cameOfIt : given)
