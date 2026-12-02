import { afterEach, expect, it, vi } from 'vitest'

import {
  matchCatalog,
  resolvePolicy,
} from '../src/modules/offlineMaps/sourcePolicies.ts'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetModules()
})

it.each([
  ['localhost', 'dev/key', 'prod/key', 'dev%2Fkey'],
  ['127.0.0.1', 'dev/key', '', 'dev%2Fkey'],
  ['promote-species.app', 'dev/key', 'prod/key', 'prod%2Fkey'],
  ['localhost', '', 'prod/key', null],
  ['promote-species.app', 'dev/key', '   ', null],
] as const)(
  'keeps Swiss imagery on %s and uses the origin’s Esri key or OSM outside (local=%s, production=%s)',
  async (hostname, local, production, token) => {
    vi.stubGlobal('window', { location: { hostname } })
    vi.stubEnv('VITE_ESRI_BASEMAPS_KEY_LOCALHOST', local)
    vi.stubEnv('VITE_ESRI_BASEMAPS_KEY', production)
    const {
      ESRI_IMAGERY_LAYER_PRESENTATION_ID: id,
      appTileKeys,
      backgroundLayers,
      backgroundLayerIds,
    } = await import('../src/components/Map/layers/backgroundLayers.ts')

    expect(backgroundLayerIds).toHaveLength(8)
    expect(backgroundLayerIds).toContain(id)
    const imagery = backgroundLayers[id]
    expect(imagery.imagery).toBe(true)
    expect(matchCatalog(imagery.cover!.template)?.id).toBe(
      'swisstopo-swissimage',
    )
    const resolved = resolvePolicy(imagery.url, Object.values(appTileKeys()))
    if (token) {
      expect(imagery.url).toBe(
        `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${token}`,
      )
      expect(resolved.keyKind).toBe('app')
      expect(imagery.attribution).toContain('Esri')
    } else {
      expect(imagery.url).toBe(
        'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      )
      expect(resolved.policy.allowed).toBe(false)
      expect(imagery.attribution).not.toContain('Esri')
    }
  },
)
