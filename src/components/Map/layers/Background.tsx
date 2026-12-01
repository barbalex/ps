import { sourceKeyOfTemplate } from '../../../modules/offlineMaps/tileKeys.ts'

import { OfflineTileLayer } from './offline/OfflineTileLayer.tsx'
import type { BackgroundLayer } from './backgroundLayers.ts'

type Props = {
  background: BackgroundLayer
}

// renders through the offline tile layer: downloaded tiles come from the
// device first (offline-maps-proposal.md, rule 1)
export const Background = ({ background }: Props) => (
  <OfflineTileLayer
    url={background.url}
    sourceKey={sourceKeyOfTemplate(background.url)}
    attribution={background.attribution}
    {...(background.maxZoom ? { maxZoom: background.maxZoom } : {})}
    // only forward the optional fields when set: passing subdomains={undefined}
    // overwrites leaflet's 'abc' default and crashes tile urls ({s} has no value)
    {...(background.subdomains ? { subdomains: background.subdomains } : {})}
    {...(background.maxNativeZoom ?
      { maxNativeZoom: background.maxNativeZoom }
    : {})}
  />
)
