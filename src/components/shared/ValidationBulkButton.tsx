import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useSetAtom } from 'jotai'
import { Button } from '@fluentui/react-components'
import { FaCheckDouble } from 'react-icons/fa'
import { useIntl } from 'react-intl'

import { addNotificationAtom, addOperationAtom } from '../../store.ts'
import { useMayValidatePlace } from '../../modules/useMayValidatePlace.ts'
import { validationKeys } from '../../modules/validationAccess.ts'

type Props = {
  table: 'checks' | 'actions'
  placeId: string
  shown: string[]
}

export const ValidationBulkButton = ({ table, placeId, shown }: Props) => {
  const { formatMessage } = useIntl()
  const db = usePGlite()
  const addOperation = useSetAtom(addOperationAtom)
  const setNotification = useSetAtom(addNotificationAtom)
  const canValidate = useMayValidatePlace(placeId)
  const rowIdName = validationKeys[table]
  const where = `place_id = $1 AND ${rowIdName} = ANY($2::uuid[]) AND ${rowIdName} IN (
    SELECT row_id FROM ps_validation.records WHERE table_name = '${table}'
      AND place_id = $1 AND validation_state IN ('to_validate','returned'))`
  const rowsRes = useLiveQuery<{ count: number }>(
    canValidate && shown.length ?
      `SELECT count(*)::int AS count FROM ${table} WHERE ${where}`
    : 'SELECT 0 AS count',
    canValidate && shown.length ? [placeId, shown] : [],
  )
  const count = rowsRes?.rows[0]?.count ?? 0
  if (!canValidate || !count) return null

  const validateShown = async () => {
    let completed = 0
    let total = 0
    try {
      const { rows: pending } = await db.query<Record<string, unknown>>(
        `SELECT * FROM ${table} WHERE ${where}`,
        [placeId, shown],
      )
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

      for (const row of pending) {
        const rowId = row[rowIdName]
        if (typeof rowId !== 'string') {
          throw new Error(`Missing ${rowIdName} in validation result`)
        }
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
    }
  }

  return (
    <Button
      size="medium"
      icon={<FaCheckDouble />}
      onClick={validateShown}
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
