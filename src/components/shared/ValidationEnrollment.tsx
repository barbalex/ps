import { useState } from 'react'
import { Button } from '@fluentui/react-components'
import { useLiveQuery, usePGlite } from '@electric-sql/pglite-react'
import { useAtomValue, useSetAtom } from 'jotai'
import { useIntl } from 'react-intl'

import { addOperationAtom, userIdAtom } from '../../store.ts'
import type { ValidationTable } from '../../modules/validationAccess.ts'
import {
  applyValidationBatch,
  validationEnrollmentSql,
  type ValidationCandidate,
} from '../../modules/validationBatch.ts'
import styles from './ValidationPanel.module.css'

export const ValidationEnrollment = ({
  projectId,
  table,
  levelId,
  label,
}: {
  projectId: string
  table: ValidationTable
  levelId?: string
  label: string
}) => {
  const db = usePGlite()
  const addOperation = useSetAtom(addOperationAtom)
  const userId = useAtomValue(userIdAtom)
  const { formatMessage } = useIntl()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const params = [projectId, userId, table, levelId ?? null]
  const result = useLiveQuery<ValidationCandidate>(
    userId ? validationEnrollmentSql : 'SELECT NULL WHERE false',
    userId ? params : [],
  )
  const count = result?.rows.length ?? 0
  if (!count && !busy && !message && !error) return null

  const enroll = async (state: 'to_validate' | 'validated') => {
    setBusy(true)
    setMessage('')
    setError('')
    let completed = 0
    let total = 0
    try {
      if (!userId) throw new Error('No signed-in user')
      const { rows } = await db.query<ValidationCandidate>(
        validationEnrollmentSql,
        params,
      )
      total = rows.length
      const stateLabel = formatMessage(
        state === 'to_validate' ?
          { id: 'validationToValidate', defaultMessage: 'Zu validieren' }
        : { id: 'validationValidated', defaultMessage: 'Validiert' },
      )
      if (
        !window.confirm(
          formatMessage(
            {
              id: 'validationEnrollConfirm',
              defaultMessage:
                '{count} bestehende Datensätze in «{scope}» als «{state}» markieren? Nur Datensätze ohne Validierungsstand, die du validieren darfst, werden einbezogen. Bestehende Entscheidungen bleiben erhalten. Für jeden geänderten Datensatz entsteht ein Eintrag in der Historie.',
            },
            { count: total, scope: label, state: stateLabel },
          ),
        )
      )
        return
      await applyValidationBatch({
        db,
        addOperation,
        records: rows,
        userId,
        choice: {
          enrollment: true,
          state,
          scope: { projectId, table, levelId },
        },
        onProgress: (count) => {
          completed = count
        },
      })
      setMessage(
        formatMessage(
          {
            id: 'validationEnrollDone',
            defaultMessage:
              '{completed} von {total} Datensätzen einbezogen. Bereits entschiedene oder nicht mehr berechtigte Datensätze wurden übersprungen. Offline werden die Änderungen beim Synchronisieren geprüft.',
          },
          { completed, total },
        ),
      )
    } catch (cause) {
      setError(
        formatMessage(
          {
            id: 'validationEnrollError',
            defaultMessage:
              '{completed} von {total} Datensätzen einbezogen. {message}',
          },
          {
            completed,
            total,
            message: cause instanceof Error ? cause.message : String(cause),
          },
        ),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      role="group"
      aria-label={label}
    >
      <p>
        {formatMessage(
          {
            id: 'validationEnrollCount',
            defaultMessage:
              'Bestehende Datensätze ohne Validierungsstand: {count}',
          },
          { count },
        )}
      </p>
      <div className={styles.actions}>
        <Button
          disabled={busy || !count}
          onClick={() => void enroll('to_validate')}
        >
          {formatMessage({
            id: 'validationEnrollPending',
            defaultMessage: 'Zur Validierung vorlegen',
          })}
        </Button>
        <Button
          disabled={busy || !count}
          onClick={() => void enroll('validated')}
        >
          {formatMessage({
            id: 'validationEnrollValidated',
            defaultMessage: 'Als validiert markieren',
          })}
        </Button>
      </div>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
