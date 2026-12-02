// react-leaflet wrapper for the offline WMS layer. react-leaflet 5's
// WMSTileLayer constructs Leaflet 1's TileLayer.WMS, which Leaflet 2 removed
// (renamed to the named-export WMSTileLayer class) — using it crashes the map
// with 'TileLayer$1.WMS is not a constructor'. The WMS request params are
// top-level props, the way Leaflet 1's TileLayer.WMS accepted them. Drop the
// rebuilding once react-leaflet ships Leaflet 2 support.
import {
  createElementObject,
  createTileLayerComponent,
  updateGridLayer,
  withPane,
  type LayerProps,
  type LeafletContextInterface,
  type LeafletElement,
} from '@react-leaflet/core'

import { tileHostFor } from '../../../../modules/offlineMaps/tileHost.ts'
import { OfflineWMSTileLayer as LeafletOfflineWMSTileLayer } from './OfflineWMSTileLayer.ts'

export type OfflineWMSTileLayerProps = LayerProps & {
  url: string
  // identifies the WMS layer's pictures in the offline store
  sourceKey: string
  // WMS request params as top-level props
  layers: string
  format?: string
  transparent?: boolean
  version?: string
  // tile layer options this app's WMS layers use
  minZoom?: number
  maxZoom?: number
  className?: string
  opacity?: number
}

const createOfflineWMSTileLayer = (
  {
    eventHandlers: _eventHandlers,
    sourceKey,
    url,
    ...options
  }: OfflineWMSTileLayerProps,
  context: LeafletContextInterface,
): LeafletElement<LeafletOfflineWMSTileLayer> => {
  const layer = new LeafletOfflineWMSTileLayer(url, {
    ...options,
    offline: tileHostFor(sourceKey),
    ...withPane(options, context),
  })
  return createElementObject(layer, context)
}

// a changed configuration remounts the layer (Layer.tsx keys it), so there
// are no params to update in place
export const OfflineWMSTileLayer = createTileLayerComponent<
  LeafletOfflineWMSTileLayer,
  OfflineWMSTileLayerProps
>(createOfflineWMSTileLayer, updateGridLayer)
