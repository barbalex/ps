// What the offline maps UI and the manager do: start, resume, refresh and
// remove an offline map, the sweep of expired tiles, and the notification of
// a running download. Browser glue around the download engine.

import { v7 as uuidv7 } from 'uuid'

import {
  addNotificationAtom,
  intlAtom,
  offlineMapRegionsAtom,
  offlineMapsRevisionAtom,
  onlineAtom,
  removeNotificationAtom,
  store,
  updateNotificationAtom,
} from '../../store.ts'
import {
  budgetLines,
  budgetsExceeded,
  highestLevelOf,
  sourceKeyOf,
  type LayerPlan,
} from './estimate.ts'
import { DownloadEngine, type DownloadMode } from './downloadEngine.ts'
import { forgetObjectUrls } from './objectUrls.ts'
import { changedLayersOf, planDownload } from './plan.ts'
import { getOfflineMapsStore } from './store/idbStore.ts'
import type {
  OfflineBounds,
  OfflineMapLayer,
  OfflineMapRegion,
  QueueItem,
} from './types.ts'

export const offlineMapsStore = getOfflineMapsStore()

export const downloadEngine = new DownloadEngine({
  store: offlineMapsStore,
  isOnline: () => store.get(onlineAtom),
})

const DAY_MS = 86_400_000
// a progress notification is paused; paused ones are removed after their
// duration whatever their state, so keep it long enough for any download
const PROGRESS_DURATION_MS = 7 * 24 * 60 * 60 * 1000
// an area at this share of its cache duration refreshes by itself
export const AUTO_REFRESH_AT = 0.8

const format = (
  id: string,
  defaultMessage: string,
  values?: Record<string, string | number>,
) =>
  store.get(intlAtom)?.formatMessage({ id, defaultMessage }, values) ??
  defaultMessage

// the atom mirrors the store
export const syncRegions = async () => {
  store.set(offlineMapRegionsAtom, await offlineMapsStore.listRegions())
}

const patchRegion = (region: OfflineMapRegion) =>
  store.set(offlineMapRegionsAtom, (prev) =>
    prev.map((r) => (r.offline_map_id === region.offline_map_id ? region : r)),
  )

// stored tiles changed without the coverage doing so: the layers redraw
const bumpRevision = () => store.set(offlineMapsRevisionAtom, (n) => n + 1)

// the runs in flight, by offline map: a removal waits for its run to settle
const runs = new Map<string, Promise<void>>()

export type DownloadPlan = {
  name: string
  projectId: string
  bounds: OfflineBounds
  layers: { plan: LayerPlan; level: number }[]
}

const layerOf = ({
  plan,
  level,
}: DownloadPlan['layers'][number]): OfflineMapLayer => ({
  ...(plan.kind === 'wms' ?
    { kind: 'wms' as const, wms: plan.wms }
  : { template: plan.template, subdomains: plan.subdomains ?? null }),
  sourceKey: sourceKeyOf(plan),
  layerId: plan.id,
  label: plan.label,
  provider: plan.resolved.provider.label,
  keyKind: plan.resolved.keyKind,
  level,
  maxDays: plan.resolved.policy.maxDays,
  budget: plan.resolved.policy.budget,
  imagery: plan.imagery,
  configHash: plan.configHash,
})

// downloads an area: the region record, its queue, the run. Refuses a plan
// that breaks a budget — the download view disables the button, this is the
// second gate.
export const startDownload = async (plan: DownloadPlan) => {
  const selection = plan.layers.map(({ plan: layer, level }) => ({
    plan: layer,
    level,
  }))
  if (budgetsExceeded(budgetLines(plan.bounds, selection))) {
    throw new Error('offline maps: the plan breaks a budget')
  }
  const offline_map_id = uuidv7()
  const region: OfflineMapRegion = {
    offline_map_id,
    name: plan.name,
    project_id: plan.projectId,
    bounds: plan.bounds,
    status: 'downloading',
    created_at: Date.now(),
    last_refreshed_at: null,
    layers: plan.layers.map(layerOf),
    total: 0,
    done: 0,
    failed: 0,
    bytes: 0,
  }
  await offlineMapsStore.putRegion(region)
  await offlineMapsStore.enqueue(planDownload(region))
  await syncRegions()
  // not awaited: the run reports through the atoms and a notification
  void run(offline_map_id, 'download').catch((error) =>
    console.error('offline maps: download failed', error),
  )
  return offline_map_id
}

// continues a download its queue still holds (after a reload, or after the
// connection dropped), or fetches what an incomplete area is missing
export const resumeRegion = async (offline_map_id: string) => {
  const region = await offlineMapsStore.getRegion(offline_map_id)
  if (!region || downloadEngine.isRunning(offline_map_id)) return
  const queued = await offlineMapsStore.listQueue(offline_map_id)
  if (!queued.length) {
    const missing: QueueItem[] = []
    for (const item of planDownload(region)) {
      if (!(await offlineMapsStore.getTile(item.tileKey))) missing.push(item)
    }
    await offlineMapsStore.enqueue(
      missing.map((item, order) => ({ ...item, order })),
    )
    if (!missing.length) {
      const ready = { ...region, status: 'ready' as const }
      await offlineMapsStore.putRegion(ready)
      patchRegion(ready)
      return
    }
  }
  const downloading = { ...region, status: 'downloading' as const }
  await offlineMapsStore.putRegion(downloading)
  patchRegion(downloading)
  await run(offline_map_id, 'download')
}

// revalidates every stored tile of an area: an unchanged tile costs a 304.
// With the layers as they are configured today (the download view's plans):
// a layer that changed since the download has other pictures — the area
// downloads again with the layer of today, and the tiles of the old
// configuration that nothing needs any more go
export const refreshRegion = async (
  offline_map_id: string,
  current: LayerPlan[] = [],
) => {
  const region = await offlineMapsStore.getRegion(offline_map_id)
  if (!region || downloadEngine.isRunning(offline_map_id)) return
  const changed = changedLayersOf(region, current)
  if (changed.length) {
    const plansById = new Map(current.map((plan) => [plan.id, plan]))
    const layers = region.layers.map((layer) => {
      const plan =
        changed.includes(layer) ? plansById.get(layer.layerId!) : undefined
      // the layer keeps its level, where the configuration of today has it
      return plan ?
          layerOf({ plan, level: Math.min(layer.level, highestLevelOf(plan)) })
        : layer
    })
    const keysOf = (of: OfflineMapLayer[]) =>
      new Set(
        planDownload({ ...region, layers: of }).map((item) => item.tileKey),
      )
    const needed = keysOf(layers)
    const doomed = [...keysOf(changed)].filter(
      (tileKey) => !needed.has(tileKey),
    )
    await offlineMapsStore.unlinkTiles(offline_map_id, doomed)
    // every tile is queued: the stored ones are linked, not fetched
    await offlineMapsStore.enqueue(planDownload({ ...region, layers }))
    const downloading = { ...region, layers, status: 'downloading' as const }
    await offlineMapsStore.putRegion(downloading)
    forgetObjectUrls()
    patchRegion(downloading)
    await run(offline_map_id, 'download')
    return
  }
  if (region.status === 'expired') {
    // nothing left to revalidate: download again
    await offlineMapsStore.enqueue(planDownload(region))
    const downloading = { ...region, status: 'downloading' as const }
    await offlineMapsStore.putRegion(downloading)
    patchRegion(downloading)
    await run(offline_map_id, 'download')
    return
  }
  await run(offline_map_id, 'refresh')
}

export const removeRegion = async (offline_map_id: string) => {
  downloadEngine.cancel(offline_map_id)
  await runs.get(offline_map_id)
  runs.delete(offline_map_id)
  await offlineMapsStore.deleteRegion(offline_map_id)
  forgetObjectUrls()
  bumpRevision()
  await syncRegions()
}

// one notification per run: the progress while it runs, the result at its end
const run = async (offline_map_id: string, mode: DownloadMode) => {
  const region = await offlineMapsStore.getRegion(offline_map_id)
  if (!region) return
  const notificationId = store.set(addNotificationAtom, {
    title:
      mode === 'refresh' ?
        format('offlineMapsRefreshingTitle', 'Karten werden aktualisiert')
      : format('offlineMapsDownloadingTitle', 'Karten werden heruntergeladen'),
    body: region.name,
    intent: 'info',
    paused: true,
    dismissable: false,
    allDismissable: false,
    duration: PROGRESS_DURATION_MS,
  }) as string
  const promise = downloadEngine
    .run(offline_map_id, mode, {
      onProgress: (progress) => {
        patchRegion(progress)
        const done = progress.done + progress.failed
        store.set(updateNotificationAtom, {
          id: notificationId,
          draft: {
            progress:
              progress.total ?
                Math.min(100, Math.round((100 * done) / progress.total))
              : 0,
          },
        })
      },
    })
    .then(async (result) => {
      // cancelled: the queue stays, the download resumes later
      if (result === null) {
        store.set(removeNotificationAtom, notificationId)
        await syncRegions()
        return
      }
      const finished: OfflineMapRegion = {
        ...result,
        last_refreshed_at:
          result.status === 'ready' ? Date.now() : result.last_refreshed_at,
      }
      await offlineMapsStore.putRegion(finished)
      patchRegion(finished)
      if (mode === 'refresh') {
        forgetObjectUrls()
        bumpRevision()
      }
      if (result.status === 'ready') {
        // unpaused: shown briefly, then gone
        store.set(updateNotificationAtom, {
          id: notificationId,
          draft: {
            intent: 'success',
            paused: false,
            progress: undefined,
            title: format('offlineMapsReadyTitle', 'Offline-Karte bereit'),
            body: format(
              'offlineMapsReadyBody',
              '«{name}» ist offline verfügbar.',
              {
                name: result.name,
              },
            ),
          },
        })
      } else {
        store.set(removeNotificationAtom, notificationId)
        store.set(addNotificationAtom, {
          title: format('offlineMapsIncompleteTitle', 'Download unvollständig'),
          body: format(
            'offlineMapsIncompleteBody',
            '{failed} Kacheln von «{name}» fehlen. Die Verbindung prüfen und die Karte aktualisieren.',
            { failed: result.failed, name: result.name },
          ),
          intent: 'warning',
          dismissable: true,
          allDismissable: true,
          duration: 60_000,
        })
      }
    })
    .finally(() => {
      runs.delete(offline_map_id)
    })
  runs.set(offline_map_id, promise)
  await promise
}

// when an area's tiles were all fetched: the refresh, or the download
const fetchedAt = (region: OfflineMapRegion) =>
  region.last_refreshed_at ?? region.created_at

// the layers whose tiles are past their cache duration
const staleLayersOf = (region: OfflineMapRegion, now: number) =>
  region.layers.filter(
    (layer) =>
      layer.maxDays !== null &&
      now - fetchedAt(region) > layer.maxDays * DAY_MS,
  )

// deletes the tiles past their cache duration. An area that lost every layer
// to it stays as 'expired' — the list offers it to be downloaded again.
export const sweepExpired = async (now = Date.now()) => {
  for (const region of await offlineMapsStore.listRegions()) {
    if (downloadEngine.isRunning(region.offline_map_id)) continue
    const stale = staleLayersOf(region, now)
    if (!stale.length) continue
    const keptLayers = region.layers.filter((layer) => !stale.includes(layer))
    const staleKeys = new Set(
      planDownload({ ...region, layers: stale }).map((item) => item.tileKey),
    )
    // a tile a remaining layer needs stays
    const keptKeys = new Set(
      planDownload({ ...region, layers: keptLayers }).map(
        (item) => item.tileKey,
      ),
    )
    const doomed = [...staleKeys].filter((tileKey) => !keptKeys.has(tileKey))
    const before = await offlineMapsStore.regionTileKeys(region.offline_map_id)
    await offlineMapsStore.unlinkTiles(region.offline_map_id, doomed)
    const remaining = await offlineMapsStore.regionTileKeys(
      region.offline_map_id,
    )
    const share = before.length ? remaining.length / before.length : 0
    const updated: OfflineMapRegion = {
      ...region,
      layers: keptLayers,
      done: remaining.length,
      total: remaining.length,
      bytes: Math.round(region.bytes * share),
      status:
        remaining.length ?
          region.status === 'expired' ?
            'incomplete'
          : region.status
        : 'expired',
    }
    await offlineMapsStore.putRegion(updated)
  }
  forgetObjectUrls()
  bumpRevision()
  await syncRegions()
}

// refreshes the areas at AUTO_REFRESH_AT of their cache duration, one at a
// time — otherwise CARTO areas would expire in the field
export const autoRefreshDue = async (now = Date.now()) => {
  for (const region of await offlineMapsStore.listRegions()) {
    if (downloadEngine.isRunning(region.offline_map_id)) continue
    const due = region.layers.some(
      (layer) =>
        layer.maxDays !== null &&
        now - fetchedAt(region) >= AUTO_REFRESH_AT * layer.maxDays * DAY_MS,
    )
    if (due && region.status !== 'expired')
      await refreshRegion(region.offline_map_id)
  }
}
