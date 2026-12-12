import { useParams, useNavigate } from '@tanstack/react-router'

import { createCheck } from '../modules/createRows.ts'
import { useRequestRowDelete } from '../modules/deleteRow.ts'
import { useChecksNavData } from '../modules/useChecksNavData.ts'
import { useRowSelection } from '../modules/useRowSelection.ts'
import { ListHeader } from '../components/ListHeader.tsx'
import { Row } from '../components/shared/Row.tsx'
import { LayerMenu } from '../components/shared/LayerMenu.tsx'
import { FilterButton } from '../components/shared/FilterButton.tsx'
import { ValidationBulkButton } from '../components/shared/ValidationBulkButton.tsx'
import { Loading } from '../components/shared/Loading.tsx'

import '../form.css'

export const Checks = ({ from }: { from: string }) => {
  const { projectId, subprojectId, placeId, placeId2 } = useParams({
    strict: false,
  })
  const navigate = useNavigate()

  const { loading, navData, isFiltered } = useChecksNavData({
    projectId: projectId!,
    subprojectId: subprojectId!,
    placeId: placeId!,
    placeId2,
  })
  const { navs, label, nameSingular } = navData

  const requestDelete = useRequestRowDelete()
  const selection = useRowSelection(
    navs.map((row) => row.id),
    (rowIds) =>
      requestDelete({ table: 'checks', rowIdName: 'check_id', rowIds }),
  )

  const add = async () => {
    const id = await createCheck({
      projectId: projectId!,
      placeId: (placeId2 ?? placeId)!,
    })
    if (!id) return
    navigate({
      to: id,
      params: (prev) => ({ ...prev, checkId: id }),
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
            <ValidationBulkButton
              table="checks"
              placeId={(placeId2 ?? placeId)!}
              shown={navs.map((row) => row.id)}
            />
            <LayerMenu
              table="checks"
              level={placeId2 ? 2 : 1}
              from={from}
            />
            <FilterButton isFiltered={isFiltered} />
          </>
        }
      />
      <div className="list-container">
        {loading ?
          <Loading />
        : navs.map(({ id, label, validation_mark }) => (
            <Row
              key={id}
              label={label ?? id}
              validationMark={validation_mark}
              to={id}
              onDelete={() =>
                requestDelete({
                  table: 'checks',
                  rowIdName: 'check_id',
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
