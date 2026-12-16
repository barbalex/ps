import { useParams, useNavigate } from '@tanstack/react-router'
import { useLiveQuery } from '@electric-sql/pglite-react'
import { useRef, useEffect } from 'react'
import { useIntl } from 'react-intl'

import { createGoal } from '../../modules/createRows.ts'
import { useSiblingRows } from '../../modules/useProjectRowOrder.ts'
import { FormHeader } from '../../components/FormHeader/index.tsx'
import { HistoryToggleButton } from '../../components/shared/HistoryCompare/HistoryToggleButton.tsx'
import { useRequestRowDelete } from '../../modules/deleteRow.ts'

export const Header = ({
  autoFocusRef,
}: {
  autoFocusRef?: React.RefObject<HTMLInputElement | null>
}) => {
  const { projectId, subprojectId, goalId } = useParams({ strict: false })
  const navigate = useNavigate()
  const requestDelete = useRequestRowDelete()
  const { formatMessage } = useIntl()

  // the goals in the order their list shows them
  const siblingRows = useSiblingRows('goals', projectId)

  // Keep a ref to the current goalId so it's always fresh in callbacks
  // without this users can only click toNext or toPrevious once
  const goalIdRef = useRef(goalId)
  useEffect(() => {
    goalIdRef.current = goalId
  }, [goalId])

  const countRes = useLiveQuery(
    `SELECT COUNT(*) as count FROM goals WHERE subproject_id = $1`,
    [subprojectId ?? null],
  )
  const rowCount = Number(countRes?.rows?.[0]?.count ?? 2)
  const settingsRes = useLiveQuery(
    `SELECT p.goal_reports_in_goal
      FROM goals g
      INNER JOIN subprojects sp ON sp.subproject_id = g.subproject_id
      INNER JOIN projects p ON p.project_id = sp.project_id
      WHERE g.goal_id = $1`,
    [goalId ?? null],
  )
  const goalReportsInGoal =
    settingsRes?.rows?.[0]?.goal_reports_in_goal !== false
  const goalBasePath = `/data/projects/${projectId}/subprojects/${subprojectId}/goals/${goalId}`
  const formPath = goalReportsInGoal ? goalBasePath : `${goalBasePath}/goal`

  const addRow = async () => {
    const id = await createGoal({
      projectId: projectId!,
      subprojectId: subprojectId!,
    })
    if (!id) return
    navigate({
      to:
        goalReportsInGoal ?
          `/data/projects/${projectId}/subprojects/${subprojectId}/goals/${id}`
        : `/data/projects/${projectId}/subprojects/${subprojectId}/goals/${id}/goal`,
    })
    autoFocusRef?.current?.focus()
  }

  const deleteRow = () =>
    requestDelete({
      table: 'goals',
      rowIdName: 'goal_id',
      rowId: goalId!,
      navigateTo: `/data/projects/${projectId}/subprojects/${subprojectId}/goals`,
    })

  const toNext = async () => {
    try {
      // the list's order (see useSiblingRows)
      const goals = await siblingRows<{ goal_id: string }>(
        'subproject_id = $1',
        [subprojectId],
      )
      const len = goals.length
      const index = goals.findIndex((p) => p.goal_id === goalIdRef.current)
      const next = goals[(index + 1) % len]
      navigate({
        to:
          goalReportsInGoal ?
            `/data/projects/${projectId}/subprojects/${subprojectId}/goals/${next.goal_id}`
          : `/data/projects/${projectId}/subprojects/${subprojectId}/goals/${next.goal_id}/goal`,
      })
    } catch (error) {
      console.error(error)
    }
  }

  const toPrevious = async () => {
    try {
      // the list's order (see useSiblingRows)
      const goals = await siblingRows<{ goal_id: string }>(
        'subproject_id = $1',
        [subprojectId],
      )
      const len = goals.length
      const index = goals.findIndex((p) => p.goal_id === goalIdRef.current)
      const previous = goals[(index + len - 1) % len]
      navigate({
        to:
          goalReportsInGoal ?
            `/data/projects/${projectId}/subprojects/${subprojectId}/goals/${previous.goal_id}`
          : `/data/projects/${projectId}/subprojects/${subprojectId}/goals/${previous.goal_id}/goal`,
      })
    } catch (error) {
      console.error(error)
    }
  }

  return (
    <FormHeader
      title={formatMessage({ id: 'Ikw+kl', defaultMessage: 'Ziel' })}
      addRow={addRow}
      deleteRow={deleteRow}
      toNext={toNext}
      toPrevious={toPrevious}
      toNextDisabled={rowCount <= 1}
      toPreviousDisabled={rowCount <= 1}
      tableName="goal"
      siblings={
        <HistoryToggleButton
          historiesPath={`${goalBasePath}/histories`}
          formPath={formPath}
          historyTable="goals_history"
          rowIdField="goal_id"
          rowId={goalId}
        />
      }
    />
  )
}
