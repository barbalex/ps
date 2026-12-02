import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'

/**
 * The swisstopo backgrounds are built-in: reserved ids rendered client-side
 * (layers/backgroundLayers.ts), no rows, so every account has them. Their
 * facts come from the provider catalog (offlineMaps/sourcePolicies.ts), the
 * one place that knows each provider's template, attribution, last level and
 * download policy.
 *
 * Which backgrounds exist depends on the build's keys: Esri's imagery is
 * offered only with one. The tests set the keys themselves, so they say the
 * same on a machine with a root .env as in CI, where there is none.
 */

// the module reads the app's store for the OSM id; that needs a browser
vi.mock('../src/modules/useUrlLayers.ts', () => ({
  OSM_LAYER_PRESENTATION_ID: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
}))

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const APP_KEYS = ['app-carto-key', 'app-esri-key'] as const
const ESRI_ID = 'dddddddd-dddd-dddd-dddd-dddddddddddd'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetModules()
})

it('offers the swisstopo national map and aerial imagery as backgrounds, from the catalog', async () => {
  vi.stubGlobal('window', { location: { hostname: 'promote-species.app' } })
  vi.stubEnv('VITE_ESRI_BASEMAPS_KEY', '')
  const backgrounds = await import(
    '../src/components/Map/layers/backgroundLayers.ts'
  )
  const { catalog, matchCatalog, resolvePolicy } = await import(
    '../src/modules/offlineMaps/sourcePolicies.ts'
  )

  const expected: [string, string][] = [
    [backgrounds.SWISSTOPO_MAP_LAYER_PRESENTATION_ID, 'swisstopo-pixelkarte-farbe'],
    [backgrounds.SWISSTOPO_GREY_MAP_LAYER_PRESENTATION_ID, 'swisstopo-pixelkarte-grau'],
    [backgrounds.SWISSTOPO_SWISSIMAGE_LAYER_PRESENTATION_ID, 'swisstopo-swissimage'],
  ]
  for (const [id, catalogId] of expected) {
    // a reserved id of its own, in the picker
    expect(id).toMatch(UUID)
    expect(backgrounds.backgroundLayerIds).toContain(id)
    expect(backgrounds.isBackgroundLayerId(id)).toBe(true)

    // the catalog entry is the background: template, attribution, last level
    const entry = catalog.find((candidate) => candidate.id === catalogId)!
    expect(backgrounds.backgroundLayers[id]).toEqual({
      url: entry.template,
      attribution: entry.attribution,
      ...(entry.maxNativeZoom ? { maxNativeZoom: entry.maxNativeZoom } : {}),
    })
    expect(matchCatalog(backgrounds.backgroundLayers[id].url)?.id).toBe(catalogId)

    // free and keyless: anyone can download it for an offline map
    expect(entry.template).not.toContain('{key}')
    expect(
      resolvePolicy(entry.template, [...APP_KEYS]).policy,
    ).toEqual({ allowed: true, maxDays: null, maxZoom: null, budget: null })
  }

  // one id per background, and a label for each
  expect(new Set(backgrounds.backgroundLayerIds).size).toBe(
    backgrounds.backgroundLayerIds.length,
  )
  for (const id of backgrounds.backgroundLayerIds) {
    expect(backgrounds.backgroundLabels[id]?.defaultMessage).toBeTruthy()
  }

  // without Esri's key the imagery is not offered: OpenStreetMap, CARTO's
  // two, and the three of swisstopo
  expect(backgrounds.backgroundLayerIds).not.toContain(ESRI_ID)
  expect(backgrounds.backgroundLayerIds).toHaveLength(6)

  // the labels cover every background there can be — a saved selection may
  // come from a build with the key — and each has an id of its own
  expect(Object.keys(backgrounds.backgroundLabels)).toContain(ESRI_ID)
  expect(
    new Set(Object.values(backgrounds.backgroundLabels).map((l) => l.id)).size,
  ).toBe(Object.keys(backgrounds.backgroundLabels).length)
})

it("with Esri's key the imagery is a background too, on that key", async () => {
  vi.stubGlobal('window', { location: { hostname: 'promote-species.app' } })
  vi.stubEnv('VITE_ESRI_BASEMAPS_KEY', 'e2e-esri-key')
  const backgrounds = await import(
    '../src/components/Map/layers/backgroundLayers.ts'
  )

  expect(backgrounds.backgroundLayerIds).toContain(ESRI_ID)
  expect(backgrounds.backgroundLayerIds).toHaveLength(7)
  expect(backgrounds.backgroundLayers[ESRI_ID]?.url).toContain(
    'token=e2e-esri-key',
  )
  expect(backgrounds.isBackgroundLayerId(ESRI_ID)).toBe(true)
  expect(backgrounds.availableBackgroundId(ESRI_ID)).toBe(ESRI_ID)
  expect(
    backgrounds.backgroundLabels[ESRI_ID]?.defaultMessage,
  ).toBeTruthy()
})

it('names every background in each translation', async () => {
  vi.stubGlobal('window', { location: { hostname: 'localhost' } })
  const { backgroundLabels } = await import(
    '../src/components/Map/layers/backgroundLayers.ts'
  )
  for (const language of ['en', 'fr', 'it']) {
    const messages: Record<string, string> = JSON.parse(
      readFileSync(new URL(`../src/i18n/${language}.json`, import.meta.url), 'utf8'),
    )
    for (const label of Object.values(backgroundLabels)) {
      expect(messages[label.id], `${language}: ${label.id}`).toBeTruthy()
    }
  }
})
