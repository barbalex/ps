// Healing for the own layers a run on a database that was still syncing left
// behind (see ensureOwnVectorLayers.ts): such a layer keeps the server's layer
// of its name from arriving, so the sync stopped on it — "Synchronisation
// error", and a reload ran into the same layer again.
import { initialSyncAppliedAtom, store } from '../store.ts'
import { removeOrphanOwnVectorLayers } from './ensureOwnVectorLayers.ts'
import { fetchServerVectorLayers } from './fetchServerVectorLayers.ts'

// sessionStorage: per tab and page session, gone with the tab
const RELOADED_FLAG = 'ps-own-layer-repair-reload'

const reloadedBefore = () => {
  try {
    return sessionStorage.getItem(RELOADED_FLAG) === '1'
  } catch {
    // sessionStorage unavailable (private mode, quota): reload once per page
    return false
  }
}

const markReloaded = () => {
  try {
    sessionStorage.setItem(RELOADED_FLAG, '1')
  } catch {
    // the page reloads regardless; the flag only guards a later one
  }
}

/** whether the page starts over after a repair */
export const shouldReloadAfterOwnLayerRepair = ({
  removed,
  syncApplied,
  reloadedBefore,
}: {
  removed: number
  syncApplied: boolean
  reloadedBefore: boolean
}) => removed > 0 && !syncApplied && !reloadedBefore

/**
 * Removes the leftover own layers of the given projects. With the initial
 * sync not applied — it stopped on such a layer — the page then starts over,
 * once per session, so the sync runs again with the way free. Returns how
 * many layers were removed.
 */
export const repairOwnVectorLayers = async (projectIds: string[]) => {
  const removed = await removeOrphanOwnVectorLayers(
    projectIds,
    fetchServerVectorLayers,
  )
  if (
    !shouldReloadAfterOwnLayerRepair({
      removed,
      syncApplied: store.get(initialSyncAppliedAtom),
      reloadedBefore: reloadedBefore(),
    })
  ) {
    return removed
  }
  markReloaded()
  window.location.reload()
  return removed
}
