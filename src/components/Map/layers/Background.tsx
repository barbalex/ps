import type { LatLngBoundsExpression } from 'leaflet'

import { sourceKeyOfTemplate } from '../../../modules/offlineMaps/tileKeys.ts'
import { SWITZERLAND_BOUNDS } from '../../../modules/offlineMaps/tileMath.ts'

import { OfflineTileLayer } from './offline/OfflineTileLayer.tsx'
import type { BackgroundLayer } from './backgroundLayers.ts'

type Props = {
  background: BackgroundLayer
}

// Switzerland as Leaflet takes a rectangle
const switzerland: LatLngBoundsExpression = [
  { lat: SWITZERLAND_BOUNDS.swLat, lng: SWITZERLAND_BOUNDS.swLng },
  { lat: SWITZERLAND_BOUNDS.neLat, lng: SWITZERLAND_BOUNDS.neLng },
]

// renders through the offline tile layer: downloaded tiles come from the
// device first (offline-maps-proposal.md, rule 1)
//
// A background is a pair: its source lies under swisstopo's cover. The cover
// loads the tiles overlapping Switzerland only (Leaflet's `bounds`), the
// source those outside it (`outside`) — a tile inside Switzerland is not
// asked of OpenStreetMap, CARTO or Esri at all. Only the tiles straddling the
// rectangle's edge come from both, the cover's on top
export const Background = ({ background }: Props) => {
  const { cover } = background
  return (
    <>
      <OfflineTileLayer
        url={background.url}
        sourceKey={sourceKeyOfTemplate(background.url)}
        attribution={background.attribution}
        {...(background.cover ? { outside: switzerland } : {})}
        {...(background.maxZoom ? { maxZoom: background.maxZoom } : {})}
        {...(background.maxNativeZoom ?
          { maxNativeZoom: background.maxNativeZoom }
        : {})}
        // only forward the optional fields when set: passing subdomains={undefined}
        // overwrites leaflet's 'abc' default and crashes tile urls ({s} has no value)
        {...(background.subdomains ? { subdomains: background.subdomains } : {})}
      />
      {cover && (
        <OfflineTileLayer
          url={cover.template}
          sourceKey={sourceKeyOfTemplate(cover.template)}
          // the background's attribution names both sources and is shown once
          attribution=""
          bounds={switzerland}
          maxNativeZoom={cover.maxNativeZoom}
          {...(cover.inverted ?
            { className: 'ps-offline-tiles-inverted' }
          : {})}
        />
      )}
    </>
  )
}
