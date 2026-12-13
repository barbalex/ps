import type { ComponentProps } from 'react'
import { useParams } from '@tanstack/react-router'

import {
  validationKeys,
  type SubprojectValidationTable,
} from '../../modules/validationAccess.ts'
import {
  useMayValidateGoal,
  useMayValidateSubproject,
  useValidationEnabled,
} from '../../modules/useMayValidatePlace.ts'
import { ValidationPanel } from './ValidationPanel.tsx'

export const SubprojectValidationPanel = ({
  table,
  row,
  ...props
}: Omit<
  ComponentProps<typeof ValidationPanel>,
  'table' | 'enabled' | 'mayValidate'
> & {
  table: SubprojectValidationTable
}) => {
  const { projectId, subprojectId } = useParams({ strict: false })
  const mayValidateSubproject = useMayValidateSubproject(
    table === 'goal_reports' ? undefined : (row.subproject_id ?? subprojectId),
  )
  const mayValidateGoal = useMayValidateGoal(
    table === 'goal_reports' ? row.goal_id : undefined,
  )
  const enabled = useValidationEnabled(
    table,
    row[validationKeys[table]] ?? null,
    projectId,
    0,
  )
  return (
    <ValidationPanel
      key={row[validationKeys[table]]}
      {...props}
      table={table}
      row={row}
      enabled={enabled}
      mayValidate={
        table === 'goal_reports' ? mayValidateGoal : mayValidateSubproject
      }
    />
  )
}
