import { useIntl } from 'react-intl'
import { useLocation, useParams } from '@tanstack/react-router'
import type ActionReports from '../../models/public/ActionReports.ts'
import { TextField } from '../../components/shared/TextField.tsx'
import { Jsonb } from '../../components/shared/Jsonb/index.tsx'
import { ValidationPanel } from '../../components/shared/ValidationPanel.tsx'
import {
  useMayValidatePlace,
  useValidationEnabled,
} from '../../modules/useMayValidatePlace.ts'
import { jsonbDataFromRow } from '../../modules/jsonbDataFromRow.ts'

import '../../form.css'
import type { FieldChangeHandler } from '../../components/shared/fieldChange.ts'

type Validations = Record<
  string,
  | { state: 'error' | 'warning' | 'success' | 'none'; message: string }
  | undefined
>

type Props = {
  onChange: FieldChangeHandler
  validations?: Validations
  row: ActionReports | Record<string, never>
  orIndex?: number
  from: string
  autoFocusRef?: React.RefObject<HTMLInputElement | null>
}

// this form is rendered from a parent or outlet
export const ActionReportForm = ({
  onChange,
  validations,
  row,
  orIndex,
  from,
  autoFocusRef,
}: Props) => {
  const { formatMessage } = useIntl()
  const jsonbData = jsonbDataFromRow(row)

  const { projectId, placeId, placeId2 } = useParams({ strict: false })
  const { pathname } = useLocation()
  const isFilter = pathname.endsWith('filter')
  const rowId = row.place_action_report_id
  const currentPlaceId = placeId2 ?? placeId ?? row.place_id
  const validationEnabled = useValidationEnabled(
    'action_reports',
    isFilter || typeof rowId !== 'string' ? null : rowId,
    projectId,
    placeId2 ? 2 : 1,
  )
  const mayValidate = useMayValidatePlace(
    typeof currentPlaceId === 'string' ? currentPlaceId : null,
  )

  return (
    <>
      <ValidationPanel
        key={rowId}
        row={row}
        table="action_reports"
        enabled={validationEnabled}
        readOnly={pathname.includes('/histories')}
        mayValidate={mayValidate}
        onFilterChange={isFilter ? onChange : undefined}
      />
      <TextField
        label={formatMessage({ id: 'bB4FgH', defaultMessage: 'Jahr' })}
        name="year"
        type="number"
        value={row.year ?? ''}
        onChange={onChange}
        validationState={validations?.year?.state}
        validationMessage={validations?.year?.message}
      />
      <Jsonb
        table="action_reports"
        idField="place_action_report_id"
        id={row.place_action_report_id}
        data={jsonbData}
        orIndex={orIndex}
        from={from}
        autoFocus
        ref={autoFocusRef as unknown as React.Ref<HTMLDivElement>}
      />
    </>
  )
}
