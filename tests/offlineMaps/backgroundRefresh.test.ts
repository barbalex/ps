import { afterEach, expect, it, vi } from 'vitest'

import {
  downloadEngine,
  offlineMapsStore,
  refreshRegion,
} from '../../src/modules/offlineMaps/actions.ts'
import { changedLayersOf } from '../../src/modules/offlineMaps/plan.ts'
import { resolvePolicy } from '../../src/modules/offlineMaps/sourcePolicies.ts'
import { sourceKeyOfTemplate } from '../../src/modules/offlineMaps/tileKeys.ts'
import {
  budgetLines,
  type LayerPlan,
} from '../../src/modules/offlineMaps/estimate.ts'
import type {
  OfflineMapLayer,
  OfflineMapRegion,
} from '../../src/modules/offlineMaps/types.ts'

vi.mock('../../src/store.ts', () => ({
  addNotificationAtom: {},
  intlAtom: {},
  offlineMapRegionsAtom: {},
  offlineMapsRevisionAtom: {},
  onlineAtom: {},
  pgliteDbAtom: {},
  removeNotificationAtom: {},
  updateNotificationAtom: {},
  store: { get: vi.fn(), set: vi.fn() },
}))
vi.mock('../../src/modules/offlineMaps/store/idbStore.ts', async () => {
  const { MemoryOfflineMapsStore } =
    await import('../../src/modules/offlineMaps/store/memoryStore.ts')
  return { getOfflineMapsStore: () => new MemoryOfflineMapsStore() }
})

const alias = 'ffffffff-ffff-ffff-ffff-ffffffffffff'
const canonical = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const cover =
  'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-grau/default/current/3857/{z}/{x}/{y}.jpeg'
const carto =
  'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=test-key'
const resolved = resolvePolicy(carto, ['test-key'])
const plan: LayerPlan = {
  kind: 'tiles',
  configHash: 'paired',
  id: canonical,
  label: 'Grey',
  template: carto,
  subdomains: null,
  maxLayerZoom: 19,
  maxNativeZoom: 19,
  imagery: false,
  resolved: { ...resolved, policy: { ...resolved.policy, budget: 1 } },
  cover: {
    template: cover,
    label: 'Grey',
    maxNativeZoom: 19,
    resolved: resolvePolicy(cover, []),
  },
}
const old: OfflineMapLayer = {
  layerId: alias,
  kind: 'tiles',
  label: 'Grey',
  template: cover,
  subdomains: null,
  sourceKey: sourceKeyOfTemplate(cover),
  provider: 'swisstopo',
  keyKind: 'own',
  level: 0,
  budget: null,
  imagery: false,
  maxDays: null,
  configHash: 'unpaired',
}
const regionOf = (id: string, layers: OfflineMapLayer[]): OfflineMapRegion => ({
  offline_map_id: id,
  project_id: 'p',
  name: id,
  layers,
  bounds: { swLat: 46.94, swLng: 7.42, neLat: 46.96, neLng: 7.46 },
  created_at: 1,
  last_refreshed_at: null,
  status: 'ready',
  done: 1,
  total: 1,
  bytes: 42,
  failed: 0,
})

afterEach(() => vi.restoreAllMocks())

it('refreshes a saved Swiss cover as its canonical pair, retaining the level', async () => {
  const region = regionOf('alias-refresh', [old])
  await offlineMapsStore.putRegion(region)
  vi.spyOn(downloadEngine, 'run').mockResolvedValue(null)
  expect(changedLayersOf(region, [plan])).toEqual([old])
  await refreshRegion(region.offline_map_id, [plan])
  const updated = await offlineMapsStore.getRegion(region.offline_map_id)
  expect(
    updated!.layers.map(({ layerId, level, sourceKey }) => [
      layerId,
      level,
      sourceKey,
    ]),
  ).toEqual([
    [canonical, 0, sourceKeyOfTemplate(cover)],
    [canonical, 0, sourceKeyOfTemplate(carto)],
  ])
})

it('keeps the existing download when a new underlay and retained CARTO layer exceed the shared budget', async () => {
  const dark = carto.replace('light_all', 'dark_all')
  const region = regionOf('over-budget', [
    old,
    {
      ...old,
      layerId: 'retained',
      template: dark,
      sourceKey: sourceKeyOfTemplate(dark),
      budget: 1,
      provider: resolved.provider.label,
      keyKind: 'app',
    },
  ])
  await offlineMapsStore.putRegion(region)
  const unlink = vi.spyOn(offlineMapsStore, 'unlinkTiles')
  const run = vi.spyOn(downloadEngine, 'run').mockResolvedValue(null)
  await refreshRegion(region.offline_map_id, [plan])
  expect(run).not.toHaveBeenCalled()
  expect(unlink).not.toHaveBeenCalled()
  expect(await offlineMapsStore.listQueue(region.offline_map_id)).toEqual([])
  expect(await offlineMapsStore.getRegion(region.offline_map_id)).toEqual(
    region,
  )
})

it('refreshes at the exact download budget when three pairs share a CARTO underlay', async () => {
  const tlm = {
    ...plan,
    id: '33333333-3333-3333-3333-333333333333',
    cover: { ...plan.cover!, transparent: true, firstLevel: 9 },
  }
  const relief = { ...tlm, id: '44444444-4444-4444-4444-444444444444' }
  const region = regionOf('shared-budget', [])
  const [line] = budgetLines(region.bounds, [
    { plan, level: 13 },
    { plan: tlm, level: 11 },
    { plan: relief, level: 10 },
  ])
  const current = [plan, tlm, relief].map((p) => ({
    ...p,
    resolved: {
      ...resolved,
      policy: { ...resolved.policy, budget: line.used },
    },
  }))
  const underlay = {
    ...old,
    template: carto,
    sourceKey: sourceKeyOfTemplate(carto),
    budget: line.used,
    provider: resolved.provider.label,
    keyKind: 'app' as const,
    configHash: 'paired',
  }
  region.layers = [
    { ...old, level: 13 },
    { ...underlay, layerId: tlm.id, level: 11 },
    { ...underlay, layerId: relief.id, level: 10 },
  ]
  await offlineMapsStore.putRegion(region)
  const run = vi.spyOn(downloadEngine, 'run').mockResolvedValue(null)
  await refreshRegion(region.offline_map_id, current)
  expect(run).toHaveBeenCalledOnce()
  const queue = await offlineMapsStore.listQueue(region.offline_map_id)
  expect(
    queue.filter((item) => item.tileKey.startsWith(underlay.sourceKey)),
  ).toHaveLength(line.used)
})
