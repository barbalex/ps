import { PGlite } from '@electric-sql/pglite'
import { worker } from '@electric-sql/pglite/worker'
import { postgis } from '@electric-sql/pglite-postgis'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'

// The database of one import of a user data export (src/modules/userDump/
// scratchDb.ts): in memory, gone with the worker. The extensions are
// registered here, where the WASM runs — as pglite-worker.ts does for the
// synced database; the export's schema creates them.
worker({
  init: () =>
    PGlite.create({
      extensions: { postgis, unaccent, pg_trgm },
    }),
})
