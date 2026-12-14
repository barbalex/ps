import { Fragment, useId, useState, type ReactNode } from 'react'
import { usePGlite } from '@electric-sql/pglite-react'
import { useSetAtom } from 'jotai'
import { useIntl } from 'react-intl'
import * as fluentUiReactComponents from '@fluentui/react-components'

import { addOperationAtom } from '../../store.ts'
import {
  validationKeys,
  validationStates,
  type ValidationState,
  type ValidationTable,
} from '../../modules/validationAccess.ts'
import { useMayResubmit } from '../../modules/useMayValidatePlace.ts'
import { readValidationBase } from '../../modules/validationBase.ts'
import { RadioGroupField } from './RadioGroupField.tsx'
import { ValidationStateLabel } from './ValidationMarks.tsx'
import { ValidationQueueNavigation } from './ValidationQueueNavigation.tsx'
import { ValidationConversation } from './ValidationConversation.tsx'
import type { FieldChangeHandler } from './fieldChange.ts'
import type Checks from '../../models/public/Checks.ts'
import styles from './ValidationPanel.module.css'

const { Button, Field, Textarea } = fluentUiReactComponents

type Props = {
  children: ReactNode
  row: Partial<
    Pick<
      Checks,
      | 'validation_state'
      | 'validation_comment'
      | 'validation_by'
      | 'validation_at'
    >
  > &
    Partial<
      Record<
        | (typeof validationKeys)[ValidationTable]
        | 'subproject_id'
        | 'observation_import_id',
        string | null
      >
    >
  table: ValidationTable
  enabled: boolean
  readOnly?: boolean
  mayValidate: boolean
  onFilterChange?: FieldChangeHandler
}

export const ValidationPanel = ({
  children,
  row,
  table,
  enabled,
  readOnly = false,
  mayValidate,
  onFilterChange,
}: Props) => {
  const { formatMessage, formatDate } = useIntl()
  const db = usePGlite()
  const addOperation = useSetAtom(addOperationAtom)
  const [isReturning, setIsReturning] = useState(false)
  const [returnComment, setReturnComment] = useState('')
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState(false)
  const bodyId = useId()
  const completed =
    enabled && !onFilterChange && row.validation_state === 'validated'
  if (!completed && expanded) setExpanded(false)
  const mayWrite = useMayResubmit(
    table,
    row,
    enabled && !readOnly && !onFilterChange,
  )
  const stateLabelMap = Object.fromEntries(
    validationStates.map((value) => [
      value,
      <ValidationStateLabel state={value} />,
    ]),
  )
  const state = validationStates.find((s) => s === row.validation_state) ?? ''
  const rowId = row[validationKeys[table]]

  const saveDecision = async (
    nextState: ValidationState,
    comment: string | null,
  ) => {
    const idField = validationKeys[table]
    const rowId = row[idField]
    const draft = {
      validation_state: nextState,
      validation_comment: comment,
    }
    try {
      if (typeof rowId !== 'string') throw new Error(`Missing ${idField}`)
      // before the UPDATE, which bumps the local updated_at
      const validationBase = await readValidationBase(db, table, rowId)
      await db.query(
        `UPDATE ${table}
         SET validation_state = $1, validation_comment = $2
         WHERE ${idField} = $3`,
        [draft.validation_state, draft.validation_comment, rowId],
      )
      await addOperation({
        table,
        rowIdName: idField,
        rowId,
        operation: 'update',
        separateEdit: true,
        draft,
        prev: { ...row },
        validationBase,
      })
      setError('')
      setIsReturning(false)
      setReturnComment('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const navigation = !readOnly &&
    !onFilterChange &&
    typeof rowId === 'string' && (
      <ValidationQueueNavigation
        current={{ table_name: table, row_id: rowId }}
      />
    )
  const title = formatMessage({
    id: 'validationTitle',
    defaultMessage: 'Validierung',
  })
  const panel = enabled && (
    <section
      key="validation"
      className={styles.panel}
    >
      <h2 className={styles.title}>
        {completed ?
          <button
            type="button"
            className={styles.disclosure}
            aria-expanded={expanded}
            aria-controls={bodyId}
            onClick={() => setExpanded(!expanded)}
          >
            <ValidationStateLabel state="validated" />
          </button>
        : title}
      </h2>
      <div
        id={bodyId}
        className={styles.body}
        hidden={completed && !expanded}
      >
        {!completed && navigation}
        {onFilterChange ?
          <RadioGroupField
            label={formatMessage({
              id: 'validationState',
              defaultMessage: 'Validierungsstand',
            })}
            name="validation_state"
            list={[...validationStates]}
            labelMap={stateLabelMap}
            value={state}
            onChange={onFilterChange}
          />
        : <>
            {!completed && (
              <p>
                {formatMessage(
                  {
                    id: 'validationCurrentState',
                    defaultMessage: 'Stand: {state}',
                  },
                  {
                    state:
                      state ?
                        <ValidationStateLabel state={state} />
                      : formatMessage({
                          id: 'validationNotIncluded',
                          defaultMessage: 'Nicht in Validierung',
                        }),
                  },
                )}
              </p>
            )}
            {typeof row.validation_by === 'string' && (
              <p>
                {formatMessage(
                  {
                    id: 'validationLastDecision',
                    defaultMessage: 'Letzte Entscheidung: {date} von {user}',
                  },
                  {
                    date:
                      row.validation_at instanceof Date ?
                        formatDate(row.validation_at)
                      : String(row.validation_at ?? ''),
                    user: row.validation_by,
                  },
                )}
              </p>
            )}
            {!readOnly && mayValidate && (
              <div className={styles.actions}>
                {state !== 'validated' && (
                  <Button
                    appearance="primary"
                    onClick={() => void saveDecision('validated', null)}
                  >
                    {formatMessage({
                      id: 'validationValidate',
                      defaultMessage: 'Validieren',
                    })}
                  </Button>
                )}
                {state !== 'returned' && !isReturning && (
                  <Button
                    appearance="secondary"
                    onClick={() => setIsReturning(true)}
                  >
                    {formatMessage({
                      id: 'validationReturn',
                      defaultMessage: 'Zurückgeben',
                    })}
                  </Button>
                )}
                {state && state !== 'to_validate' && (
                  <Button
                    appearance="secondary"
                    onClick={() =>
                      void saveDecision(
                        'to_validate',
                        typeof row.validation_comment === 'string' ?
                          row.validation_comment
                        : null,
                      )
                    }
                  >
                    {formatMessage({
                      id: 'validationReopen',
                      defaultMessage: 'Erneut zur Validierung vorlegen',
                    })}
                  </Button>
                )}
              </div>
            )}
            {!readOnly && mayValidate && isReturning && (
              <>
                <Field
                  label={formatMessage({
                    id: 'validationReturnComment',
                    defaultMessage: 'Was muss geändert werden?',
                  })}
                  validationMessage={error}
                  validationState={error ? 'error' : 'none'}
                >
                  <Textarea
                    value={returnComment}
                    onChange={(_event, data) => setReturnComment(data.value)}
                    resize="vertical"
                  />
                </Field>
                <div className={styles.actions}>
                  <Button
                    appearance="primary"
                    disabled={!returnComment.trim()}
                    onClick={() =>
                      void saveDecision('returned', returnComment.trim())
                    }
                  >
                    {formatMessage({
                      id: 'validationSaveReturn',
                      defaultMessage: 'Zurückgeben',
                    })}
                  </Button>
                  <Button
                    appearance="secondary"
                    onClick={() => {
                      setIsReturning(false)
                      setReturnComment('')
                      setError('')
                    }}
                  >
                    {formatMessage({
                      id: 'validationCancel',
                      defaultMessage: 'Abbrechen',
                    })}
                  </Button>
                </div>
              </>
            )}
            {error && !isReturning && <p role="alert">{error}</p>}
            {typeof rowId === 'string' && (
              <ValidationConversation
                key={`${table}/${rowId}`}
                table={table}
                rowId={rowId}
                mayReply={!readOnly && (mayValidate || mayWrite)}
                canResubmit={!readOnly && mayWrite}
                returned={state === 'returned'}
                comment={row.validation_comment}
              />
            )}
          </>
        }
      </div>
    </section>
  )
  const fields = <Fragment key="fields">{children}</Fragment>
  return (
    <>
      {completed && navigation}
      {completed ? [fields, panel] : [panel, fields]}
    </>
  )
}
