import { sourceKeyOfTemplate } from '../../../modules/offlineMaps/tileKeys.ts'
import { swissAreas } from '../../../modules/offlineMaps/tileMath.ts'
import { MAP_MAX_LEVEL } from '../../../modules/offlineMaps/estimate.ts'

import { OfflineTileLayer } from './offline/OfflineTileLayer.tsx'
import type { BackgroundLayer } from './backgroundLayers.ts'

type Props = {
  background: BackgroundLayer
}

export const Background = ({ background }: Props) => {
  const { cover } = background
  const areas = cover && swissAreas(cover)
  return (
    <>
      <OfflineTileLayer
        url={background.url}
        sourceKey={sourceKeyOfTemplate(background.url)}
        attribution={background.attribution}
        area={areas?.under}
        maxZoom={background.maxZoom ?? MAP_MAX_LEVEL}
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
          area={areas?.cover}
          minZoom={cover.firstLevel ?? 0}
          maxZoom={MAP_MAX_LEVEL}
          maxNativeZoom={cover.maxNativeZoom}
          {...(cover.inverted ?
            { className: 'ps-offline-tiles-inverted' }
          : {})}
        />
      )}
    </>
  )
}
