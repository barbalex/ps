import type { PGlite } from '@electric-sql/pglite'

/**
 * Multi-tab: PGliteWorker elects one leader tab per database; the other tabs
 * proxy their queries to it. The electric namespace, however, is set up on
 * the client side of every tab, so without a gate every open tab would run
 * its own copy of all shape streams against the shared database. Only the
 * leader tab syncs; it also forwards NOTIFYs to the other tabs, so their
 * live queries still refresh.
 *
 * `isLeader` flips to true when this tab's worker takes over after the
 * previous leader closed. PGliteWorker only emits `leader-change` for the
 * losing side, hence the polling.
 *
 * PGliteWorker (0.6.x) starts with `isLeader` false and sets it on the
 * worker's `leader-now` message — but listens for that message only once an
 * awaited lock grant lets it continue, while the worker posts `ready` and
 * `leader-now` back to back. A page that is busy at that moment (a first run
 * is still loading its modules) handles both in a row, without a listener,
 * and the message is lost: the database works, `isLeader` stays false, and
 * the tab never starts its streams — the boot waits out its inactivity
 * fallback and shows an empty database. So the worker announces its election
 * itself (LEADER_ANNOUNCEMENT, pglite-worker.ts) on a channel the page
 * listens on from the start, and createDb folds that into `isLeader`
 * (ensurePgliteDb.ts).
 */

/** what pglite-worker.ts sends the page when PGliteWorker calls its init: the worker won the election */
export const LEADER_ANNOUNCEMENT = 'ps-leader-now'

type LeaderAwareDb = {
  isLeader?: boolean
  onLeaderChange?: (callback: () => void) => () => void
}

export const isSyncLeader = (db: PGlite | null) => {
  const leader = (db as LeaderAwareDb | null)?.isLeader
  // a non-worker PGlite (tests, fallbacks) has no election: it is the leader
  return leader === undefined ? true : leader
}

const POLL_MS = 1000

/** calls back whenever this tab's leadership changes; returns the unsubscribe */
export const watchSyncLeader = (
  db: PGlite,
  callback: (isLeader: boolean) => void,
) => {
  let last = isSyncLeader(db)
  const check = () => {
    const next = isSyncLeader(db)
    if (next === last) return
    last = next
    callback(next)
  }
  const unsubscribe = (db as LeaderAwareDb).onLeaderChange?.(check)
  const timer = setInterval(check, POLL_MS)
  return () => {
    clearInterval(timer)
    unsubscribe?.()
  }
}
