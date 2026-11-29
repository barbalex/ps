import { useParams, useNavigate } from '@tanstack/react-router'

import { createPlace, createVectorLayer } from '../modules/createRows.ts'
import { useRequestRowDelete } from '../modules/deleteRow.ts'
import { ListHeader } from '../components/ListHeader.tsx'
import { Row } from '../components/shared/Row.tsx'
import { LayerMenu } from '../components/shared/LayerMenu.tsx'
import { FilterButton } from '../components/shared/FilterButton.tsx'
import { GeometryListTools } from '../components/shared/GeometryImport.tsx'
import { ListRecordImport } from '../components/shared/ListRecordImport.tsx'
import { Loading } from '../components/shared/Loading.tsx'
import { usePlacesNavData } from '../modules/usePlacesNavData.ts'
import { useRowSelection } from '../modules/useRowSelection.ts'

import '../form.css'

type Props = {
  from:
    | '/data/projects/$projectId_/subprojects/$subprojectId_/places/'
    | '/data/projects/$projectId_/subprojects/$subprojectId_/places/$placeId_/places/'
}

// mirrors the open-state row shape selected in usePlacesNavData
type NavDataOpen = {
  id: string
  label: string | null
}[]

export const Places = ({ from }: Props) => {
  const navigate = useNavigate()
  const { projectId, subprojectId, placeId } = useParams({ strict: false }) as {
    projectId: string
    subprojectId: string
    placeId?: string
  }

  const { loading, navData, isFiltered } = usePlacesNavData({
    projectId,
    subprojectId,
    placeId,
  })
  const { navs, label, nameSingular, namePlural } = navData

  const requestDelete = useRequestRowDelete()
  const selection = useRowSelection(
    (navs as NavDataOpen).map((row) => row.id),
    (rowIds) =>
      requestDelete({ table: 'places', rowIdName: 'place_id', rowIds }),
  )

  const add = async () => {
    const placeIdNew = await createPlace({
      projectId,
      subprojectId,
      parentId: placeId ?? null,
      level: placeId ? 2 : 1,
    })
    if (!placeIdNew) return

    await createVectorLayer({
      projectId,
      type: 'own',
      ownTable: 'places',
      ownTableLevel: placeId ? 2 : 1,
      name: placeId ? 'places_2' : 'places_1',
    })

    navigate({
      to: `${placeIdNew}/place`,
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
            <LayerMenu
              table="places"
              level={placeId ? 2 : 1}
              placeNamePlural={namePlural}
              from={from}
            />
            <FilterButton isFiltered={isFiltered} />
            <GeometryListTools table="places" rowIds={(navs as NavDataOpen).map((row) => row.id)} />
            <ListRecordImport projectId={projectId} subprojectId={subprojectId} parentId={placeId} plural={namePlural} />
          </>
        }
      />
      <div className="list-container">
        {loading ?
          <Loading />
        : (navs as NavDataOpen).map(({ id, label }) => (
            <Row
              key={id}
              to={id}
              label={label ?? id}
              onDelete={() =>
                requestDelete({ table: 'places', rowIdName: 'place_id', rowId: id })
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
