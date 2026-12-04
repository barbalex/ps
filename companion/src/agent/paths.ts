import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** this package's folder */
export const packageDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
)
/** the agent's own SQL (gis-schema.sql) */
export const agentSqlDir = join(packageDir, 'src', 'agent', 'sql')
/**
 * The files `npm run sync-sql` mirrors from the repository into this
 * package: the shape definitions, the SQL the browser database runs and the
 * sync modules. Never edited by hand.
 */
export const sharedDir = join(packageDir, 'src', 'shared')
