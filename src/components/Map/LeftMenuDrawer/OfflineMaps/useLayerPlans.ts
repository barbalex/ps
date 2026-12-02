// The raster layers a project can download for offline use, as the download
// view lists them: the built-in backgrounds, the project's tile layers and
// its WMS layers, each with its offline policy (offline-maps-proposal.md, D5
// and D6).
import { useMemo } from 'react'
import { useIntl } from 'react-intl'
import { useLiveQuery } from '@electric-sql/pglite-react'

import {
  appTileKeys,
  backgroundLabels,
  backgroundLayers,
  backgroundLayerIds,
} from '../../layers/backgroundLayers.ts'
import type { LayerPlan } from '../../../../modules/offlineMaps/estimate.ts'
import {
  matchCatalog,
  matchProvider,
  resolvePolicy,
  resolveServicePolicy,
} from '../../../../modules/offlineMaps/sourcePolicies.ts'
import { hashString } from '../../../../modules/offlineMaps/tileKeys.ts'
import {
  wmsConfigHash,
  wmsConfigOf,
} from '../../../../modules/offlineMaps/wms.ts'

// a project layer: a plan plus how it sits in the render list
export type ProjectLayerPlan = LayerPlan & {
  presentationId: string | null
  active: boolean
}

type TileLayerRow = {
  tile_layer_id: string
  label: string | null
  url_template: string | null
  subdomains: string[] | string | null
  max_native_zoom: number | null
  offline_allowed: boolean | null
  offline_max_days: number | null
  offline_max_zoom: number | null
  offline_max_tiles: number | null
  layer_presentation_id: string | null
  active: boolean | null
  // the presentation's max zoom: the layer stops drawing beyond it
  presentation_max_zoom: number | null
}

type WmsLayerRow = {
  wms_layer_id: string
  label: string | null
  wms_service_layer_name: string | null
  url: string | null
  version: string | null
  image_format: string | null
  offline_allowed: boolean | null
  offline_max_days: number | null
  offline_max_zoom: number | null
  offline_max_tiles: number | null
  layer_presentation_id: string | null
  active: boolean | null
  presentation_max_zoom: number | null
  transparent: boolean | null
}

const tileLayersSql = `
  SELECT tl.*, lp.layer_presentation_id, lp.active, lp.max_zoom AS presentation_max_zoom
  FROM tile_layers tl
    LEFT JOIN layer_presentations lp ON lp.tile_layer_id = tl.tile_layer_id
  WHERE tl.project_id = $1
  ORDER BY coalesce(tl.label, tl.tile_layer_id::text)`

// the offline fields are the service's: what a layer may download is decided
// per WMS service
const wmsLayersSql = `
  SELECT wl.wms_layer_id, wl.label, wl.wms_service_layer_name,
    ws.url, ws.version, ws.image_format,
    ws.offline_allowed, ws.offline_max_days, ws.offline_max_zoom, ws.offline_max_tiles,
    lp.layer_presentation_id, lp.active, lp.max_zoom AS presentation_max_zoom, lp.transparent
  FROM wms_layers wl
    INNER JOIN wms_services ws ON ws.wms_service_id = wl.wms_service_id
    LEFT JOIN layer_presentations lp ON lp.wms_layer_id = wl.wms_layer_id
  WHERE wl.project_id = $1
  ORDER BY coalesce(wl.label, wl.wms_layer_id::text)`

const subdomainsOf = (subdomains: string[] | string | null) =>
  Array.isArray(subdomains) ? subdomains.join('') : (subdomains ?? null)

export const useLayerPlans = (projectId: string | undefined) => {
  const { formatMessage } = useIntl()
  const res = useLiveQuery(tileLayersSql, projectId ? [projectId] : [])
  const resWms = useLiveQuery(wmsLayersSql, projectId ? [projectId] : [])
  const rows = useMemo(
    () => (res?.rows ?? []) as unknown as TileLayerRow[],
    [res],
  )
  const wmsRows = useMemo(
    () => (resWms?.rows ?? []) as unknown as WmsLayerRow[],
    [resWms],
  )

  const builtIn: LayerPlan[] = useMemo(
    () =>
      backgroundLayerIds.map((id) => {
        const background = backgroundLayers[id]
        return {
          kind: 'tiles',
          id,
          label: formatMessage(backgroundLabels[id]),
          template: background.url,
          subdomains: background.subdomains ?? null,
          maxNativeZoom: background.maxNativeZoom ?? null,
          maxLayerZoom: background.maxZoom ?? null,
          imagery: matchProvider(background.url).imagery,
          resolved: resolvePolicy(background.url, Object.values(appTileKeys())),
          configHash: hashString(background.url),
        }
      }),
    [formatMessage],
  )

  const tileLayers: ProjectLayerPlan[] = useMemo(
    () =>
      rows
        .filter((row) => row.url_template)
        .map((row) => {
          const template = row.url_template as string
          return {
            kind: 'tiles',
            id: row.tile_layer_id,
            label:
              row.label ??
              formatMessage({
                id: 'tileLayerNoName',
                defaultMessage: 'Tile-Layer ohne Name',
              }),
            template,
            subdomains: subdomainsOf(row.subdomains),
            maxNativeZoom: row.max_native_zoom,
            maxLayerZoom: row.presentation_max_zoom ?? 19,
            imagery:
              matchCatalog(template)?.imagery ??
              matchProvider(template).imagery,
            resolved: resolvePolicy(template, Object.values(appTileKeys()), {
              offline_allowed: row.offline_allowed,
              offline_max_days: row.offline_max_days,
              offline_max_zoom: row.offline_max_zoom,
              offline_max_tiles: row.offline_max_tiles,
            }),
            configHash: hashString(
              `${template}|${subdomainsOf(row.subdomains)}|${row.max_native_zoom}`,
            ),
            presentationId: row.layer_presentation_id,
            active: row.active === true,
          }
        }),
    [rows, formatMessage],
  )

  const wmsLayers: ProjectLayerPlan[] = useMemo(
    () =>
      wmsRows
        .filter((row) => row.url && row.wms_service_layer_name)
        .map((row) => {
          const wms = wmsConfigOf({
            url: row.url as string,
            layers: row.wms_service_layer_name as string,
            version: row.version,
            format: row.image_format,
            transparent: row.transparent,
          })
          return {
            kind: 'wms',
            id: row.wms_layer_id,
            label: row.label ?? row.wms_service_layer_name!,
            wms,
            // a WMS serves every level the map asks for
            maxNativeZoom: null,
            maxLayerZoom: row.presentation_max_zoom ?? 19,
            imagery: false,
            resolved: resolveServicePolicy(row.url!, {
              offline_allowed: row.offline_allowed,
              offline_max_days: row.offline_max_days,
              offline_max_zoom: row.offline_max_zoom,
              offline_max_tiles: row.offline_max_tiles,
            }),
            configHash: wmsConfigHash(wms),
            presentationId: row.layer_presentation_id,
            active: row.active === true,
          }
        }),
    [wmsRows],
  )

  return {
    builtIn,
    project: [...tileLayers, ...wmsLayers],
    loaded: res !== undefined && resWms !== undefined,
  }
}
