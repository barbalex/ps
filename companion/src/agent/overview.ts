import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Transaction } from '@electric-sql/pglite'

import type { AgentDb } from './database.ts'
import {
  MAX_LISTED_EDITS,
  type EditView,
  type LayerView,
  type Overview,
  type ProjectView,
} from './protocol.ts'
import { chosenOfProject, hasWorkingSet } from './workingSet.ts'

/**
 * What the local data holds, for the window (local-postgis-sync-proposal.md,
 * §6: "see the projects being synced … pending and refused edits"): the
 * projects with how much of them is there, the edits one by one, the layers
 * a GIS can load, and the size of the data directory. Read in one
 * transaction, so through the gate (gate.ts); the window asks for it when it
 * shows, and again when the status changed.
 */

/**
 * The layers that exist: every view of the gis schema with a geometry, keyed
 * by its first column — read from the catalog, so that the window says what
 * is there and not what a list remembers (fieldViews.ts names them). From
 * the system catalogs: information_schema says the same, and builds it a row
 * a column through views of views — with a layer per subproject there are
 * more than a thousand, and the list took a quarter of a minute (7 December
 * 2026).
 */
export const layersOf = async (tx: Transaction): Promise<LayerView[]> => {
  const { rows } = await tx.query<LayerView>(`
    SELECT v.relname AS name, k.attname AS key
    FROM pg_class v
    JOIN pg_namespace n ON n.oid = v.relnamespace
    -- a view with a geometry column, and its first column: the key a GIS needs
    JOIN pg_attribute g
      ON g.attrelid = v.oid AND g.attnum > 0 AND NOT g.attisdropped
    JOIN pg_type t ON t.oid = g.atttypid AND t.typname = 'geometry'
    JOIN pg_attribute k
      ON k.attrelid = v.oid AND k.attnum = 1 AND NOT k.attisdropped
    WHERE n.nspname = 'gis' AND v.relkind = 'v'
    ORDER BY v.relname
  `)
  return rows
}

/**
 * The projects, each with its subprojects and its places — a place of the
 * second level counts for the project its parent lies in — and with how many
 * of its subprojects the GIS offers (workingSet.ts): null where the project is
 * whole.
 */
export const projectsOf = async (tx: Transaction): Promise<ProjectView[]> => {
  // whether the working set's tables are there is asked first (workingSet.ts)
  const chosen = chosenOfProject(await hasWorkingSet(tx))
  const { rows } = await tx.query<ProjectView>(`
    SELECT p.project_id::text AS id,
      COALESCE(NULLIF(p.label, ''), NULLIF(p.name, ''), p.project_id::text) AS name,
      (SELECT count(*)::int FROM public.subprojects s
        WHERE s.project_id = p.project_id) AS subprojects,
      (SELECT count(*)::int FROM public.places pl
        LEFT JOIN public.places parent ON parent.place_id = pl.parent_id
        JOIN public.subprojects s
          ON s.subproject_id = COALESCE(pl.subproject_id, parent.subproject_id)
        WHERE s.project_id = p.project_id) AS places,
      ${chosen} AS chosen
    FROM public.projects p
    ORDER BY name, id
  `)
  return rows
}

type EditRow = Omit<EditView, 'createdAt' | 'sentAt'> & {
  created_at: string
  sent_at: string | null
}

/**
 * An edit's row, by its name — a project's, a place's, an action's, a check's
 * — where its synced row is still there. The window lists it (editsOf), and
 * a file of kept edits holds it (keptEdits.ts): the user recognises their work
 * by it.
 */
export const EDIT_LABEL_SQL = `
  CASE e.table_name
    WHEN 'projects' THEN (SELECT COALESCE(NULLIF(p.label, ''), NULLIF(p.name, ''), p.project_id::text)
      FROM public.projects p WHERE p.project_id = e.row_id)
    WHEN 'places' THEN (SELECT COALESCE(NULLIF(p.label, ''), NULLIF(p.name, ''), p.place_id::text)
      FROM public.places p WHERE p.place_id = e.row_id)
    WHEN 'actions' THEN (SELECT a.label FROM public.actions a WHERE a.action_id = e.row_id)
    WHEN 'checks' THEN (SELECT c.label FROM public.checks c WHERE c.check_id = e.row_id)
  END`

/**
 * The edits of the outbox, the newest first — with the row's name where its
 * synced row is still there, and the geometry as GeoJSON: the work is the
 * user's, and the window lets them keep it before discarding an edit. A
 * refusal someone comes to read is a new one, so where more edits exist than
 * are listed, the oldest are the ones left out.
 */
export const editsOf = async (tx: Transaction): Promise<EditView[]> => {
  const { rows } = await tx.query<EditRow>(
    `
    SELECT e.id::text AS id, e.table_name AS table, e.row_id::text AS "rowId",
      e.state, e.message,
      to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
      to_char(e.sent_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS sent_at,
      ST_AsGeoJSON(e.geometry)::text AS geojson,
      ${EDIT_LABEL_SQL} AS label
    FROM ps_gis.geometry_edits e
    ORDER BY e.created_at DESC, e.id DESC
    LIMIT $1
  `,
    [MAX_LISTED_EDITS],
  )
  return rows.map(({ created_at, sent_at, ...edit }) => ({
    ...edit,
    createdAt: created_at,
    sentAt: sent_at,
  }))
}

/**
 * Discards edits by id — those of them that are refused: a pending one may
 * be on its way, and a sent one is the server's already. Says how many went.
 */
export const discardEditsOf = async (
  tx: Transaction,
  ids: string[],
): Promise<number> => {
  const { rows } = await tx.query<{ id: string }>(
    `DELETE FROM ps_gis.geometry_edits
     WHERE state = 'rejected' AND id = ANY($1::uuid[])
     RETURNING id`,
    [ids],
  )
  return rows.length
}

/** a directory's size, in bytes: every file in it, counted once */
export const sizeOf = async (dir: string): Promise<number> => {
  let bytes = 0
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isFile()) continue
    // a file that went meanwhile is not there to count
    bytes +=
      (await stat(join(entry.parentPath, entry.name)).catch(() => null))
        ?.size ?? 0
  }
  return bytes
}

/** the overview of an open database and its directory */
export const overviewOf = async (
  db: AgentDb,
  dataDir: string,
): Promise<Overview> => {
  const { projects, edits, layers } = await db.transaction(async (tx) => ({
    projects: await projectsOf(tx),
    edits: await editsOf(tx),
    layers: await layersOf(tx),
  }))
  return {
    present: true,
    bytes: await sizeOf(dataDir),
    projects,
    edits,
    layers,
  }
}
