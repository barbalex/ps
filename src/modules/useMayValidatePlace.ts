import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtomValue } from 'jotai'

import { userIdAtom } from '../store.ts'
import {
  configureValidationSql,
  validatePlaceSql,
  validateObservationSql,
  type ValidationTable,
} from './validationAccess.ts'

const useValidationAccess = (sql: string, id?: string | null) => {
  const userId = useAtomValue(userIdAtom)
  const active = !!id && !!userId
  const result = useLiveQuery<{ allowed: boolean }>(
    active ? sql : 'SELECT false AS allowed',
    active ? [id, userId] : [],
  )
  return active && result?.rows[0]?.allowed === true
}

export const useMayValidatePlace = (id?: string | null) =>
  useValidationAccess(validatePlaceSql, id)

export const useMayConfigureValidation = (id?: string | null) =>
  useValidationAccess(configureValidationSql, id)

export const useMayValidateObservation = (id?: string | null) =>
  useValidationAccess(validateObservationSql, id)

export const useMayResubmit = (
  table: ValidationTable,
  row: { subproject_id?: string | null; place_id?: string | null },
  returned: boolean,
) => {
  // Observation writers can already review; every other writer needs the
  // ordinary write permission for the place or its subproject.
  const place = table === 'places'
  const id = place ? row.subproject_id : row.place_id
  return useValidationAccess(
    place ?
      'SELECT user_can_write_subproject($1, $2) AS allowed'
    : 'SELECT user_can_write_place($1, $2) AS allowed',
    returned && table !== 'observations' && typeof id === 'string' ? id : null,
  )
}

export const useValidationEnabled = (
  table: Exclude<ValidationTable, 'observations'>,
  rowId: string | null,
  projectId: string | undefined,
  level: number,
  tableViewId?: string,
) => {
  const res = useLiveQuery<{ enabled: boolean }>(
    rowId ?
      `SELECT EXISTS (SELECT FROM ps_validation.records WHERE table_name = $1 AND row_id = $2) AS enabled`
    : `SELECT EXISTS (SELECT FROM ps_validation.scopes WHERE table_name = $1 AND project_id = $2
         AND level = $3 AND ($4::uuid IS NULL OR view_id IS NULL OR view_id = $4)) AS enabled`,
    rowId ?
      [table, rowId]
    : [table, projectId ?? null, level, tableViewId ?? null],
  )
  return res?.rows[0]?.enabled === true
}
