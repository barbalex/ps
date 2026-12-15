import type { PGlite } from '@electric-sql/pglite'
import { validate as isUuid } from 'uuid'

import { tableDump } from '../projectDump/exportProjectDump.ts'
import {
  mapPreferencesInsertStatements,
  mapPreferencesSchema,
  type ExportedMapPreferences,
} from '../mapPreferencesExport.ts'
import { exportableTables, pruneToOwnedData } from './ownedData.ts'

export const DUMP_FORMAT_LINE = '-- arten-fördern.app user data dump v1'

// what a new local database is created from: SqlInitializer's first run,
// statement by statement, without the postgis extension (the file creates
// the extensions itself). A test keeps the two equal: the file restores
// into the schema of its day, and the import of such a file
// (importUserDump.ts) brings that schema up to date with the statements the
// initializer runs on a database that exists
export const schemaSources = [
  'immutableDate',
  'createTables',
  'accountOwned',
  'numericFieldSettings',
  'fieldFollowups',
  'fieldSortItems',
  'apfloraValueFields',
  'projectArea',
  'ownVectorLayers',
  'triggers',
  'placeRoleInheritance',
  'labelRecipes',
  'rowOrder',
  'rowValidation',
  'projectAreaLayer',
  'mapProviders',
  'writeAccessHelpers',
  'triggersUpdatedAt',
  'searchText',
  'validationUnsyncedVersions',
  'syncIgnoreDuplicateInsertTriggers',
  'syncReplaceStaleUniqueRows',
  'syncParkOrphanedRows',
]

const schema = async () => {
  const parts: string[] = []
  for (const source of schemaSources) {
    const { default: sql } = await import(`../../sql/${source}.sql?raw`)
    parts.push(`${sql.trim()};\n`)
  }
  return parts.join('\n')
}

/**
 * The user's owned data (see ownedData.ts) of the local database as an SQL
 * file that restores itself: the extensions, the schema of a new local
 * database, then the rows in the project dump's format (exportProjectDump.ts),
 * parents before children — the same rows as the SQLite export.
 *
 * Not pg_dump's: that opens a transaction of its own (BEGIN, SET TRANSACTION
 * ISOLATION LEVEL …), which the server rejects inside the one that holds the
 * pruning — and leaves it open, read-only, on the shared connection.
 */
export async function dumpOwnedDataSql(
  db: Pick<PGlite, 'transaction'>,
  userId: string,
  mapPreferences: ExportedMapPreferences[] = [],
) {
  if (!isUuid(userId)) throw new Error('Invalid user UUID')
  return [
    `${DUMP_FORMAT_LINE}\n`,
    `-- exported: ${new Date().toISOString()}\n`,
    `-- One user's own data of their local database: the projects of their\n`,
    `-- accounts and the root quality controls and exports their accounts made,\n`,
    `-- without other users, other collaborators and login internals.\n`,
    `--\n`,
    `-- Restore into an empty database (PostgreSQL 18 or newer with the extensions\n`,
    `-- PostGIS, unaccent and pg_trgm): psql -v ON_ERROR_STOP=1 -f <this file>\n`,
    `-- Into a database that has the app's schema: only the part from "the data" on.\n`,
    `\n`,
    `-- the extensions the schema needs\n`,
    `CREATE EXTENSION IF NOT EXISTS postgis;\n`,
    `CREATE EXTENSION IF NOT EXISTS unaccent;\n`,
    `CREATE EXTENSION IF NOT EXISTS pg_trgm;\n`,
    `\n`,
    `-- the schema of a new database\n`,
    await schema(),
    mapPreferencesSchema,
    await ownedDataDump(db, userId, mapPreferences),
  ].join('')
}

/**
 * The owned rows as statements, parents before children, in one transaction
 * with SET LOCAL electric.syncing = 'true': that keeps the triggers from
 * deriving rows the dump brings along — a derived directory row would take
 * the unique key of the dumped one, which is then skipped, and the roles
 * pointing at it fail.
 *
 * Pruning and reading share one transaction of the local database, rolled
 * back at the end. It has to be db.transaction: its lock keeps sync batches
 * and edits out until then — with a manual BEGIN a sync batch would commit
 * the pruning.
 */
export async function ownedDataDump(
  db: Pick<PGlite, 'transaction'>,
  userId: string,
  mapPreferences: ExportedMapPreferences[] = [],
) {
  if (!isUuid(userId)) throw new Error('Invalid user UUID')
  const parts = await db.transaction(async (tx) => {
    await pruneToOwnedData(tx, userId)
    const parts: string[] = []
    for (const table of await exportableTables(tx)) {
      parts.push(...((await tableDump(tx, table, 'TRUE'))?.parts ?? []))
    }
    parts.push(...mapPreferencesInsertStatements(mapPreferences))
    await tx.rollback()
    return parts
  })
  return [
    `\n-- the data\n`,
    `BEGIN;\n`,
    `SET LOCAL electric.syncing = 'true';\n`,
    ...parts,
    `\nCOMMIT;\n`,
  ].join('')
}
