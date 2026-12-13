import { useParams, useNavigate } from '@tanstack/react-router'

import { createGoal } from '../modules/createRows.ts'
import { useRequestRowDelete } from '../modules/deleteRow.ts'
import { useGoalsNavData } from '../modules/useGoalsNavData.ts'
import { useRowSelection } from '../modules/useRowSelection.ts'
import { ListHeader } from '../components/ListHeader.tsx'
import { Row } from '../components/shared/Row.tsx'
import { FilterButton } from '../components/shared/FilterButton.tsx'
import { Loading } from '../components/shared/Loading.tsx'
import { ValidationRecordsBulkButton } from '../components/shared/ValidationBulkButton.tsx'
import type { ValidationMark } from '../modules/validationAccess.ts'
import '../form.css'

export const Goals = () => {
  const { projectId, subprojectId } = useParams({ strict: false })
  const navigate = useNavigate()

  const { loading, navData, isFiltered } = useGoalsNavData({
    forceRows: true,
    projectId: projectId!,
    subprojectId: subprojectId!,
  })
  const { navs, label, nameSingular } = navData

  const requestDelete = useRequestRowDelete()
  const selection = useRowSelection(
    (navs as { id: string }[]).map((row) => row.id),
    (rowIds) => requestDelete({ table: 'goals', rowIdName: 'goal_id', rowIds }),
  )

  const add = async () => {
    const id = await createGoal({
      projectId: projectId!,
      subprojectId: subprojectId!,
    })
    if (!id) return
    navigate({
      to: id,
      params: (prev) => ({ ...prev, goalId: id }),
    })
  }

  return (
    <div className="list-view">
      <ListHeader
        label={label}
        nameSingular={nameSingular}
        addRow={add}
        selection={selection}
        menus={
          <>
            <ValidationRecordsBulkButton
              records={(navs as { id: string }[]).map(({ id }) => ({
                table_name: 'goals',
                row_id: id,
              }))}
            />
            <FilterButton isFiltered={isFiltered} />
          </>
        }
      />
      <div className="list-container">
        {loading ?
          <Loading />
        : (
            navs as {
              id: string
              label: string | null
              validation_mark?: ValidationMark
            }[]
          ).map(({ id, label, validation_mark }) => (
            <Row
              key={id}
              label={label ?? id}
              validationMark={validation_mark}
              to={id}
              onDelete={() =>
                requestDelete({
                  table: 'goals',
                  rowIdName: 'goal_id',
                  rowId: id,
                })
              }
              isSelected={selection.selected.has(id)}
              onSelect={(shiftKey) => selection.toggle(id, shiftKey)}
              isSelectionDeleting={selection.isDeleting}
            />
          ))
        }
      </div>
    </div>
  )
}
