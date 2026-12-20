import type { PGlite } from '@electric-sql/pglite'
import type {
  SyncShapesToTablesOptions,
  SyncShapesToTablesResult,
} from '@electric-sql/pglite-sync'

import {
  store,
  addNotificationAtom,
  initialSyncAppliedAtom,
  initialSyncingAtom,
  onlineAtom,
  pgliteDbAtom,
  syncObjectAtom,
} from '../store.ts'
import { constants } from './constants.ts'
import {
  isPostgrestTokenUnavailableError,
  requirePostgrestToken,
} from './fetchPostgrestToken.ts'
import { dependencyLevels, untilApplied } from './syncStages.ts'
import { armSyncErrorRecovery, syncRecovered } from './syncErrorRecovery.ts'
import { buildSyncShapes } from './syncShapes.ts'
import { stageKey, startMoveOuts, type SyncHooks } from './syncMoveOuts.ts'
import { notifyLiveTables } from './gateLiveNotifyTriggers.ts'

/** the aggregate sync object stored in syncObjectAtom */
export type PsSyncObject = SyncShapesToTablesResult & {
  /** every stage's snapshot has been applied (committed) locally */
  readonly isApplied: boolean
  /** a stage received up-to-date and its apply transaction is still running */
  readonly isApplying: boolean
}

// pglite-worker.ts registers electricSync() under the `electric` namespace;
// store.ts types the db atom as plain PGlite, so the namespace is re-declared here.
type ElectricDb = PGlite & {
  electric: {
    syncShapesToTables: (
      options: SyncShapesToTablesOptions,
    ) => Promise<SyncShapesToTablesResult>
  }
}

const url = constants.getElectricUri()

// Bypass browser HTTP cache for shape requests so stale offset=-1 snapshots
// (which survive a site-storage clear) never cause an expired-handle replay bug
// https://github.com/electric-sql/pglite/issues/962
const noCacheFetch: typeof fetch = (input, init) =>
  fetch(input, { ...init, cache: 'no-store' })

export const startSyncing = async (userId: string) => {
  const db = store.get(pgliteDbAtom)
  const syncStart = Date.now()

  // is syncObjectAtom exists, return
  const syncObject = store.get(syncObjectAtom)
  if (syncObject) return
  store.set(initialSyncAppliedAtom, false)

  // Using persistent key for live updates across page reloads
  // On reload: shapes already exist (409 warnings), Electric resumes streaming changes
  // PGlite data persists in IndexedDB, so no need to clear or re-sync everything

  // Preflight the PostgREST JWT so Caddy's forward_auth gate on the Electric
  // endpoint accepts the shape requests. The token must be the one of THIS
  // user: the auth server rejects shapes whose params[1] is not the caller.
  await requirePostgrestToken(userId)
  // Function-valued header so every shape request resolves the CURRENT token
  // from fetchPostgrestToken's expiry-aware cache — a static header would 401
  // on every long-poll once the 1h PostgREST JWT expires (caddy forward_auth).
  // Never `Bearer null`: without a token the request would only be rejected,
  // so nothing is sent and the stream retries on its own backoff
  const authHeaders = {
    Authorization: async () => `Bearer ${await requirePostgrestToken(userId)}`,
  } as unknown as Record<string, string>

  try {
    // shape definitions (table, where, columns) are shared with the auth
    // server, which rejects any shape request that deviates from them — and
    // with the desktop companion, which mirrors syncShapes.ts
    const shapes = buildSyncShapes({
      url,
      userId,
      headers: authHeaders,
      fetchClient: noCacheFetch,
    })

    // A row that leaves one of these shapes — deleted on the server, moved
    // out of the user's reach — arrives as an event the library drops. The
    // hooks keep the rows' tags and turn the event into deletes; and once,
    // a local database from before them is read anew, as on a first run.
    // The token above was asked for: the stack answered.
    const moveOuts = await startMoveOuts(db as PGlite, shapes)
    const onApplied: SyncHooks['onApplied'] = async (tx, applied) => {
      await moveOuts.onApplied(tx, applied)
      await notifyLiveTables(
        tx,
        [...applied]
          .filter(([, messages]) => messages.length)
          .map(([table]) => table),
      )
    }

    // Apply the shapes in FK-safe levels: every table's foreign-key parents
    // are subscribed and up to date before its own level starts. pglite
    // enforces the (deferred) foreign keys at every apply transaction's
    // commit, and Electric streams shapes concurrently without cross-shape
    // ordering — without the levels, a child row arriving before its parent
    // (e.g. subproject_roles before subprojects) aborts the whole initial
    // sync. Live changes are unaffected: parents exist by then, and the rare
    // same-transaction parent+child insert is caught by the FK error
    // recovery (syncErrorRecovery.ts).
    const levels = await dependencyLevels(
      db as PGlite,
      Object.values(shapes).map((s) => s.table),
    )

    let notifiedUnexpectedStreamError = false
    const onError = (error: unknown) => {
      if (stopped) return
      if (error instanceof Error && error.name === 'SyncApplyError') {
        console.error('Electric sync stopped before advancing its checkpoint:', error)
        aggregate.unsubscribe()
        store.set(initialSyncingAtom, false)
        store.set(addNotificationAtom, {
          intent: 'error',
          title: 'Synchronisation error',
          body: 'Local data could not be synchronised. Reload while online to retry. Do not clear site data if you have unsynced edits.',
        })
        return
      }
      const errorStr = error?.toString() || ''
      // An expired shape handle is the library's 409, by the status its error
      // carries — never "409" among its words, which name the request's
      // address: a user's id holding the digits made every error of a stream
      // there one, and a sync that stalled was not told of
      const is409 = (error as { status?: unknown } | null)?.status === 409

      if (is409) {
        // 409 = the shape handle is expired; the client library transparently
        // re-fetches the snapshot (Electric currently never resumes subquery
        // shapes incrementally). Do NOT release the boot phase here: at this
        // point a shape may still be mid-refetch (its table cleared, snapshot
        // not yet applied), and mounted live queries would read the empty
        // table and never be notified of the refill. InitialSyncManager
        // releases once every stage's snapshot is applied (isApplied).
        return
      }

      if (isPostgrestTokenUnavailableError(error)) {
        if (error.reason === 'network') {
          // offline, like a request that failed on the way out (below)
          console.warn('Electric: network error detected, marking offline')
          store.set(onlineAtom, false)
          return
        }
        // the auth server gave no token (rate limit, signed out): nothing is
        // wrong with the sync — it resumes once there is one again
        console.warn(
          'Electric: no auth token, shape request postponed:',
          error.message,
        )
        return
      }

      // Network disconnect — mark offline so Syncer stops sync immediately
      const isNetworkError =
        errorStr.includes('ERR_INTERNET_DISCONNECTED') ||
        errorStr.includes('Failed to fetch') ||
        errorStr.includes('NetworkError') ||
        errorStr.includes('network') ||
        error instanceof TypeError
      if (isNetworkError) {
        console.warn('Electric: network error detected, marking offline')
        store.set(onlineAtom, false)
        return
      }

      console.error('❌ Syncer error:', error)
      //  Don't set syncingAtom to false - let timeout or onInitialSync handle it.
      // Anything else silently stalls the stream — no indicator shows a stall,
      // so tell the user once per sync session to reload
      if (!notifiedUnexpectedStreamError) {
        notifiedUnexpectedStreamError = true
        store.set(addNotificationAtom, {
          intent: 'error',
          duration: 30000,
          title: 'Synchronisation error',
          body: 'Live synchronisation stopped with an unexpected error. Your changes are queued locally — reload the page to resume syncing.',
        })
      }
    }
    // must-refetch control messages need no error handling here: pglite-sync
    // clears the shape's table and re-applies the new snapshot in one
    // transaction. The clear is clearForRefetch (syncRefetch.ts): a plain
    // DELETE took the children of a cascading key along and blanked the
    // references of a set-null key, at the commit, for every browser that met
    // the changed shape

    const syncs: SyncShapesToTablesResult[] = []
    let allStagesStarted = false
    // onInitialSync fired per stage: pglite-sync calls it after the apply
    // transaction committed, whereas isUpToDate flips as soon as the stream
    // RECEIVED the up-to-date marker — possibly long before the rows exist
    const stageApplied: boolean[] = []
    let stopped = false
    const diagTimers: ReturnType<typeof setInterval>[] = []
    // aggregate over the per-level syncs: InitialSyncManager polls
    // isApplied/isApplying, AuthAndDb and clearLocalSyncedData call unsubscribe
    const aggregate: PsSyncObject = {
      unsubscribe: () => {
        stopped = true
        for (const timer of diagTimers) clearInterval(timer)
        for (const sync of syncs) sync.unsubscribe()
      },
      get isUpToDate() {
        return !stopped && allStagesStarted && syncs.every((sync) => sync.isUpToDate)
      },
      get isApplied() {
        return (
          !stopped && allStagesStarted &&
          syncs.length === levels.length &&
          syncs.every((_, index) => stageApplied[index] === true)
        )
      },
      get isApplying() {
        return syncs.some(
          (sync, index) => sync.isUpToDate && stageApplied[index] !== true,
        )
      },
      get streams() {
        return Object.assign({}, ...syncs.map((sync) => sync.streams))
      },
    } as PsSyncObject

    armSyncErrorRecovery()

    const startStage = async (index: number) => {
      const level = levels[index]!
      const stageShapes = Object.fromEntries(
        Object.entries(shapes).filter(([, shape]) =>
          level.includes(shape.table),
        ),
      )
      const isLast = index === levels.length - 1
      const sync = await (db as ElectricDb).electric.syncShapesToTables({
        shapes: stageShapes,
        // one persistent key per level, for live updates across page reloads
        key: stageKey(index),
        // fresh subscriptions bulk-load the snapshot via json_to_recordset
        // (10k rows per statement) instead of batched INSERTs; pglite-sync
        // ignores this when resuming persisted state (409 re-snapshots)
        initialInsertMethod: 'json',
        // the repository's patch of the library calls them
        // (scripts/patch-pglite-sync.mjs)
        onMessages: moveOuts.onMessages,
        onApplied,
        onInitialSync: async () => {
          if (stopped) return
          stageApplied[index] = true
          if (!isLast) return
          console.log(
            `Initial sync done (${levels.length} stages, ${Math.round((Date.now() - syncStart) / 1000)}s)`,
          )
          store.set(initialSyncingAtom, false)
          store.set(initialSyncAppliedAtom, true)
          syncRecovered()
        },
        onError,
      } as SyncShapesToTablesOptions)

      // Validate sync object
      if (!sync || typeof sync.unsubscribe !== 'function') {
        throw new Error('Invalid sync object returned from syncShapesToTables')
      }
      if (stopped) {
        sync.unsubscribe()
        return
      }
      syncs.push(sync)

      // a stage that has not settled after a minute is abnormal: name the
      // shapes still syncing (once), otherwise stay silent
      const stageStart = Date.now()
      const diagTimer = setInterval(() => {
        if (sync.isUpToDate) {
          clearInterval(diagTimer)
          return
        }
        if (Date.now() - stageStart < 60_000) return
        clearInterval(diagTimer)
        const pending = Object.entries(sync.streams)
          .filter(
            ([, stream]) => !(stream as { isUpToDate?: boolean }).isUpToDate,
          )
          .map(([name]) => name)
        console.warn(
          `startSyncing: stage ${index + 1}/${levels.length} not up to date after 60s, still syncing: ${pending.join(', ')}`,
        )
      }, 1000)
      diagTimers.push(diagTimer)
    }

    // subscribe and settle the first level before returning; the remaining
    // levels chain in the background, each gated on its parents' level
    await startStage(0)
    if (levels.length > 1) {
      void (async () => {
        for (let index = 1; index < levels.length; index++) {
          try {
            await untilApplied(() => stopped || stageApplied[index - 1] === true, `${index}/${levels.length}`)
            if (stopped) return
            await startStage(index)
          } catch (error) {
            if (stopped) return
            // a hung or failed level: the later levels are not started (their
            // parents are missing). Stop the sync so Syncer restarts it from
            // the persisted stage state once the user is online again.
            console.error(`Error starting sync stage ${index + 1}:`, error)
            aggregate.unsubscribe()
            store.set(syncObjectAtom, null)
            store.set(onlineAtom, false)
            return
          }
        }
      })().finally(() => {
        allStagesStarted = true
      })
    } else {
      allStagesStarted = true
    }

    return aggregate
  } catch (error) {
    console.error('Error starting sync:', error)
    throw error
  }
}
