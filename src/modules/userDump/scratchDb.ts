import type { PGlite } from '@electric-sql/pglite'
import { PGliteWorker } from '@electric-sql/pglite/worker'
import { v7 as uuidv7 } from 'uuid'

import { parseUserDump, type ParsedUserDump } from './parseUserDump.ts'
import { upgradeExportDatabase } from './upgradeSteps.ts'
import { UserDumpError } from './UserDumpError.ts'

/**
 * The database of one import: in memory, in a worker of its own. An export
 * is loaded into it under the schema of its day, which the upgrade steps
 * then bring up to date — so the import reads rows that already fit today's
 * data model. Nothing of it reaches the synced database: it is read, row by
 * row, for the upload, and closed when the import is over.
 */

/** what the import needs of it; a PGlite in a test, a PGliteWorker in the app */
export type ExportDatabase = Pick<PGlite, 'query' | 'exec' | 'transaction'> & {
  close: () => Promise<void>
}

/**
 * Its id makes it a group of its own in PGlite's election of a leader among
 * tabs: the synced database's worker is of another file, and two imports in
 * two tabs do not share one database. The extensions are registered in the
 * worker, where the WASM runs (user-dump-scratch-worker.ts); the export's
 * schema creates them.
 */
export const createExportDatabase = async (): Promise<ExportDatabase> => {
  const worker = new Worker(
    new URL('../../user-dump-scratch-worker.ts', import.meta.url),
    { type: 'module' },
  )
  try {
    return await PGliteWorker.create(worker, {
      id: `ps-user-dump-import:${uuidv7()}`,
    })
  } catch (error) {
    worker.terminate()
    throw error
  }
}

/**
 * Loads the file: its schema, then its rows, then the statements that bring
 * an older local database up to date. The rows go in under the sync flag,
 * set here and not taken from the file: without it the schema's own triggers
 * would derive rows as the file loads — a directory row ahead of the dumped
 * one, taking its unique key. A part of the file that does not build makes
 * it not this app's file; a step of the upgrade that fails ends the import
 * before anything is written (UserDumpError 'upgrade').
 */
export const loadExportDatabase = async (
  db: Pick<PGlite, 'query' | 'exec' | 'transaction'>,
  dump: ParsedUserDump,
) => {
  const detail = (error: unknown) => (error as Error).message
  try {
    await db.exec(dump.schemaSql)
  } catch (error) {
    throw new UserDumpError(
      'invalid',
      `the schema of the file does not build: ${detail(error)}`,
    )
  }
  try {
    await db.transaction(async (tx) => {
      await tx.exec(`SET LOCAL electric.syncing = 'true'`)
      await tx.exec(dump.rowsSql)
    })
  } catch (error) {
    throw new UserDumpError(
      'invalid',
      `the rows of the file do not load: ${detail(error)}`,
    )
  }
  await upgradeExportDatabase(db)
}

/** parses the file and loads it into a database of the import's own */
export const openExportDatabase = async (
  db: Pick<PGlite, 'query' | 'exec' | 'transaction'>,
  text: string,
) => {
  const dump = parseUserDump(text)
  await loadExportDatabase(db, dump)
  return dump
}
