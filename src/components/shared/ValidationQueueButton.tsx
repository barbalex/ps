import { useLiveQuery } from '@electric-sql/pglite-react'
import { useNavigate } from '@tanstack/react-router'
import { useIntl } from 'react-intl'
import { TaskListSquareLtr20Regular } from '@fluentui/react-icons'

import { validationQueueUrl } from '../../modules/validationQueue.ts'
import { TooltipButton } from './TooltipButton.tsx'

export const ValidationQueueButton = ({
  projectId,
  subprojectId,
}: {
  projectId: string
  subprojectId: string
}) => {
  const navigate = useNavigate()
  const { formatMessage } = useIntl()
  const result = useLiveQuery<{ enabled: boolean }>(
    `SELECT validate_observations OR EXISTS (
      SELECT FROM ps_validation.scopes WHERE project_id = $1
    ) AS enabled FROM projects WHERE project_id = $1`,
    [projectId],
  )
  if (!result?.rows[0]?.enabled) return null
  return (
    <TooltipButton
      icon={<TaskListSquareLtr20Regular />}
      label={formatMessage({
        id: 'validationQueueTitle',
        defaultMessage: 'Validierungsliste',
      })}
      onClick={() =>
        void navigate({ to: validationQueueUrl(projectId, subprojectId) })
      }
    />
  )
}
