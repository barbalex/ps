import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import {
  matchCatalog,
  matchProvider,
  resolvePolicy,
} from '../src/modules/offlineMaps/sourcePolicies.ts'
import { sourceKeyOfTemplate } from '../src/modules/offlineMaps/tileKeys.ts'

beforeEach(() => {
  vi.stubGlobal('window', { location: { hostname: 'promote-species.app' } })
  vi.stubEnv('VITE_CARTO_BASEMAPS_KEY', 'carto-test-key')
  vi.stubEnv('VITE_ESRI_BASEMAPS_KEY', 'esri-test-key')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetModules()
})

// Persisted presentation ids (in picker order); changing one breaks old links.
const rows = [
  ['aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'swisstopo-pixelkarte-farbe', 'osm'],
  [
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    'swisstopo-pixelkarte-grau',
    'carto-light_all',
  ],
  [
    'cccccccc-cccc-cccc-cccc-cccccccccccc',
    'swisstopo-pixelkarte-grau',
    'carto-dark_all',
  ],
  [
    '11111111-1111-1111-1111-111111111111',
    'swisstopo-pixelkarte-winter',
    'osm',
  ],
  ['22222222-2222-2222-2222-222222222222', 'swisstopo-tlm-karte-farbe', 'osm'],
  [
    '33333333-3333-3333-3333-333333333333',
    'swisstopo-tlm-karte-grau',
    'carto-light_all',
  ],
  [
    '44444444-4444-4444-4444-444444444444',
    'swisstopo-leichte-basiskarte-relief',
    'carto-light_all',
  ],
  [
    'dddddddd-dddd-dddd-dddd-dddddddddddd',
    'swisstopo-swissimage',
    'esri-world-imagery',
  ],
] as const

it('offers eight distinct pairs with the intended Swiss cover and outside source', async () => {
  const { backgroundLayerIds, backgroundLayers, appTileKeys } =
    await import('../src/components/Map/layers/backgroundLayers.ts')
  expect(backgroundLayerIds).toEqual(rows.map(([id]) => id))
  for (const [id, catalogId, outside] of rows) {
    const { cover, url, attribution, imagery } = backgroundLayers[id]
    const entry = matchCatalog(cover!.template)
    expect(entry?.id).toBe(catalogId)
    expect(cover!.maxNativeZoom).toBe(entry!.maxNativeZoom)
    expect(attribution).toContain(entry!.attribution)
    expect(matchCatalog(url)?.id ?? matchProvider(url).id).toBe(outside)
    expect(!!imagery).toBe(catalogId === 'swisstopo-swissimage')
    expect(!!cover!.inverted).toBe(outside === 'carto-dark_all')
    const transparent =
      catalogId.startsWith('swisstopo-tlm-') ||
      catalogId === 'swisstopo-leichte-basiskarte-relief'
    expect(cover!.transparent ?? false).toBe(transparent)
    expect(cover!.firstLevel ?? 0).toBe(transparent ? 9 : 0)
    expect(cover!.template).toContain('/default/current/3857/')
    expect(cover!.template).not.toContain('{key}')
    expect(
      resolvePolicy(cover!.template, Object.values(appTileKeys())).policy,
    ).toEqual({ allowed: true, maxDays: null, maxZoom: null, budget: null })
  }
  // Inversion is a display decision: downloading grey also serves dark.
  const [, [grey], [dark]] = rows
  expect(sourceKeyOfTemplate(backgroundLayers[grey].cover!.template)).toBe(
    sourceKeyOfTemplate(backgroundLayers[dark].cover!.template),
  )
})

it('resolves old links to their pair for rendering and selection without listing aliases', async () => {
  const {
    backgroundLayerIds,
    backgroundLayers,
    canonicalBackgroundId,
    isBackgroundLayerId,
  } = await import('../src/components/Map/layers/backgroundLayers.ts')
  for (const [alias, canonical] of [
    ['eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', rows[0][0]],
    ['ffffffff-ffff-ffff-ffff-ffffffffffff', rows[1][0]],
    ['77777777-7777-7777-7777-777777777777', rows[7][0]],
  ]) {
    expect(isBackgroundLayerId(alias)).toBe(true)
    expect(backgroundLayerIds).not.toContain(alias)
    expect(canonicalBackgroundId(alias)).toBe(canonical)
    expect(backgroundLayers[alias]).toEqual(backgroundLayers[canonical])
  }
  const projectLayer = '12345678-9abc-4def-b012-3456789abcde'
  expect(isBackgroundLayerId(projectLayer)).toBe(false)
  expect(canonicalBackgroundId(projectLayer)).toBe(projectLayer)
})

it('names each picker choice in every language', async () => {
  const { backgroundLayerIds, backgroundLabels } =
    await import('../src/components/Map/layers/backgroundLayers.ts')
  const labels = backgroundLayerIds.map((id) => backgroundLabels[id])
  expect(new Set(labels.map((label) => label.defaultMessage)).size).toBe(8)
  for (const language of ['en', 'fr', 'it']) {
    const messages: Record<string, string> = JSON.parse(
      readFileSync(
        new URL(`../src/i18n/${language}.json`, import.meta.url),
        'utf8',
      ),
    )
    for (const label of labels) {
      expect(messages[label.id], `${language}: ${label.id}`).toBeTruthy()
    }
  }
})

it('shows the downloaded pair, not the first background sharing a source', async () => {
  const { downloadedBackgroundId, backgroundLayers } =
    await import('../src/components/Map/layers/backgroundLayers.ts')
  const grey = rows[1][0],
    dark = rows[2][0],
    tlm = rows[5][0]
  const carto = sourceKeyOfTemplate(backgroundLayers[grey].url)
  const cover = sourceKeyOfTemplate(backgroundLayers[grey].cover!.template)
  expect(downloadedBackgroundId({ layerId: tlm, sourceKey: carto })).toBe(tlm)
  expect(downloadedBackgroundId({ layerId: dark, sourceKey: cover })).toBe(dark)
  expect(
    downloadedBackgroundId({
      layerId: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
      sourceKey: cover,
    }),
  ).toBe(grey)
  expect(
    downloadedBackgroundId({ layerId: 'project-layer', sourceKey: carto }),
  ).toBeUndefined()
  expect(downloadedBackgroundId({ sourceKey: cover })).toBe(grey)
})
