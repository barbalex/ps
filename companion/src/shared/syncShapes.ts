import type { Transaction } from '@electric-sql/pglite'
import type { ShapeToTableOptions } from '@electric-sql/pglite-sync'

import { shapeDefinitions } from './shapeDefinitions.mjs'
import { mapColumnsByTable } from './mapColumns.ts'
import { clearForRefetch } from './syncRefetch.ts'

/**
 * The shapes pglite-sync subscribes to: one per entry of shapeDefinitions —
 * the table, its column list and its where with $1 bound to the signed-in
 * user — and what the apply needs per table.
 *
 * The desktop companion mirrors and uses this file too (`npm run sync-sql`),
 * so it imports nothing of the browser: no store, no React, no window.
 */
export const buildSyncShapes = ({
  url,
  userId,
  headers,
  fetchClient,
}: {
  /** the Electric shape endpoint */
  url: string
  /** the signed-in user's id: a where clause binds it as $1 */
  userId: string
  /** the Authorization header of every shape request */
  headers: ShapeToTableOptions['shape']['headers']
  fetchClient?: ShapeToTableOptions['shape']['fetchClient']
}): Record<string, ShapeToTableOptions> => {
  // shape definitions (table, where, columns) are shared with the auth
  // server, which rejects any shape request that deviates from them
  const shapes: Record<string, ShapeToTableOptions> = {}
  for (const [table, { where, columns, primaryKey }] of Object.entries(
    shapeDefinitions,
  )) {
    shapes[table] = {
      shape: {
        url,
        params: {
          table,
          ...(columns ? { columns } : {}),
          ...(where ? { where, params: { '1': userId } } : {}),
        },
        ...(fetchClient ? { fetchClient } : {}),
        headers,
      },
      table,
      primaryKey,
      // the service's must-refetch reads the table anew: cleared through
      // clearForRefetch, which keeps what refers to it
      onMustRefetch: (tx: Transaction) => clearForRefetch(tx, table),
      ...(mapColumnsByTable[table] ?
        { mapColumns: mapColumnsByTable[table] }
      : {}),
    }
  }
  return shapes
}
