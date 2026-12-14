import type { PGlite } from '@electric-sql/pglite'
import { v7 as uuidv7 } from 'uuid'
import type { QueuedOperation } from '../store.ts'
import { validationKeys, type ValidationTable } from './validationAccess.ts'
import { readValidationBase } from './validationBase.ts'

export const prepareValidationReply = async (
  db: Pick<PGlite, 'transaction'>,
  table: ValidationTable,
  rowId: string,
  body: string,
  resubmit: boolean,
): Promise<Omit<QueuedOperation, 'id' | 'time'>> => {
  if (!body.trim()) throw new Error('A reply is required')
  const key = validationKeys[table]
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<{
      prev: Record<string, unknown>
      decision: Record<string, unknown>
    }>(
      `SELECT to_jsonb(r) AS prev,
        jsonb_build_object('validation_state',validation_state,
          'validation_comment',validation_comment,'validation_by',validation_by,
          'validation_at',validation_at) AS decision
        FROM ${table} r WHERE ${key} = $1`,
      [rowId],
    )
    if (!rows[0]) throw new Error('The record no longer exists')
    return {
      table,
      rowId,
      rowIdName: key,
      operation: 'validationReply',
      prev: rows[0].prev,
      validationBase: await readValidationBase(tx, table, rowId),
      draft: {
        validation_message_id: uuidv7(),
        body: body.trim(),
        resubmit,
        decision: rows[0].decision,
      },
    }
  })
}
