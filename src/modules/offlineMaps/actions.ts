// What the offline maps UI and the manager do: start, resume, refresh and
// remove an offline map, the sweep of expired tiles, and the notification of
// a running download. Browser glue around the download engine.

import { v7 as uuidv7 } from 'uuid'
import { canonicalBackgroundId } from '../backgroundIds.ts'
import { exceededRefreshBudget } from './refreshBudget.ts'

import {
  addNotificationAtom,
  intlAtom,
  offlineMapRegionsAtom,
  offlineMapsRevisionAtom,
  onlineAtom,
  pgliteDbAtom,
  removeNotificationAtom,
  store,
  updateNotificationAtom,
} from '../../store.ts'
import {
  budgetLines,
  budgetsExceeded,
  highestLevelOf,
  coverLevelOf,
  sourceLevelOf,
  MAP_MAX_LEVEL,
  partTilesUpTo,
  sourceKeyOf,
  type LayerPlan,
} from './estimate.ts'
import { DownloadEngine, type DownloadMode } from './downloadEngine.ts'
import {
  deleteOfflineWfsFeatures,
  offlineWfsTotals,
} from './offlineWfsStore.ts'
import { forgetObjectUrls } from './objectUrls.ts'
import { changedLayersOf, planDownload } from './plan.ts'
import { getOfflineMapsStore } from './store/idbStore.ts'
import { swissAreas } from './tileMath.ts'
import { sourceKeyOfTemplate } from './tileKeys.ts'
import type {
  OfflineBounds,
  OfflineMapLayer,
  OfflineMapRegion,
  QueueItem,
} from './types.ts'
import { WfsDownloader, type OfflineWfsLayer } from './wfsDownload.ts'

export const offlineMapsStore = getOfflineMapsStore()

export const downloadEngine = new DownloadEngine({
  store: offlineMapsStore,
  isOnline: () => store.get(onlineAtom),
})

// the WFS part of a download: the features of an area's WFS layers into the
// browser's table. The CRS definitions come from the crs table, which syncs
export const wfsDownloader = new WfsDownloader({
  db: () => store.get(pgliteDbAtom),
  crsProj4Of: async (code) => {
    const db = store.get(pgliteDbAtom)
    if (!db) return null
    const result = await db.query<{ proj4: string | null }>(
      'SELECT proj4 FROM crs WHERE code = $1',
      [code],
    )
    return result.rows[0]?.proj4 ?? null
  },
  isOnline: () => store.get(onlineAtom),
})

// a run of an area: its tiles, or its features
export const isRunning = (offline_map_id: string) =>
  downloadEngine.isRunning(offline_map_id) ||
  wfsDownloader.isRunning(offline_map_id)

const isWfs = (layer: OfflineMapLayer): layer is OfflineWfsLayer =>
  layer.kind === 'wfs'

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

// the layers a plan of the download view stores in an area: a background's
// cover — swisstopo's tiles over Switzerland — and the plan's own source,
// which an opaque cover hides on interior tiles. A
// part that takes no tile of the area, or that its policy does not allow, is
// not stored
const layersOf = (
  { plan, level }: DownloadPlan['layers'][number],
  bounds: OfflineBounds,
): OfflineMapLayer[] => {
  const highest = Math.min(level, highestLevelOf(plan))
  const layers: OfflineMapLayer[] = []
  const parts = partTilesUpTo(bounds, plan, highest)
  if (plan.cover && parts.cover > 0) {
    const { resolved } = plan.cover
    layers.push({
      template: plan.cover.template,
      subdomains: null,
      area: swissAreas(plan.cover).cover,
      sourceKey: sourceKeyOfTemplate(plan.cover.template),
      layerId: plan.id,
      label: plan.cover.label,
      provider: resolved.provider.label,
      keyKind: resolved.keyKind,
      level: Math.min(highest, coverLevelOf(plan.cover, plan.maxLayerZoom)),
      maxDays: resolved.policy.maxDays,
      budget: resolved.policy.budget,
      imagery: plan.imagery,
      configHash: plan.configHash,
    })
  }
  if (!plan.cover || parts.under > 0) {
    layers.push({
      ...(plan.kind === 'wms' ? { kind: 'wms' as const, wms: plan.wms }
        : plan.kind === 'wfs' ?
          { kind: 'wfs' as const, wfs: plan.wfs, features: null }
        : {
            template: plan.template,
            subdomains: plan.subdomains ?? null,
            ...(plan.cover ?
              { area: swissAreas(plan.cover).under }
            : {}),
          }),
      sourceKey: sourceKeyOf(plan),
      layerId: plan.id,
      label: plan.cover?.transparent ? plan.resolved.provider.label : plan.cover ?
          format(
            'offlineMapsOutsideLayer',
            '{provider} · ausserhalb der Schweiz',
            { provider: plan.resolved.provider.label },
          )
        : plan.label,
      provider: plan.resolved.provider.label,
      keyKind: plan.resolved.keyKind,
      // a WFS layer has no level
      level: plan.kind === 'wfs' ? MAP_MAX_LEVEL : Math.min(highest, sourceLevelOf(plan)),
      maxDays: plan.resolved.policy.maxDays,
      budget: plan.resolved.policy.budget,
      imagery: plan.imagery,
      configHash: plan.configHash,
    })
  }
  return layers
}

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
    layers: plan.layers.flatMap((layer) => layersOf(layer, plan.bounds)),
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
  if (!region || isRunning(offline_map_id)) return
  const queued = await offlineMapsStore.listQueue(offline_map_id)
  if (!queued.length) {
    const missing: QueueItem[] = []
    for (const item of planDownload(region)) {
      if (!(await offlineMapsStore.getTile(item.tileKey))) missing.push(item)
    }
    await offlineMapsStore.enqueue(
      missing.map((item, order) => ({ ...item, order })),
    )
    // every tile is there — and a WFS layer may still be missing its
    // features: the run tells, and leaves a complete layer as it is
    if (!missing.length && !region.layers.some(isWfs)) {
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
  if (!region || isRunning(offline_map_id)) return
  const changed = changedLayersOf(region, current)
  if (changed.length) {
    const plansById = new Map(current.map((plan) => [plan.id, plan]))
    // a plan may have stored two layers — a background with its cover: they
    // renew both, at the deepest level the stored ones had
    const levels = new Map<string, number>()
    for (const layer of changed) {
      const id = canonicalBackgroundId(layer.layerId!)
      levels.set(
        id,
        Math.max(levels.get(id) ?? 0, layer.level),
      )
    }
    const layers: OfflineMapLayer[] = []
    const renewed = new Set<string>()
    for (const layer of region.layers) {
      if (!changed.includes(layer)) {
        layers.push(layer)
        continue
      }
      const plan = plansById.get(canonicalBackgroundId(layer.layerId!))
      // a layer whose plan is gone keeps what it has
      if (!plan || renewed.has(plan.id)) continue
      renewed.add(plan.id)
      // the layers keep their level, where the configuration of today has it
      layers.push(...layersOf({ plan, level: levels.get(plan.id)! }, region.bounds))
    }
    const overBudget = exceededRefreshBudget(
      region.bounds,
      layers,
      new Set(current.filter((plan) => plan.cover).map((plan) => plan.id)),
    )
    if (overBudget) {
      store.set(addNotificationAtom, {
        intent: 'warning',
        title: format('offlineMapsBudgetOver', 'über dem Budget'),
        body: `${region.name} · ${overBudget.provider}`,
      })
      return
    }
    const keysOf = (of: OfflineMapLayer[]) =>
      new Set(
        planDownload({ ...region, layers: of }).map((item) => item.tileKey),
      )
    const needed = keysOf(layers)
    const doomed = [...keysOf(changed)].filter(
      (tileKey) => !needed.has(tileKey),
    )
    await offlineMapsStore.unlinkTiles(offline_map_id, doomed)
    // the features a changed WFS layer held are of its old configuration
    const db = store.get(pgliteDbAtom)
    for (const layer of changed.filter(isWfs)) {
      if (db) {
        await deleteOfflineWfsFeatures(db, {
          offline_map_id,
          vector_layer_id: layer.layerId!,
        })
      }
      Object.assign(layer, { features: null })
    }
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
  wfsDownloader.cancel(offline_map_id)
  await runs.get(offline_map_id)
  runs.delete(offline_map_id)
  await offlineMapsStore.deleteRegion(offline_map_id)
  const db = store.get(pgliteDbAtom)
  if (db) await deleteOfflineWfsFeatures(db, { offline_map_id })
  forgetObjectUrls()
  bumpRevision()
  await syncRegions()
}

// what the WFS part of a run added up to
type WfsTotals = {
  // the features of the area's WFS layers; what was not counted is not in it
  total: number
  done: number
  failed: number
  bytes: number
  // something is missing that nobody counted: a cut-off layer, one with more
  // features than a download takes, or an unknown number of a failed request
  problem: boolean
}

// the WFS layers of an area after its tiles: counted, fetched in boxes,
// stored in the browser's table — one layer at a time. A layer complete from
// an earlier run (a reload, a lost connection) is left as it is. Null when
// cancelled
const downloadWfsLayers = async (
  region: OfflineMapRegion,
  mode: DownloadMode,
  onProgress: (progress: WfsTotals, layers: OfflineMapLayer[]) => void,
): Promise<(WfsTotals & { layers: OfflineMapLayer[] }) | null> => {
  const { offline_map_id, bounds } = region
  const db = store.get(pgliteDbAtom)
  const totals: WfsTotals = {
    total: 0,
    done: 0,
    failed: 0,
    bytes: 0,
    problem: false,
  }
  const updated = region.layers.map((layer) => ({ ...layer }))
  for (const layer of updated.filter(isWfs)) {
    const held =
      db ?
        await offlineWfsTotals(db, {
          offline_map_id,
          vector_layer_id: layer.layerId!,
        })
      : { features: 0, bytes: 0 }
    if (
      mode === 'download' &&
      layer.features != null &&
      held.features >= layer.features
    ) {
      totals.total += held.features
      totals.done += held.features
      totals.bytes += held.bytes
      continue
    }
    const soFar = { ...totals }
    const result = await wfsDownloader.download(
      layer,
      { offline_map_id, bounds, mode },
      {
        onProgress: (progress) =>
          onProgress(
            {
              ...soFar,
              total: soFar.total + (progress.total ?? 0),
              done: soFar.done + progress.done,
              failed: soFar.failed + progress.failed,
              bytes: soFar.bytes + progress.bytes,
            },
            updated,
          ),
      },
    )
    if (result === null) return null
    // counted: the area knows what the layer holds in it
    layer.features = result.total
    totals.done += result.done
    totals.failed += result.failed
    totals.bytes += result.bytes
    totals.total += result.total ?? 0
    // a layer whose first request failed has none of what it counts
    if (result.error && result.total !== null) {
      totals.failed += result.total
    }
    if (
      result.truncated ||
      result.tooMany ||
      (result.error && result.total === null)
    ) {
      totals.problem = true
    }
  }
  return { ...totals, layers: updated }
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
  const report = (progress: OfflineMapRegion) => {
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
  }
  // cancelled: the queue stays, the download resumes later
  const cancelled = async () => {
    store.set(removeNotificationAtom, notificationId)
    await syncRegions()
  }

  const promise = (async () => {
    const tiles = await downloadEngine.run(offline_map_id, mode, {
      onProgress: report,
    })
    if (tiles === null) return cancelled()
    let result: OfflineMapRegion = tiles
    // the features follow the tiles: the area downloads on
    const wfsLayers = tiles.layers.filter(isWfs)
    if (wfsLayers.length) {
      const downloading = { ...tiles, status: 'downloading' as const }
      report(downloading)
      const wfs = await downloadWfsLayers(
        downloading,
        mode,
        (progress, layers) => report({ ...downloading, ...progress, layers }),
      )
      if (wfs === null) return cancelled()
      const failed = tiles.failed + wfs.failed
      result = {
        ...tiles,
        layers: wfs.layers,
        total: tiles.total + wfs.total,
        done: tiles.done + wfs.done,
        failed,
        bytes: tiles.bytes + wfs.bytes,
        status:
          tiles.status === 'ready' && failed === 0 && !wfs.problem ?
            'ready'
          : 'incomplete',
      }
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
        body:
          result.layers.some(isWfs) ?
            format(
              'offlineMapsIncompleteBodyFeatures',
              '{failed} Kacheln oder Objekte von «{name}» fehlen. Die Verbindung prüfen und die Karte aktualisieren.',
              { failed: result.failed, name: result.name },
            )
          : format(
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
  })()
    .catch((error) => {
      console.error('offline maps: the run failed', error)
      store.set(removeNotificationAtom, notificationId)
      return syncRegions()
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

// the layers whose tiles are past their cache duration — the WFS layers'
// features carry their own fetch time, they are swept row by row
const staleLayersOf = (region: OfflineMapRegion, now: number) =>
  region.layers.filter(
    (layer) =>
      !isWfs(layer) &&
      layer.maxDays !== null &&
      now - fetchedAt(region) > layer.maxDays * DAY_MS,
  )

// deletes the tiles and the features past their cache duration. An area that
// lost every layer to it stays as 'expired' — the list offers it to be
// downloaded again.
export const sweepExpired = async (now = Date.now()) => {
  const db = store.get(pgliteDbAtom)
  for (const stored of await offlineMapsStore.listRegions()) {
    if (isRunning(stored.offline_map_id)) continue
    // what the area's features weighed before the sweep, to tell its tiles' share
    const sweptBytesBefore =
      db ?
        (await offlineWfsTotals(db, { offline_map_id: stored.offline_map_id }))
          .bytes
      : 0
    // the features of a WFS layer fetched before the service's duration
    const region: OfflineMapRegion = {
      ...stored,
      layers: stored.layers.map((layer) => ({ ...layer })),
    }
    for (const layer of region.layers.filter(isWfs)) {
      if (layer.maxDays === null || !db) continue
      const remaining = await deleteOfflineWfsFeatures(db, {
        offline_map_id: region.offline_map_id,
        vector_layer_id: layer.layerId!,
        fetchedBefore: now - layer.maxDays * DAY_MS,
      })
      layer.features = remaining.features
    }
    const swept =
      db ?
        await offlineWfsTotals(db, { offline_map_id: region.offline_map_id })
      : { features: 0, bytes: 0 }
    const stale = [
      ...staleLayersOf(region, now),
      ...region.layers.filter(
        (layer) =>
          isWfs(layer) && layer.maxDays !== null && layer.features === 0,
      ),
    ]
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
    // the share the tiles kept of what they were
    const tileBytes =
      region.layers.some(isWfs) ?
        Math.max(0, region.bytes - sweptBytesBefore)
      : region.bytes
    const share = before.length ? remaining.length / before.length : 0
    const keptFeatures = swept.features
    const updated: OfflineMapRegion = {
      ...region,
      layers: keptLayers,
      done: remaining.length + keptFeatures,
      total: remaining.length + keptFeatures,
      bytes: Math.round(tileBytes * share) + swept.bytes,
      status:
        remaining.length || keptFeatures ?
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
    if (isRunning(region.offline_map_id)) continue
    const due = region.layers.some(
      (layer) =>
        layer.maxDays !== null &&
        now - fetchedAt(region) >= AUTO_REFRESH_AT * layer.maxDays * DAY_MS,
    )
    if (due && region.status !== 'expired')
      await refreshRegion(region.offline_map_id)
  }
}
