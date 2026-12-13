import type { PGliteInterface } from '@electric-sql/pglite'
import type { ExtractAtomArgs } from 'jotai'

import type { addOperationAtom } from '../store.ts'
import { validationKeys, type ValidationTable } from './validationAccess.ts'
import { readValidationBase } from './validationBase.ts'
import {
  validationQueueAllowedSql,
  type ValidationRecordRef,
} from './validationQueue.ts'

export type ValidationCandidate = ValidationRecordRef & {
  validation_state: 'to_validate' | 'returned' | null
}

export type ValidationEnrollmentScope = {
  projectId: string
  table: ValidationTable
  levelId?: string
}

// $1 records, $2 user.
export const validationCandidatesSql = `
  SELECT vr.table_name, vr.row_id, vr.validation_state
  FROM ps_validation.records vr
  JOIN jsonb_to_recordset($1::jsonb) AS shown(table_name text, row_id uuid)
    USING (table_name, row_id)
  WHERE vr.validation_state IN ('to_validate', 'returned')
    AND (${validationQueueAllowedSql('vr', '$2')})`

// $1 project, $2 user, $3 table, $4 place level (null for observations).
export const validationEnrollmentSql = `
  SELECT vr.table_name, vr.row_id, vr.validation_state
  FROM ps_validation.records vr JOIN subprojects s USING (subproject_id)
  WHERE s.project_id = $1 AND vr.table_name = $3
    AND vr.validation_state IS NULL
    AND ($4::uuid IS NULL OR EXISTS (
      SELECT FROM places p JOIN place_levels pl
        ON pl.project_id = s.project_id AND pl.level = p.level
      WHERE p.place_id = vr.place_id AND pl.place_level_id = $4))
    AND (${validationQueueAllowedSql('vr', '$2')})
  ORDER BY vr.row_id`

export const validationCandidateParams = (
  records: ValidationRecordRef[],
  userId: string | null,
) => [
  JSON.stringify(
    records.map(({ table_name, row_id }) => ({ table_name, row_id })),
  ),
  userId,
]

export type ValidationBatchChoice =
  | {
      enrollment: true
      state: 'to_validate' | 'validated'
      scope: ValidationEnrollmentScope
    }
  | { enrollment: false; state: 'validated' }

export const applyValidationBatch = async ({
  db,
  addOperation,
  records,
  userId,
  choice,
  onProgress,
}: {
  db: PGliteInterface
  addOperation: (
    ...args: ExtractAtomArgs<typeof addOperationAtom>
  ) => Promise<void>
  records: ValidationRecordRef[]
  userId: string
  choice: ValidationBatchChoice
  onProgress: (completed: number) => void
}) => {
  let completed = 0
  for (const record of records) {
    const table: ValidationTable = record.table_name
    const rowId = record.row_id
    const rowIdName = validationKeys[table]
    const draft = { validation_state: choice.state, validation_comment: null }
    const operation = await db.transaction(async (tx) => {
      const eligibleSql =
        choice.enrollment ? validationEnrollmentSql : validationCandidatesSql
      const params =
        choice.enrollment ?
          [
            choice.scope.projectId,
            userId,
            choice.scope.table,
            choice.scope.levelId ?? null,
          ]
        : validationCandidateParams([record], userId)
      const idParam = `$${params.length + 1}`
      const { rows } = await tx.query<Record<string, unknown>>(
        `SELECT * FROM ${table} WHERE ${rowIdName} = ${idParam}
         AND EXISTS (SELECT FROM (${eligibleSql}) eligible
           WHERE eligible.table_name = '${table}' AND eligible.row_id = ${idParam})`,
        [...params, rowId],
      )
      const row = rows[0]
      if (!row) return null
      const validationBase = await readValidationBase(tx, table, rowId)
      await tx.query(
        `UPDATE ${table} SET validation_state = $1, validation_comment = NULL
         WHERE ${rowIdName} = $2`,
        [choice.state, rowId],
      )
      return {
        table,
        rowIdName,
        rowId,
        operation: 'update' as const,
        draft,
        prev: row,
        separateEdit: true,
        validationBase,
        ...(choice.enrollment ? { validationEnrollment: true } : {}),
      }
    })
    if (!operation) continue
    await addOperation(operation)
    onProgress(++completed)
  }
  return completed
}
