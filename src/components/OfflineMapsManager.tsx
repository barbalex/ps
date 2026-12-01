import { useEffect } from 'react'
import { useAtomValue } from 'jotai'

import {
  autoRefreshDue,
  offlineMapsStore,
  removeRegion,
  resumeRegion,
  sweepExpired,
  syncRegions,
} from '../modules/offlineMaps/actions.ts'
import {
  initialSyncAppliedAtom,
  offlineMapRegionsAtom,
  onlineAtom,
  pgliteDbAtom,
  store,
  syncObjectAtom,
} from '../store.ts'

// the sweep of expired tiles and the refreshes due: at boot, then now and then
const SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000
// how often the areas are matched against the projects the account still has
const LOST_ACCESS_INTERVAL_MS = 30_000

const report = (what: string) => (error: unknown) =>
  console.error(`OfflineMapsManager: ${what} failed`, error)

/**
 * Keeps the offline maps alive between sessions: the stored areas at boot,
 * tiles past their cache duration, downloads a reload or a lost connection
 * interrupted, refreshes that are due, areas of projects the account lost,
 * and the leave-page prompt while a download runs. Mounted once in
 * LayoutProtected (offline-maps-proposal.md, "Lifecycle").
 */
export const OfflineMapsManager = () => {
  const isOnline = useAtomValue(onlineAtom)
  const initialSyncApplied = useAtomValue(initialSyncAppliedAtom)
  const regions = useAtomValue(offlineMapRegionsAtom)

  // at boot: the stored areas, and the tiles past their cache duration
  useEffect(() => {
    syncRegions()
      .then(() => sweepExpired())
      .catch(report('boot'))
  }, [])

  // online: a download a reload or a lost connection interrupted goes on, and
  // the areas at AUTO_REFRESH_AT of their cache duration refresh
  useEffect(() => {
    if (!isOnline) return
    const resume = async () => {
      for (const region of await offlineMapsStore.listRegions()) {
        if (region.status === 'downloading') {
          await resumeRegion(region.offline_map_id)
        }
      }
      await autoRefreshDue()
    }
    resume().catch(report('resume'))
  }, [isOnline])

  useEffect(() => {
    const id = window.setInterval(() => {
      sweepExpired()
        .then(() => (isOnline ? autoRefreshDue() : undefined))
        .catch(report('sweep'))
    }, SWEEP_INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [isOnline])

  // the account lost a project: its areas go, the layers they point at too.
  // Only once the sync is up to date — a project whose rows have not arrived
  // yet is not gone, and removing on an empty table would delete everything
  // at every start.
  useEffect(() => {
    if (!initialSyncApplied || !isOnline) return
    const reconcile = () => {
      const upToDate =
        (store.get(syncObjectAtom) as { isUpToDate?: boolean } | null)
          ?.isUpToDate === true
      const db = store.get(pgliteDbAtom)
      if (!upToDate || !db) return
      void db
        .query('SELECT project_id FROM projects')
        .then((result) => {
          const known = new Set(
            (result.rows as { project_id: string }[]).map(
              (row) => row.project_id,
            ),
          )
          for (const region of store.get(offlineMapRegionsAtom)) {
            if (!known.has(region.project_id)) {
              void removeRegion(region.offline_map_id).catch(report('remove'))
            }
          }
        })
        .catch(report('lost access'))
    }
    reconcile()
    const id = window.setInterval(reconcile, LOST_ACCESS_INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [initialSyncApplied, isOnline])

  // leaving the page while a download runs: ask first
  const downloading = regions.some((region) => region.status === 'downloading')
  useEffect(() => {
    if (!downloading) return
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [downloading])

  return null
}
