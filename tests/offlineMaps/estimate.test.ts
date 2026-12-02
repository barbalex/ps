import { describe, expect, it } from 'vitest'

import {
  budgetLines,
  budgetsExceeded,
  DEFAULT_LEVEL,
  deepestLevelWithinBudget,
  IMAGERY_LEVEL,
  highestLevelOf,
  levelCounts,
  MAP_MAX_LEVEL,
  selectionTiles,
  startingLevelOf,
  tilesUpTo,
  type LayerPlan,
} from '../../src/modules/offlineMaps/estimate.ts'
import {
  APP_BUDGET_TILES,
  resolvePolicy,
} from '../../src/modules/offlineMaps/sourcePolicies.ts'
import type { OfflineBounds } from '../../src/modules/offlineMaps/types.ts'

const square = (km: number, lat = 47, lng = 7.45): OfflineBounds => {
  const dLat = km / 111.32 / 2
  const dLng = km / (111.32 * Math.cos((lat * Math.PI) / 180)) / 2
  return {
    swLat: lat - dLat,
    swLng: lng - dLng,
    neLat: lat + dLat,
    neLng: lng + dLng,
  }
}

const APP_KEYS = ['app-key']
const carto = (style: string, key = 'app-key') =>
  `https://{s}.basemaps.cartocdn.com/${style}/{z}/{x}/{y}{r}.png?key=${key}`
const esri =
  'https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=app-key'

const plan = (
  template: string,
  overrides: Partial<LayerPlan> = {},
  fields?: Parameters<typeof resolvePolicy>[2],
): LayerPlan => ({
  kind: 'tiles',
  id: template,
  label: template.slice(8, 24),
  template,
  subdomains: 'abcd',
  maxNativeZoom: null,
  maxLayerZoom: null,
  imagery: resolvePolicy(template, APP_KEYS, fields).provider.imagery,
  resolved: resolvePolicy(template, APP_KEYS, fields),
  configHash: 'hash',
  ...overrides,
})

const positron = () =>
  plan(carto('light_all'), {
    id: 'positron',
    maxNativeZoom: 20,
    label: 'Positron',
  })
const imagery = () => plan(esri, { id: 'esri', label: 'Esri Luftbild' })
const ownTiles = (budget: number | null = null) =>
  plan(
    carto('light_all', 'my-own-key'),
    { id: 'own', label: 'Own CARTO' },
    {
      offline_allowed: true,
      offline_max_days: null,
      offline_max_zoom: null,
      offline_max_tiles: budget,
    },
  )

describe('offline maps: what a download costs', () => {
  it('counts the tiles of a 10 km square per level as the proposal states', () => {
    const counts = levelCounts(square(10), 18)
    expect(counts.find((c) => c.level === 16)?.cumulative).toBe(882)
    expect(counts.find((c) => c.level === 17)?.cumulative).toBe(3_283)
    expect(counts.find((c) => c.level === 18)?.cumulative).toBe(12_692)
    expect(tilesUpTo(square(10), 17)).toBe(3_283)
    // the lower levels are nearly free: everything below 16 is a quarter of level 16
    expect(tilesUpTo(square(10), 15)).toBe(257)
    expect(counts.find((c) => c.level === 16)?.tiles).toBe(625)
  })

  it('stops a layer at its lowest limit', () => {
    expect(highestLevelOf(positron())).toBe(20)
    expect(highestLevelOf(plan(carto('light_all'), { maxLayerZoom: 14 }))).toBe(
      14,
    )
    expect(highestLevelOf(plan(carto('light_all'), { maxLayerZoom: 30 }))).toBe(
      MAP_MAX_LEVEL,
    )
    // a policy level of ours caps it too
    expect(
      highestLevelOf(
        plan(
          carto('light_all', 'own'),
          {},
          {
            offline_allowed: true,
            offline_max_days: null,
            offline_max_zoom: 15,
            offline_max_tiles: null,
          },
        ),
      ),
    ).toBe(15)
  })

  it('starts a layer at 17, aerial imagery at 18', () => {
    expect(startingLevelOf(square(10), positron())).toBe(DEFAULT_LEVEL)
    expect(startingLevelOf(square(10), imagery())).toBe(IMAGERY_LEVEL)
    expect(startingLevelOf(square(1), positron())).toBe(DEFAULT_LEVEL)
  })

  it('adapts a budget to the area: small sites go deeper than large ones', () => {
    const free = plan(
      carto('light_all', 'own'),
      {},
      {
        offline_allowed: true,
        offline_max_days: null,
        offline_max_zoom: null,
        offline_max_tiles: null,
      },
    )
    expect(deepestLevelWithinBudget(square(10), free, APP_BUDGET_TILES)).toBe(
      18,
    )
    expect(deepestLevelWithinBudget(square(5), free, APP_BUDGET_TILES)).toBe(19)
    expect(deepestLevelWithinBudget(square(3), free, APP_BUDGET_TILES)).toBe(20)
    expect(deepestLevelWithinBudget(square(1), free, APP_BUDGET_TILES)).toBe(21)
    expect(deepestLevelWithinBudget(square(10), free, null)).toBe(22)
    // a canton-sized area on the app key starts far lower than 17
    expect(startingLevelOf(square(100), positron())).toBeLessThan(DEFAULT_LEVEL)
  })

  it('sums the tiles of a selection and checks each budget group', () => {
    const bounds = square(10)
    const selection = [
      { plan: positron(), level: 17 },
      { plan: imagery(), level: 18 },
      { plan: ownTiles(5_000), level: 17 },
    ]
    expect(selectionTiles(bounds, selection)).toBe(3_283 + 12_692 + 3_283)
    const lines = budgetLines(bounds, selection)
    // two providers on the app key: two quotas
    expect(lines.filter((line) => line.keyKind === 'app')).toHaveLength(2)
    expect(lines.map((line) => line.used)).toEqual([3_283, 12_692, 3_283])
    expect(budgetsExceeded(lines)).toBe(false)
    // one level deeper on imagery breaks the app budget
    expect(
      budgetsExceeded(budgetLines(bounds, [{ plan: imagery(), level: 19 }])),
    ).toBe(true)
    // and the project's own budget is its own
    expect(
      budgetsExceeded(
        budgetLines(bounds, [{ plan: ownTiles(3_000), level: 17 }]),
      ),
    ).toBe(true)
  })

  it('counts both layers of one provider against the same app budget', () => {
    const both = [
      { plan: positron(), level: 17 },
      {
        plan: plan(carto('dark_all'), { id: 'dark', label: 'Dark Matter' }),
        level: 17,
      },
    ]
    const lines = budgetLines(square(10), both)
    expect(lines).toHaveLength(1)
    expect(lines[0].used).toBe(6_566)
    expect(lines[0].budget).toBe(APP_BUDGET_TILES)
  })
})
