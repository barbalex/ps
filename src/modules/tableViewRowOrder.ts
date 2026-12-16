import {
  compileRowOrder,
  hasRowOrder,
  projectOrderColumn,
  type ProjectOrderRow,
} from './rowOrder.ts'
import { spatialListQuery } from './spatialListQuery.ts'
import { validationMarkSql } from './validationAccess.ts'
import { tableViewLabel } from './tableViewLabel.ts'

type View = { label_recipe?: unknown; label_by?: unknown; order_by?: unknown }

// A view orders by what it designs itself; without a design of its own, by
// what its project designs for its table
export const tableViewRowOrder = (
  table: 'checks' | 'actions',
  view?: View,
  firstParam = 1,
  project?: ProjectOrderRow,
) => {
  const label = tableViewLabel(table, view, firstParam)
  const order = compileRowOrder(
    table,
    hasRowOrder(view?.order_by) ?
      view?.order_by
    : project?.[projectOrderColumn(table)],
    firstParam + label.params.length,
  )
  return {
    label: label.sql,
    orderBy: order.sql,
    params: [...label.params, ...order.params],
    configured: order.configured,
    sourceColumns: order.sourceColumns,
  }
}

export const viewListQuery = (
  table: 'checks' | 'actions',
  view: View | undefined,
  placeId: string,
  open: boolean,
  viewFilter: string,
  filter: string,
  project?: ProjectOrderRow,
) => {
  const id = table === 'checks' ? 'check_id' : 'action_id'
  const order = tableViewRowOrder(table, view, 1, project)
  const params = open ? order.params : []
  const sql = spatialListQuery({
    open,
    select: [
      `${id} AS id`,
      `${order.label} AS label`,
      `${validationMarkSql(table)} AS validation_mark`,
      ...order.sourceColumns,
    ].join(', '),
    from: table,
    where: `place_id = $${params.length + 1}${viewFilter ? ` AND (${viewFilter})` : ''}`,
    filter,
    orderBy: order.orderBy,
    listFieldsOnly: true,
  })
  return { sql, params: [...params, placeId] }
}

export const viewSiblingQuery = (
  table: 'checks' | 'actions',
  view: View | undefined,
  filter: string,
  placeId: string,
  project?: ProjectOrderRow,
) => {
  const id = table === 'checks' ? 'check_id' : 'action_id'
  const order = tableViewRowOrder(table, view, 1, project)
  // the view's label decides between rows of one date, as in the list: the
  // arrows walk the list
  return {
    sql: `SELECT ${id}, ${order.label} AS label FROM ${table}
          WHERE place_id = $${order.params.length + 1}${filter ? ` AND (${filter})` : ''} ORDER BY ${order.orderBy}`,
    params: [...order.params, placeId],
  }
}
