export const OSM_LAYER_PRESENTATION_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
export const POSITRON_LAYER_PRESENTATION_ID =
  'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
export const ESRI_IMAGERY_LAYER_PRESENTATION_ID =
  'dddddddd-dddd-dddd-dddd-dddddddddddd'
export const SWISSTOPO_MAP_LAYER_PRESENTATION_ID =
  'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'
export const SWISSTOPO_GREY_MAP_LAYER_PRESENTATION_ID =
  'ffffffff-ffff-ffff-ffff-ffffffffffff'
export const SWISSTOPO_SWISSIMAGE_LAYER_PRESENTATION_ID =
  '77777777-7777-7777-7777-777777777777'

// Old links, preferences and downloaded regions may name the Swiss cover.
export const backgroundAliases = new Map([
  [SWISSTOPO_MAP_LAYER_PRESENTATION_ID, OSM_LAYER_PRESENTATION_ID],
  [SWISSTOPO_GREY_MAP_LAYER_PRESENTATION_ID, POSITRON_LAYER_PRESENTATION_ID],
  [
    SWISSTOPO_SWISSIMAGE_LAYER_PRESENTATION_ID,
    ESRI_IMAGERY_LAYER_PRESENTATION_ID,
  ],
])

export const canonicalBackgroundId = (id: string) =>
  backgroundAliases.get(id) ?? id
