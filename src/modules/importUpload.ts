import type { PostgrestClient } from '@supabase/postgrest-js'

import { operationsQueueAtom, store } from '../store.ts'
import { requirePostgrestToken } from './fetchPostgrestToken.ts'
import type { ExportedMapPreferences } from './mapPreferencesExport.ts'
import { flushAggregatedUpdates } from './operationAggregation.ts'

/**
 * What an import does around its upload, a project dump's and a user data
 * export's alike (useImportProjectDump.ts, useImportUserDump.ts).
 */

/**
 * A file of another export format of this app — the SQLite and GeoPackage
 * snapshots: copies for other programs, without a schema, so only the SQL
 * file comes back through an import. The format's name, to say so; null for
 * any other file.
 */
export const snapshotFormatOf = (file: File): string | null =>
  /\.(sqlite3?|db)$/i.test(file.name) ? 'SQLite'
  : /\.gpkg$/i.test(file.name) ? 'GeoPackage'
  : null

/**
 * Local edits still queued must reach the server before an import —
 * typically the delete of a project that is imported again, else the insert
 * collides. Buffered field edits count too: flush them into the queue so the
 * wait drains them as well.
 */
export const waitForOperationsQueue = async (timeoutMs = 120_000) => {
  flushAggregatedUpdates()
  const start = Date.now()
  while (
    store.get(operationsQueueAtom).length &&
    Date.now() - start < timeoutMs
  ) {
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

/** a project's map views, through the RPC that binds the initial view to the member */
export const restoreMapPreferencesOnServer = async (
  postgrestClient: PostgrestClient | null,
  userId: string | null | undefined,
  projectId: string,
  preferences: Pick<ExportedMapPreferences, 'current' | 'initial'>,
) => {
  if (!postgrestClient || !userId) {
    throw new Error('Cannot restore map preferences without a session')
  }
  const token = await requirePostgrestToken(userId)
  const { error } = await postgrestClient
    .rpc('restore_project_map_preferences', {
      p_project_id: projectId,
      p_current: preferences.current,
      p_initial: preferences.initial,
    })
    .setHeader('Authorization', `Bearer ${token}`)
  if (error) throw new Error(error.message)
}
