// Which tile sources may be downloaded, for how long, up to which level and
// within which budget (offline-maps-proposal.md, D6). This module is the
// single place that decides — for the built-in backgrounds and for the
// providers a project adds — and a unit test pins it. It must not import
// browser-only modules: the tests run it in node.

import { hostOf, normalizeTemplate, secretValues } from './tileKeys.ts'

export type SourcePolicy = {
  // the provider allows downloading its tiles
  allowed: boolean
  // how long tiles may stay on a device, in days; null: no limit
  maxDays: number | null
  // no level of ours beyond this; null: none
  maxZoom: number | null
  // tiles one offline map may take; null: no budget
  budget: number | null
}

// the offline fields of a provider a project adds (tile_layers,
// wms_services, wfs_services)
export type PolicyFields = {
  offline_allowed: boolean | null
  offline_max_days: number | null
  offline_max_zoom: number | null
  offline_max_tiles: number | null
}

export type ProviderId =
  'osm' | 'carto' | 'esri' | 'swisstopo' | 'maptiler' | 'project'

export type Provider = {
  id: ProviderId
  labelId: string
  label: string
  imagery: boolean
  // in use when the app's key is in the template: the built-in backgrounds
  app: SourcePolicy
  // in use with a key of the project's own
  own: SourcePolicy
  // never downloadable, whoever adds the server
  locked?: boolean
}

// terms as read on 2026-12-01 (the links are in the proposal and in
// dev-documentation.md §20):
// - tile.openstreetmap.org: "Offline use is not permitted on
//   tile.openstreetmap.org"
// - CARTO basemap terms §9.c(2): a cache on the end user's device for at most
//   thirty days; the fair-use limit of a key (1,000,000 requests a month for
//   commercial use, §12.d) belongs to all users of the app together, so the
//   app's key gets a budget
// - Esri: basemaps are "offline-enabled by default"; the plan behind the
//   app's key gets the same budget
// - swisstopo: free, by fair use — no budget
// - MapTiler: a temporary personal cache is allowed, bulk downloads are not;
//   a project decides for its own key
export const APP_BUDGET_TILES = 20_000
export const CARTO_MAX_DAYS = 30

const providers: Provider[] = [
  {
    id: 'osm',
    labelId: 'offlineMapsProviderOsm',
    label: 'OpenStreetMap',
    imagery: false,
    locked: true,
    app: { allowed: false, maxDays: null, maxZoom: null, budget: null },
    own: { allowed: false, maxDays: null, maxZoom: null, budget: null },
  },
  {
    id: 'carto',
    labelId: 'offlineMapsProviderCarto',
    label: 'CARTO',
    imagery: false,
    app: {
      allowed: true,
      maxDays: CARTO_MAX_DAYS,
      maxZoom: null,
      budget: APP_BUDGET_TILES,
    },
    own: {
      allowed: true,
      maxDays: CARTO_MAX_DAYS,
      maxZoom: null,
      budget: null,
    },
  },
  {
    id: 'esri',
    labelId: 'offlineMapsProviderEsri',
    label: 'Esri',
    imagery: true,
    app: {
      allowed: true,
      maxDays: null,
      maxZoom: null,
      budget: APP_BUDGET_TILES,
    },
    own: { allowed: true, maxDays: null, maxZoom: null, budget: null },
  },
  {
    id: 'swisstopo',
    labelId: 'offlineMapsProviderSwisstopo',
    label: 'swisstopo',
    imagery: false,
    app: { allowed: true, maxDays: null, maxZoom: null, budget: null },
    own: { allowed: true, maxDays: null, maxZoom: null, budget: null },
  },
  {
    id: 'maptiler',
    labelId: 'offlineMapsProviderMaptiler',
    label: 'MapTiler',
    imagery: false,
    app: { allowed: true, maxDays: null, maxZoom: null, budget: null },
    own: { allowed: false, maxDays: null, maxZoom: null, budget: null },
  },
  {
    id: 'project',
    labelId: 'offlineMapsProviderProject',
    label: 'Projekt',
    imagery: false,
    app: { allowed: false, maxDays: null, maxZoom: null, budget: null },
    own: { allowed: false, maxDays: null, maxZoom: null, budget: null },
  },
]

const providerPatterns: [RegExp, ProviderId][] = [
  [/^(?:[a-z0-9]\.)?tile\.openstreetmap\.org\//, 'osm'],
  [/^(?:[a-z0-9]\.)?basemaps\.cartocdn\.com\//, 'carto'],
  [/^ibasemaps-api\.arcgis\.com\/.*world_imagery\//i, 'esri'],
  [/^wmts[0-9]?\.geo\.admin\.ch\//, 'swisstopo'],
  [/^api\.maptiler\.com\//, 'maptiler'],
]

export const matchProvider = (template: string): Provider => {
  const normalized = normalizeTemplate(template)
  const id = providerPatterns.find(([pattern]) => pattern.test(normalized))?.[1]
  return providers.find((provider) => provider.id === id) ?? providers[5]
}

export type ResolvedPolicy = {
  provider: Provider
  // whose key the layer runs on
  keyKind: 'app' | 'own'
  policy: SourcePolicy
}

// the policy the fields of a provider a project adds say
const policyOfFields = (fields: PolicyFields): SourcePolicy => ({
  allowed: fields.offline_allowed === true,
  maxDays: fields.offline_max_days ?? null,
  maxZoom: fields.offline_max_zoom ?? null,
  budget: fields.offline_max_tiles ?? null,
})

// the policy of a tile source. A template that carries one of the app's keys
// gets the app's budget whatever a project's fields say; OpenStreetMap's own
// servers are never downloadable; otherwise the fields of the project decide.
// Without fields (a built-in background without a key) the provider's own
// values apply.
export const resolvePolicy = (
  template: string,
  appKeys: (string | undefined)[],
  fields?: PolicyFields | null,
): ResolvedPolicy => {
  const provider = matchProvider(template)
  const secrets = secretValues(template)
  const usesAppKey = appKeys.some((key) =>
    key ? secrets.includes(key) : false,
  )
  if (usesAppKey) return { provider, keyKind: 'app', policy: provider.app }
  if (provider.locked) return { provider, keyKind: 'own', policy: provider.own }
  if (!fields) {
    return { provider, keyKind: 'own', policy: provider.own }
  }
  return {
    provider,
    keyKind: 'own',
    policy: policyOfFields(fields),
  }
}

// the policy of a WMS service a project added: no key of the app is in it,
// so the project's fields decide alone — and say nothing until they are set.
// The provider is the service itself, named by its host
export const resolveServicePolicy = (
  url: string,
  fields?: PolicyFields | null,
): ResolvedPolicy => {
  const base = matchProvider(url)
  const provider: Provider = { ...base, label: hostOf(url) || base.label }
  return {
    provider,
    keyKind: 'own',
    policy: fields ? policyOfFields(fields) : provider.own,
  }
}

// the budgets of a selection are checked per group: the app's key of one
// provider is one quota, a key of the project's own is the project's
export const budgetGroupId = (resolved: ResolvedPolicy, layerId: string) =>
  resolved.keyKind === 'app' ? `app:${resolved.provider.id}` : `own:${layerId}`

// known providers, offered in the add-tile-layer form: choosing one fills the
// template (a placeholder where a key is needed), label, attribution, the
// provider's last level and the offline fields
export type CatalogEntry = {
  id: string
  labelId: string
  label: string
  template: string
  subdomains?: string
  attribution: string
  maxNativeZoom?: number
  imagery: boolean
  policy: SourcePolicy
}

const CARTO_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
const SWISSTOPO_ATTRIBUTION = '&copy; swisstopo'
const ESRI_ATTRIBUTION =
  '<a href="https://www.esri.com/">Powered by Esri</a> | Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community'
const SWISSTOPO = 'https://wmts.geo.admin.ch/1.0.0'
// a catalog template carries this placeholder where a key is needed
export const TEMPLATE_KEY_PLACEHOLDER = '{key}'
const cartoTemplate = (style: string) =>
  `https://{s}.basemaps.cartocdn.com/${style}/{z}/{x}/{y}{r}.png?key=${TEMPLATE_KEY_PLACEHOLDER}`

export const catalog: CatalogEntry[] = [
  {
    id: 'swisstopo-pixelkarte-farbe',
    labelId: 'offlineMapsCatalogSwisstopoFarbe',
    label: 'swisstopo Pixelkarte farbe',
    template: `${SWISSTOPO}/ch.swisstopo.pixelkarte-farbe/default/current/3857/{z}/{x}/{y}.jpeg`,
    attribution: SWISSTOPO_ATTRIBUTION,
    maxNativeZoom: 19,
    imagery: false,
    policy: { allowed: true, maxDays: null, maxZoom: null, budget: null },
  },
  {
    id: 'swisstopo-pixelkarte-grau',
    labelId: 'offlineMapsCatalogSwisstopoGrau',
    label: 'swisstopo Pixelkarte grau',
    template: `${SWISSTOPO}/ch.swisstopo.pixelkarte-grau/default/current/3857/{z}/{x}/{y}.jpeg`,
    attribution: SWISSTOPO_ATTRIBUTION,
    maxNativeZoom: 19,
    imagery: false,
    policy: { allowed: true, maxDays: null, maxZoom: null, budget: null },
  },
  {
    id: 'swisstopo-swissimage',
    labelId: 'offlineMapsCatalogSwisstopoSwissimage',
    label: 'swisstopo Luftbild (SWISSIMAGE)',
    template: `${SWISSTOPO}/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg`,
    attribution: SWISSTOPO_ATTRIBUTION,
    maxNativeZoom: 20,
    imagery: true,
    policy: { allowed: true, maxDays: null, maxZoom: null, budget: null },
  },
  // four more of swisstopo's maps, all free and keyless like the three above
  // (the WMTS capabilities of 2026-12-02; each ends at level 19)
  {
    id: 'swisstopo-pixelkarte-winter',
    labelId: 'offlineMapsCatalogSwisstopoWinter',
    label: 'swisstopo Landeskarte Winter',
    template: `${SWISSTOPO}/ch.swisstopo.pixelkarte-farbe-winter/default/current/3857/{z}/{x}/{y}.jpeg`,
    attribution: SWISSTOPO_ATTRIBUTION,
    maxNativeZoom: 19,
    imagery: false,
    policy: { allowed: true, maxDays: null, maxZoom: null, budget: null },
  },
  {
    id: 'swisstopo-tlm-karte-farbe',
    labelId: 'offlineMapsCatalogSwisstopoTlmFarbe',
    label: 'swisstopo TLM-Karte farb',
    template: `${SWISSTOPO}/ch.swisstopo.swisstlm3d-karte-farbe/default/current/3857/{z}/{x}/{y}.png`,
    attribution: SWISSTOPO_ATTRIBUTION,
    maxNativeZoom: 19,
    imagery: false,
    policy: { allowed: true, maxDays: null, maxZoom: null, budget: null },
  },
  {
    id: 'swisstopo-tlm-karte-grau',
    labelId: 'offlineMapsCatalogSwisstopoTlmGrau',
    label: 'swisstopo TLM-Karte grau',
    template: `${SWISSTOPO}/ch.swisstopo.swisstlm3d-karte-grau/default/current/3857/{z}/{x}/{y}.png`,
    attribution: SWISSTOPO_ATTRIBUTION,
    maxNativeZoom: 19,
    imagery: false,
    policy: { allowed: true, maxDays: null, maxZoom: null, budget: null },
  },
  {
    id: 'swisstopo-leichte-basiskarte-relief',
    labelId: 'offlineMapsCatalogSwisstopoRelief',
    label: 'swisstopo Leichte Basiskarte Relief',
    template: `${SWISSTOPO}/ch.swisstopo.leichte-basiskarte_reliefschattierung/default/current/3857/{z}/{x}/{y}.png`,
    attribution: SWISSTOPO_ATTRIBUTION,
    maxNativeZoom: 19,
    imagery: false,
    policy: { allowed: true, maxDays: null, maxZoom: null, budget: null },
  },
  ...(['light_all', 'dark_all', 'rastertiles/voyager'] as const).map(
    (style, index): CatalogEntry => ({
      id: `carto-${style.replace('/', '-')}`,
      labelId: [
        'offlineMapsCatalogCartoPositron',
        'offlineMapsCatalogCartoDarkMatter',
        'offlineMapsCatalogCartoVoyager',
      ][index],
      label: [
        'CARTO Positron (eigener Schlüssel)',
        'CARTO Dark Matter (eigener Schlüssel)',
        'CARTO Voyager (eigener Schlüssel)',
      ][index],
      template: cartoTemplate(style),
      subdomains: 'abcd',
      attribution: CARTO_ATTRIBUTION,
      maxNativeZoom: 20,
      imagery: false,
      policy: {
        allowed: true,
        maxDays: CARTO_MAX_DAYS,
        maxZoom: null,
        budget: null,
      },
    }),
  ),
  {
    id: 'esri-world-imagery',
    labelId: 'offlineMapsCatalogEsriImagery',
    label: 'Esri Luftbild (eigener Schlüssel)',
    template:
      'https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token={key}',
    attribution: ESRI_ATTRIBUTION,
    imagery: true,
    policy: { allowed: true, maxDays: null, maxZoom: null, budget: null },
  },
  {
    id: 'maptiler-fiord',
    labelId: 'offlineMapsCatalogMaptilerFiord',
    label: 'MapTiler Fiord (eigener Schlüssel)',
    template:
      'https://api.maptiler.com/maps/fiord/{z}/{x}/{y}{r}.png?key={key}',
    attribution: '&copy; MapTiler',
    imagery: false,
    policy: { allowed: false, maxDays: null, maxZoom: null, budget: null },
  },
]

// does a pasted template match a catalog entry? Compared without their keys:
// the same tile source with another key is the same entry
export const matchCatalog = (template: string): CatalogEntry | null => {
  const normalized = normalizeTemplate(template)
  return (
    catalog.find((entry) => normalizeTemplate(entry.template) === normalized) ??
    null
  )
}
