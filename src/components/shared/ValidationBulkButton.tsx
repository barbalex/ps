import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useAtomValue, useSetAtom } from 'jotai'
import { useState } from 'react'
import { Button } from '@fluentui/react-components'
import { FaCheckDouble } from 'react-icons/fa'
import { useIntl } from 'react-intl'

import {
  addNotificationAtom,
  addOperationAtom,
  userIdAtom,
} from '../../store.ts'
import { validationKeys } from '../../modules/validationAccess.ts'
import { readValidationBase } from '../../modules/validationBase.ts'
import {
  validationQueueAllowedSql,
  type ValidationRecordRef,
} from '../../modules/validationQueue.ts'

type Props = {
  table: 'checks' | 'actions'
  placeId: string
  shown: string[]
}

export const ValidationBulkButton = ({ table, placeId, shown }: Props) => {
  const res = useLiveQuery<{ row_id: string }>(
    `SELECT ${validationKeys[table]} AS row_id FROM ${table}
     WHERE place_id = $1 AND ${validationKeys[table]} = ANY($2::uuid[])`,
    [placeId, shown],
  )
  return (
    <ValidationRecordsBulkButton
      records={(res?.rows ?? []).map(({ row_id }) => ({
        table_name: table,
        row_id,
      }))}
    />
  )
}

export const ValidationRecordsBulkButton = ({
  records,
}: {
  records: ValidationRecordRef[]
}) => {
  const { formatMessage } = useIntl()
  const db = usePGlite()
  const addOperation = useSetAtom(addOperationAtom)
  const setNotification = useSetAtom(addNotificationAtom)
  const userId = useAtomValue(userIdAtom)
  const [busy, setBusy] = useState(false)
  const eligibleSql = `SELECT vr.table_name, vr.row_id, vr.validation_state
    FROM ps_validation.records vr
    JOIN jsonb_to_recordset($1::jsonb) AS shown(table_name text, row_id uuid)
      USING (table_name, row_id)
    WHERE vr.validation_state IN ('to_validate', 'returned')
      AND (${validationQueueAllowedSql('vr', '$2')})`
  const params = [
    JSON.stringify(
      records.map(({ table_name, row_id }) => ({ table_name, row_id })),
    ),
    userId,
  ]
  type Pending = ValidationRecordRef & { validation_state: string }
  const rowsRes = useLiveQuery<Pending>(
    userId && records.length ? eligibleSql : 'SELECT NULL WHERE false',
    userId && records.length ? params : [],
  )
  const count = rowsRes?.rows.length ?? 0
  if (!count && !busy) return null

  const validateShown = async () => {
    setBusy(true)
    let completed = 0
    let total = 0
    try {
      const { rows: pending } = await db.query<Pending>(eligibleSql, params)
      total = pending.length
      if (!pending.length) return

      const currentToValidate = pending.filter(
        (row) => row.validation_state === 'to_validate',
      ).length
      const currentReturned = pending.length - currentToValidate
      const confirm = window.confirm(
        formatMessage(
          {
            id: 'validationBulkConfirm',
            defaultMessage:
              '{count} angezeigte Datensätze validieren? ({toValidate} zu validieren, {returned} zurückgegeben)',
          },
          {
            count: pending.length,
            toValidate: currentToValidate,
            returned: currentReturned,
          },
        ),
      )
      if (!confirm) return

      for (const { table_name: table, row_id: rowId } of pending) {
        const rowIdName = validationKeys[table]
        const { rows } = await db.query<Record<string, unknown>>(
          `SELECT * FROM ${table} WHERE ${rowIdName} = $3
           AND EXISTS (SELECT FROM (${eligibleSql}) eligible
             WHERE eligible.table_name = '${table}' AND eligible.row_id = $3)`,
          [
            JSON.stringify([{ table_name: table, row_id: rowId }]),
            userId,
            rowId,
          ],
        )
        const row = rows[0]
        if (!row) continue
        const validationBase = await readValidationBase(db, table, rowId)
        const updated = await db.query(
          `UPDATE ${table} SET validation_state = 'validated', validation_comment = NULL WHERE ${rowIdName} = $1 AND validation_state IN ('to_validate', 'returned') RETURNING ${rowIdName}`,
          [rowId],
        )
        if (!updated.rows.length) continue
        await addOperation({
          table,
          rowIdName,
          rowId,
          operation: 'update',
          column: 'validation_state',
          newValue: 'validated',
          draft: {
            validation_state: 'validated',
            validation_comment: null,
          },
          prev: row,
          separateEdit: true,
          validationBase,
        })
        completed++
      }

      setNotification({
        title: formatMessage({
          id: 'validationBulkSuccessTitle',
          defaultMessage: 'Validierung abgeschlossen',
        }),
        body: formatMessage(
          {
            id: 'validationBulkSuccessBody',
            defaultMessage: '{count} Datensätze validiert.',
          },
          { count: completed },
        ),
        intent: 'success',
        duration: 5000,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setNotification({
        title: formatMessage({
          id: 'validationBulkErrorTitle',
          defaultMessage: 'Validierung unterbrochen',
        }),
        body: formatMessage(
          {
            id: 'validationBulkErrorBody',
            defaultMessage:
              '{completed} von {total} Datensätzen validiert. {message}',
          },
          { completed, total, message },
        ),
        intent: 'error',
        duration: 10000,
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Button
      size="medium"
      icon={<FaCheckDouble />}
      onClick={validateShown}
      disabled={busy}
      aria-label={formatMessage(
        {
          id: 'validationBulkButton',
          defaultMessage: 'Alle angezeigten validieren ({count})',
        },
        { count },
      )}
    >
      {formatMessage(
        {
          id: 'validationBulkButton',
          defaultMessage: 'Alle angezeigten validieren ({count})',
        },
        { count },
      )}
    </Button>
  )
}
