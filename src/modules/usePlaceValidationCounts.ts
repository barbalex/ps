import { useLiveQuery } from '@electric-sql/pglite-react'

import {
  placeValidationCountsSql,
  type PlaceChildValidationTable,
} from './validationAccess.ts'

export const usePlaceValidationCounts = (
  table: PlaceChildValidationTable,
  placeId: string,
  viewFilter = '',
) => {
  const res = useLiveQuery<{ to_validate: number; returned: number }>(
    placeValidationCountsSql(table, placeId, viewFilter),
  )
  const row = res?.rows?.[0]
  return { toValidate: row?.to_validate ?? 0, returned: row?.returned ?? 0 }
}
