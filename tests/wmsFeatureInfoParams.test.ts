// @vitest-environment happy-dom
import { LatLng, LatLngBounds, Point } from 'leaflet'
import { expect, it } from 'vitest'
import { wmsConfigOf } from '../src/modules/offlineMaps/wms.ts'
import { wmsFeatureInfoParams } from '../src/components/Map/ClickListener/wmsFeatureInfoParams.ts'

const bounds = new LatLngBounds([45, 8], [49, 12])
const size = new Point(400, 200)

it('requests the default style and configured image format with WMS 1.3 geographic axes and pixels', () => {
  const config = wmsConfigOf({
    url: '/wms',
    layers: 'Flachmoore',
    version: '1.3.0',
    format: 'image/png',
  })
  expect(
    wmsFeatureInfoParams(config, bounds, size, new LatLng(48, 11)),
  ).toEqual({
    service: 'WMS',
    request: 'GetFeatureInfo',
    version: '1.3.0',
    layers: 'Flachmoore',
    query_layers: 'Flachmoore',
    styles: '',
    format: 'image/png',
    transparent: 'FALSE',
    crs: 'EPSG:4326',
    bbox: '45,8,49,12',
    width: 400,
    height: 200,
    i: 300,
    j: 50,
  })
})

it('uses the rendered WMS 1.1 defaults, longitude-first bounds and valid edge pixels', () => {
  const config = wmsConfigOf({ url: '/wms', layers: 'wetlands' })
  const params = wmsFeatureInfoParams(
    config,
    bounds,
    size,
    bounds.getSouthEast(),
  )
  expect(params).toMatchObject({
    version: '1.1.1',
    format: 'image/jpeg',
    srs: 'EPSG:4326',
    bbox: '8,45,12,49',
    x: 399,
    y: 199,
  })
  for (const key of ['crs', 'i', 'j']) expect(params).not.toHaveProperty(key)
})
