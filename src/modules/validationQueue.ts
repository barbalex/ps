import {
  validateObservationAllowedSql,
  validatePlaceAllowedSql,
  validateSubprojectAllowedSql,
  validationKeys,
  type ValidationTable,
} from './validationAccess.ts'
import {
  validationScopeCtes,
  validationScopeMatchesSql,
  type ValidationScopeOrder,
} from './validationScopes.ts'
import { placeRowOrder, projectRowOrder } from './rowOrder.ts'
import { tableViewRowOrder } from './tableViewRowOrder.ts'

export type ValidationQueueState = 'open' | 'to_validate' | 'returned'
export type ValidationQueueFilter = {
  state: ValidationQueueState
  table: ValidationTable | ''
  text: string
}

export type ValidationRecordRef = {
  table_name: ValidationTable
  row_id: string
}

export type ValidationQueueRow = ValidationRecordRef & {
  project_id: string
  subproject_id: string
  place_id: string | null
  parent_id: string | null
  place_subproject_id: string | null
  place_project_id: string | null
  not_to_assign: boolean | null
  validation_state: 'to_validate' | 'returned'
  validation_comment: string | null
  label: string
  place_label: string | null
  parent_label: string | null
  level_name: string | null
  view_id: string | null
  view_name: string | null
  can_validate: boolean
  queue_position?: number
  current_position?: number | null
  goal_id?: string | null
}

export const validationQueueFilter = (
  state: string,
  table: string,
  text: string,
): ValidationQueueFilter => ({
  state: state === 'returned' || state === 'to_validate' ? state : 'open',
  table: Object.hasOwn(validationKeys, table) ? (table as ValidationTable) : '',
  text: text.trim(),
})

export const validationQueueAllowedSql = (alias: string, userId: string) =>
  `CASE WHEN ${alias}.table_name = 'observations'
    THEN ${validateObservationAllowedSql(`${alias}.row_id`, userId)}
    WHEN ${alias}.table_name IN ('goals', 'goal_reports', 'subproject_reports')
    THEN ${validateSubprojectAllowedSql(`${alias}.subproject_id`, userId)}
    ELSE ${validatePlaceAllowedSql(`${alias}.place_id`, userId)} END`

// $1 subproject, $2 user, $3 language, $4 state, $5 table, $6 text.
// The shared scope view keeps overlapping table views to one record.
const queueSql = (sourceOrder?: string) => `
  WITH ${sourceOrder ? `${validationScopeCtes('$1', '$8', '$3')}, ${sourceOrder},` : ''} queue AS (
    SELECT vr.table_name, vr.row_id, vr.subproject_id, vr.place_id,
      s.project_id, p.parent_id, p.subproject_id AS place_subproject_id,
      ps.project_id AS place_project_id,
      o.not_to_assign,
      gr.goal_id,
      vr.validation_state,
      CASE vr.table_name WHEN 'places' THEN p.validation_comment
        WHEN 'checks' THEN c.validation_comment WHEN 'actions' THEN a.validation_comment
        WHEN 'check_reports' THEN cr.validation_comment
        WHEN 'action_reports' THEN ar.validation_comment
        WHEN 'goals' THEN g.validation_comment WHEN 'goal_reports' THEN gr.validation_comment
        WHEN 'subproject_reports' THEN sr.validation_comment
        ELSE o.validation_comment END AS validation_comment,
      COALESCE(${
        sourceOrder ? 'source.label' : (
          `CASE vr.table_name WHEN 'places' THEN p.label
        WHEN 'checks' THEN c.label WHEN 'actions' THEN a.label
        WHEN 'check_reports' THEN cr.label WHEN 'action_reports' THEN ar.label
        WHEN 'goals' THEN g.label WHEN 'goal_reports' THEN gr.label
        WHEN 'subproject_reports' THEN sr.label
        ELSE o.label END`
        )
      }, vr.row_id::text) AS label,
      ${
        sourceOrder ?
          `source.queue_position,
        (SELECT queue_position FROM source_order WHERE source_id = $9::uuid) AS current_position,`
        : ''
      }
      coalesce(p.label, goal_parent.label) AS place_label, parent.label AS parent_label,
      COALESCE(to_jsonb(pl)->>('name_singular_' || $3::text), pl.name_singular_de) AS level_name,
      view_scope.view_id,
      COALESCE(to_jsonb(tv)->>('name_plural_' || $3::text), tv.name_plural_de) AS view_name,
      ${validationQueueAllowedSql('vr', '$2')} AS can_validate
    FROM ps_validation.records vr
    JOIN subprojects s ON s.subproject_id = vr.subproject_id
    LEFT JOIN places p ON p.place_id = vr.place_id
    LEFT JOIN places parent ON parent.place_id = p.parent_id
    LEFT JOIN subprojects ps ON ps.subproject_id = p.subproject_id
    LEFT JOIN place_levels pl ON pl.project_id = ps.project_id AND pl.level = p.level
    LEFT JOIN checks c ON vr.table_name = 'checks' AND c.check_id = vr.row_id
    LEFT JOIN actions a ON vr.table_name = 'actions' AND a.action_id = vr.row_id
    LEFT JOIN check_reports cr ON vr.table_name = 'check_reports'
      AND cr.place_check_report_id = vr.row_id
    LEFT JOIN action_reports ar ON vr.table_name = 'action_reports'
      AND ar.place_action_report_id = vr.row_id
    LEFT JOIN observations o ON vr.table_name = 'observations' AND o.observation_id = vr.row_id
    LEFT JOIN goals g ON vr.table_name = 'goals' AND g.goal_id = vr.row_id
    LEFT JOIN goal_reports gr ON vr.table_name = 'goal_reports' AND gr.goal_report_id = vr.row_id
    LEFT JOIN goals goal_parent ON goal_parent.goal_id = gr.goal_id
    LEFT JOIN subproject_reports sr ON vr.table_name = 'subproject_reports' AND sr.subproject_report_id = vr.row_id
    ${
      sourceOrder ?
        `JOIN validation_scopes scope ON scope.id = $7 AND ${validationScopeMatchesSql('$8')}
      JOIN source_order source ON source.source_id = vr.row_id`
      : ''
    }
    LEFT JOIN LATERAL (
      ${
        sourceOrder ?
          'SELECT scope.view_id'
        : `SELECT sc.view_id FROM ps_validation.scopes sc
      WHERE sc.project_id = s.project_id AND sc.level = p.level AND sc.table_name = vr.table_name
        AND CASE vr.table_name WHEN 'places' THEN ps_validation.matches_row(p, sc.filter)
          WHEN 'checks' THEN ps_validation.matches_row(c, sc.filter)
          WHEN 'actions' THEN ps_validation.matches_row(a, sc.filter)
          WHEN 'check_reports' THEN ps_validation.matches_row(cr, sc.filter)
          WHEN 'action_reports' THEN ps_validation.matches_row(ar, sc.filter) ELSE false END
      ORDER BY sc.view_id NULLS FIRST LIMIT 1`
      }
    ) view_scope ON true
    LEFT JOIN table_views tv ON tv.table_view_id = view_scope.view_id
    WHERE vr.subproject_id = $1
      AND vr.validation_state IN ('to_validate', 'returned')
      AND ($4 = 'open' OR vr.validation_state = $4)
      AND ($5 = '' OR vr.table_name = $5)
  )
  SELECT * FROM queue
  WHERE $6 = '' OR strpos(lower(concat_ws(' ', label, place_label, parent_label, level_name, view_name)), lower($6)) > 0
  ORDER BY ${sourceOrder ? 'queue_position' : 'table_name, row_id'}`

export const validationQueueSql = queueSql()

// The queue's six parameters, $7 scope, $8 containing place or goal, $9 current row,
// then the parameters returned with this query.
// A dated table's rows as the nav labels them, in the project's order. The
// queue's parameters start at $10: $1–$9 are the queue's own (queueSql)
const datedOrder = (
  table: Exclude<ValidationTable, 'places'>,
  scope: ValidationScopeOrder,
) => {
  const { sql, params, sourceColumns } = projectRowOrder(table, scope, 10)
  return { label: `${table}.label`, orderBy: sql, params, sourceColumns }
}

export const validationScopeQueueQuery = (scope: ValidationScopeOrder) => {
  const table = scope.table_name
  const places = placeRowOrder(scope.place_order_by, scope.places_order_by, 10)
  // The source list's order, as the nav shows it: a view's own design, else
  // the project's for the table (places: the level's, else the project's),
  // else the newest first
  const order =
    table === 'places' ?
      {
        label: `${table}.label`,
        orderBy: places.sql,
        params: places.params,
        sourceColumns: places.sourceColumns,
      }
    : scope.view_id && (table === 'checks' || table === 'actions') ?
      tableViewRowOrder(table, scope, 10, scope)
    : datedOrder(table, scope)
  const where =
    table === 'goals' || table === 'subproject_reports' ? 'subproject_id = $1'
    : table === 'goal_reports' ? 'goal_id = $8'
    : table === 'places' ?
      'subproject_id = $1 AND parent_id IS NOT DISTINCT FROM $8::uuid'
    : table === 'observations' ?
      'observation_import_id IN (SELECT observation_import_id FROM observation_imports WHERE subproject_id = $1)'
    : 'place_id = $8'
  // Rank the source, not just its open validations: a decision removes the
  // current row from the queue but must not lose its position for "Next".
  const source = `
    source_rows AS (
      SELECT ${validationKeys[table]} AS source_id, ${order.label} AS label
        ${order.sourceColumns.length ? `, ${order.sourceColumns.join(', ')}` : ''}
      FROM ${table} WHERE ${where}
    ), source_order AS (
      SELECT source_id, label, row_number() OVER (ORDER BY ${order.orderBy})::int AS queue_position
      FROM source_rows
    )`
  return { sql: queueSql(source), params: order.params }
}

export const validationQueueUrl = (
  projectId: string,
  subprojectId: string,
  scope?: string,
  parentPath = '',
) =>
  `/data/projects/${projectId}/subprojects/${subprojectId}${parentPath}/validation${scope ? `/${scope}` : ''}`

export const validationRecordUrl = (row: ValidationQueueRow) => {
  const base = `/data/projects/${row.project_id}/subprojects/${row.subproject_id}`
  if (row.table_name === 'goals') return `${base}/goals/${row.row_id}`
  if (row.table_name === 'goal_reports')
    return `${base}/goals/${row.goal_id}/reports/${row.row_id}`
  if (row.table_name === 'subproject_reports')
    return `${base}/reports/${row.row_id}`
  if (row.table_name === 'observations' && !row.place_id) {
    return `${base}/${row.not_to_assign ? 'observations-not-to-assign' : 'observations-to-assess'}/${row.row_id}`
  }
  const placeBase = `/data/projects/${row.place_project_id}/subprojects/${row.place_subproject_id}`
  const place = `${placeBase}${row.parent_id ? `/places/${row.parent_id}` : ''}/places/${row.place_id}`
  if (row.table_name === 'places') {
    return row.view_id ?
        `${place}/table-views/${row.view_id}`
      : `${place}/place`
  }
  const view = row.view_id ? `/table-views/${row.view_id}` : ''
  return `${place}${view}/${row.table_name.replace('_', '-')}/${row.row_id}`
}

export const nextValidationRecord = (
  rows: ValidationQueueRow[],
  current: ValidationRecordRef,
) => {
  const others = rows.filter(
    (row) =>
      row.table_name !== current.table_name || row.row_id !== current.row_id,
  )
  if (rows[0]?.queue_position !== undefined) {
    const position =
      rows.find((row) => row.row_id === current.row_id)?.queue_position ??
      rows[0].current_position
    return (
      others.find(
        (row) =>
          position != null &&
          row.queue_position != null &&
          row.queue_position > position,
      ) ?? others[0]
    )
  }
  // Keep the cursor stable even after a decision removes the current row.
  return (
    others.find(
      (row) =>
        row.table_name > current.table_name ||
        (row.table_name === current.table_name && row.row_id > current.row_id),
    ) ?? others[0]
  )
}
