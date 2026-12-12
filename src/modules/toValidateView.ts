import type { PGliteInterface } from '@electric-sql/pglite'
import type { ExtractAtomArgs } from 'jotai'
import { v7 as uuidv7 } from 'uuid'

import type { addOperationAtom } from '../store.ts'

export type ToValidateViewTable = 'checks' | 'actions'

type AddOperation = (
  ...args: ExtractAtomArgs<typeof addOperationAtom>
) => unknown

type Level = {
  place_level_id: string
  table_views: Record<string, boolean> | null
}

export const toValidateFilter = [{ validation_state: { $eq: 'to_validate' } }]

// The view is named in every language at once: its row serves every user,
// whatever language the designer who switched it on speaks. The names are
// those of the state (validationToValidate in src/i18n/).
const toValidateNames = {
  name_plural_de: 'Zu validieren',
  name_plural_en: 'To validate',
  name_plural_fr: 'À valider',
  name_plural_it: 'Da validare',
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

// exactly the filter the switch writes; a designer's own view with that
// filter counts too, whatever its name
export const isToValidateFilter = (filter: unknown) => {
  if (!Array.isArray(filter) || filter.length !== 1) return false
  const [group] = filter
  if (!isPlainObject(group)) return false
  const keys = Object.keys(group)
  if (keys.length !== 1 || keys[0] !== 'validation_state') return false
  const condition = group.validation_state
  return (
    isPlainObject(condition) &&
    Object.keys(condition).length === 1 &&
    condition.$eq === 'to_validate'
  )
}

// A view that filters on a validation column cannot be a validation scope:
// a new row has no state when its scope is decided, so it never matches.
export const filterReadsValidation = (filter: unknown) =>
  Array.isArray(filter) &&
  filter.some(
    (group) =>
      isPlainObject(group) &&
      Object.keys(group).some((key) => key.startsWith('validation_')),
  )

export const toValidateViewIds = async (
  db: PGliteInterface,
  projectId: string,
  tableName: ToValidateViewTable,
) => {
  const res = await db.query<{ table_view_id: string; filter: unknown }>(
    `SELECT table_view_id, filter FROM table_views
      WHERE project_id = $1 AND table_name = $2
      ORDER BY sort, label, table_view_id`,
    [projectId, tableName],
  )
  return res.rows
    .filter((row) => isToValidateFilter(row.filter))
    .map((row) => row.table_view_id)
}

/**
 * Shows or hides the project's "To validate" view of a table on one place
 * level. Showing reuses a view with exactly that filter, or creates one;
 * hiding leaves the views in place, for other levels may show them.
 */
export const setToValidateViewShown = async ({
  db,
  addOperation,
  projectId,
  level,
  tableName,
  show,
}: {
  db: PGliteInterface
  addOperation: AddOperation
  projectId: string
  level: Level
  tableName: ToValidateViewTable
  show: boolean
}) => {
  const viewIds = await toValidateViewIds(db, projectId, tableName)
  const tableViews = { ...(level.table_views ?? {}) }
  if (show) {
    let viewId = viewIds[0]
    if (!viewId) {
      viewId = uuidv7()
      const sortRes = await db.query<{ max_sort: number | null }>(
        `SELECT max(sort) AS max_sort FROM table_views WHERE project_id = $1 AND table_name = $2`,
        [projectId, tableName],
      )
      const draft = {
        table_view_id: viewId,
        project_id: projectId,
        table_name: tableName,
        sort: (sortRes.rows[0]?.max_sort ?? 0) + 1,
        filter: toValidateFilter,
        ...toValidateNames,
      }
      await db.query(
        `INSERT INTO table_views (table_view_id, project_id, table_name, sort, filter,
           name_plural_de, name_plural_en, name_plural_fr, name_plural_it)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          draft.table_view_id,
          draft.project_id,
          draft.table_name,
          draft.sort,
          JSON.stringify(draft.filter),
          draft.name_plural_de,
          draft.name_plural_en,
          draft.name_plural_fr,
          draft.name_plural_it,
        ],
      )
      await addOperation({ table: 'table_views', operation: 'insert', draft })
    }
    tableViews[viewId] = true
  } else {
    for (const viewId of viewIds) {
      if (tableViews[viewId]) tableViews[viewId] = false
    }
  }
  await db.query(
    `UPDATE place_levels SET table_views = $1 WHERE place_level_id = $2`,
    [tableViews, level.place_level_id],
  )
  await addOperation({
    table: 'place_levels',
    rowIdName: 'place_level_id',
    rowId: level.place_level_id,
    operation: 'update',
    separateEdit: true,
    draft: { table_views: tableViews },
    prev: level,
  })
}
