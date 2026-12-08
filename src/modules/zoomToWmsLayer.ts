import type * as L from 'leaflet'
import type { IntlShape } from 'react-intl'

import { extentToBoundsWithMargin, type Extent, type QueryableDb } from './geoQueries.ts'
import type WmsLayers from '../models/public/WmsLayers.ts'

type Props = {
  db: QueryableDb
  // wms_layers row
  layer: WmsLayers
  formatMessage: IntlShape['formatMessage']
  addNotification: (notification: {
    title: string
    intent: 'info'
  }) => unknown
  setMapBounds: (bounds: L.LatLngBoundsExpression) => void
}

/**
 * Zooms the map to the extent of a WMS layer, as advertised by the
 * service's capabilities and stored on the wms_service_layers row at
 * capabilities-fetch time (reprojected to WGS84). Offline-safe: no live
 * capabilities request. Counterpart of zoomToVectorLayer for the layer
 * drawer's active-section rows.
 */
export const zoomToWmsLayer = async ({
  db,
  layer,
  formatMessage,
  addNotification,
  setMapBounds,
}: Props): Promise<void> => {
  const res = await db.query<{ extent: (Extent & { axisOrder?: string }) | null; version: string | null }>(
    `SELECT sl.extent, s.version FROM wms_service_layers sl JOIN wms_services s USING (wms_service_id)
     WHERE sl.wms_service_id = $1 AND sl.name = $2`,
    [layer.wms_service_id, layer.wms_service_layer_name],
  )
  const extent = res?.rows?.[0]?.extent
  const values = { layer: layer.label || layer.wms_service_layer_name }
  if (!extent) {
    return void addNotification({
      title: formatMessage({
        id: 'wmsZoomNoExtent',
        defaultMessage: '{layer}: Kein nutzbarer Kartenausschnitt gespeichert. Lade die Fähigkeiten des WMS erneut.',
      }, values),
      intent: 'info',
    })
  }
  setMapBounds(extentToBoundsWithMargin(extent))
  if (!extent.axisOrder && res.rows[0]?.version?.startsWith('1.3.')) {
    addNotification({
      intent: 'info',
      title: formatMessage({
        id: 'wmsZoomLegacyExtent',
        defaultMessage: '{layer}: Der gespeicherte Kartenausschnitt stammt aus einer älteren Version. Ist die Ebene nicht sichtbar, lade die Fähigkeiten des WMS erneut und zoome nochmals auf die Ebene.',
      }, values),
    })
  }
}
