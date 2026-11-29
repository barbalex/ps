import { useParams, useNavigate } from '@tanstack/react-router'

import { createGoalReport } from '../modules/createRows.ts'
import { useRequestRowDelete } from '../modules/deleteRow.ts'
import { useGoalReportsNavData } from '../modules/useGoalReportsNavData.ts'
import { useRowSelection } from '../modules/useRowSelection.ts'
import { ListHeader } from '../components/ListHeader.tsx'
import { Row } from '../components/shared/Row.tsx'
import { Loading } from '../components/shared/Loading.tsx'
import '../form.css'

export const GoalReports = ({ hideHeader = false }) => {
  const { projectId, subprojectId, goalId } = useParams({ strict: false })
  const navigate = useNavigate()
  const reportsBaseUrl = `/data/projects/${projectId}/subprojects/${subprojectId}/goals/${goalId}/reports`

  const { loading, navData } = useGoalReportsNavData({
    projectId: projectId!,    subprojectId: subprojectId!,    goalId: goalId!,  })
  const { navs, label, nameSingular } = navData

  const requestDelete = useRequestRowDelete()
  const selection = useRowSelection(
    navs.map((row) => row.id),
    (rowIds) =>
      requestDelete({
        table: 'goal_reports',
        rowIdName: 'goal_report_id',
        rowIds,
      }),
  )
  // without the header there is no selection bar to delete or clear a selection
  const canSelect = !hideHeader

  const add = async () => {
    const id = await createGoalReport({
      projectId: projectId!,      goalId: goalId!,    })

    if (!id) return

    navigate({ to: `${reportsBaseUrl}/${id}/` })
  }

  return (
    <div className="list-view">
      {!hideHeader && (
        <ListHeader
          label={label}
          nameSingular={nameSingular}
          addRow={add}
          selection={selection}
        />
      )}
      <div className="list-container">
        {loading ?
          <Loading />
        : navs.map(({ id, label }) => (
            <Row
              key={id}
              label={label ?? id}
              to={`${reportsBaseUrl}/${id}/`}
              onDelete={() =>
                requestDelete({
                  table: 'goal_reports',
                  rowIdName: 'goal_report_id',
                  rowId: id,
                })
              }
              isSelected={canSelect && selection.selected.has(id)}
              onSelect={
                canSelect ? (shiftKey) => selection.toggle(id, shiftKey) : undefined
              }
              isSelectionDeleting={selection.isDeleting}
            />
          ))
        }
      </div>
    </div>
  )
}
