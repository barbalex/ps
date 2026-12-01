// Background (base) maps are pseudo layers: they have no rows in the db,
// only reserved layer_presentation ids, rendered client-side (see
// Background.tsx). They take part in the render list like every other layer
// (?layers=, mapLayerSorting atom), so the chosen background is linkable.
// Available to every account without seeding because nothing is stored.
import { OSM_LAYER_PRESENTATION_ID } from '../../../modules/useUrlLayers.ts'
import { catalog } from '../../../modules/offlineMaps/sourcePolicies.ts'

import { POSITRON_LAYER_PRESENTATION_ID, DARK_MATTER_LAYER_PRESENTATION_ID } from '../../../modules/themeBackground.ts'
export const ESRI_IMAGERY_LAYER_PRESENTATION_ID =
  'dddddddd-dddd-dddd-dddd-dddddddddddd'
export const SWISSTOPO_MAP_LAYER_PRESENTATION_ID =
  'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'
export const SWISSTOPO_GREY_MAP_LAYER_PRESENTATION_ID =
  'ffffffff-ffff-ffff-ffff-ffffffffffff'
export const SWISSTOPO_SWISSIMAGE_LAYER_PRESENTATION_ID =
  '77777777-7777-7777-7777-777777777777'

// CARTO counts usage on the account and drops the "API key required"
// watermark when the key is part of the tile urls. Without it the tiles
// still serve (watermarked). Keys are issued per allowed referer, so the
// key for the production origin and the one for localhost dev are separate:
// VITE_CARTO_BASEMAPS_KEY (promote-species.app, Netlify env) and
// VITE_CARTO_BASEMAPS_KEY_LOCALHOST (root .env for dev).
const isLocalhost = ['localhost', '127.0.0.1'].includes(
  window.location.hostname,
)
const cartoKey = isLocalhost ?
  import.meta.env.VITE_CARTO_BASEMAPS_KEY_LOCALHOST
: import.meta.env.VITE_CARTO_BASEMAPS_KEY
const cartoUrl = (style: string) =>
  `https://{s}.basemaps.cartocdn.com/${style}/{z}/{x}/{y}{r}.png${cartoKey ? `?key=${cartoKey}` : ''}`
const esriKey = (isLocalhost ?
  import.meta.env.VITE_ESRI_BASEMAPS_KEY_LOCALHOST
: import.meta.env.VITE_ESRI_BASEMAPS_KEY)?.trim()

export type BackgroundLayer = {
  url: string
  attribution: string
  subdomains?: string
  maxNativeZoom?: number
  maxZoom?: number
}

// Positron and Dark Matter: CARTO's raster renders of the styles shown on
// https://openmaptiles.org/styles/positron/ and .../dark-matter/ (openmaptiles
// itself hosts them as vector tiles, which would need an api key and a
// vector-tile plugin). {r} expands to @2x on retina displays.

// a built-in background from a keyless catalog entry
const fromCatalog = (id: string): BackgroundLayer => {
  const entry = catalog.find((candidate) => candidate.id === id)!
  return {
    url: entry.template,
    attribution: entry.attribution,
    ...(entry.maxNativeZoom ? { maxNativeZoom: entry.maxNativeZoom } : {}),
  }
}

export const backgroundLayers: Record<string, BackgroundLayer> = {
  [OSM_LAYER_PRESENTATION_ID]: {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="//osm.org/copyright">OpenStreetMap</a>',
  },
  [POSITRON_LAYER_PRESENTATION_ID]: {
    url: cartoUrl('light_all'),
    subdomains: 'abcd',
    maxNativeZoom: 20,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
  },
  [DARK_MATTER_LAYER_PRESENTATION_ID]: {
    url: cartoUrl('dark_all'),
    subdomains: 'abcd',
    maxNativeZoom: 20,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
  },
  ...(esriKey && {
    [ESRI_IMAGERY_LAYER_PRESENTATION_ID]: {
      // ArcGIS map tiles use level/row/column, not XYZ order.
      url: `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${encodeURIComponent(esriKey)}`,
      maxZoom: 23,
      attribution:
        '<a href="https://www.esri.com/">Powered by Esri</a> | Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community',
    },
  }),
  // swisstopo's national map in colour and in grey, and its aerial imagery:
  // free, no key, covering Switzerland alone. The facts of each (template,
  // attribution, last level, download policy) are its catalog entry
  [SWISSTOPO_MAP_LAYER_PRESENTATION_ID]: fromCatalog('swisstopo-pixelkarte-farbe'),
  [SWISSTOPO_GREY_MAP_LAYER_PRESENTATION_ID]: fromCatalog('swisstopo-pixelkarte-grau'),
  [SWISSTOPO_SWISSIMAGE_LAYER_PRESENTATION_ID]: fromCatalog('swisstopo-swissimage'),
}

export const backgroundLayerIds = Object.keys(backgroundLayers)

// A shared link or saved selection may come from a build with an Esri key.
export const availableBackgroundId = (id: string) =>
  id === ESRI_IMAGERY_LAYER_PRESENTATION_ID && !esriKey ? OSM_LAYER_PRESENTATION_ID : id

export const isBackgroundLayerId = (id: string) =>
  Object.hasOwn(backgroundLayers, availableBackgroundId(id))

// The keys the built-in backgrounds run on. A project layer whose template
// carries one of them runs on the app's quota, and gets the app's offline
// budget (offline-maps-proposal.md, D6).
export const appTileKeys = (): Record<'carto' | 'esri', string | undefined> =>
  ({ carto: cartoKey, esri: esriKey })

// labels of the pseudo background layers, keyed by id (also shown in the
// offline maps download view)
export const backgroundLabels: Record<string, { id: string; defaultMessage: string }> = {
  [OSM_LAYER_PRESENTATION_ID]: {
    id: 'mapBackgroundLayerOsm',
    defaultMessage: 'OpenStreetMap',
  },
  [POSITRON_LAYER_PRESENTATION_ID]: {
    id: 'mapBackgroundLayerPositron',
    defaultMessage: 'Positron (hell)',
  },
  [DARK_MATTER_LAYER_PRESENTATION_ID]: {
    id: 'mapBackgroundLayerDarkMatter',
    defaultMessage: 'Dark Matter (dunkel)',
  },
  [ESRI_IMAGERY_LAYER_PRESENTATION_ID]: {
    id: 'mapBackgroundLayerEsriImagery',
    defaultMessage: 'Satellit / Luftbild (Esri)',
  },
  [SWISSTOPO_MAP_LAYER_PRESENTATION_ID]: {
    id: 'mapBackgroundLayerSwisstopoMap',
    defaultMessage: 'Landeskarte farb (swisstopo)',
  },
  [SWISSTOPO_GREY_MAP_LAYER_PRESENTATION_ID]: {
    id: 'mapBackgroundLayerSwisstopoGrey',
    defaultMessage: 'Landeskarte grau (swisstopo)',
  },
  [SWISSTOPO_SWISSIMAGE_LAYER_PRESENTATION_ID]: {
    id: 'mapBackgroundLayerSwisstopoSwissimage',
    defaultMessage: 'Luftbild (swisstopo)',
  },
}
