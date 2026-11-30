import { useMemo } from 'react'
import { useLiveQuery } from '@electric-sql/pglite-react'
import { useLocation } from '@tanstack/react-router'

import { TableLayer } from './TableLayer.tsx'
import type { TableLayerProps } from './TableLayer.tsx'
import {
  useViewportEnvelope,
  viewportParams,
  viewportPredicate,
} from '../viewportEnvelope.ts'
import { filterStringFromFilter } from '../../../../modules/filterStringFromFilter.ts'
import { useOwnLayerScope } from '../../../../modules/useOwnLayerScope.ts'
import type { TableRowFilter } from '../../../../store.ts'
import type { GeoJsonProperties, GeometryCollection } from 'geojson'

// the tables a view of a layer can be on (a table with geometries, as the
// rule gives them layers), with the id of their rows
const VIEW_LAYER_TABLES = {
  places: 'place_id',
  checks: 'check_id',
  actions: 'action_id',
} as const

type ViewLayerTable = keyof typeof VIEW_LAYER_TABLES

type ViewRow = { filter: TableRowFilter[] | null }

type Row = Record<string, unknown> & {
  edit_version: string | null
  geometry: GeometryCollection | null
  data: Record<string, unknown> | null
}

/**
 * The layer of a table view (vector_layers.table_view_id): the view's rows —
 * the places, checks or actions of the layer's place level — narrowed to
 * what the view's filter selects, and otherwise drawn as the table's own
 * layer draws them (TableLayer). One component for every view: which table,
 * level and filter, is the layer's own.
 */
export const TableViewLayer = ({
  layerPresentation,
}: {
  layerPresentation: TableLayerProps['layerPresentation']
}) => {
  const layer = layerPresentation.vector_layers
  const {
    own_table: table,
    own_table_level: level,
    table_view_id: viewId,
  } = layer
  const idField =
    table && table in VIEW_LAYER_TABLES ?
      VIEW_LAYER_TABLES[table as ViewLayerTable]
    : null

  // the row open in a form is the active one. Places: with a level-2 place
  // open, that place is the active object — not this level
  const { pathname } = useLocation()
  const pathParts = pathname.split('/')
  const tableIdx = pathParts.indexOf(table ?? '')
  const activeId =
    table === 'places' && pathParts.indexOf('places', tableIdx + 1) !== -1 ?
      undefined
    : tableIdx !== -1 ? pathParts[tableIdx + 1]
    : undefined

  // the view's filter, as its list compiles it: escaped literals, so it
  // takes no parameter of the query's. On the table's alias t — the query
  // joins places, which share column names
  const viewRes = useLiveQuery<ViewRow>(
    `SELECT filter FROM table_views WHERE table_view_id = $1`,
    [viewId],
  )
  const viewFilter = filterStringFromFilter(
    viewRes?.rows?.[0]?.filter ?? [],
    't',
  )
  const viewFilterSql = viewFilter ? ` AND (${viewFilter})` : ''

  const { scopeFilter, scopeId, areaFilter } = useOwnLayerScope()
  const envelope = useViewportEnvelope()
  const levelFilter = level === 2 ? 'IS NOT NULL' : 'IS NULL'
  // an edit signal from the layer's unfiltered scope, as the table layers' own
  const sql = useMemo(() => {
    const inView = `${areaFilter('t')}${viewportPredicate('t.geometry')}${viewFilterSql}`
    switch (table) {
      case 'places':
        return `
    SELECT t.place_id, t.subproject_id, t.parent_id, t.level, t.since, t.until, t.data,
      ST_AsGeoJSON(t.geometry)::json as geometry, t.bbox, t.relevant_for_reports,
      t.label, t.created_at, t.updated_at, t.updated_by,
      (SELECT max(x.updated_at) FROM places x
        WHERE x.parent_id ${levelFilter} AND x.subproject_id ${scopeFilter} AND x.geometry IS NOT NULL) AS edit_version
    FROM places t
    WHERE t.parent_id ${levelFilter} AND t.subproject_id ${scopeFilter}
      AND t.geometry IS NOT NULL${inView}`
      case 'checks':
      case 'actions':
        return `
    SELECT t.${idField}, t.place_id, t.date, t.data,
      ST_AsGeoJSON(t.geometry)::json as geometry, t.bbox, t.relevant_for_reports,
      t.label, t.created_at, t.updated_at, t.updated_by,
      (SELECT max(x.updated_at) FROM ${table} x
        INNER JOIN places tp ON x.place_id = tp.place_id
        WHERE tp.parent_id ${levelFilter} AND tp.subproject_id ${scopeFilter} AND x.geometry IS NOT NULL) AS edit_version
    FROM ${table} t
      INNER JOIN places ON t.place_id = places.place_id
    WHERE t.geometry IS NOT NULL
      AND places.parent_id ${levelFilter}
      AND places.subproject_id ${scopeFilter}${inView}`
      default:
        // no table to draw: the rule gives no view on another one a layer
        return 'SELECT null::text AS edit_version WHERE false'
    }
  }, [table, idField, levelFilter, scopeFilter, areaFilter, viewFilterSql])
  const res = useLiveQuery<Row>(sql, [scopeId, ...viewportParams(envelope)])

  // geometry is stored as PostGIS GeometryCollection; convert to FeatureCollection for display
  // properties need to go into every feature
  // memoized on the live-query result: re-renders (the zoomend viewport
  // round-trip through the url) must not rebuild the FeatureCollections —
  // a new data identity reconciles the whole layer
  const data = useMemo(() => {
    const rows = res?.rows ?? []
    return rows.map((p) => {
      const { geometry, bbox, data, edit_version, ...properties } = p
      const fc = {
        type: 'FeatureCollection' as const,
        features: (
          (geometry as GeometryCollection | null)?.geometries ?? []
        ).map((g) => ({
          type: 'Feature' as const,
          geometry: g,
          properties: {} as GeoJsonProperties,
        })),
      }
      fc.features.forEach((f) => {
        f.properties = properties ?? {}
        // data is _not_ passed under the data property due to errors created
        for (const [key, value] of Object.entries(data ?? {})) {
          // ensure that properties are not overwritten
          // but also make sure if key is used for styling, it is not changed...
          if (key in properties) {
            f.properties[`_${key}`] = properties[key as keyof typeof properties]
          }
          f.properties[key] = value
        }
      })

      return fc
    })
  }, [res?.rows])

  if (!idField) return null
  if (!data?.length) return null
  if (!layerPresentation) return null

  return (
    <TableLayer
      data={data}
      editVersion={res?.rows?.[0]?.edit_version ?? null}
      layerPresentation={layerPresentation}
      activeId={activeId}
      activeIdField={idField}
    />
  )
}
