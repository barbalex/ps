import { PGlite } from '@electric-sql/pglite'
import { worker } from '@electric-sql/pglite/worker'
import { electricSync } from '@electric-sql/pglite-sync'
import { postgis } from '@electric-sql/pglite-postgis'
// folded search text for the global search (src/sql/searchText.sql).
// Browser only: the server has neither the column nor the extensions
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { live } from '@electric-sql/pglite/live'

import { reportSyncRejectionsFromWorker } from './modules/syncErrorRecovery.ts'
import { LEADER_ANNOUNCEMENT } from './modules/syncLeader.ts'

// sync apply errors (e.g. FK violations) surface as unhandled rejections in
// this worker — forward them so the page can recover
reportSyncRejectionsFromWorker()

worker({
  async init() {
    // PGliteWorker calls init on the worker that won the tab election, right
    // after it took the election lock: the one moment this side knows. Tell
    // the page, which can miss the library's own message (syncLeader.ts)
    postMessage({ type: LEADER_ANNOUNCEMENT })
    return PGlite.create('idb://ps', {
      extensions: {
        live,
        electric: electricSync(),
        postgis,
        unaccent,
        pg_trgm,
      },
      relaxedDurability: true,
      // debug: true,
    })
  },
})
