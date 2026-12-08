import { useLiveQuery } from '@electric-sql/pglite-react'
import { Field } from '@fluentui/react-components'
import { useIntl } from 'react-intl'

import { uniqFieldsByName } from '../../modules/fieldTableLabel.ts'
import { LabelCreator, type LabelElement } from './LabelCreator/index.tsx'
import { RowOrderEditor } from './RowOrderEditor.tsx'
import type { FieldChangeHandler } from './fieldChange.ts'

type Props = {
  projectId: string | null
  table: 'places' | 'checks' | 'actions'
  level?: number | null
  name: string
  recipe: unknown
  onChange: (
    event: React.ChangeEvent<HTMLElement>,
    data?: { value: LabelElement[] | null },
  ) => Promise<void> | void
  validation?: { state: 'error'; message: string }
  orderBy: string | null
  inheritedOrder?: string | null
  onOrderChange: FieldChangeHandler
  orderValidation?: { state: 'error'; message: string }
}

export const RowPresentationEditor = ({
  projectId,
  table,
  level,
  name,
  recipe,
  onChange,
  validation,
  orderBy,
  inheritedOrder,
  onOrderChange,
  orderValidation,
}: Props) => {
  const { formatMessage } = useIntl()
  const fields = useLiveQuery<{
    name: string | null
    field_label: string | null
  }>(
    'SELECT name, field_label FROM fields WHERE project_id = $1 AND table_name = $2 AND ($3::integer IS NULL OR level = $3 OR level IS NULL) ORDER BY field_label',
    [projectId, table, level ?? null],
  )
  const builtIn =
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
    : [
        [
          'column:year',
          formatMessage({ id: 'labelRecipeYear', defaultMessage: 'Jahr' }),
        ],
        [
          'column:date',
          formatMessage({ id: 'labelRecipeDate', defaultMessage: 'Datum' }),
        ],
      ]
  const custom = uniqFieldsByName(fields?.rows ?? []).map((field) => [
    `data:${field.name}`,
    field.field_label ?? field.name!,
  ])
  const options = [...builtIn, ...custom]
  const sortOptions =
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
    : options

  return (
    <>
      <Field
        label={formatMessage({
          id: 'labelRecipeTitle',
          defaultMessage: 'Eigene Zeilenbeschriftung',
        })}
        hint={formatMessage(
          table === 'places' ?
            {
              id: 'placeLabelRecipeHint',
              defaultMessage:
                'Leer: die ID verwenden. Änderungen betreffen nur diese Ort-Stufe.',
            }
          : {
              id: 'labelRecipeHint',
              defaultMessage: 'Leer: nur das Jahr verwenden.',
            },
        )}
        validationState={validation?.state}
        validationMessage={validation?.message}
      >
        <LabelCreator
          label={Array.isArray(recipe) ? (recipe as LabelElement[]) : null}
          fields={options.map(([value]) => value!)}
          fieldNames={Object.fromEntries(options)}
          name={name}
          onChange={({ target }) =>
            onChange(
              { target: { name: target.name, type: 'change' } } as never,
              {
                value: target.value,
              },
            )
          }
        />
      </Field>
      <RowOrderEditor
        options={sortOptions}
        value={orderBy}
        inherited={inheritedOrder}
        onChange={onOrderChange}
        validation={orderValidation}
      />
    </>
  )
}
