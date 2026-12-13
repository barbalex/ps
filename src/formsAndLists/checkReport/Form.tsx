import { useIntl } from 'react-intl'
import { useLocation, useParams } from '@tanstack/react-router'
import { TextField } from '../../components/shared/TextField.tsx'
import { Jsonb } from '../../components/shared/Jsonb/index.tsx'
import { ValidationPanel } from '../../components/shared/ValidationPanel.tsx'
import {
  useMayValidatePlace,
  useValidationEnabled,
} from '../../modules/useMayValidatePlace.ts'
import { jsonbDataFromRow } from '../../modules/jsonbDataFromRow.ts'
import type CheckReports from '../../models/public/CheckReports.ts'

import '../../form.css'
import type { FieldChangeHandler } from '../../components/shared/fieldChange.ts'

// this form is rendered from a parent or outlet
export const CheckReportForm = ({
  onChange,
  validations,
  row,
  orIndex,
  from,
  autoFocusRef,
}: {
  onChange: FieldChangeHandler
  validations?: Record<
    string,
    | { state?: 'error' | 'warning' | 'success' | 'none'; message?: string }
    | undefined
  >
  row: CheckReports
  orIndex?: number
  from?: string
  autoFocusRef?: React.RefObject<HTMLInputElement | null>
}) => {
  const { formatMessage } = useIntl()
  // need to extract the jsonb data from the row
  // as inside filters it's name is a path
  // instead of it being inside of the data field
  const jsonbData = jsonbDataFromRow(row as unknown as Record<string, unknown>)

  const { projectId, placeId, placeId2 } = useParams({ strict: false })
  const { pathname } = useLocation()
  const isFilter = pathname.endsWith('filter')
  const rowId = row.place_check_report_id
  const currentPlaceId = placeId2 ?? placeId ?? row.place_id
  const validationEnabled = useValidationEnabled(
    'check_reports',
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
        table="check_reports"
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
        table="check_reports"
        idField="place_check_report_id"
        id={row.place_check_report_id}
        data={jsonbData}
        orIndex={orIndex}
        from={from ?? ''}
        autoFocus
        ref={autoFocusRef as unknown as React.Ref<HTMLDivElement>}
      />
    </>
  )
}
