import { useIntl } from 'react-intl'
import { useParams } from '@tanstack/react-router'
import { SubprojectValidationPanel } from '../../components/shared/SubprojectValidationPanel.tsx'
import type Goals from '../../models/public/Goals.ts'

import { TextField } from '../../components/shared/TextField.tsx'
import { Jsonb } from '../../components/shared/Jsonb/index.tsx'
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
  row: Goals | Record<string, never>
  orIndex?: number
  from: string
  autoFocusRef?: React.RefObject<HTMLInputElement | null>
}

// this form is rendered from a parent or outlet
export const GoalForm = ({
  onChange,
  validations,
  row,
  orIndex,
  from,
  autoFocusRef,
}: Props) => {
  const { formatMessage } = useIntl()
  const { goalReportId } = useParams({ strict: false })
  // need to extract the jsonb data from the row
  // as inside filters it's name is a path
  // instead of it being inside of the data field
  const jsonbData = jsonbDataFromRow(row)

  return (
    <SubprojectValidationPanel
      table="goals"
      row={row}
      readOnly={from.includes('/histories/') || !!goalReportId}
      onFilterChange={orIndex !== undefined ? onChange : undefined}
    >
      <TextField
        label={formatMessage({ id: 'bB4FgH', defaultMessage: 'Jahr' })}
        name="year"
        value={row.year ?? ''}
        type="number"
        onChange={onChange}
        validationState={validations?.year?.state}
        validationMessage={validations?.year?.message}
      />
      <TextField
        label={formatMessage({ id: 'XkV5yZ', defaultMessage: 'Name' })}
        name="name"
        value={row.name ?? ''}
        onChange={onChange}
        autoFocus
        ref={autoFocusRef}
        validationState={validations?.name?.state}
        validationMessage={validations?.name?.message}
      />
      <Jsonb
        table="goals"
        idField="goal_id"
        id={row.goal_id}
        data={jsonbData}
        orIndex={orIndex}
        from={from}
      />
    </SubprojectValidationPanel>
  )
}
