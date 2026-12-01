import { extentSelect } from './geoQueries.ts'

/**
 * The layer a list's LayerMenu offers
 * (src/components/shared/LayerMenu.tsx): the layer of the view the list shows
 * — its table_view_id — or, without one, the table's own at the place level.
 * Never another view's: such a layer draws that table's rows too, but only
 * its view's. Parameters: project, table, level, table view (NULL for none).
 */
export const layerOfListSql = `SELECT vl.vector_layer_id AS vl_vector_layer_id, lp.*
    FROM vector_layers vl
      LEFT JOIN layer_presentations lp ON lp.vector_layer_id = vl.vector_layer_id
    WHERE vl.project_id = $1 AND vl.own_table = $2 AND vl.own_table_level = $3
      AND vl.table_view_id IS NOT DISTINCT FROM $4::uuid
    ORDER BY lp.active DESC, lp.layer_presentation_id
    LIMIT 1`

/**
 * Where a list's zoom goes: the geometries of the table's rows at the given
 * places ($1). Of the view's rows only when its filter is given — as
 * filterStringFromFilter compiles it: literals, on the table's own columns.
 */
export const listRowsExtentSql = (
  table: 'actions' | 'checks' | 'observations',
  viewFilterSql = '',
) =>
  `SELECT ${extentSelect()} FROM ${table} WHERE place_id = ANY($1)${viewFilterSql}`
