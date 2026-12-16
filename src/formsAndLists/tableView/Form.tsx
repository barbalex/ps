import { useMemo } from 'react'
import { useLiveQuery } from '@electric-sql/pglite-react'
import { useIntl } from 'react-intl'
import { Link } from '@tanstack/react-router'
import * as fluentUiReactComponents from '@fluentui/react-components'
const { Dropdown, Field, Option, Input } = fluentUiReactComponents

import { TextField } from '../../components/shared/TextField.tsx'
import { Section } from '../../components/shared/Section.tsx'
import { SectionDescription } from '../../components/shared/SectionDescription.tsx'
import { RowPresentationEditor } from '../../components/shared/RowPresentationEditor.tsx'
import {
  tableViewTables,
  tableViewTableLabel,
  singleRowTableViewTables,
} from '../../modules/tableViewTables.ts'
import { uniqFieldsByName } from '../../modules/fieldTableLabel.ts'
import { legacyTableViewRecipe } from '../../modules/tableViewLabel.ts'
import { projectOrderColumn } from '../../modules/rowOrder.ts'
import { useProjectOrderRow } from '../../modules/useProjectRowOrder.ts'
import type TableViews from '../../models/public/TableViews.ts'
import type { TableRowFilter } from '../../store.ts'

import '../../form.css'

// this form is rendered from a parent or outlet
export const TableViewForm = ({
  onChange,
  row,
  autoFocusRef,
  validations = {},
}: {
  onChange: (e: React.ChangeEvent<HTMLElement>, data?: unknown) => void
  row: TableViews
  autoFocusRef?: React.Ref<HTMLInputElement>
  validations?: Record<string, { state: 'error'; message: string }>
}) => {
  const { formatMessage } = useIntl()
  // views on single-row tables (subprojects, projects) are forms on the
  // entity itself: row filter and row labels do not apply
  const isSingleRowTable = singleRowTableViewTables.has(
    (row.table_name ?? 'checks') as string,
  )
  // without an order of its own a view of checks or actions takes its project's
  const orderTable = row.table_name === 'actions' ? 'actions' : 'checks'
  const project = useProjectOrderRow(row.project_id ?? undefined)
  const inheritedOrder = project?.[projectOrderColumn(orderTable)]

  return (
    <>
      <Section title={formatMessage({ id: '7bQ1wE', defaultMessage: 'Namen' })}>
        <TextField
          label={formatMessage({
            id: 'Wq3zX1',
            defaultMessage: 'Name Singular (Deutsch)',
          })}
          name="name_singular_de"
          value={row.name_singular_de ?? ''}
          onChange={onChange}
          autoFocus
          ref={autoFocusRef}
          validationState={validations?.name_singular_de?.state}
          validationMessage={validations?.name_singular_de?.message}
        />
        <TextField
          label={formatMessage({
            id: 'Wq3zX2',
            defaultMessage: 'Name Plural (Deutsch)',
          })}
          name="name_plural_de"
          value={row.name_plural_de ?? ''}
          onChange={onChange}
          validationState={validations?.name_plural_de?.state}
          validationMessage={validations?.name_plural_de?.message}
        />
        <TextField
          label={formatMessage({
            id: 'Wq3zX3',
            defaultMessage: 'Name Singular (Englisch)',
          })}
          name="name_singular_en"
          value={row.name_singular_en ?? ''}
          onChange={onChange}
          validationState={validations?.name_singular_en?.state}
          validationMessage={validations?.name_singular_en?.message}
        />
        <TextField
          label={formatMessage({
            id: 'Wq3zX4',
            defaultMessage: 'Name Plural (Englisch)',
          })}
          name="name_plural_en"
          value={row.name_plural_en ?? ''}
          onChange={onChange}
          validationState={validations?.name_plural_en?.state}
          validationMessage={validations?.name_plural_en?.message}
        />
        <TextField
          label={formatMessage({
            id: 'Wq3zX5',
            defaultMessage: 'Name Singular (Französisch)',
          })}
          name="name_singular_fr"
          value={row.name_singular_fr ?? ''}
          onChange={onChange}
          validationState={validations?.name_singular_fr?.state}
          validationMessage={validations?.name_singular_fr?.message}
        />
        <TextField
          label={formatMessage({
            id: 'Wq3zX6',
            defaultMessage: 'Name Plural (Französisch)',
          })}
          name="name_plural_fr"
          value={row.name_plural_fr ?? ''}
          onChange={onChange}
          validationState={validations?.name_plural_fr?.state}
          validationMessage={validations?.name_plural_fr?.message}
        />
        <TextField
          label={formatMessage({
            id: 'Wq3zX7',
            defaultMessage: 'Name Singular (Italienisch)',
          })}
          name="name_singular_it"
          value={row.name_singular_it ?? ''}
          onChange={onChange}
          validationState={validations?.name_singular_it?.state}
          validationMessage={validations?.name_singular_it?.message}
        />
        <TextField
          label={formatMessage({
            id: 'Wq3zX8',
            defaultMessage: 'Name Plural (Italienisch)',
          })}
          name="name_plural_it"
          value={row.name_plural_it ?? ''}
          onChange={onChange}
          validationState={validations?.name_plural_it?.state}
          validationMessage={validations?.name_plural_it?.message}
        />
      </Section>
      <Section
        title={formatMessage({
          id: '8cR2wF',
          defaultMessage: 'Zeilen und Spalten',
        })}
      >
        <SectionDescription>
          {formatMessage(
            isSingleRowTable ?
              {
                id: 'kW2xR6',
                defaultMessage:
                  'Optional: eine Feldergruppe wählen (nur diese Spalten zeigen). Leer = alle Spalten.',
              }
            : {
                id: 'xG8wQ2',
                defaultMessage:
                  'Optional: einen Zeilen-Filter setzen (nur Zeilen, die ihm entsprechen) und/oder eine Feldergruppe wählen (nur diese Spalten zeigen). Beides leer = alle Zeilen und Spalten.',
              },
          )}
        </SectionDescription>
        <Field
          label={formatMessage({
            id: 'hJ9sD2',
            defaultMessage: 'Tabelle',
          })}
        >
          <Dropdown
            value={tableViewTableLabel(
              (row.table_name ?? 'checks') as string,
              formatMessage,
            )}
            selectedOptions={[(row.table_name ?? 'checks') as string]}
            disabled
          >
            {tableViewTables.map(({ tableName, label }) => (
              <Option
                key={tableName}
                value={tableName}
                text={formatMessage(label)}
              >
                {formatMessage(label)}
              </Option>
            ))}
          </Dropdown>
        </Field>
        {!isSingleRowTable && (
          <FilterEditor
            row={row}
            onChange={onChange}
          />
        )}
        <FieldGroupEditor
          row={row}
          onChange={onChange}
        />
        {!isSingleRowTable && (
          <>
            {(row.table_name == null ||
              row.table_name === 'checks' ||
              row.table_name === 'actions') && (
              <RowPresentationEditor
                projectId={row.project_id}
                table={orderTable}
                name="label_recipe"
                recipe={row.label_recipe ?? legacyTableViewRecipe(row.label_by)}
                onChange={(event, data) =>
                  onChange(event, { value: data?.value ?? [] })
                }
                validation={validations.label_recipe}
                orderBy={row.order_by}
                inheritedOrder={inheritedOrder}
                onOrderChange={onChange}
                orderValidation={validations.order_by}
              />
            )}
          </>
        )}
        <TextField
          label={formatMessage({ id: 'Pq7nWk', defaultMessage: 'Sortierwert' })}
          name="sort"
          type="number"
          value={row.sort ?? ''}
          onChange={onChange}
          validationState={validations?.sort?.state}
          validationMessage={
            validations?.sort?.message ??
            formatMessage({
              id: '9dS3wG',
              defaultMessage:
                'Reihenfolge der Ansichten in der Navigation. Tieferer Wert erscheint weiter oben.',
            })
          }
        />
      </Section>
    </>
  )
}
/**
 * Chooses the optional field group of the view: the view then shows only
 * the group's columns (Feldergruppen are managed in the project
 * configuration). None = all columns.
 */
const FieldGroupEditor = ({
  row,
  onChange,
}: {
  row: TableViews
  onChange: (e: React.ChangeEvent<HTMLElement>, data?: unknown) => void
}) => {
  const { formatMessage } = useIntl()
  const projectId = row.project_id as string | null
  const tableName = (row.table_name ?? 'checks') as string

  const resFieldGroups = useLiveQuery(
    `SELECT field_group_id, label FROM field_groups WHERE project_id = $1 AND table_name = $2 ORDER BY label`,
    [projectId, tableName],
  )
  const fieldGroups = (resFieldGroups?.rows ?? []) as {
    field_group_id: string
    label: string | null
  }[]

  const selectedGroupId = row.field_group_id ?? ''
  const selectedGroup = fieldGroups.find(
    (g) => g.field_group_id === selectedGroupId,
  )

  const setFieldGroupId = (fieldGroupId: string) => {
    onChange({ target: { name: 'field_group_id', type: 'change' } } as never, {
      value: fieldGroupId || null,
    })
  }

  const showSingleRowHint =
    singleRowTableViewTables.has(tableName) && !selectedGroupId
  const fieldGroupsUrl = `/data/projects/${projectId}/field-groups/${tableName}`

  // the hints go into the field's hint slot: a SectionDescription is made to
  // sit right under a section title — below the dropdown its negative margin
  // slides it under the dropdown
  return (
    <Field
      label={formatMessage({
        id: 'wF4gR8',
        defaultMessage: 'Feldergruppe (Spalten)',
      })}
      hint={
        fieldGroups.length === 0 ?
          <>
            {formatMessage({
              id: 'qD6fG4',
              defaultMessage:
                'Für diese Tabelle gibt es noch keine Feldergruppe. Feldergruppen werden pro Tabelle erstellt und bündeln deren Felder.',
            })}{' '}
            <Link to={fieldGroupsUrl as string}>
              {formatMessage({
                id: 'rE7gH5',
                defaultMessage: 'Feldergruppe für diese Tabelle erstellen →',
              })}
            </Link>
          </>
        : showSingleRowHint ?
          formatMessage({
            id: 'tG9iJ7',
            defaultMessage:
              'Ohne Feldergruppe entspricht diese Ansicht dem Formular des Teil-Projekts. Üblicherweise wählt man eine Feldergruppe.',
          })
        : undefined
      }
    >
      <Dropdown
        value={
          selectedGroup ?
            (selectedGroup.label ?? selectedGroup.field_group_id)
          : formatMessage({ id: 'yH6fT3', defaultMessage: 'alle Felder' })
        }
        onOptionSelect={(_e, data) => {
          setFieldGroupId((data.optionValue ?? '') as string)
        }}
        selectedOptions={selectedGroupId ? [selectedGroupId] : []}
      >
        <Option
          value=""
          text={formatMessage({ id: 'yH6fT3', defaultMessage: 'alle Felder' })}
        >
          {formatMessage({ id: 'yH6fT3', defaultMessage: 'alle Felder' })}
        </Option>
        {fieldGroups.map((g) => (
          <Option
            key={g.field_group_id}
            value={g.field_group_id}
            text={g.label ?? g.field_group_id}
          >
            {g.label ?? g.field_group_id}
          </Option>
        ))}
      </Dropdown>
      {fieldGroups.length > 0 && !showSingleRowHint && (
        <Link
          to={fieldGroupsUrl as string}
          style={{ fontSize: 'small' }}
        >
          {formatMessage({
            id: 'sF8hI6',
            defaultMessage: 'Feldergruppen dieser Tabelle verwalten →',
          })}
        </Link>
      )}
    </Field>
  )
}

/**
 * Edits the first condition of the view's filter: one data field (from the
 * fields table for the view's table) and its value, stored as
 * [{ "data.<name>": { "$eq": "<value>" } }] — the same format as user table
 * row filters. On checks and actions the validation state is offered too,
 * stored as the column itself: [{ "validation_state": { "$eq": "…" } }].
 */
const validationStateKey = 'validation_state'
const validationStates = ['to_validate', 'validated', 'returned'] as const

const FilterEditor = ({
  row,
  onChange,
}: {
  row: TableViews
  onChange: (e: React.ChangeEvent<HTMLElement>, data?: unknown) => void
}) => {
  const { formatMessage } = useIntl()
  const projectId = row.project_id as string | null
  const tableName = (row.table_name ?? 'checks') as string
  const offersValidationState =
    tableName === 'checks' || tableName === 'actions'

  const resFields = useLiveQuery(
    `SELECT name, field_label, list_id FROM fields WHERE project_id = $1 AND table_name = $2 ORDER BY field_label`,
    [projectId, tableName],
  )
  // a view is not bound to one place level — fields of several levels share
  // the name, and the filter addresses fields by name: show each name once
  const fields = uniqFieldsByName(
    (resFields?.rows ?? []) as {
      name: string
      field_label: string | null
      list_id: string | null
    }[],
  )
  const validationStateLabel = formatMessage({
    id: 'validationState',
    defaultMessage: 'Validierungsstand',
  })
  const stateLabels: Record<(typeof validationStates)[number], string> = {
    to_validate: formatMessage({
      id: 'validationToValidate',
      defaultMessage: 'Zu validieren',
    }),
    validated: formatMessage({
      id: 'validationValidated',
      defaultMessage: 'Validiert',
    }),
    returned: formatMessage({
      id: 'validationReturned',
      defaultMessage: 'Zurückgegeben',
    }),
  }
  // option value = the key the filter stores
  const fieldOptions = [
    ...(offersValidationState ?
      [{ key: validationStateKey, label: validationStateLabel }]
    : []),
    ...fields.map((f) => ({
      key: `data.${f.name}`,
      label: f.field_label ?? f.name,
    })),
  ]

  // current filter -> key, operator and value
  const { fieldKey, operator, value } = useMemo(() => {
    const filter = (row.filter ?? []) as TableRowFilter[]
    const firstOrCondition = filter[0] ?? {}
    const entry = Object.entries(firstOrCondition)[0]
    if (!entry) return { fieldKey: '', operator: '$eq', value: '' }
    const [key, wrappedValue] = entry
    const isOperatorObject =
      wrappedValue !== null &&
      typeof wrappedValue === 'object' &&
      !Array.isArray(wrappedValue)
    const rawOperator =
      isOperatorObject && '$ne' in wrappedValue ? '$ne' : '$eq'
    const rawValue =
      isOperatorObject ?
        (wrappedValue as Record<string, unknown>)[rawOperator]
      : wrappedValue
    return {
      fieldKey: key,
      operator: rawOperator,
      value: rawValue == null ? '' : String(rawValue),
    }
  }, [row.filter])

  const isValidationState = fieldKey === validationStateKey
  const selectedField = fields.find((f) => `data.${f.name}` === fieldKey)
  const fieldLabel =
    fieldOptions.find((option) => option.key === fieldKey)?.label ??
    (fieldKey.startsWith('data.') ? fieldKey.substring(5) : fieldKey)

  const resListValues = useLiveQuery(
    selectedField?.list_id ?
      `SELECT value_text FROM list_values WHERE list_id = $1 ORDER BY sort NULLS LAST, label, list_value_id`
    : `SELECT 1 WHERE false`,
    selectedField?.list_id ? [selectedField.list_id] : [],
  )
  const listValues = (resListValues?.rows ?? []) as {
    value_text: string | null
  }[]

  const setFilter = (
    newFieldKey: string,
    newValue: string,
    newOperator: string = operator,
  ) => {
    const newFilter: TableRowFilter[] =
      newFieldKey ? [{ [newFieldKey]: { [newOperator]: newValue } }] : []
    onChange({ target: { name: 'filter', type: 'change' } } as never, {
      value: newFilter,
    })
  }

  return (
    <>
      <Field
        label={formatMessage({
          id: '4eT5wH',
          defaultMessage: 'Feld',
        })}
      >
        <Dropdown
          value={fieldKey ? fieldLabel : ''}
          onOptionSelect={(_e, data) => {
            const newFieldKey = (data.optionValue ?? '') as string
            // keep the value when the field stays the same
            setFilter(newFieldKey, newFieldKey === fieldKey ? value : '')
          }}
          selectedOptions={fieldKey ? [fieldKey] : []}
        >
          {fieldOptions.map((option) => (
            <Option
              key={option.key}
              value={option.key}
              text={option.label}
            >
              {option.label}
            </Option>
          ))}
        </Dropdown>
      </Field>
      <Field
        label={formatMessage({
          id: '7hW8wJ',
          defaultMessage: 'Operator',
        })}
      >
        <Dropdown
          value={
            operator === '$ne' ?
              formatMessage({ id: '8iX9wK', defaultMessage: 'ist nicht' })
            : formatMessage({ id: '9jY0wL', defaultMessage: 'ist' })
          }
          onOptionSelect={(_e, data) => {
            setFilter(fieldKey, value, (data.optionValue ?? '$eq') as string)
          }}
          selectedOptions={[operator]}
          disabled={!fieldKey}
        >
          <Option
            value="$eq"
            text="ist"
          >
            {formatMessage({ id: '9jY0wL', defaultMessage: 'ist' })}
          </Option>
          <Option
            value="$ne"
            text="ist nicht"
          >
            {formatMessage({ id: '8iX9wK', defaultMessage: 'ist nicht' })}
          </Option>
        </Dropdown>
      </Field>
      {isValidationState ?
        <Field
          label={formatMessage({
            id: '5fU6wI',
            defaultMessage: 'Wert',
          })}
        >
          <Dropdown
            value={
              stateLabels[value as (typeof validationStates)[number]] ?? value
            }
            onOptionSelect={(_e, data) => {
              setFilter(fieldKey, (data.optionValue ?? '') as string)
            }}
            selectedOptions={value ? [value] : []}
          >
            {validationStates.map((state) => (
              <Option
                key={state}
                value={state}
                text={stateLabels[state]}
              >
                {stateLabels[state]}
              </Option>
            ))}
          </Dropdown>
        </Field>
      : selectedField?.list_id ?
        <Field
          label={formatMessage({
            id: '5fU6wI',
            defaultMessage: 'Wert',
          })}
        >
          <Dropdown
            value={value}
            onOptionSelect={(_e, data) => {
              setFilter(fieldKey, (data.optionValue ?? '') as string)
            }}
            selectedOptions={value ? [value] : []}
          >
            {listValues.map((lv, i) => (
              <Option
                key={i}
                value={lv.value_text ?? ''}
                text={lv.value_text ?? ''}
              >
                {lv.value_text}
              </Option>
            ))}
          </Dropdown>
        </Field>
      : <Field
          label={formatMessage({
            id: '5fU6wI',
            defaultMessage: 'Wert',
          })}
        >
          <Input
            value={value}
            onChange={(e) => setFilter(fieldKey, e.target.value)}
            disabled={!fieldKey}
          />
        </Field>
      }
    </>
  )
}
