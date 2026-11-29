import { useParams, useNavigate } from '@tanstack/react-router'

import { createCheckReport } from '../modules/createRows.ts'
import { useRequestRowDelete } from '../modules/deleteRow.ts'
import { ListHeader } from '../components/ListHeader.tsx'
import { Row } from '../components/shared/Row.tsx'
import { FilterButton } from '../components/shared/FilterButton.tsx'
import { Loading } from '../components/shared/Loading.tsx'
import { useCheckReportsNavData } from '../modules/useCheckReportsNavData.ts'
import { useRowSelection } from '../modules/useRowSelection.ts'
import '../form.css'

export const CheckReports = (_: { from?: string }) => {
  const { projectId, subprojectId, placeId, placeId2 } = useParams({
    strict: false,
  })
  const navigate = useNavigate()

  const { loading, navData, isFiltered } = useCheckReportsNavData({
    projectId: projectId!,
    subprojectId: subprojectId!,
    placeId: placeId!,
    placeId2,
  })
  const { navs, label, nameSingular } = navData

  const requestDelete = useRequestRowDelete()
  const selection = useRowSelection(
    (navs as { id: string }[]).map((row) => row.id),
    (rowIds) =>
      requestDelete({
        table: 'check_reports',
        rowIdName: 'place_check_report_id',
        rowIds,
      }),
  )

  const add = async () => {
    const id = await createCheckReport({
      projectId: projectId!,
      placeId: placeId2 ?? placeId!,
    })
    if (!id) return
    navigate({
      to: id,
      params: (prev) => ({ ...prev, checkReportId: id }),
    })
  }

  return (
    <div className="list-view">
      <ListHeader
        label={label}
        nameSingular={nameSingular}
        addRow={add}
        selection={selection}
        menus={<FilterButton isFiltered={isFiltered} />}
      />
      <div className="list-container">
        {loading ? (
          <Loading />
        ) : (
          navs.map(({ id, label }) => (
            <Row
              key={id}
              to={id}
              label={label ?? id}
              onDelete={() =>
                requestDelete({
                  table: 'check_reports',
                  rowIdName: 'place_check_report_id',
                  rowId: id,
                })
              }
              isSelected={selection.selected.has(id)}
              onSelect={(shiftKey) => selection.toggle(id, shiftKey)}
              isSelectionDeleting={selection.isDeleting}
            />
          ))
        )}
      </div>
    </div>
  )
}
