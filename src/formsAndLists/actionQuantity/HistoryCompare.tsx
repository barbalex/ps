import { useRef, useState } from 'react'
import { useParams, useNavigate } from '@tanstack/react-router'
import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useSetAtom } from 'jotai'
import { useIntl } from 'react-intl'

import { HistoryCompare } from '../../components/shared/HistoryCompare/index.tsx'
import { createHistoryFieldLabelFormatter } from '../../components/shared/HistoryCompare/utils.ts'
import { stringifyHistoryValue } from '../../components/shared/HistoryCompare/utils.ts'
import { Loading } from '../../components/shared/Loading.tsx'
import { NotFound } from '../../components/NotFound.tsx'
import { TextField } from '../../components/shared/TextField.tsx'
import { RadioGroupField } from '../../components/shared/RadioGroupField.tsx'
import { DropdownFieldSimpleOptions } from '../../components/shared/DropdownFieldSimpleOptions.tsx'
import { getValueFromChange } from '../../modules/getValueFromChange.ts'
import { addOperationAtom } from '../../store.ts'
import {
  excludedDisplayFields,
  excludedRestoreFields,
  preferredOrder,
} from './historyCompareConfig.ts'

import type ActionQuantitiesHistory from '../../models/public/ActionQuantitiesHistory.ts'
import type Units from '../../models/public/Units.ts'
import type ListValues from '../../models/public/ListValues.ts'
import type { FieldChangeData } from '../../components/shared/fieldChange.ts'

type Validations = Record<
  string,
  | { state: 'error' | 'warning' | 'success' | 'none'; message: string }
  | undefined
>

export const ActionQuantityHistoryCompare = (_: {
  from:
    | '/data/projects/$projectId_/subprojects/$subprojectId_/places/$placeId_/actions/$actionId_/quantities/$actionQuantityId_/histories/$actionQuantityHistoryId'
    | '/data/projects/$projectId_/subprojects/$subprojectId_/places/$placeId_/table-views/$tableViewId_/actions/$actionId_/quantities/$actionQuantityId_/histories/$actionQuantityHistoryId'
    | '/data/projects/$projectId_/subprojects/$subprojectId_/places/$placeId_/places/$placeId2_/actions/$actionId_/quantities/$actionQuantityId_/histories/$actionQuantityHistoryId'
    | '/data/projects/$projectId_/subprojects/$subprojectId_/places/$placeId_/places/$placeId2_/table-views/$tableViewId_/actions/$actionId_/quantities/$actionQuantityId_/histories/$actionQuantityHistoryId'
}) => {
  const { formatMessage } = useIntl()
  const quantityLabel = formatMessage({ id: 'gRVMng', defaultMessage: 'Menge' })
  const unitFieldLabel = { id: 'bDkNqO', defaultMessage: 'Einheit' } as const
  const navigate = useNavigate()
  const {
    projectId,
    subprojectId,
    placeId,
    placeId2,
    tableViewId,
    actionId,
    actionQuantityId,
    actionQuantityHistoryId,
  } = useParams({ strict: false })
  const actionQuantityPath = placeId2
    ? `/data/projects/${projectId}/subprojects/${subprojectId}/places/${placeId}/places/${placeId2}${tableViewId ? `/table-views/${tableViewId}` : ''}/actions/${actionId}/quantities/${actionQuantityId}`
    : `/data/projects/${projectId}/subprojects/${subprojectId}/places/${placeId}${tableViewId ? `/table-views/${tableViewId}` : ''}/actions/${actionId}/quantities/${actionQuantityId}`
  const historyPath = `${actionQuantityPath}/histories`

  const addOperation = useSetAtom(addOperationAtom)
  const db = usePGlite()
  const autoFocusRef = useRef<HTMLInputElement>(null)

  const [validations, setValidations] = useState<Validations>({})

  const rowRes = useLiveQuery(
    `SELECT * FROM action_quantities WHERE action_quantity_id = $1`,
    [actionQuantityId],
  )
  const row = rowRes?.rows?.[0] as Record<string, unknown> | undefined

  const unitsRes = useLiveQuery(
    `SELECT unit_id, name, type, list_id FROM units WHERE project_id = $1 ORDER BY sort, name`,
    [projectId],
  )
  const units = (unitsRes?.rows ?? []) as Pick<
    Units,
    'unit_id' | 'name' | 'type' | 'list_id'
  >[]
  const unitIds = units.map((u) => u.unit_id)
  const unitLabelMap = Object.fromEntries(
    units.map((u) => [u.unit_id, u.name ?? u.unit_id]),
  )
  const selectedUnit = units.find((u) => u.unit_id === row?.unit_id)

  const listValuesRes = useLiveQuery(
    `SELECT * FROM list_values WHERE list_id = $1 AND (obsolete IS NULL OR obsolete = false) ORDER BY sort NULLS LAST, value_integer, value_numeric, value_text, label, list_value_id`,
    [selectedUnit?.list_id ?? '00000000-0000-0000-0000-000000000000'],
  )
  const listValues = (listValuesRes?.rows ?? []) as unknown as ListValues[]
  const hasListValues = listValues.length > 0

  const unitValueField =
    selectedUnit?.type === 'integer'
      ? 'quantity_integer'
      : selectedUnit?.type === 'numeric'
        ? 'quantity_numeric'
        : selectedUnit?.type === 'text'
          ? 'quantity_text'
          : null

  const currentListValueStr = unitValueField
    ? (row?.[unitValueField]?.toString() ?? '')
    : ''

  const listValueOptions = listValues.map((lv) => ({
    value:
      (lv.value_integer ?? lv.value_numeric ?? lv.value_text)?.toString() ?? '',
    label: lv.label ?? '',
  }))
  const listValueIds = listValueOptions.map((o) => o.value)
  const listValueLabelMap = Object.fromEntries(
    listValueOptions.map((o) => [o.value, o.label]),
  )

  const onChange = async (
    e: React.ChangeEvent<HTMLElement>,
    data?: FieldChangeData,
  ) => {
    const { name, value } = getValueFromChange(e, data)
    if (!row || (row as Record<string, unknown>)[name] === value) return

    try {
      await db.query(
        `UPDATE action_quantities SET ${name} = $1 WHERE action_quantity_id = $2`,
        [value, actionQuantityId],
      )
    } catch (error) {
      setValidations((prev) => ({
        ...prev,
        [name]: { state: 'error', message: (error as Error).message },
      }))
      return
    }

    setValidations((prev) => {
      const { [name]: _unused, ...rest } = prev
      return rest
    })

    addOperation({
      table: 'action_quantities',
      rowIdName: 'action_quantity_id',
      rowId: actionQuantityId,
      operation: 'update',
      draft: { [name]: value },
      prev: { ...row },
    })
  }

  const onListValueChange = async (valueStr: string | null) => {
    if (!unitValueField || !row) return

    const typedValue =
      valueStr === null || valueStr === ''
        ? null
        : selectedUnit?.type === 'integer'
          ? parseInt(valueStr, 10)
          : selectedUnit?.type === 'numeric'
            ? parseFloat(valueStr)
            : valueStr

    if (row[unitValueField] === typedValue) return

    try {
      await db.query(
        `UPDATE action_quantities SET ${unitValueField} = $1 WHERE action_quantity_id = $2`,
        [typedValue, actionQuantityId],
      )
    } catch (error) {
      setValidations((prev) => ({
        ...prev,
        [unitValueField]: { state: 'error', message: (error as Error).message },
      }))
      return
    }

    setValidations((prev) => {
      const { [unitValueField]: _unused, ...rest } = prev
      return rest
    })

    addOperation({
      table: 'action_quantities',
      rowIdName: 'action_quantity_id',
      rowId: actionQuantityId,
      operation: 'update',
      draft: { [unitValueField]: typedValue },
      prev: { ...row },
    })
  }

  if (!rowRes) return <Loading />

  if (!row) {
    return (
      <NotFound
        table={formatMessage({
          id: 'bCZDEF',
          defaultMessage: 'Massnahmen-Menge',
        })}
        id={actionQuantityId}
      />
    )
  }

  const leftContent = (
    <div className="form-container">
      <>
        <RadioGroupField
          label={formatMessage(unitFieldLabel)}
          name="unit_id"
          list={unitIds}
          labelMap={unitLabelMap}
          isLoading={unitsRes === undefined}
          value={(row.unit_id as string | null) ?? ''}
          onChange={onChange}
          autoFocus
          ref={autoFocusRef}
          validationState={
            selectedUnit && !selectedUnit.type
              ? 'warning'
              : (validations?.unit_id?.state ?? 'none')
          }
          validationMessage={
            selectedUnit && !selectedUnit.type
              ? formatMessage({
                  id: 'uN4VwX',
                  defaultMessage:
                    'Mengen-Feld wird nicht angezeigt, weil die gewählte Einheit keinen Typ hat.',
                })
              : validations?.unit_id?.message
          }
        />
        {selectedUnit?.list_id && hasListValues ? (
          listValues.length <= 5 ? (
            <RadioGroupField
              label={quantityLabel}
              name={unitValueField ?? undefined}
              list={listValueIds}
              labelMap={listValueLabelMap}
              value={currentListValueStr}
              onChange={(_e: unknown, data?: FieldChangeData) =>
                onListValueChange(data?.value ?? null)
              }
              validationState={validations?.[unitValueField!]?.state}
              validationMessage={validations?.[unitValueField!]?.message}
            />
          ) : (
            <DropdownFieldSimpleOptions
              name={unitValueField!}
              label={quantityLabel}
              options={listValueIds}
              value={currentListValueStr}
              onChange={(e) => onListValueChange(e.target.value ?? null)}
              validationState={validations?.[unitValueField!]?.state}
              validationMessage={validations?.[unitValueField!]?.message}
            />
          )
        ) : (
          <>
            {(selectedUnit?.type === 'integer' ||
              row.quantity_integer !== null) && (
              <TextField
                label={
                  selectedUnit?.type !== 'integer'
                    ? `${quantityLabel} (integer)`
                    : quantityLabel
                }
                name="quantity_integer"
                type="number"
                value={(row.quantity_integer as number | null) ?? ''}
                onChange={onChange}
                validationState={validations?.quantity_integer?.state}
                validationMessage={validations?.quantity_integer?.message}
              />
            )}
            {(selectedUnit?.type === 'numeric' ||
              row.quantity_numeric !== null) && (
              <TextField
                label={
                  selectedUnit?.type !== 'numeric'
                    ? `${quantityLabel} (numeric)`
                    : quantityLabel
                }
                name="quantity_numeric"
                type="number"
                value={(row.quantity_numeric as number | null) ?? ''}
                onChange={onChange}
                validationState={validations?.quantity_numeric?.state}
                validationMessage={validations?.quantity_numeric?.message}
              />
            )}
            {(selectedUnit?.type === 'text' || row.quantity_text !== null) && (
              <TextField
                label={
                  selectedUnit?.type !== 'text'
                    ? `${quantityLabel} (text)`
                    : quantityLabel
                }
                name="quantity_text"
                value={(row.quantity_text as string | null) ?? ''}
                onChange={onChange}
                validationState={validations?.quantity_text?.state}
                validationMessage={validations?.quantity_text?.message}
              />
            )}
          </>
        )}
      </>
    </div>
  )

  const visibleCurrentFields = new Set([
    'unit_id',
    'quantity_integer',
    'quantity_numeric',
    'quantity_text',
  ])

  const formatFieldLabel = createHistoryFieldLabelFormatter({
    formatMessage,
    fieldLabelMap: {
      unit_id: unitFieldLabel,
      quantity_integer: { id: 'gRVMng', defaultMessage: 'Menge (integer)' },
      quantity_numeric: {
        id: 'bQuantityNumeric',
        defaultMessage: 'Menge (numeric)',
      },
      quantity_text: { id: 'bQuantityText', defaultMessage: 'Menge (text)' },
    },
  })

  const formatFieldValue = (
    field: string,
    history: ActionQuantitiesHistory,
  ) => {
    if (field === 'unit_id') {
      const unitId = history.unit_id
      if (!unitId) return ''
      return unitLabelMap[unitId] ?? unitId
    }
    return stringifyHistoryValue(
      (history as unknown as Record<string, unknown>)[field],
    )
  }

  return (
    <HistoryCompare<ActionQuantitiesHistory>
      onBack={() => navigate({ to: actionQuantityPath })}
      leftContent={leftContent}
      visibleCurrentFields={visibleCurrentFields}
      excludedDisplayFields={excludedDisplayFields}
      preferredOrder={preferredOrder}
      formatFieldLabel={formatFieldLabel}
      formatFieldValue={formatFieldValue}
      row={row as unknown as ActionQuantitiesHistory}
      historyConfig={{
        historyTable: 'action_quantities_history',
        rowIdField: 'action_quantity_id',
        rowId: actionQuantityId,
        historyPath,
        routeHistoryId: actionQuantityHistoryId,
        currentRow: row,
      }}
      restoreConfig={{
        db,
        table: 'action_quantities',
        rowIdName: 'action_quantity_id',
        rowId: actionQuantityId,
        excludedRestoreFields,
        addOperation,
      }}
    />
  )
}
