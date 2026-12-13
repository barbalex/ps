import { compileRowOrder } from './rowOrder.ts'
import { spatialListQuery } from './spatialListQuery.ts'
import { validationMarkSql } from './validationAccess.ts'
import { tableViewLabel } from './tableViewLabel.ts'

type View = { label_recipe?: unknown; label_by?: unknown; order_by?: unknown }

export const tableViewRowOrder = (
  table: 'checks' | 'actions',
  view?: View,
  firstParam = 1,
) => {
  const label = tableViewLabel(table, view, firstParam)
  const order = compileRowOrder(
    table,
    view?.order_by,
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
) => {
  const id = table === 'checks' ? 'check_id' : 'action_id'
  const order = tableViewRowOrder(table, view)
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
) => {
  const id = table === 'checks' ? 'check_id' : 'action_id'
  const order = tableViewRowOrder(table, view)
  // Historically, unconfigured siblings use the record label, not the view label.
  const params = order.configured ? order.params : []
  return {
    sql: `SELECT ${id}${order.configured ? `, ${order.label} AS label` : ''} FROM ${table}
          WHERE place_id = $${params.length + 1}${filter ? ` AND (${filter})` : ''} ORDER BY ${order.orderBy}`,
    params: [...params, placeId],
  }
}
