import { useEffect, useState } from 'react'
import { useLiveQuery, usePGlite } from '@electric-sql/pglite-react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { useIntl } from 'react-intl'
import { Button, Field, Textarea } from '@fluentui/react-components'

import {
  addOperationAtom,
  acceptedValidationRepliesAtom,
  failedValidationRepliesAtom,
  operationsQueueAtom,
  userEmailAtom,
} from '../../store.ts'
import { validationKeys } from '../../modules/validationAccess.ts'
import { prepareValidationReply } from '../../modules/validationConversation.ts'
import type { ValidationTable } from '../../modules/validationAccess.ts'
import styles from './ValidationPanel.module.css'

type Message = {
  validation_message_id: string
  body: string
  kind: string
  author: string | null
  created_at: Date | string
}

export const ValidationConversation = ({
  table,
  rowId,
  mayReply,
  canResubmit,
  returned,
  comment,
}: {
  table: ValidationTable
  rowId: string
  mayReply: boolean
  canResubmit: boolean
  returned: boolean
  comment?: string | null
}) => {
  const db = usePGlite()
  const { formatMessage, formatDate, formatTime } = useIntl()
  const email = useAtomValue(userEmailAtom)
  const operations = useAtomValue(operationsQueueAtom)
  const [accepted, setAccepted] = useAtom(acceptedValidationRepliesAtom)
  const [failed, setFailed] = useAtom(failedValidationRepliesAtom)
  const addOperation = useSetAtom(addOperationAtom)
  const [body, setBody] = useState('')
  const [retryId, setRetryId] = useState<string>()
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const result = useLiveQuery<{ validation_discussion: Message[] }>(
    `SELECT validation_discussion FROM ${table}
     WHERE ${validationKeys[table]}=$1`,
    [rowId],
  )
  const messages = result?.rows[0]?.validation_discussion ?? []
  useEffect(() => {
    if (!result) return
    const messageIds = new Set(
      result.rows[0]?.validation_discussion.map((m) => m.validation_message_id),
    )
    setAccepted((replies) => {
      const remaining = replies.filter((reply) => {
        if (reply.table !== table || reply.rowId !== rowId) return true
        const draft = reply.draft
        return (
          result.rows.length > 0 &&
          (!draft ||
            Array.isArray(draft) ||
            !messageIds.has(String(draft.validation_message_id)))
        )
      })
      return remaining.length === replies.length ? replies : remaining
    })
  }, [accepted, result, rowId, table, setAccepted])
  const pending: Message[] = [
    ...new Map(
      [...accepted, ...operations].map((operation) => [operation.id, operation]),
    ).values(),
  ]
    .filter(
      (o) =>
        o.operation === 'validationReply' &&
        o.table === table &&
        o.rowId === rowId,
    )
    .flatMap((o) => {
      const d = o.draft
      if (
        !d ||
        Array.isArray(d) ||
        typeof d.body !== 'string' ||
        typeof d.validation_message_id !== 'string'
      )
        return []
      if (
        messages.some(
          (m) => m.validation_message_id === d.validation_message_id,
        )
      )
        return []
      return [
        {
          validation_message_id: d.validation_message_id,
          body: d.body,
          kind: d.resubmit ? 'resubmitted' : 'reply',
          author: email,
          created_at: o.time,
        },
      ]
    })
    .sort(
      (a, b) =>
        String(a.created_at).localeCompare(String(b.created_at)) ||
        a.validation_message_id.localeCompare(b.validation_message_id),
    )
  const failedHere = failed.filter(
    (f) => f.table === table && f.rowId === rowId,
  )
  const send = async (resubmit: boolean) => {
    setSending(true)
    try {
      const operation = await prepareValidationReply(
        db,
        table,
        rowId,
        body,
        resubmit,
      )
      await addOperation({ ...operation, separateEdit: true })
      if (retryId) setFailed((all) => all.filter((f) => f.id !== retryId))
      setBody('')
      setRetryId(undefined)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSending(false)
    }
  }
  return (
    <section
      aria-label={formatMessage({
        id: 'validationDiscussion',
        defaultMessage: 'Diskussion zur Validierung',
      })}
      className={styles.conversation}
    >
      <h3>
        {formatMessage({
          id: 'validationDiscussion',
          defaultMessage: 'Diskussion zur Validierung',
        })}
      </h3>
      {comment && !messages.some((m) => m.body === comment) && (
        <p className={styles.messageBody}>{comment}</p>
      )}
      <ol
        className={styles.messages}
        aria-live="polite"
      >
        {[...messages, ...pending].map((m) => (
          <li
            key={m.validation_message_id}
            className={m.author === email ? styles.ownMessage : styles.message}
          >
            <small>
              {m.author ??
                formatMessage({
                  id: 'validationEarlierComment',
                  defaultMessage: 'Früherer Kommentar',
                })}
              {' · '}
              {formatDate(m.created_at)} {formatTime(m.created_at)}
              {m.kind === 'resubmitted' && (
                <>
                  {' '}
                  ·{' '}
                  {formatMessage({
                    id: 'validationResubmitted',
                    defaultMessage: 'Erneut eingereicht',
                  })}
                </>
              )}
              {pending.includes(m) && (
                <>
                  {' '}
                  ·{' '}
                  {formatMessage({
                    id: 'validationReplyQueued',
                    defaultMessage: 'Wartet auf Synchronisierung',
                  })}
                </>
              )}
            </small>
            <p className={styles.messageBody}>{m.body}</p>
          </li>
        ))}
      </ol>
      {failedHere.map((f) => (
        <div
          key={f.id}
          role="alert"
          className={styles.failedReply}
        >
          <p>{f.error}</p>
          <p className={styles.messageBody}>{f.body}</p>
          {mayReply && (
            <Button
              disabled={sending}
              onClick={() => {
                setBody(f.body)
                setRetryId(f.id)
              }}
            >
              {formatMessage({
                id: 'validationReplyEdit',
                defaultMessage: 'Antwort bearbeiten',
              })}
            </Button>
          )}
          <Button
            onClick={() =>
              setFailed((all) => all.filter((item) => item.id !== f.id))
            }
          >
            {formatMessage({
              id: 'validationReplyDiscard',
              defaultMessage: 'Antwort verwerfen',
            })}
          </Button>
        </div>
      ))}
      {mayReply && (
        <>
          <Field
            label={formatMessage({
              id: 'validationReplyText',
              defaultMessage: 'Deine Antwort',
            })}
          >
            <Textarea
              value={body}
              onChange={(_e, data) => setBody(data.value)}
              resize="vertical"
              disabled={sending}
            />
          </Field>
          <div className={styles.actions}>
            <Button
              disabled={sending || !body.trim()}
              onClick={() => void send(false)}
            >
              {formatMessage({
                id: 'validationReply',
                defaultMessage: 'Antworten',
              })}
            </Button>
            {returned && canResubmit && (
              <Button
                appearance="primary"
                disabled={sending || !body.trim()}
                onClick={() => void send(true)}
              >
                {formatMessage({
                  id: 'validationReplyResubmit',
                  defaultMessage: 'Antworten und erneut einreichen',
                })}
              </Button>
            )}
          </div>
          {returned && canResubmit && (
            <p>
              {formatMessage({
                id: 'validationReplyResubmitHint',
                defaultMessage:
                  'Antworten lässt den Stand unverändert. Antworten und erneut einreichen legt den Datensatz mit deiner Erklärung erneut zur Validierung vor.',
              })}
            </p>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
