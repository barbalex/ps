import type { LatLng, LatLngBounds, Point } from 'leaflet'
import type { WmsConfig } from '../../../modules/offlineMaps/wms.ts'
import type { HttpGetParams } from '../../../modules/httpGet.ts'

export const wmsFeatureInfoParams = (
  config: WmsConfig,
  bounds: LatLngBounds,
  size: Point,
  click: LatLng,
): HttpGetParams => {
  const { lat: south, lng: west } = bounds.getSouthWest()
  const { lat: north, lng: east } = bounds.getNorthEast()
  // The queried image is geographic, even when the displayed map is Mercator.
  const pixel = (fraction: number, length: number) =>
    Math.max(0, Math.min(length - 1, Math.floor(fraction * length)))
  const x = pixel((click.lng - west) / (east - west), size.x)
  const y = pixel((north - click.lat) / (north - south), size.y)
  return {
    service: 'WMS',
    request: 'GetFeatureInfo',
    version: config.version,
    layers: config.layers,
    query_layers: config.layers,
    styles: config.styles,
    format: config.format,
    transparent: config.transparent ? 'TRUE' : 'FALSE',
    width: size.x,
    height: size.y,
    ...(config.version.startsWith('1.3.') ?
      {
        crs: 'EPSG:4326',
        bbox: `${south},${west},${north},${east}`,
        i: x,
        j: y,
      }
    : { srs: 'EPSG:4326', bbox: `${west},${south},${east},${north}`, x, y }),
  }
}
