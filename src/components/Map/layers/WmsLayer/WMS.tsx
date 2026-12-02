import { useDebouncedCallback } from 'use-debounce'
import { useRef } from 'react'
import type { TileErrorEvent } from 'leaflet'

import type LayerPresentations from '../../../../models/public/LayerPresentations.ts'
import type WmsLayers from '../../../../models/public/WmsLayers.ts'
import {
  wmsConfigOf,
  wmsSourceKey,
} from '../../../../modules/offlineMaps/wms.ts'
import { OfflineWMSTileLayer } from '../offline/OfflineWMSTileLayer.tsx'
import type { OfflineWMSTileLayer as LeafletOfflineWMSTileLayer } from '../offline/OfflineWMSTileLayer.ts'
import { tileFailureOf } from '../offline/offlineTileLoader.ts'
import { onTileError } from './onTileError.ts'

export type WmsLayerWithServiceInfo = WmsLayers & {
  type?: string | null
  wms_services_url?: string | null
  wms_services_image_format?: string | null
  wms_services_version?: string | null
  opacity?: number
}

type Props = {
  layerPresentation: LayerPresentations
  layer: WmsLayerWithServiceInfo
}

export const WMS = ({ layerPresentation, layer }: Props) => {
  const layerRef = useRef<LeafletOfflineWMSTileLayer>(null)
  const onTileErrorDebounced = useDebouncedCallback(onTileError, 600)
  // what selects the picture: the map layer's requests and the offline store
  // are built from the same configuration
  const config = wmsConfigOf({
    url: layer.wms_services_url!,
    layers: layer.wms_service_layer_name!,
    version: layer.wms_services_version,
    format: layer.wms_services_image_format,
    transparent: layerPresentation.transparent,
  })

  return (
    <OfflineWMSTileLayer
      ref={layerRef}
      url={config.url}
      sourceKey={wmsSourceKey(config)}
      layers={config.layers}
      version={config.version}
      format={config.format}
      transparent={config.transparent}
      minZoom={layerPresentation.min_zoom!}
      maxZoom={layerPresentation.max_zoom!}
      className={layerPresentation.grayscale ? 'grayscale' : ''}
      opacity={layer.opacity} // TODO: ?? seems this has been changed from layerPresentation.opacity_percent to layer.opacity
      // exceptions="inimage"
      eventHandlers={{
        tileerror: ({ tile, error }: TileErrorEvent) => {
          if (!(tile instanceof HTMLImageElement) || !tile.isConnected) return
          if (!tile.dataset.wmsRetried) {
            // once more, in place: WMS servers fail single tiles at times
            tile.dataset.wmsRetried = 'true'
            if (layerRef.current?.retry(tile)) return
          }
          // the loader read the server's answer where there was one; only a
          // tile shown as an image (a server without CORS) is asked again
          onTileErrorDebounced(
            tile.dataset.tileUrl ?? layer.wms_services_url!,
            layer.label ?? layer.wms_service_layer_name ?? 'WMS',
            tileFailureOf(error),
          )
        },
      }}
    />
  )
}
