import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtomValue } from 'jotai'

import { userIdAtom } from '../store.ts'
import {
  configureValidationSql,
  validatePlaceSql,
  validateObservationSql,
  validateSubprojectSql,
  validateGoalSql,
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

export const useMayValidateSubproject = (id?: string | null) =>
  useValidationAccess(validateSubprojectSql, id)
export const useMayValidateGoal = (id?: string | null) =>
  useValidationAccess(validateGoalSql, id)

export const useMayResubmit = (
  table: ValidationTable,
  row: {
    subproject_id?: string | null
    place_id?: string | null
    goal_id?: string | null
    observation_import_id?: string | null
  },
  returned: boolean,
) => {
  const userId = useAtomValue(userIdAtom)
  const subproject = ['places', 'goals', 'subproject_reports'].includes(table)
  const id =
    table === 'observations' ? row.observation_import_id
    : subproject ? row.subproject_id
    : table === 'goal_reports' ? row.goal_id
    : row.place_id
  const sql =
    table === 'observations' ?
      `SELECT user_can_write_subproject(
         (SELECT subproject_id FROM observation_imports WHERE observation_import_id=$1), $2)
       AND ($3::uuid IS NULL OR user_can_write_place($3, $2)) AS allowed`
    : subproject ? 'SELECT user_can_write_subproject($1, $2) AS allowed'
    : table === 'goal_reports' ?
      'SELECT user_can_write_subproject((SELECT subproject_id FROM goals WHERE goal_id=$1), $2) AS allowed'
    : 'SELECT user_can_write_place($1, $2) AS allowed'
  const active = returned && !!userId && typeof id === 'string'
  const result = useLiveQuery<{ allowed: boolean }>(
    active ? sql : 'SELECT false AS allowed',
    active ?
      table === 'observations' ?
        [id, userId, row.place_id ?? null]
      : [id, userId]
    : [],
  )
  return active && result?.rows[0]?.allowed === true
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
