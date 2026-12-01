import { describe, expect, it } from 'vitest'

import {
  APP_BUDGET_TILES,
  budgetGroupId,
  CARTO_MAX_DAYS,
  catalog,
  catalog as seeded,
  matchCatalog,
  matchProvider,
  resolvePolicy,
  TEMPLATE_KEY_PLACEHOLDER,
} from '../../src/modules/offlineMaps/sourcePolicies.ts'
import { normalizeTemplate } from '../../src/modules/offlineMaps/tileKeys.ts'
import { OFFLINE_MAPS_DB_NAME } from '../../src/modules/offlineMaps/store/types.ts'

// the filter sign-out and the emergency rebuild delete databases by
// (clearLocalSyncedData.ts, ensurePgliteDb.ts)
const WIPE_FILTER = /ps|pglite|electric/i

const APP_KEYS = ['app-carto-key', 'app-esri-key'] as const

const allowing = {
  offline_allowed: true,
  offline_max_days: null,
  offline_max_zoom: null,
  offline_max_tiles: null,
}

describe('offline maps: source policies', () => {
  it('never allows the servers of OpenStreetMap, whatever a project says', () => {
    const osm = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
    expect(matchProvider(osm).id).toBe('osm')
    expect(resolvePolicy(osm, APP_KEYS).policy.allowed).toBe(false)
    expect(resolvePolicy(osm, APP_KEYS, allowing).policy.allowed).toBe(false)
    expect(
      catalog.some((entry) => matchProvider(entry.template).id === 'osm'),
    ).toBe(false)
  })

  it('gives the app key of a paid provider the app budget and the cache duration', () => {
    const carto = `https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=app-carto-key`
    const resolved = resolvePolicy(carto, APP_KEYS)
    expect(resolved.keyKind).toBe('app')
    expect(resolved.policy).toEqual({
      allowed: true,
      maxDays: CARTO_MAX_DAYS,
      maxZoom: null,
      budget: APP_BUDGET_TILES,
    })
    const esri =
      'https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=app-esri-key'
    const esriResolved = resolvePolicy(esri, APP_KEYS)
    expect(esriResolved.policy.budget).toBe(APP_BUDGET_TILES)
    expect(esriResolved.provider.imagery).toBe(true)
  })

  it('cannot be talked out of the app budget by a project field', () => {
    const carto = `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=app-carto-key`
    const resolved = resolvePolicy(carto, APP_KEYS, {
      ...allowing,
      offline_max_tiles: 1_000_000,
      offline_max_days: null,
    })
    expect(resolved.policy.budget).toBe(APP_BUDGET_TILES)
    expect(resolved.policy.maxDays).toBe(CARTO_MAX_DAYS)
  })

  it('leaves a key of the project own to the project', () => {
    const carto = `https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=my-own-key`
    const resolved = resolvePolicy(carto, APP_KEYS, {
      offline_allowed: true,
      offline_max_days: 7,
      offline_max_zoom: 16,
      offline_max_tiles: 5_000,
    })
    expect(resolved.keyKind).toBe('own')
    expect(resolved.policy).toEqual({
      allowed: true,
      maxDays: 7,
      maxZoom: 16,
      budget: 5_000,
    })
    // not allowed until the project says so
    expect(
      resolvePolicy(carto, APP_KEYS, { ...allowing, offline_allowed: false })
        .policy.allowed,
    ).toBe(false)
    expect(resolvePolicy(carto, APP_KEYS, null).policy).toEqual({
      allowed: true,
      maxDays: CARTO_MAX_DAYS,
      maxZoom: null,
      budget: null,
    })
  })

  it('gives free swisstopo no budget and an unknown host the project fields', () => {
    const swisstopo =
      'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/{z}/{x}/{y}.jpeg'
    const resolved = resolvePolicy(swisstopo, APP_KEYS)
    expect(resolved.policy).toEqual({
      allowed: true,
      maxDays: null,
      maxZoom: null,
      budget: null,
    })
    const own = 'https://tiles.my-club.ch/{z}/{x}/{y}.png'
    expect(matchProvider(own).id).toBe('project')
    expect(resolvePolicy(own, APP_KEYS, allowing).policy.allowed).toBe(true)
    expect(resolvePolicy(own, APP_KEYS).policy.allowed).toBe(false)
  })

  it('checks budgets per group: one quota for the app key, one per own key', () => {
    const cartoApp = resolvePolicy(
      `https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=app-carto-key`,
      APP_KEYS,
    )
    const darkApp = resolvePolicy(
      `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=app-carto-key`,
      APP_KEYS,
    )
    expect(budgetGroupId(cartoApp, 'positron')).toBe(
      budgetGroupId(darkApp, 'dark-matter'),
    )
    const own = resolvePolicy(
      `https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=own`,
      APP_KEYS,
      allowing,
    )
    expect(budgetGroupId(own, 'layer-1')).not.toBe(
      budgetGroupId(own, 'layer-2'),
    )
  })

  it('seeds MapTiler as not allowed until the project decides', () => {
    const maptiler = `https://api.maptiler.com/maps/fiord/{z}/{x}/{y}{r}.png?key=x`
    expect(resolvePolicy(maptiler, APP_KEYS).policy.allowed).toBe(false)
    expect(resolvePolicy(maptiler, APP_KEYS, allowing).policy.allowed).toBe(
      true,
    )
  })
})

describe('offline maps: the catalog of known providers', () => {
  it('matches a pasted template of every seeded provider, whatever its key', () => {
    for (const entry of seeded) {
      // swisstopo needs no key; the paid providers ask for one
      const keyed = matchProvider(entry.template).id !== 'swisstopo'
      expect(entry.template.includes(TEMPLATE_KEY_PLACEHOLDER)).toBe(keyed)
      const pasted = entry.template.replace(
        TEMPLATE_KEY_PLACEHOLDER,
        'a-key-of-mine',
      )
      expect(matchCatalog(pasted)?.id).toBe(entry.id)
      expect(matchProvider(pasted).id).not.toBe('project')
    }
  })

  it('knows the built-in backgrounds', () => {
    expect(
      matchCatalog(
        'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=abc',
      )?.id,
    ).toBe('carto-rastertiles-voyager')
    expect(matchCatalog('https://tiles.example.org/{z}/{x}/{y}.png')).toBeNull()
  })

  it('normalizes every catalog template without its key', () => {
    for (const entry of seeded) {
      expect(normalizeTemplate(entry.template)).not.toContain(
        TEMPLATE_KEY_PLACEHOLDER,
      )
    }
  })
})

describe('offline maps: the browser store', () => {
  it('is named so that sign-out and the emergency rebuild delete it', () => {
    expect(WIPE_FILTER.test(OFFLINE_MAPS_DB_NAME)).toBe(true)
  })
})
