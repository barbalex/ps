// The layers a project can download for offline use, as the download view
// lists them: the built-in backgrounds, the project's tile layers, its WMS
// layers and its WFS layers, each with its offline policy
// (offline-maps-proposal.md, D5 and D6).
import { useMemo } from 'react'
import { useIntl } from 'react-intl'
import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtomValue } from 'jotai'

import { languageAtom } from '../../../../store.ts'
import { getVectorLayerLabel } from '../../../../modules/vectorLayerLabel.ts'

import {
  appTileKeys,
  backgroundLabels,
  backgroundLayers,
  backgroundLayerIds,
} from '../../layers/backgroundLayers.ts'
import type { LayerPlan } from '../../../../modules/offlineMaps/estimate.ts'
import type VectorLayers from '../../../../models/public/VectorLayers.ts'
import {
  matchCatalog,
  matchProvider,
  resolvePolicy,
  resolveServicePolicy,
} from '../../../../modules/offlineMaps/sourcePolicies.ts'
import { hashString } from '../../../../modules/offlineMaps/tileKeys.ts'
import {
  wfsConfigHash,
  wfsConfigOf,
} from '../../../../modules/offlineMaps/wfs.ts'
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

type WfsLayerRow = VectorLayers & {
  url: string | null
  version: string | null
  info_format: string | null
  default_crs: string | null
  offline_allowed: boolean | null
  offline_max_days: number | null
  layer_presentation_id: string | null
  active: boolean | null
}

// the offline fields are the service's here too
const wfsLayersSql = `
  SELECT vl.*, ws.url, ws.version, ws.info_format, ws.default_crs,
    ws.offline_allowed, ws.offline_max_days,
    lp.layer_presentation_id, lp.active
  FROM vector_layers vl
    INNER JOIN wfs_services ws ON ws.wfs_service_id = vl.wfs_service_id
    LEFT JOIN layer_presentations lp ON lp.vector_layer_id = vl.vector_layer_id
  WHERE vl.project_id = $1 AND vl.type = 'wfs'
  ORDER BY coalesce(vl.label_de, vl.name)`

const subdomainsOf = (subdomains: string[] | string | null) =>
  Array.isArray(subdomains) ? subdomains.join('') : (subdomains ?? null)

export const useLayerPlans = (projectId: string | undefined) => {
  const { formatMessage } = useIntl()
  const language = useAtomValue(languageAtom)
  const res = useLiveQuery(tileLayersSql, projectId ? [projectId] : [])
  const resWms = useLiveQuery(wmsLayersSql, projectId ? [projectId] : [])
  const resWfs = useLiveQuery(wfsLayersSql, projectId ? [projectId] : [])
  const rows = useMemo(
    () => (res?.rows ?? []) as unknown as TileLayerRow[],
    [res],
  )
  const wmsRows = useMemo(
    () => (resWms?.rows ?? []) as unknown as WmsLayerRow[],
    [resWms],
  )
  const wfsRows = useMemo(
    () => (resWfs?.rows ?? []) as unknown as WfsLayerRow[],
    [resWfs],
  )

  const builtIn: LayerPlan[] = useMemo(
    () =>
      backgroundLayerIds.map((id) => {
        const background = backgroundLayers[id]
        const label = formatMessage(backgroundLabels[id])
        const { cover } = background
        return {
          kind: 'tiles',
          id,
          label,
          template: background.url,
          subdomains: background.subdomains ?? null,
          maxNativeZoom: background.maxNativeZoom ?? null,
          maxLayerZoom: background.maxZoom ?? null,
          imagery:
            background.imagery ?? matchProvider(background.url).imagery,
          resolved: resolvePolicy(
            background.url,
            Object.values(appTileKeys()),
          ),
          // Changing the outline or underlay rules changes the offline queue.
          configHash: hashString(
            cover ?
              `${background.url}|${cover.template}|CH-outline-v1|${cover.firstLevel ?? 0}|${!!cover.transparent}`
            : background.url,
          ),
          ...(cover ?
            {
              // swisstopo's map over Switzerland, under the same name
              cover: {
                template: cover.template,
                firstLevel: cover.firstLevel,
                transparent: cover.transparent,
                maxNativeZoom: cover.maxNativeZoom,
                resolved: resolvePolicy(
                  cover.template,
                  Object.values(appTileKeys()),
                ),
                label,
              },
            }
          : {}),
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

  const wfsLayers: ProjectLayerPlan[] = useMemo(
    () =>
      wfsRows
        .filter((row) => row.url && row.wfs_service_layer_name)
        .map((row) => {
          const wfs = wfsConfigOf({
            url: row.url as string,
            typeName: row.wfs_service_layer_name as string,
            version: row.version,
            infoFormat: row.info_format,
            defaultCrs: row.default_crs,
          })
          return {
            kind: 'wfs',
            id: row.vector_layer_id,
            label: getVectorLayerLabel(row, language, undefined),
            wfs,
            // no level: a WFS layer is counted, not estimated per tile
            maxNativeZoom: null,
            maxLayerZoom: null,
            imagery: false,
            resolved: resolveServicePolicy(row.url!, {
              offline_allowed: row.offline_allowed,
              offline_max_days: row.offline_max_days,
              offline_max_zoom: null,
              offline_max_tiles: null,
            }),
            configHash: wfsConfigHash(wfs),
            presentationId: row.layer_presentation_id,
            active: row.active === true,
          }
        }),
    [wfsRows, language],
  )

  return {
    builtIn,
    project: [...tileLayers, ...wmsLayers],
    wfs: wfsLayers,
    loaded: res !== undefined && resWms !== undefined && resWfs !== undefined,
  }
}
