import { Button } from '@fluentui/react-components'
import { useLiveQuery } from '@electric-sql/pglite-react'
import { useNavigate } from '@tanstack/react-router'
import { useIntl } from 'react-intl'
import { validate as isUuid } from 'uuid'

import { useStringSearchParam } from '../../modules/useUrlSearchParam.ts'
import { validationKeys } from '../../modules/validationAccess.ts'
import { useValidationQueue } from '../../modules/useValidationQueue.ts'
import {
  nextValidationRecord,
  validationQueueUrl,
  validationRecordUrl,
  type ValidationRecordRef,
} from '../../modules/validationQueue.ts'
import styles from './ValidationPanel.module.css'

const Navigation = ({
  current,
  subprojectId,
}: {
  current: ValidationRecordRef
  subprojectId: string
}) => {
  const { formatMessage } = useIntl()
  const navigate = useNavigate()
  const [rawScope] = useStringSearchParam('validationQueueScope')
  const [rawPlace] = useStringSearchParam('validationQueuePlace')
  const [rawPlace2] = useStringSearchParam('validationQueuePlace2')
  const [rawGoal] = useStringSearchParam('validationQueueGoal')
  const scope =
    Object.hasOwn(validationKeys, rawScope) || isUuid(rawScope) ?
      rawScope
    : undefined
  const placeId = isUuid(rawPlace) ? rawPlace : undefined
  const placeId2 = placeId && isUuid(rawPlace2) ? rawPlace2 : undefined
  const goalId = isUuid(rawGoal) ? rawGoal : undefined
  const { result } = useValidationQueue(
    subprojectId,
    scope,
    goalId ?? placeId2 ?? placeId,
    current,
  )
  const source = useLiveQuery<{ project_id: string }>(
    `SELECT s.project_id FROM subprojects s
     WHERE s.subproject_id = $1 AND EXISTS (
       SELECT FROM ps_validation.records vr WHERE vr.subproject_id = s.subproject_id
         AND vr.table_name = $2 AND vr.row_id = $3
     )`,
    [subprojectId, current.table_name, current.row_id],
  )
  const projectId = source?.rows[0]?.project_id
  if (!projectId) return null
  const next = nextValidationRecord(result?.rows ?? [], current)
  return (
    <div className={styles.actions}>
      <Button
        onClick={() =>
          void navigate({
            to: validationQueueUrl(
              projectId,
              subprojectId,
              scope,
              goalId ?
                `/goals/${goalId}`
              : `${placeId ? `/places/${placeId}` : ''}${placeId2 ? `/places/${placeId2}` : ''}`,
            ),
          })
        }
      >
        {formatMessage({
          id: 'validationQueueBack',
          defaultMessage: 'Zur Validierungsliste',
        })}
      </Button>
      <Button
        disabled={!result || !next}
        onClick={() => next && void navigate({ to: validationRecordUrl(next) })}
      >
        {formatMessage({
          id: 'validationQueueNext',
          defaultMessage: 'Nächster Datensatz zur Validierung',
        })}
      </Button>
      {result && !next && (
        <span role="status">
          {formatMessage({
            id: 'validationQueueNoNext',
            defaultMessage:
              'Keine weiteren offenen Validierungen in dieser Auswahl.',
          })}
        </span>
      )}
    </div>
  )
}

export const ValidationQueueNavigation = ({
  current,
}: {
  current: ValidationRecordRef
}) => {
  const [subprojectId] = useStringSearchParam('validationQueue')
  if (!isUuid(subprojectId)) return null
  return (
    <Navigation
      current={current}
      subprojectId={subprojectId}
    />
  )
}
