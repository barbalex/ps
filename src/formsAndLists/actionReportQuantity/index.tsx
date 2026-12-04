import { useRef, useState } from 'react'
import { useParams } from '@tanstack/react-router'
import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useSetAtom } from 'jotai'
import { useIntl } from 'react-intl'

import { TextField } from '../../components/shared/TextField.tsx'
import { RadioGroupField } from '../../components/shared/RadioGroupField.tsx'
import { DropdownFieldSimpleOptions } from '../../components/shared/DropdownFieldSimpleOptions.tsx'
import { getValueFromChange } from '../../modules/getValueFromChange.ts'
import { Header } from './Header.tsx'
import { Loading } from '../../components/shared/Loading.tsx'
import { NotFound } from '../../components/NotFound.tsx'
import { addOperationAtom } from '../../store.ts'
import type ActionReportQuantities from '../../models/public/ActionReportQuantities.ts'
import type Units from '../../models/public/Units.ts'
import type ListValues from '../../models/public/ListValues.ts'

import '../../form.css'
import type { FieldChangeData } from '../../components/shared/fieldChange.ts'

export const ActionReportQuantity = ({ from }: { from: string }) => {
  const { actionReportQuantityId, projectId } = useParams({ strict: false })
  const addOperation = useSetAtom(addOperationAtom)
  const { formatMessage } = useIntl()
  const quantityLabel = formatMessage({ id: 'gRVMng', defaultMessage: 'Menge' })
  const [validations, setValidations] = useState<
    Record<string, { state: 'error'; message: string }>
  >({})

  const autoFocusRef = useRef<HTMLInputElement>(null)

  const db = usePGlite()
  const res = useLiveQuery(
    `SELECT * FROM action_report_quantities WHERE place_action_report_quantity_id = $1`,
    [actionReportQuantityId],
  )
  const row = res?.rows?.[0] as ActionReportQuantities | undefined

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
    if ((row as unknown as Record<string, unknown>)[name] === value) return

    try {
      await db.query(
        `UPDATE action_report_quantities SET ${name} = $1 WHERE place_action_report_quantity_id = $2`,
        [value, actionReportQuantityId],
      )
    } catch (error) {
      setValidations((prev) => ({
        ...prev,
        [name]: {
          state: 'error',
          message: error instanceof Error ? error.message : String(error),
        },
      }))
      return
    }
    setValidations((prev) => {
      const { [name]: _, ...rest } = prev
      return rest
    })
    addOperation({
      table: 'action_report_quantities',
      rowIdName: 'place_action_report_quantity_id',
      rowId: actionReportQuantityId,
      operation: 'update',
      draft: { [name]: value },
      prev: { ...row },
    })
  }

  const onListValueChange = async (valueStr: string | null) => {
    if (!unitValueField) return
    const typedValue =
      valueStr === null || valueStr === ''
        ? null
        : selectedUnit?.type === 'integer'
          ? parseInt(valueStr, 10)
          : selectedUnit?.type === 'numeric'
            ? parseFloat(valueStr)
            : valueStr
    if (row![unitValueField] === typedValue) return
    try {
      await db.query(
        `UPDATE action_report_quantities SET ${unitValueField} = $1 WHERE place_action_report_quantity_id = $2`,
        [typedValue, actionReportQuantityId],
      )
    } catch (error) {
      setValidations((prev) => ({
        ...prev,
        [unitValueField]: {
          state: 'error',
          message: error instanceof Error ? error.message : String(error),
        },
      }))
      return
    }
    setValidations((prev) => {
      const { [unitValueField]: _, ...rest } = prev
      return rest
    })
    addOperation({
      table: 'action_report_quantities',
      rowIdName: 'place_action_report_quantity_id',
      rowId: actionReportQuantityId,
      operation: 'update',
      draft: { [unitValueField]: typedValue },
      prev: { ...row },
    })
  }

  return (
    <div className="form-outer-container">
      <Header autoFocusRef={autoFocusRef} from={from} />
      <div className="form-container">
        {!res ? (
          <Loading />
        ) : row ? (
          <>
            <RadioGroupField
              label={formatMessage({ id: 'bDkNqO', defaultMessage: 'Einheit' })}
              name="unit_id"
              list={unitIds}
              labelMap={unitLabelMap}
              isLoading={unitsRes === undefined}
              value={row.unit_id ?? ''}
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
                  onChange={(_e, data) =>
                    onListValueChange(data?.value ?? null)
                  }
                  validationState={validations?.[unitValueField ?? '']?.state}
                  validationMessage={
                    validations?.[unitValueField ?? '']?.message
                  }
                />
              ) : (
                <DropdownFieldSimpleOptions
                  name={unitValueField!}
                  label={quantityLabel}
                  options={listValueIds}
                  value={currentListValueStr}
                  onChange={(e) => onListValueChange(e.target.value ?? null)}
                  validationState={validations?.[unitValueField ?? '']?.state}
                  validationMessage={
                    validations?.[unitValueField ?? '']?.message
                  }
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
                    value={row.quantity_integer ?? ''}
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
                    value={row.quantity_numeric ?? ''}
                    onChange={onChange}
                    validationState={validations?.quantity_numeric?.state}
                    validationMessage={validations?.quantity_numeric?.message}
                  />
                )}
                {(selectedUnit?.type === 'text' ||
                  row.quantity_text !== null) && (
                  <TextField
                    label={
                      selectedUnit?.type !== 'text'
                        ? `${quantityLabel} (text)`
                        : quantityLabel
                    }
                    name="quantity_text"
                    value={row.quantity_text ?? ''}
                    onChange={onChange}
                    validationState={validations?.quantity_text?.state}
                    validationMessage={validations?.quantity_text?.message}
                  />
                )}
              </>
            )}
          </>
        ) : (
          <NotFound
            table="Place Action Report Quantity"
            id={actionReportQuantityId}
          />
        )}
      </div>
    </div>
  )
}
