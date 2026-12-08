import { v7 as uuidv7 } from 'uuid'
import proj4 from 'proj4'

import { getCapabilities } from '../../../../modules/getCapabilities.ts'
import { rankedInfoFormats } from '../../../../modules/infoFormats.ts'
import type { Extent } from '../../../../modules/geoQueries.ts'
import {
  beginCapabilitiesFetch,
  endCapabilitiesFetch,
} from '../../../../modules/capabilitiesFetchGuard.ts'
import { addOperationAtom, store, pgliteDbAtom } from '../../../../store.ts'
import type WmsLayers from '../../../../models/public/WmsLayers.ts'
import type WmsServices from '../../../../models/public/WmsServices.ts'

type CapabilitiesLayer = {
  Name?: string | null
  Title?: string | null
  queryable?: boolean
  EX_GeographicBoundingBox?: number[]
  LatLonBoundingBox?: number[]
  CRS?: string[]
  Style?: { LegendURL?: { OnlineResource?: string }[] }[]
  BoundingBox?:
    { crs?: string; extent?: number[] }[] | { crs?: string; extent?: number[] }
  // the layers of a group
  Layer?: CapabilitiesLayer[]
}

type Capabilities = {
  version?: string
  Capability?: {
    Request?: {
      GetMap?: { Format?: string[] }
      GetFeatureInfo?: { Format?: string[] }
    }
    // the service's one top layer holds the offered ones
    Layer?: CapabilitiesLayer
  }
}

type ServiceData = {
  image_formats?: string[]
  image_format?: string
  version?: string
  info_formats?: string[] | null
  info_format?: string
}

type GetWmsCapabilitiesDataArgs = {
  wmsLayer?: WmsLayers | null
  service: WmsServices
}

// published area of use (WGS84, [west, south, east, north]) of crs whose
// projections extrapolate wildly outside it — oblique mercator (LV95/CH1903)
// is off by ~100km for the over-wide boxes geo.admin.ch advertises
const AREA_OF_USE_WGS84: Record<string, [number, number, number, number]> = {
  'EPSG:2056': [5.91, 45.82, 10.49, 47.81],
  'EPSG:21781': [5.91, 45.82, 10.49, 47.81],
}

/**
 * WGS84 extent of a capabilities layer from its BoundingBox elements, or
 * undefined when none is usable. EPSG:4326 axes follow the WMS version;
 * anything the crs table can project (geo.admin.ch advertises only
 * EPSG:2056/21781) is reprojected via proj4 and clamped to the crs area
 * of use. Powers zoom-to-layer.
 */
export const wgs84ExtentForLayer = (
  layer: CapabilitiesLayer,
  crsProj4ByCode: Map<string, string>,
  version?: string,
): Extent | undefined => {
  const boxes = ([] as { crs?: string; extent?: number[] }[]).concat(
    layer.BoundingBox ?? [],
  )
  const geographic = (coords?: number[], latitudeFirst = false) => {
    if (!coords || coords.length !== 4 || !coords.every(Number.isFinite)) return
    const [a, b, c, d] = coords
    const [xMin, yMin, xMax, yMax] = latitudeFirst ? [b, a, d, c] : [a, b, c, d]
    if (
      xMin >= -180 &&
      xMax <= 180 &&
      yMin >= -90 &&
      yMax <= 90 &&
      xMin < xMax &&
      yMin < yMax
    )
      return { xMin, yMin, xMax, yMax }
  }
  const direct =
    geographic(boxes.find((b) => b.crs === 'CRS:84')?.extent) ??
    geographic(
      boxes.find((b) => b.crs === 'EPSG:4326')?.extent,
      version?.startsWith('1.3.'),
    )
  if (direct) return direct
  for (const box of boxes) {
    if (box.crs === 'EPSG:4326' || box.crs === 'CRS:84') continue
    const proj4Definition = box.crs ? crsProj4ByCode.get(box.crs) : undefined
    if (!proj4Definition || !box.extent) continue
    let [xMin, yMin] = proj4(proj4Definition, 'EPSG:4326', [
      box.extent[0]!,
      box.extent[1]!,
    ])
    let [xMax, yMax] = proj4(proj4Definition, 'EPSG:4326', [
      box.extent[2]!,
      box.extent[3]!,
    ])
    const areaOfUse = box.crs ? AREA_OF_USE_WGS84[box.crs] : undefined
    if (areaOfUse) {
      xMin = Math.max(xMin, areaOfUse[0])
      yMin = Math.max(yMin, areaOfUse[1])
      xMax = Math.min(xMax, areaOfUse[2])
      yMax = Math.min(yMax, areaOfUse[3])
    }
    const extent = geographic([xMin, yMin, xMax, yMax])
    if (extent) return extent
  }
  return (
    geographic(layer.EX_GeographicBoundingBox) ??
    geographic(layer.LatLonBoundingBox)
  )
}

// how deep a capabilities document is searched for layers
const MAX_LAYER_DEPTH = 5

/**
 * The layers a service offers in the layer dropdown: every named layer of
 * the document, at any depth, that renders in EPSG:4326 — a group by its
 * name (a WMS draws its children for it) and the children of a group, each
 * once. The federal service keeps its orthophoto and the wildlife rest zones
 * inside groups, under names of their own. A layer without a name cannot be
 * asked for and is left out.
 *
 * A layer that declares no coordinate systems of its own has those of its
 * parent, as the WMS standard says: Ticino's service declares them on the
 * groups only, on none of its 939 layers.
 */
export const listableWmsLayers = (
  root: CapabilitiesLayer | undefined,
): CapabilitiesLayer[] => {
  const layers = new Map<string, CapabilitiesLayer>()
  const crsOf = new Map<string, string[]>()
  const visit = (
    layer: CapabilitiesLayer | undefined,
    depth: number,
    inheritedCrs: string[] | undefined,
  ) => {
    if (!layer || depth > MAX_LAYER_DEPTH) return
    const crs = layer.CRS?.length ? layer.CRS : inheritedCrs
    // the first one wins: for a group and the child of its name that is the
    // group, as the dropdown always listed it
    if (layer.Name && !layers.has(layer.Name)) {
      layers.set(layer.Name, layer)
      crsOf.set(layer.Name, crs ?? [])
    }
    for (const child of ([] as CapabilitiesLayer[]).concat(layer.Layer ?? [])) {
      visit(child, depth + 1, crs)
    }
  }
  for (const layer of ([] as CapabilitiesLayer[]).concat(root?.Layer ?? [])) {
    visit(layer, 1, root?.CRS)
  }
  return [...layers]
    .filter(([, layer]) =>
      // a layer named like an earlier one has that one's coordinate systems
      crsOf.get(layer.Name ?? '')?.includes('EPSG:4326'),
    )
    .map(([, layer]) => layer)
}

export const getWmsCapabilitiesData = async (
  args: GetWmsCapabilitiesDataArgs,
) => {
  const fetchKey = `wms:${args.service?.wms_service_id}`
  if (!beginCapabilitiesFetch(fetchKey)) {
    // another fetch for this service is already populating the layers
    console.warn(
      'getWmsCapabilitiesData: returning because a fetch is already in flight for service',
      args.service?.wms_service_id,
    )
    return undefined
  }
  try {
    return await getWmsCapabilitiesDataForService(args)
  } finally {
    endCapabilitiesFetch(fetchKey)
  }
}

const getWmsCapabilitiesDataForService = async ({
  wmsLayer,
  service,
}: GetWmsCapabilitiesDataArgs) => {
  if (!service?.url) {
    return console.warn(
      'getWmsCapabilitiesData: returning due to missing service.url',
    )
  }

  const db = store.get(pgliteDbAtom)!
  const serviceData: ServiceData = {}

  let capabilities = (await getCapabilities({
    url: service.url,
    service: 'WMS',
  })) as Capabilities | undefined

  // no Capability object: no capabilities at all, or the url served
  // something that is not a WMS capabilities document (e.g. a website)
  if (!capabilities?.Capability)
    throw new Error('No WMS capabilities in response')

  // Asked without a version, a server may answer in 1.1.1 — whose layers the
  // parser gives no CRS, so none would be listed. Ask once more for 1.3.0:
  // Basel-Landschaft's service, for one, speaks it. A server that has only
  // 1.1.1 keeps that answer.
  if (capabilities.version?.startsWith('1.1')) {
    const newer = (await getCapabilities({
      url: service.url,
      service: 'WMS',
      version: '1.3.0',
      quiet: true,
    }).catch(() => undefined)) as Capabilities | undefined
    if (newer?.Capability) capabilities = newer
  }

  const imageFormats =
    capabilities?.Capability?.Request?.GetMap?.Format!.filter((v) =>
      v.toLowerCase().includes('image'),
    )
  serviceData.image_formats = imageFormats

  const preferedFormat =
    imageFormats?.find((v) => v?.toLowerCase?.().includes('image/png')) ??
    imageFormats?.find((v) => v?.toLowerCase?.().includes('png')) ??
    imageFormats?.find((v) => v?.toLowerCase?.().includes('image/jpeg')) ??
    imageFormats?.find((v) => v?.toLowerCase?.().includes('jpeg'))
  if (preferedFormat) {
    serviceData.image_format = preferedFormat
  }

  serviceData.version = capabilities?.version

  serviceData.info_formats =
    capabilities?.Capability?.Request?.GetFeatureInfo?.Format ?? null

  // set info_format if undefined: the format to ask for first. The click listener
  // falls back through the other advertised ones when the server rejects it
  if (!service.info_format) {
    const [preferedFormat] = rankedInfoFormats(serviceData.info_formats ?? [])
    if (preferedFormat) {
      serviceData.info_format = preferedFormat
    }
  }

  const newServiceData = { ...service, ...serviceData }
  // exclude generated columns that cannot be updated explicitly
  const { label: _label, ...updatableServiceData } = newServiceData

  if (Object.keys(updatableServiceData).length) {
    const columns = Object.keys(updatableServiceData).join(',')
    const values = Object.values(updatableServiceData)
      .map((_, i) => `$${i + 1}`)
      .join(',')
    await db.query(
      `UPDATE wms_services SET (${columns}) = (${values}) WHERE wms_service_id = $${
        Object.values(updatableServiceData).length + 1
      }`,
      [...Object.values(updatableServiceData), service.wms_service_id],
    )
    store.set(addOperationAtom, {
      table: 'wms_services',
      rowIdName: 'wms_service_id',
      rowId: service.wms_service_id,
      operation: 'update',
      draft: updatableServiceData,
    })
  }
  // let user choose from layers
  const layers = listableWmsLayers(capabilities?.Capability?.Layer)

  const crsRes = await db.query<{ code: string; proj4: string }>(
    `SELECT code, proj4 FROM crs WHERE proj4 IS NOT NULL`,
  )
  const crsProj4ByCode = new Map(
    (crsRes?.rows ?? []).map((row) => [row.code, row.proj4]),
  )

  const layersWithIds = layers.map((l) => {
    const extent = wgs84ExtentForLayer(l, crsProj4ByCode, capabilities.version)
    return {
      wms_service_layer_id: uuidv7(),
      wms_service_id: service.wms_service_id,
      name: l.Name ?? null,
      label: l.Title ?? null,
      queryable: l.queryable === true,
      legend_url: l.Style?.[0]?.LegendURL?.[0]?.OnlineResource ?? null,
      extent: extent ? { ...extent, axisOrder: 'lon-lat' } : null,
    }
  })

  // replace semantics: another fetch for this service may have populated the
  // layers moments ago (two fetches racing run sequentially, not
  // concurrently — the in-flight guard cannot catch that). Delete what is
  // there so repeated fetches converge to one batch.
  await db.query(`DELETE FROM wms_service_layers WHERE wms_service_id = $1`, [
    service.wms_service_id,
  ])
  store.set(addOperationAtom, {
    table: 'wms_service_layers',
    filter: {
      function: 'eq',
      column: 'wms_service_id',
      value: service.wms_service_id,
    },
    operation: 'delete',
  })

  await db.query(
    `INSERT INTO wms_service_layers (wms_service_layer_id, wms_service_id, name, label, queryable, legend_url, extent)
     SELECT * FROM jsonb_to_recordset($1::jsonb) AS l(
       wms_service_layer_id uuid, wms_service_id uuid, name text, label text,
       queryable boolean, legend_url text, extent jsonb)`,
    [JSON.stringify(layersWithIds)],
  )
  store.set(addOperationAtom, {
    table: 'wms_service_layers',
    operation: 'insertMany',
    draft: layersWithIds,
  })

  // single layer? update wmsLayer
  if (
    !wmsLayer?.wms_service_layer_name &&
    layers?.length === 1 &&
    wmsLayer?.wms_layer_id
  ) {
    await db.query(
      `UPDATE wms_layers SET wms_service_layer_name = $1, label = $2 WHERE wms_layer_id = $3`,
      [layers[0].Name, layers[0].Title, wmsLayer.wms_layer_id],
    )
    store.set(addOperationAtom, {
      table: 'wms_layers',
      rowIdName: 'wms_layer_id',
      rowId: wmsLayer.wms_layer_id,
      operation: 'update',
      draft: {
        wms_service_layer_name: layers[0].Name,
        label: layers[0].Title,
      },
    })
  }

  return false
}
