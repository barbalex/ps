import { attributionHtml } from '../../../modules/attributionHtml.ts'
import { sourceKeyOfTemplate } from '../../../modules/offlineMaps/tileKeys.ts'
import type TileLayers from '../../../models/public/TileLayers.ts'

import { OfflineTileLayer } from './offline/OfflineTileLayer.tsx'

// Row of a tile_layers query joined with its layer_presentation columns
export type TileLayerRow = TileLayers & {
  layer_presentation_id: string
  active: boolean
  opacity_percent: number | null
  grayscale: boolean | null
  max_zoom: number | null
  min_zoom: number | null
}

type Props = {
  tileLayer: TileLayerRow
  opacity?: number
}

// renders through the offline tile layer: downloaded tiles come from the
// device first (offline-maps-proposal.md, rule 1)
export const TilesLayer = ({ tileLayer, opacity = 1 }: Props) => (
  <OfflineTileLayer
    url={tileLayer.url_template ?? ''}
    sourceKey={sourceKeyOfTemplate(tileLayer.url_template ?? '')}
    // the attribution is a member's free text; Leaflet renders it as HTML,
    // so only what attributionHtml builds may reach it
    attribution={attributionHtml(tileLayer.attribution)}
    // only forward the optional fields when set: passing subdomains={undefined}
    // overwrites leaflet's 'abc' default and crashes tile urls ({s} has no value)
    {...(tileLayer.subdomains ?
      { subdomains: tileLayer.subdomains as string[] }
    : {})}
    {...(tileLayer.max_native_zoom ?
      { maxNativeZoom: tileLayer.max_native_zoom }
    : {})}
    minZoom={tileLayer.min_zoom ?? 0}
    maxZoom={tileLayer.max_zoom ?? 19}
    className={tileLayer.grayscale ? 'grayscale' : ''}
    opacity={opacity}
  />
)
