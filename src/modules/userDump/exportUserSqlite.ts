import type { PGlite } from '@electric-sql/pglite'
import { validate as isUuid } from 'uuid'

import {
  addMapPreferencesToSqlite,
  copyTablesToSqlite,
  missingSqliteReferences,
  openSqlite,
  sqliteBlob,
} from '../projectDump/exportProjectSqlite.ts'
import type { ExportedMapPreferences } from '../mapPreferencesExport.ts'
import { exportableTables, pruneToOwnedData } from './ownedData.ts'

/**
 * The user's owned data (see ownedData.ts) of the local database as a
 * SQLite database, for SQLite tools — the same rows as the SQL export.
 *
 * Pruning and copying share one transaction of the local database. Its lock
 * keeps sync batches and edits queued until the end; the transaction is
 * rolled back and the local database is left as it was.
 */
export async function buildUserSqlite(
  db: Pick<PGlite, 'transaction'>,
  userId: string,
  mapPreferences: ExportedMapPreferences[] = [],
) {
  if (!isUuid(userId)) throw new Error('Invalid user UUID')
  const sqlite = await openSqlite()
  try {
    const copied = await db.transaction(async (tx) => {
      await pruneToOwnedData(tx, userId)
      const tables = await exportableTables(tx)
      const copied = await copyTablesToSqlite(
        sqlite,
        tx,
        tables.map((table) => ({ table, where: 'TRUE' })),
      )
      const preferenceRows = addMapPreferencesToSqlite(sqlite, mapPreferences)
      await tx.rollback()
      return {
        tableCount: copied.tableCount + 2,
        rowCount: copied.rowCount + preferenceRows,
      }
    })
    return {
      ...copied,
      blob: sqliteBlob(sqlite, 'sqlite'),
      missingReferences: missingSqliteReferences(sqlite),
    }
  } finally {
    sqlite.close()
  }
}
