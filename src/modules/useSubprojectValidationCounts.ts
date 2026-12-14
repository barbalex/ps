import { useLiveQuery } from '@electric-sql/pglite-react'

import type {
  SubprojectValidationTable,
  ValidationCounts,
} from './validationAccess.ts'

export const useSubprojectValidationCounts = (
  table: SubprojectValidationTable,
  subprojectId: string,
  goalId?: string,
): ValidationCounts => {
  const res = useLiveQuery<{ to_validate: number; returned: number }>(
    `SELECT count(*) FILTER (WHERE validation_state = 'to_validate')::int AS to_validate,
       count(*) FILTER (WHERE validation_state = 'returned')::int AS returned
     FROM ps_validation.records
     WHERE subproject_id = $1 AND table_name = $2
       AND ($3::uuid IS NULL OR row_id IN (SELECT goal_report_id FROM goal_reports WHERE goal_id = $3))`,
    [subprojectId, table, goalId ?? null],
  )
  return {
    toValidate: res?.rows[0]?.to_validate ?? 0,
    returned: res?.rows[0]?.returned ?? 0,
  }
}
