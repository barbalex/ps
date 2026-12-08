// react-leaflet wrapper for the offline tile layer. Every raster layer of the
// app renders through this (offline-maps-proposal.md, rule 1).
import { createElementObject, createTileLayerComponent, updateGridLayer, withPane, type LayerProps, type LeafletContextInterface, type LeafletElement } from '@react-leaflet/core'
import type { LatLngBoundsExpression } from 'leaflet'
import type { TileArea } from '../../../../modules/offlineMaps/types.ts'

import { tileHostFor } from '../../../../modules/offlineMaps/tileHost.ts'
import { OfflineTileLayer as LeafletOfflineTileLayer } from './OfflineTileLayer.ts'

export type OfflineTileLayerProps = LayerProps<LeafletOfflineTileLayer> & {
  url: string
  // identifies the tile source in the offline store
  sourceKey: string
  attribution?: string
  subdomains?: string | string[]
  maxNativeZoom?: number
  minZoom?: number
  maxZoom?: number
  className?: string
  opacity?: number
  // Leaflet's own: the layer loads the tiles overlapping the rectangle only
  bounds?: LatLngBoundsExpression
  area?: TileArea
}

const createOfflineTileLayer = (
  {
    eventHandlers: _eventHandlers,
    sourceKey,
    url,
    ...options
  }: OfflineTileLayerProps,
  context: LeafletContextInterface,
): LeafletElement<LeafletOfflineTileLayer> => {
  const layer = new LeafletOfflineTileLayer(url, {
    ...options,
    offline: tileHostFor(sourceKey),
    ...withPane(options, context),
  })
  return createElementObject(layer, context)
}

const updateOfflineTileLayer = (
  layer: LeafletOfflineTileLayer,
  props: OfflineTileLayerProps,
  prevProps: OfflineTileLayerProps,
) => {
  updateGridLayer(layer, props, prevProps)
  if (props.url != null && props.url !== prevProps.url) {
    layer.setUrl(props.url)
  }
}

export const OfflineTileLayer = createTileLayerComponent<
  LeafletOfflineTileLayer,
  OfflineTileLayerProps
>(createOfflineTileLayer, updateOfflineTileLayer)
