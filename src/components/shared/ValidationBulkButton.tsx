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
import {
  validationKeys,
  type PlaceChildValidationTable,
} from '../../modules/validationAccess.ts'
import { type ValidationRecordRef } from '../../modules/validationQueue.ts'
import {
  applyValidationBatch,
  validationCandidatesSql,
  validationCandidateParams,
  type ValidationCandidate,
} from '../../modules/validationBatch.ts'

type Props = {
  table: PlaceChildValidationTable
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
  const params = validationCandidateParams(records, userId)
  const rowsRes = useLiveQuery<ValidationCandidate>(
    userId && records.length ?
      validationCandidatesSql
    : 'SELECT NULL WHERE false',
    userId && records.length ? params : [],
  )
  const count = rowsRes?.rows.length ?? 0
  if (!count && !busy) return null

  const validateShown = async () => {
    setBusy(true)
    let completed = 0
    let total = 0
    try {
      if (!userId) throw new Error('No signed-in user')
      const { rows: pending } = await db.query<ValidationCandidate>(
        validationCandidatesSql,
        params,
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

      await applyValidationBatch({
        db,
        addOperation,
        records: pending,
        userId,
        choice: { enrollment: false, state: 'validated' },
        onProgress: (count) => {
          completed = count
        },
      })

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
