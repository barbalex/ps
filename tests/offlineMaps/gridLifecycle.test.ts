// @vitest-environment happy-dom
import { LeafletMap } from 'leaflet'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { OfflineTileLayer } from '../../src/components/Map/layers/offline/OfflineTileLayer.ts'
import { OfflineWMSTileLayer } from '../../src/components/Map/layers/offline/OfflineWMSTileLayer.ts'
import { OfflineTileLoader } from '../../src/components/Map/layers/offline/offlineTileLoader.ts'
import { RequestScheduler } from '../../src/modules/offlineMaps/requestScheduler.ts'
import type { OfflineTileHost } from '../../src/modules/offlineMaps/tileHost.ts'

const host = (): OfflineTileHost => ({
  sourceKey: 'fixture',
  coverage: () => new Map(),
  store: () => ({ getTile: async () => undefined }),
  state: () => 'online',
  scheduler: new RequestScheduler(() => ({ total: 1, perHost: 1 })),
  timeoutMs: () => 1000,
  report: vi.fn(),
  subscribe: () => vi.fn(),
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

describe.each([
  [
    'tile',
    () =>
      new OfflineTileLayer('https://example.test/{z}/{x}/{y}', {
        offline: host(),
      }),
  ],
  [
    'WMS',
    () =>
      new OfflineWMSTileLayer('https://example.test/wms', {
        offline: host(),
        layers: 'fixture',
      }),
  ],
])('%s layer tile lifecycle', (_name, createLayer) => {
  it('retains old tiles through redraw and releases them when replaced or removed', () => {
    const pending: {
      tile: HTMLImageElement
      done: Parameters<OfflineTileLoader['load']>[1]['done']
    }[] = []
    vi.spyOn(OfflineTileLoader.prototype, 'load').mockImplementation(
      (tile, { done }) => {
        pending.push({ tile, done })
      },
    )
    const forget = vi.spyOn(OfflineTileLoader.prototype, 'forget')
    const element = document.createElement('div')
    Object.defineProperties(element, {
      clientWidth: { value: 256 },
      clientHeight: { value: 256 },
    })

    document.body.append(element)
    const map = new LeafletMap(element, {
      center: [47, 8],
      zoom: 10,
      fadeAnimation: false,
    })

    const layer = createLayer().addTo(map)
    expect(pending.length).toBeGreaterThan(0)
    const original = pending.splice(0)
    for (const { tile, done } of original) done(null, tile)
    layer.redraw()
    const replacements = pending.splice(0)
    expect(replacements).toHaveLength(original.length)
    for (const { tile } of original) {
      expect(tile.isConnected).toBe(true)
      expect(forget).not.toHaveBeenCalledWith(tile)
    }
    for (const { tile, done } of replacements) done(null, tile)
    for (const { tile } of original) expect(forget).toHaveBeenCalledWith(tile)

    layer.redraw()
    const unfinished = pending.splice(0)
    for (const { tile } of unfinished)
      Object.defineProperty(tile, 'complete', { value: false })
    map.setZoom(11, { animate: false })
    for (const { tile } of unfinished) expect(forget).toHaveBeenCalledWith(tile)
    const zoomTiles = pending.splice(0)
    map.removeLayer(layer)
    for (const { tile } of replacements)
      expect(forget).toHaveBeenCalledWith(tile)
    for (const { tile } of zoomTiles) expect(forget).toHaveBeenCalledWith(tile)
    map.remove()
  })
})

it('does not request or finish a tile after it was unloaded during a store lookup', async () => {
  let resolveLookup: (value: undefined) => void = () => undefined
  const lookup = new Promise<undefined>((resolve) => {
    resolveLookup = resolve
  })
  const tileHost = host()
  tileHost.store = () => ({ getTile: () => lookup })
  const fetch = vi.spyOn(tileHost.scheduler, 'fetch')
  const done = vi.fn()
  const tile = document.createElement('img')
  const loader = new OfflineTileLoader(tileHost)
  loader.load(tile, {
    coords: { x: 1, y: 1, z: 2 },
    url: 'https://example.test/tile',
    done,
  })
  loader.forget(tile)
  resolveLookup(undefined)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(fetch).not.toHaveBeenCalled()
  expect(done).not.toHaveBeenCalled()
})
