import { describe, expect, it } from 'vitest'

import {
  budgetLines,
  budgetsExceeded,
  DEFAULT_LEVEL,
  highestLevelOf,
  levelCounts,
  levelCountsOf,
  partTilesUpTo,
  selectionTiles,
  startingLevelOf,
  tilesUpTo,
  tilesUpToOf,
  type LayerPlan,
} from '../../src/modules/offlineMaps/estimate.ts'
import { planDownload } from '../../src/modules/offlineMaps/plan.ts'
import { coveringEntries, coverageOf } from '../../src/modules/offlineMaps/coverage.ts'
import { APP_BUDGET_TILES, resolvePolicy } from '../../src/modules/offlineMaps/sourcePolicies.ts'
import { sourceKeyOfTemplate } from '../../src/modules/offlineMaps/tileKeys.ts'
import {
  SWITZERLAND_BOUNDS,
  tileInArea,
  tileRange,
  tilesOfRange,
} from '../../src/modules/offlineMaps/tileMath.ts'
import type {
  OfflineBounds,
  OfflineMapRegion,
} from '../../src/modules/offlineMaps/types.ts'

/**
 * A background is a pair (swisstopo-backgrounds-proposal.md): swisstopo's
 * map covers Switzerland, the source under it takes the tiles outside. A
 * download counts, budgets and queues the two parts apart.
 */
const APP_KEYS = ['app-key']
const carto =
  'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=app-key'
const osm = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
const swisstopo = (layer: string) =>
  `https://wmts.geo.admin.ch/1.0.0/${layer}/default/current/3857/{z}/{x}/{y}.jpeg`

const square = (km: number, lat: number, lng: number): OfflineBounds => {
  const dLat = km / 111.32 / 2
  const dLng = km / (111.32 * Math.cos((lat * Math.PI) / 180)) / 2
  return {
    swLat: lat - dLat,
    swLng: lng - dLng,
    neLat: lat + dLat,
    neLng: lng + dLng,
  }
}

// on the Swiss plateau, well inside the rectangle, whatever its size
const inside = (km: number) => square(km, 46.2, 8.0)
// across the rectangle's northern edge (47.9)
const across = (km: number) => square(km, 47.9, 7.45)
// Munich: outside
const abroad = (km: number) => square(km, 48.14, 11.57)

const planOf = (
  template: string,
  id: string,
  maxNativeZoom: number | null,
): LayerPlan => ({
  kind: 'tiles',
  id,
  label: id,
  template,
  subdomains: template.includes('{s}') ? 'abcd' : null,
  maxNativeZoom,
  maxLayerZoom: null,
  imagery: false,
  resolved: resolvePolicy(template, APP_KEYS),
  configHash: 'hash',
})

const withCover = (
  plan: LayerPlan,
  template = swisstopo('ch.swisstopo.pixelkarte-grau'),
): LayerPlan => ({
  ...plan,
  cover: {
    template,
    maxNativeZoom: 19,
    resolved: resolvePolicy(template, APP_KEYS),
    label: 'Landeskarte grau',
  },
})

// the background "Landeskarte grau": the grey national map over Switzerland,
// CARTO Positron under it
const greyPair = () => withCover(planOf(carto, 'grau', 20))
const colourPair = () =>
  withCover(
    planOf(osm, 'farb', null),
    swisstopo('ch.swisstopo.pixelkarte-farbe'),
  )

// the tiles of a bounds' source part at a level, listed one by one — what
// the arithmetic above has to say too
const listedOutside = (bounds: OfflineBounds, level: number) =>
  tilesOfRange(tileRange(bounds, level), level).filter((coords) =>
    tileInArea(coords, { outside: SWITZERLAND_BOUNDS }),
  ).length

describe('offline maps: a background and its cover over Switzerland', () => {
  it('goes no deeper than its cover', () => {
    expect(highestLevelOf(planOf(carto, 'positron', 20))).toBe(20)
    expect(highestLevelOf(greyPair())).toBe(19)
    expect(highestLevelOf(colourPair())).toBe(19)
  })

  it('takes inside Switzerland the cover’s tiles alone — and none of the source’s budget', () => {
    const bounds = inside(10)
    expect(partTilesUpTo(bounds, greyPair(), 17)).toEqual({
      under: 0,
      cover: 3_283,
    })
    expect(tilesUpToOf(bounds, greyPair(), 17)).toBe(tilesUpTo(bounds, 17))

    // a canton-sized area breaks the app's budget on CARTO alone; under a
    // cover it spends none of it
    const large = inside(100)
    expect(
      budgetsExceeded(
        budgetLines(large, [{ plan: planOf(carto, 'positron', 20), level: 17 }]),
      ),
    ).toBe(true)
    const lines = budgetLines(large, [{ plan: greyPair(), level: 17 }])
    expect(lines).toHaveLength(1)
    expect(lines[0].used).toBe(0)
    expect(lines[0].budget).toBe(APP_BUDGET_TILES)
    expect(budgetsExceeded(lines)).toBe(false)
    // so it starts at the usual level instead of far lower
    expect(startingLevelOf(large, greyPair())).toBe(DEFAULT_LEVEL)
    expect(startingLevelOf(large, planOf(carto, 'positron', 20))).toBeLessThan(
      DEFAULT_LEVEL,
    )
  })

  it('is the source’s alone outside Switzerland', () => {
    const bounds = abroad(10)
    expect(partTilesUpTo(bounds, greyPair(), 17)).toEqual({
      under: 3_283,
      cover: 0,
    })
    expect(
      budgetsExceeded(budgetLines(bounds, [{ plan: greyPair(), level: 17 }])),
    ).toBe(false)
  })

  it('takes both parts across the border, and budgets the source’s share only', () => {
    const bounds = across(100)
    const parts = partTilesUpTo(bounds, greyPair(), 14)
    const whole = tilesUpTo(bounds, 14)
    expect(parts.under).toBeGreaterThan(0)
    expect(parts.cover).toBeGreaterThan(0)
    // a tile straddling the rectangle's edge is in both
    expect(parts.under + parts.cover).toBeGreaterThanOrEqual(whole)
    // the source's part is what a listing of the tiles says, per level
    let listed = 0
    for (let level = 0; level <= 14; level++) {
      listed += listedOutside(bounds, level)
    }
    expect(parts.under).toBe(listed)
    expect(parts.cover).toBe(whole - listed)

    const lines = budgetLines(bounds, [{ plan: greyPair(), level: 14 }])
    expect(lines).toHaveLength(1)
    expect(lines[0].used).toBe(parts.under)
    expect(selectionTiles(bounds, [{ plan: greyPair(), level: 14 }])).toBe(
      parts.under + parts.cover,
    )
  })

  it('downloads nothing of OpenStreetMap outside — the cover inside is all there is', () => {
    expect(partTilesUpTo(inside(10), colourPair(), 17)).toEqual({
      under: 0,
      cover: 3_283,
    })
    expect(partTilesUpTo(across(100), colourPair(), 14)).toEqual({
      under: 0,
      cover: partTilesUpTo(across(100), colourPair(), 14).cover,
    })
    expect(partTilesUpTo(abroad(10), colourPair(), 17)).toEqual({
      under: 0,
      cover: 0,
    })
  })

  it('counts per level what both parts fetch', () => {
    const bounds = across(100)
    const counts = levelCountsOf(bounds, greyPair(), 14)
    expect(counts.at(-1)?.cumulative).toBe(
      tilesUpToOf(bounds, greyPair(), 14),
    )
    for (const { level, tiles, cumulative } of counts) {
      expect(cumulative).toBe(tilesUpToOf(bounds, greyPair(), level))
      expect(tiles).toBe(
        tilesUpToOf(bounds, greyPair(), level) -
          (level ? tilesUpToOf(bounds, greyPair(), level - 1) : 0),
      )
    }
    // a layer without a cover counts as it always did
    const plain = planOf(carto, 'positron', 20)
    expect(levelCountsOf(bounds, plain, 14)).toEqual(levelCounts(bounds, 14))
  })
})

// an area downloaded with the pair "Landeskarte grau", as startDownload
// stores it: the cover inside Switzerland, the source outside it
const pairRegion = (bounds: OfflineBounds, level = 12): OfflineMapRegion => {
  const pair = greyPair()
  const cover = pair.cover!
  return {
    offline_map_id: 'area',
    name: 'Bern',
    project_id: 'project',
    bounds,
    status: 'ready',
    created_at: 0,
    last_refreshed_at: null,
    layers: [
      {
        template: cover.template,
        subdomains: null,
        area: { within: SWITZERLAND_BOUNDS },
        sourceKey: sourceKeyOfTemplate(cover.template),
        layerId: pair.id,
        label: cover.label,
        provider: cover.resolved.provider.label,
        keyKind: cover.resolved.keyKind,
        level,
        maxDays: cover.resolved.policy.maxDays,
        budget: cover.resolved.policy.budget,
        imagery: false,
        configHash: pair.configHash,
      },
      {
        template: pair.template,
        subdomains: pair.subdomains,
        area: { outside: SWITZERLAND_BOUNDS },
        sourceKey: sourceKeyOfTemplate(pair.template),
        layerId: pair.id,
        label: 'CARTO · ausserhalb der Schweiz',
        provider: pair.resolved.provider.label,
        keyKind: pair.resolved.keyKind,
        level,
        maxDays: pair.resolved.policy.maxDays,
        budget: pair.resolved.policy.budget,
        imagery: false,
        configHash: pair.configHash,
      },
    ],
    total: 0,
    done: 0,
    failed: 0,
    bytes: 0,
  }
}

const tileId = (coords: { z: number; x: number; y: number }) =>
  `${coords.z}/${coords.x}/${coords.y}`

describe('offline maps: an area downloaded with a background and its cover', () => {
  const bounds = across(50)
  const region = pairRegion(bounds)
  const cover = region.layers[0]
  const source = region.layers[1]
  if (cover.kind === 'wms' || cover.kind === 'wfs') throw new Error('the cover is tiles')
  if (source.kind === 'wms' || source.kind === 'wfs') throw new Error('the source is tiles')
  const { template: coverTemplate } = cover
  const { template: sourceTemplate } = source
  const items = planDownload(region)
  const ofPart = (template: string) =>
    items.filter(
      (item): item is typeof item & { kind: 'tiles' } =>
        item.kind !== 'wms' && item.template === template,
    )

  it('queues every tile of the area exactly for the part that shows it', () => {
    // each tile once per part
    expect(new Set(ofPart(coverTemplate).map(tileId)).size).toBe(
      ofPart(coverTemplate).length,
    )
    expect(new Set(ofPart(sourceTemplate).map(tileId)).size).toBe(
      ofPart(sourceTemplate).length,
    )
    const ofCover = new Set(ofPart(coverTemplate).map(tileId))
    const ofSource = new Set(ofPart(sourceTemplate).map(tileId))
    for (let level = 0; level <= 12; level++) {
      for (const coords of tilesOfRange(tileRange(bounds, level), level)) {
        const within = tileInArea(coords, { within: SWITZERLAND_BOUNDS })
        const outside = tileInArea(coords, { outside: SWITZERLAND_BOUNDS })
        expect(ofCover.has(tileId(coords)), `${tileId(coords)} cover`).toBe(within)
        expect(ofSource.has(tileId(coords)), `${tileId(coords)} source`).toBe(outside)
      }
    }
    // the queue items carry their part's share, as the stored layers do
    expect(ofPart(sourceTemplate)[0].area).toEqual({
      outside: SWITZERLAND_BOUNDS,
    })
    expect(ofPart(coverTemplate)[0].area).toEqual({ within: SWITZERLAND_BOUNDS })
  })

  it('is covered where its parts took tiles, and only there', () => {
    const coverage = coverageOf([region])
    const coverKey = region.layers[0].sourceKey
    const sourceKey = region.layers[1].sourceKey
    const tiles = tilesOfRange(tileRange(bounds, 12), 12)
    const inside_ = tiles.find(
      (coords) =>
        tileInArea(coords, { within: SWITZERLAND_BOUNDS }) &&
        !tileInArea(coords, { outside: SWITZERLAND_BOUNDS }),
    )
    // in the area, but north of the rectangle: the source's alone
    const beyond = tiles.find(
      (coords) =>
        tileInArea(coords, { outside: SWITZERLAND_BOUNDS }) &&
        !tileInArea(coords, { within: SWITZERLAND_BOUNDS }),
    )
    expect(inside_ && beyond).toBeTruthy()

    // inside the rectangle the cover answers, the source does not
    expect(coveringEntries(coverage, coverKey, inside_!).length).toBeGreaterThan(0)
    expect(coveringEntries(coverage, sourceKey, inside_!)).toHaveLength(0)
    // beyond the rectangle in the area the source answers, the cover does not
    expect(coveringEntries(coverage, sourceKey, beyond!).length).toBeGreaterThan(0)
    expect(coveringEntries(coverage, coverKey, beyond!)).toHaveLength(0)
    // the parts' durations stay their own: the source's tiles expire, the
    // cover's do not
    expect(coveringEntries(coverage, sourceKey, beyond!)[0].maxDays).toBe(30)
    expect(coveringEntries(coverage, coverKey, inside_!)[0].maxDays).toBeNull()
  })

  it('still queues and covers every tile of an area stored before there were shares', () => {
    const source = region.layers[1]
    if (source.kind === 'wms' || source.kind === 'wfs')
      throw new Error('the source is tiles')
    const old: OfflineMapRegion = {
      ...region,
      layers: [
        {
          template: source.template,
          subdomains: source.subdomains,
          sourceKey: source.sourceKey,
          layerId: source.layerId,
          label: source.label,
          provider: source.provider,
          keyKind: source.keyKind,
          level: 12,
          maxDays: source.maxDays,
          budget: source.budget,
          imagery: source.imagery,
          configHash: source.configHash,
        },
      ],
    }
    expect(new Set(planDownload(old).map(tileId)).size).toBe(tilesUpTo(bounds, 12))
    const coverage = coverageOf([old])
    for (const coords of tilesOfRange(tileRange(bounds, 12), 12)) {
      expect(coveringEntries(coverage, source.sourceKey, coords).length).toBeGreaterThan(0)
    }
  })
})
