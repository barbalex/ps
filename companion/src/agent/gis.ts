import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'

import { shapeDefinitions } from '../shared/shapeDefinitions.mjs'
import { agentSqlDir } from './paths.ts'

/**
 * The tables a geometry edit is sent for — exactly those
 * import_own_geometries accepts (backend/db/init/23_importOwnGeometries.sql)
 * — each with its key. The repository's tests/companionParity.test.ts fails
 * when the two differ, and when a view is editable that is not in this list.
 */
export const editableTables = [
  { table: 'projects', key: 'project_id' },
  { table: 'places', key: 'place_id' },
  { table: 'actions', key: 'action_id' },
  { table: 'checks', key: 'check_id' },
] as const

export type EditableTable = (typeof editableTables)[number]['table']

/** statements and queries: on the database, or inside a transaction */
export type Sql = Pick<PGlite, 'query' | 'exec'>

/** makes every synced table read-only for everything but the sync (ps_gis.refuse_direct_write) */
const guardSyncedTables = async (db: Sql) => {
  const { rows } = await db.query<{ table_name: string }>(
    `SELECT c.relname AS table_name
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname = ANY($1)
     ORDER BY c.relname`,
    [Object.keys(shapeDefinitions)],
  )
  for (const { table_name } of rows) {
    await db.exec(`
      CREATE OR REPLACE TRIGGER ps_gis_read_only
        BEFORE INSERT OR UPDATE OR DELETE ON public."${table_name}"
        FOR EACH ROW EXECUTE FUNCTION ps_gis.refuse_direct_write()
    `)
  }
  return rows.length
}

/**
 * The `gis` schema's fixed part (sql/gis-schema.sql): the outbox, the views
 * the typed ones read, their trigger, and the project area — and the
 * read-only guard on the synced tables. Applied on every start.
 */
export const applyGisSchema = async (db: Sql) => {
  await db.exec(readFileSync(join(agentSqlDir, 'gis-schema.sql'), 'utf8'))
  return { guardedTables: await guardSyncedTables(db) }
}
