import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { PGlite } from '@electric-sql/pglite'
import { postgis } from '@electric-sql/pglite-postgis'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { electricSync } from '@electric-sql/pglite-sync'

import { sharedDir } from './paths.ts'

/**
 * What the browser runs on a first run, in its order: SqlInitializer's
 * first-run branch. One entry is not a file: 'postgis extension' is
 * `CREATE EXTENSION IF NOT EXISTS postgis`. The repository's
 * tests/companionParity.test.ts fails when the two lists drift.
 */
export const firstRunSql: readonly string[] = [
  'immutableDate.sql',
  'postgis extension',
  'createTables.sql',
  'accountOwned.sql',
  'numericFieldSettings.sql',
  'fieldFollowups.sql',
  'fieldSortItems.sql',
  'apfloraValueFields.sql',
  'projectArea.sql',
  'ownVectorLayers.sql',
  'triggers.sql',
  'placeRoleInheritance.sql',
  'labelRecipes.sql',
  'rowOrder.sql',
  'rowValidation.sql',
  'projectAreaLayer.sql',
  'mapProviders.sql',
  'writeAccessHelpers.sql',
  'triggersUpdatedAt.sql',
  'searchText.sql',
  'validationUnsyncedVersions.sql',
  'syncIgnoreDuplicateInsertTriggers.sql',
  'syncReplaceStaleUniqueRows.sql',
  'syncParkOrphanedRows.sql',
]

const postgisExtension = 'CREATE EXTENSION IF NOT EXISTS postgis;'

/**
 * The database as the agent's own code may use it once clients can connect.
 * It hands out transactions and nothing else: a write is a statement on the
 * transaction, and every transaction passes the gate (gate.ts). Through
 * PGlite's JavaScript API a statement would otherwise run inside whatever
 * transaction is open — a GIS client's, or the sync's.
 */
export type AgentDb = Pick<PGlite, 'transaction'>

/**
 * The local database: PGlite with the extensions the browser loads. Without
 * a directory it lives in memory (tests).
 *
 * The directory is given as the path it is, never as a `file://` address:
 * PGlite 0.6.1 cuts the first seven characters off an address and takes what
 * remains for the path, with every space still written `%20` — found on a
 * Mac, where the path holds "Application Support" —, and on Windows it would
 * take `/C:/…`. A URL object is taken for the options, and the database
 * stays in memory.
 */
export const openDatabase = async (dataDir?: string): Promise<PGlite> =>
  PGlite.create(dataDir, {
    extensions: { electric: electricSync(), postgis, unaccent, pg_trgm },
    // the browser's setting: the write-ahead log is not fsynced on every commit
    ...(dataDir ? { relaxedDurability: true } : {}),
  })

export const hasSchema = async (db: Pick<PGlite, 'query'>) => {
  const { rows } = await db.query<{ oid: string | null }>(
    `SELECT to_regclass('public.projects')::text AS oid`,
  )
  return rows[0]?.oid != null
}

/**
 * Keys the server's schema has since dropped. The stale-unique guard is made
 * from the table's keys when it is installed, so it is made anew after them:
 * left, its old key deleted a subproject's assignment whenever another
 * subproject of the project synced one of the same project qc or export.
 */
const droppedKeysSql = `
  ALTER TABLE IF EXISTS project_qc_assignments
    DROP CONSTRAINT IF EXISTS project_qc_assignments_project_id_project_qc_id_key;
  ALTER TABLE IF EXISTS project_export_assignments
    DROP CONSTRAINT IF EXISTS project_export_assignments_project_id_project_exports_id_key;
`

/** Sets up a new database or adds columns required by newer sync shapes. */
export const setupSchema = async (
  db: Pick<PGlite, 'query' | 'exec'>,
): Promise<'created' | 'exists'> => {
  if (await hasSchema(db)) {
    await db.exec(readFileSync(join(sharedDir, 'sql', 'placeRoleInheritance.sql'), 'utf8'))
    await db.exec(readFileSync(join(sharedDir, 'sql', 'rowOrder.sql'), 'utf8'))
    await db.exec(readFileSync(join(sharedDir, 'sql', 'rowValidation.sql'), 'utf8'))
    // the account of root quality controls and exports, which a database
    // made before it lacks — without the key, for the companion syncs no
    // account: a row of another account would fail it at commit
    await db.exec(
      readFileSync(join(sharedDir, 'sql', 'accountOwned.sql'), 'utf8'),
    )
    await db.exec(
      readFileSync(join(sharedDir, 'sql', 'validationUnsyncedVersions.sql'), 'utf8'),
    )
    await db.query(`SELECT ps_validation.prune_unsynced_versions()`)
    await db.exec(droppedKeysSql)
    await db.exec(
      readFileSync(join(sharedDir, 'sql', 'syncReplaceStaleUniqueRows.sql'), 'utf8'),
    )
    return 'exists'
  }
  for (const entry of firstRunSql) {
    await db.exec(
      entry === 'postgis extension' ? postgisExtension : (
        readFileSync(join(sharedDir, 'sql', entry), 'utf8')
      ),
    )
  }
  return 'created'
}
