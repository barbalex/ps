import type { Transaction } from '@electric-sql/pglite'

import type { AgentDb } from './database.ts'
import { EDIT_LABEL_SQL } from './overview.ts'
import {
  KEPT_EDITS_KIND,
  KEPT_EDITS_VERSION,
  isEditId,
  type BroughtBack,
  type KeptEdit,
} from './protocol.ts'

/**
 * Waiting edits kept in a file, and brought back from one: the user's work
 * survives whatever is done to the local data — its removal above all
 * (local-postgis-sync-proposal.md, §10: "back up … pending or refused edits
 * before any destructive recovery").
 *
 * The agent reads no file and writes none. It lists what waits, and the main
 * process makes the document of it and keeps it where the desktop is asked
 * to (src/main/keptFile.ts); handed such a document's text, it reads it.
 * What comes back waits again as pending — a refused edit too, for the server
 * decides anew —, with the geometry that was drawn and the base it was made
 * over (edits.ts).
 */

/** every edit the server has not accepted yet, the oldest first — as a file holds it */
export const keptEditsOf = async (tx: Transaction): Promise<KeptEdit[]> => {
  const { rows } = await tx.query<KeptEdit>(
    `
    SELECT e.table_name AS table, e.row_id::text AS "rowId",
      ${EDIT_LABEL_SQL} AS label,
      e.state, e.message,
      to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
      to_char(e.base_updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "baseUpdatedAt",
      ST_AsGeoJSON(e.geometry)::json AS geojson
    FROM ps_gis.geometry_edits e
    WHERE e.state IN ('pending', 'rejected')
    ORDER BY e.created_at, e.id
  `,
  )
  return rows
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string'
/** a moment, as the database writes one and a file keeps it — to the millisecond, in UTC */
const isMoment = (value: unknown): value is string =>
  isText(value) &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
  !Number.isNaN(Date.parse(value))

const tables = new Set(['projects', 'places', 'actions', 'checks'])

const isPlace = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)
/**
 * A position: a longitude and a latitude, in the world — two numbers, for
 * no edit of ours has a third, and the column takes none. PostGIS reads a
 * broken one without a word — letters become a point at 0 0 —, so the file's
 * is checked here, before anything reaches the database.
 */
const isPosition = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.length === 2 &&
  isPlace(value[0]) &&
  Math.abs(value[0]) <= 180 &&
  isPlace(value[1]) &&
  Math.abs(value[1]) <= 90

/** a list of at least `least`, each as `is` says */
const listOf = (
  value: unknown,
  least: number,
  is: (one: unknown) => boolean,
): boolean => Array.isArray(value) && value.length >= least && value.every(is)

/** a GeoJSON geometry as a file of kept edits holds one: a type, and its coordinates in the world */
const isGeometry = (value: Record<string, unknown>): boolean => {
  const line = (one: unknown) => listOf(one, 2, isPosition)
  const area = (one: unknown) => listOf(one, 1, line)
  switch (value.type) {
    case 'Point':
      return isPosition(value.coordinates)
    case 'MultiPoint':
      return listOf(value.coordinates, 1, isPosition)
    case 'LineString':
      return line(value.coordinates)
    case 'MultiLineString':
    case 'Polygon':
      return area(value.coordinates)
    case 'MultiPolygon':
      return listOf(value.coordinates, 1, area)
    default:
      return false
  }
}

const isKeptEdit = (value: unknown): value is KeptEdit =>
  isObject(value) &&
  tables.has(value.table as string) &&
  isEditId(value.rowId) &&
  (value.label === null || isText(value.label)) &&
  (value.state === 'pending' || value.state === 'rejected') &&
  (value.message === null || isText(value.message)) &&
  isText(value.createdAt) &&
  isMoment(value.baseUpdatedAt) &&
  isObject(value.geojson) &&
  isGeometry(value.geojson)

const NO_FILE = 'this is not a file of kept edits'

/**
 * The edits a kept-edits file holds, and how many of them could not be read:
 * one is read whole or not at all — its table, its row, its base, its
 * geometry. Throws where the file is no such file at all — another kind,
 * another form, no JSON.
 */
export const readKeptEdits = (
  text: string,
): { edits: KeptEdit[]; broken: number } => {
  let document: unknown
  try {
    document = JSON.parse(text)
  } catch {
    throw new Error(`${NO_FILE}: it is not JSON`)
  }
  if (!isObject(document) || document.kind !== KEPT_EDITS_KIND) {
    throw new Error(`${NO_FILE}: its kind is not ${KEPT_EDITS_KIND}`)
  }
  if (document.version !== KEPT_EDITS_VERSION) {
    throw new Error(
      `${NO_FILE}: its form is ${String(document.version)}, and this companion reads ${KEPT_EDITS_VERSION}`,
    )
  }
  if (!Array.isArray(document.edits)) {
    throw new Error(`${NO_FILE}: it holds no list of edits`)
  }
  const edits: KeptEdit[] = []
  let broken = 0
  for (const value of document.edits) {
    if (isKeptEdit(value)) edits.push(value)
    else broken += 1
  }
  return { edits, broken }
}

/**
 * An edit as the trigger of a view writes one (gis-schema.sql), for an edit
 * that comes from a file: waiting, with the base it was made over. An edit
 * of the same row that waits already gives way to it. What reaches it was
 * read whole (readKeptEdits).
 */
const PUT_BACK = `
  INSERT INTO ps_gis.geometry_edits (table_name, row_id, geometry, base_updated_at)
  VALUES ($1, $2::uuid, ST_SetSRID(ST_GeomFromGeoJSON($3), 4326), $4::timestamptz)
  ON CONFLICT (table_name, row_id) DO UPDATE SET
    geometry = EXCLUDED.geometry,
    base_updated_at = EXCLUDED.base_updated_at,
    created_at = now(),
    sent_at = NULL,
    state = 'pending',
    message = NULL
`

/**
 * Brings back what a kept-edits file holds: every edit that could be read
 * waits again as pending. One the database cannot take — a geometry PostGIS
 * refuses — is counted and left out, and the rest go in all the same.
 */
export const bringKeptEdits = async (
  db: AgentDb,
  text: string,
): Promise<BroughtBack> => {
  const { edits, broken } = readKeptEdits(text)
  let kept = 0
  if (edits.length > 0) {
    await db.transaction(async (tx) => {
      for (const edit of edits) {
        // each on its own, within the one transaction: a failure undoes this edit alone
        await tx.exec('SAVEPOINT kept_edit')
        try {
          await tx.query(PUT_BACK, [
            edit.table,
            edit.rowId,
            JSON.stringify(edit.geojson),
            edit.baseUpdatedAt,
          ])
          kept += 1
          await tx.exec('RELEASE SAVEPOINT kept_edit')
        } catch {
          await tx.exec('ROLLBACK TO SAVEPOINT kept_edit')
          await tx.exec('RELEASE SAVEPOINT kept_edit')
        }
      }
    })
  }
  return { kept, broken: broken + (edits.length - kept) }
}
