// The raster layers a project can download for offline use, as the download
// view lists them: the built-in backgrounds and the project's tile layers
// with their offline policy (offline-maps-proposal.md, D5 and D6).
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
} from '../../../../modules/offlineMaps/sourcePolicies.ts'
import { hashString } from '../../../../modules/offlineMaps/tileKeys.ts'

// a project tile layer: a plan plus how it sits in the render list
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

const tileLayersSql = `
  SELECT tl.*, lp.layer_presentation_id, lp.active, lp.max_zoom AS presentation_max_zoom
  FROM tile_layers tl
    LEFT JOIN layer_presentations lp ON lp.tile_layer_id = tl.tile_layer_id
  WHERE tl.project_id = $1
  ORDER BY coalesce(tl.label, tl.tile_layer_id::text)`

const subdomainsOf = (subdomains: string[] | string | null) =>
  Array.isArray(subdomains) ? subdomains.join('') : (subdomains ?? null)

export const useLayerPlans = (projectId: string | undefined) => {
  const { formatMessage } = useIntl()
  const res = useLiveQuery(tileLayersSql, projectId ? [projectId] : [])
  const rows = useMemo(
    () => (res?.rows ?? []) as unknown as TileLayerRow[],
    [res],
  )

  const builtIn: LayerPlan[] = useMemo(
    () =>
      backgroundLayerIds.map((id) => {
        const background = backgroundLayers[id]
        return {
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

  const project: ProjectLayerPlan[] = useMemo(
    () =>
      rows
        .filter((row) => row.url_template)
        .map((row) => {
          const template = row.url_template as string
          return {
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

  return { builtIn, project, loaded: res !== undefined }
}
