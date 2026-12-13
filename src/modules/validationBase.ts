import type { PGlite, Transaction } from '@electric-sql/pglite'

import { validationKeys, type ValidationTable } from './validationAccess.ts'

type Queryable = Pick<PGlite | Transaction, 'query'>

/**
 * What a validator saw: the updated_at of the record and of each part its
 * form shows (ps_validation.record_versions). Sent with a decision, the
 * server refuses the decision when someone else changed one of them since.
 * Read before the local UPDATE, which bumps the record's updated_at. The
 * timestamps are cast to text before JSON aggregation: JavaScript Date drops
 * the microseconds and a valid decision would otherwise be rejected as stale.
 */
export const readValidationBase = async (
  db: Queryable,
  table: ValidationTable,
  rowId: string,
): Promise<Record<string, string>> => {
  const { rows } = await db.query<{ base: Record<string, string> | null }>(
    `SELECT jsonb_object_agg(row_id, updated_at::text) AS base
     FROM ps_validation.record_versions($1, $2::uuid)`,
    [table, rowId],
  )
  return rows[0]?.base ?? {}
}

type ServerValidation = {
  validation_state: string | null
  validation_comment: string | null
  validation_by: string | null
  validation_at: string | null
}

const parseServerValidation = (detail: string | null) => {
  try {
    const value = JSON.parse(detail ?? '')
    if (typeof value !== 'object' || value === null) return null
    return value as ServerValidation
  } catch {
    return null
  }
}

/**
 * Puts the server's validation state back on a row whose decision the
 * server refused as stale. Written like a sync apply: the local updated_at
 * keeps the version the validator saw, so a new decision is refused until
 * the sync brings what changed — and accepted once it did. A revert would
 * bump updated_at to the device's clock and refuse every decision until the
 * record changed again on the server. Returns false when the detail cannot
 * be read; the caller reverts then.
 */
export const restoreServerValidation = async (
  db: Pick<PGlite, 'transaction'>,
  table: string,
  rowId: string,
  detail: string | null,
) => {
  const server = parseServerValidation(detail)
  if (!server || !Object.hasOwn(validationKeys, table)) return false
  const key = validationKeys[table as ValidationTable]
  await db.transaction(async (tx) => {
    await tx.exec(`SET LOCAL electric.syncing = true`)
    await tx.query(
      `UPDATE ${table}
       SET validation_state = $1, validation_comment = $2,
         validation_by = $3, validation_at = $4
       WHERE ${key} = $5`,
      [
        server.validation_state ?? null,
        server.validation_comment ?? null,
        server.validation_by ?? null,
        server.validation_at ?? null,
        rowId,
      ],
    )
    // sync applies do not notify live queries (gateLiveNotifyTriggers)
    await tx.query(
      `SELECT pg_notify('table_change__' || relnamespace::text || '__' || oid::text, '')
       FROM pg_class WHERE oid = $1::regclass`,
      [table],
    )
  })
  return true
}
