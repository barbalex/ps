import { useLiveQuery } from '@electric-sql/pglite-react'
import { useIntl } from 'react-intl'

import { uniqFieldsByName } from '../../modules/fieldTableLabel.ts'
import type { OrderTable } from '../../modules/rowOrder.ts'

/**
 * What a designer may order a table's rows by: its columns, then the fields
 * designed for it. `options` are the fields a label is built of too;
 * `sortOptions` add what only an order can use.
 */
export const useRowOrderOptions = (
  projectId: string | null,
  table: OrderTable,
  level?: number | null,
) => {
  const { formatMessage } = useIntl()
  const fields = useLiveQuery<{
    name: string | null
    field_label: string | null
  }>(
    'SELECT name, field_label FROM fields WHERE project_id = $1 AND table_name = $2 AND ($3::integer IS NULL OR level = $3 OR level IS NULL) ORDER BY field_label',
    [projectId, table, level ?? null],
  )
  const year = formatMessage({ id: 'labelRecipeYear', defaultMessage: 'Jahr' })
  const builtIn: [string, string][] =
    table === 'places' ?
      [
        [
          'column:place_id',
          formatMessage({ id: 'labelRecipeId', defaultMessage: 'ID' }),
        ],
        [
          'column:level',
          formatMessage({ id: 'labelRecipeLevel', defaultMessage: 'Stufe' }),
        ],
        [
          'column:name',
          formatMessage({
            id: 'labelRecipeColumnName',
            defaultMessage: 'Name (Tabellenspalte)',
          }),
        ],
        [
          'column:since',
          formatMessage({ id: 'labelRecipeSince', defaultMessage: 'Seit' }),
        ],
        [
          'column:until',
          formatMessage({ id: 'labelRecipeUntil', defaultMessage: 'Bis' }),
        ],
      ]
    : table === 'checks' || table === 'actions' ?
      [
        ['column:year', year],
        [
          'column:date',
          formatMessage({ id: 'labelRecipeDate', defaultMessage: 'Datum' }),
        ],
      ]
    : table === 'goals' ?
      [
        ['column:year', year],
        [
          'column:name',
          formatMessage({
            id: 'labelRecipeColumnName',
            defaultMessage: 'Name (Tabellenspalte)',
          }),
        ],
      ]
    : table === 'observations' ?
      [
        [
          'column:label',
          formatMessage({
            id: 'rowOrderObservationLabel',
            defaultMessage: 'Label (beginnt mit dem Datum)',
          }),
        ],
      ]
    : [['column:year', year]]
  const custom: [string, string][] = uniqFieldsByName(fields?.rows ?? []).map(
    (field) => [`data:${field.name}`, field.field_label ?? field.name!],
  )
  const options = [...builtIn, ...custom]
  return {
    options,
    sortOptions:
      table === 'checks' ?
        [
          ...options,
          [
            'column:source_year',
            formatMessage({
              id: 'rowOrderSourceYear',
              defaultMessage: 'Originaljahr (falls importiert)',
            }),
          ],
          [
            'column:source_date',
            formatMessage({
              id: 'rowOrderSourceDate',
              defaultMessage: 'Originaldatum (falls importiert)',
            }),
          ],
        ]
      : options,
  }
}
