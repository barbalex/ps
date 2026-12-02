// Background (base) maps are pseudo layers: they have no rows in the db,
// only reserved layer_presentation ids, rendered client-side (see
// Background.tsx). They take part in the render list like every other layer
// (?layers=, mapLayerSorting atom), so the chosen background is linkable.
// Available to every account without seeding because nothing is stored.
//
// Every background is a pair (swisstopo-backgrounds-proposal.md): swisstopo's
// tiles are clipped to Switzerland. Opaque maps replace the other source
// on interior tiles; transparent covers need the other source beneath them.
import {
  backgroundAliases,
  canonicalBackgroundId,
  ESRI_IMAGERY_LAYER_PRESENTATION_ID,
  OSM_LAYER_PRESENTATION_ID,
  SWISSTOPO_MAP_LAYER_PRESENTATION_ID,
  SWISSTOPO_GREY_MAP_LAYER_PRESENTATION_ID,
  SWISSTOPO_SWISSIMAGE_LAYER_PRESENTATION_ID,
} from '../../../modules/backgroundIds.ts'
import { sourceKeyOfTemplate } from '../../../modules/offlineMaps/tileKeys.ts'
import { catalog } from '../../../modules/offlineMaps/sourcePolicies.ts'
import type { SwissCoverRules } from '../../../modules/offlineMaps/tileMath.ts'

import {
  POSITRON_LAYER_PRESENTATION_ID,
  DARK_MATTER_LAYER_PRESENTATION_ID,
} from '../../../modules/themeBackground.ts'
export {
  canonicalBackgroundId,
  ESRI_IMAGERY_LAYER_PRESENTATION_ID,
  SWISSTOPO_MAP_LAYER_PRESENTATION_ID,
  SWISSTOPO_GREY_MAP_LAYER_PRESENTATION_ID,
  SWISSTOPO_SWISSIMAGE_LAYER_PRESENTATION_ID,
}
export const SWISSTOPO_WINTER_LAYER_PRESENTATION_ID =
  '11111111-1111-1111-1111-111111111111'
export const SWISSTOPO_TLM_COLOUR_LAYER_PRESENTATION_ID =
  '22222222-2222-2222-2222-222222222222'
export const SWISSTOPO_TLM_GREY_LAYER_PRESENTATION_ID =
  '33333333-3333-3333-3333-333333333333'
export const SWISSTOPO_RELIEF_LAYER_PRESENTATION_ID =
  '44444444-4444-4444-4444-444444444444'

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

export type BackgroundCover = SwissCoverRules & {
  template: string
  attribution: string
  maxNativeZoom: number
  // shown with inverted colours: the grey national map as a dark map
  inverted?: boolean
}

export type BackgroundLayer = {
  // the source outside Switzerland
  url: string
  // names both sources of the pair
  attribution: string
  subdomains?: string
  maxNativeZoom?: number
  maxZoom?: number
  // aerial imagery: a download of it starts a level deeper
  imagery?: boolean
  // swisstopo's tiles over Switzerland; they cover the source above there
  cover?: BackgroundCover
}

// Positron and Dark Matter: CARTO's raster renders of the styles shown on
// https://openmaptiles.org/styles/positron/ and .../dark-matter/ (openmaptiles
// itself hosts them as vector tiles, which would need an api key and a
// vector-tile plugin). {r} expands to @2x on retina displays.

type Source = Pick<
  BackgroundLayer,
  'url' | 'attribution' | 'subdomains' | 'maxNativeZoom' | 'maxZoom'
>

// the source outside Switzerland
const osm: Source = {
  url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
  maxNativeZoom: 19,
  attribution: '&copy; <a href="//osm.org/copyright">OpenStreetMap</a>',
}
const positron: Source = {
  url: cartoUrl('light_all'),
  subdomains: 'abcd',
  maxNativeZoom: 20,
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
}
const darkMatter: Source = { ...positron, url: cartoUrl('dark_all') }
// without Esri's key the map of OpenStreetMap is the source outside — the
// Swiss aerial imagery inside does not need the key
const imagerySource: Source = esriKey ?
    {
      // ArcGIS map tiles use level/row/column, not XYZ order.
      url: `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${encodeURIComponent(esriKey)}`,
      maxZoom: 23,
      attribution:
        '<a href="https://www.esri.com/">Powered by Esri</a> | Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community',
    }
  : osm

// swisstopo's map over Switzerland: the facts of each (template, attribution,
// last level, download policy) are its catalog entry
const coverOf = (id: string, options: SwissCoverRules & { inverted?: boolean } = {}): BackgroundCover => {
  const entry = catalog.find((candidate) => candidate.id === id)!
  return {
    template: entry.template,
    attribution: entry.attribution,
    maxNativeZoom: entry.maxNativeZoom!,
    ...options,
  }
}

// a background: a source outside Switzerland, swisstopo's map over it inside
const pair = (source: Source, cover: BackgroundCover): BackgroundLayer => ({
  ...source,
  attribution: `${cover.attribution} | ${source.attribution}`,
  cover,
})

const nationalMap = pair(osm, coverOf('swisstopo-pixelkarte-farbe'))
const nationalMapGrey = pair(
  positron,
  coverOf('swisstopo-pixelkarte-grau'),
)
const nationalMapDark = pair(
  darkMatter,
  coverOf('swisstopo-pixelkarte-grau', { inverted: true }),
)
const aerialImagery: BackgroundLayer = {
  ...pair(imagerySource, coverOf('swisstopo-swissimage')),
  imagery: true,
}
const transparent = { firstLevel: 9, transparent: true }

// the picker's backgrounds, in its order: swisstopo's maps first
export const backgroundLayerIds = [
  OSM_LAYER_PRESENTATION_ID,
  POSITRON_LAYER_PRESENTATION_ID,
  DARK_MATTER_LAYER_PRESENTATION_ID,
  SWISSTOPO_WINTER_LAYER_PRESENTATION_ID,
  SWISSTOPO_TLM_COLOUR_LAYER_PRESENTATION_ID,
  SWISSTOPO_TLM_GREY_LAYER_PRESENTATION_ID,
  SWISSTOPO_RELIEF_LAYER_PRESENTATION_ID,
  ESRI_IMAGERY_LAYER_PRESENTATION_ID,
]

const backgroundsById: Record<string, BackgroundLayer> = {
  [OSM_LAYER_PRESENTATION_ID]: nationalMap,
  [POSITRON_LAYER_PRESENTATION_ID]: nationalMapGrey,
  [DARK_MATTER_LAYER_PRESENTATION_ID]: nationalMapDark,
  [SWISSTOPO_WINTER_LAYER_PRESENTATION_ID]: pair(
    osm,
    coverOf('swisstopo-pixelkarte-winter'),
  ),
  [SWISSTOPO_TLM_COLOUR_LAYER_PRESENTATION_ID]: pair(
    osm,
    coverOf('swisstopo-tlm-karte-farbe', transparent),
  ),
  [SWISSTOPO_TLM_GREY_LAYER_PRESENTATION_ID]: pair(
    positron,
    coverOf('swisstopo-tlm-karte-grau', transparent),
  ),
  [SWISSTOPO_RELIEF_LAYER_PRESENTATION_ID]: pair(
    positron,
    coverOf('swisstopo-leichte-basiskarte-relief', transparent),
  ),
  [ESRI_IMAGERY_LAYER_PRESENTATION_ID]: aerialImagery,
}

export const backgroundLayers: Record<string, BackgroundLayer> = {
  ...backgroundsById,
  ...Object.fromEntries(
    Array.from(backgroundAliases, ([id, canonical]) => [
      id,
      backgroundsById[canonical],
    ]),
  ),
}

export const isBackgroundLayerId = (id: string) =>
  Object.hasOwn(backgroundLayers, id)

// Only records from before downloads stored ids need a source lookup.
// Several pairs use the same CARTO underlay or national-map cover.
export const downloadedBackgroundId = (layer: {
  layerId?: string
  sourceKey: string
}) => {
  if (layer.layerId !== undefined) {
    return isBackgroundLayerId(layer.layerId) ?
      canonicalBackgroundId(layer.layerId)
    : undefined
  }
  return backgroundLayerIds.find((id) => {
    const { url, cover } = backgroundsById[id]
    return (
      sourceKeyOfTemplate(url) === layer.sourceKey ||
      (cover && sourceKeyOfTemplate(cover.template) === layer.sourceKey)
    )
  })
}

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
    defaultMessage: 'Landeskarte farb',
  },
  [POSITRON_LAYER_PRESENTATION_ID]: {
    id: 'mapBackgroundLayerPositron',
    defaultMessage: 'Landeskarte grau',
  },
  [DARK_MATTER_LAYER_PRESENTATION_ID]: {
    id: 'mapBackgroundLayerDarkMatter',
    defaultMessage: 'Landeskarte dunkel',
  },
  [ESRI_IMAGERY_LAYER_PRESENTATION_ID]: {
    id: 'mapBackgroundLayerEsriImagery',
    defaultMessage: 'Luftbild',
  },
  [SWISSTOPO_WINTER_LAYER_PRESENTATION_ID]: {
    id: 'mapBackgroundLayerSwisstopoWinter',
    defaultMessage: 'Landeskarte Winter',
  },
  [SWISSTOPO_TLM_COLOUR_LAYER_PRESENTATION_ID]: {
    id: 'mapBackgroundLayerSwisstopoTlmColour',
    defaultMessage: 'TLM-Karte farb',
  },
  [SWISSTOPO_TLM_GREY_LAYER_PRESENTATION_ID]: {
    id: 'mapBackgroundLayerSwisstopoTlmGrey',
    defaultMessage: 'TLM-Karte grau',
  },
  [SWISSTOPO_RELIEF_LAYER_PRESENTATION_ID]: {
    id: 'mapBackgroundLayerSwisstopoRelief',
    defaultMessage: 'Relief (Leichte Basiskarte)',
  },
  // the labels of the ids from before the pairs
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
