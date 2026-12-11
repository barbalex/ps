import { useParams, useNavigate } from '@tanstack/react-router'
import { usePGlite } from '@electric-sql/pglite-react'
import { useRef, useEffect } from 'react'

import { createPlace } from '../../modules/createRows.ts'
import { ensurePlacesLayer } from '../../modules/ensurePlacesLayer.ts'
import { useNavRollups } from '../../modules/navRollupsContext.ts'
import { placeRowOrder } from '../../modules/rowOrder.ts'
import { siblingRecordPath } from '../../modules/siblingRecordPath.ts'
import { FormHeader } from '../../components/FormHeader/index.tsx'
import { Geometry } from '../../components/FormMenu/Geometry.tsx'
import { ChildGeometryMenu } from '../../components/shared/ChildGeometryMenu.tsx'
import { HistoryToggleButton } from '../../components/shared/HistoryCompare/HistoryToggleButton.tsx'
import { useRequestRowDelete } from '../../modules/deleteRow.ts'

interface Props {
  autoFocusRef?: React.RefObject<HTMLInputElement | null>
  from: string
  nameSingular: string
  namePlural: string
}

export const Header = ({ autoFocusRef, from, nameSingular }: Props) => {
  const isForm =
    from ===
      '/data/projects/$projectId_/subprojects/$subprojectId_/places/$placeId_/place' ||
    from ===
      '/data/projects/$projectId_/subprojects/$subprojectId_/places/$placeId_/places/$placeId2_/place' ||
    from ===
      '/data/projects/$projectId_/subprojects/$subprojectId_/places/$placeId_' ||
    from ===
      '/data/projects/$projectId_/subprojects/$subprojectId_/places/$placeId_/places/$placeId2_'
  const requestDelete = useRequestRowDelete()
  const navigate = useNavigate()
  const { projectId, subprojectId, placeId, placeId2 } = useParams({ strict: false })

  const db = usePGlite()
  const rollups = useNavRollups()
  const order = placeRowOrder(
    rollups.placeLevel(projectId!, placeId2 ? 2 : 1)?.order_by,
    rollups.projectRow(projectId!)?.places_order_by,
  )
  const siblings = () => db.query<{ place_id: string }>(
    `SELECT place_id FROM places
     WHERE subproject_id = $${order.params.length + 1}
       AND parent_id IS NOT DISTINCT FROM $${order.params.length + 2}::uuid
     ORDER BY ${order.sql}`,
    [...order.params, subprojectId, placeId2 ? placeId : null],
  )
  const basePath = placeId2
    ? `/data/projects/${projectId}/subprojects/${subprojectId}/places/${placeId}/places/${placeId2}`
    : `/data/projects/${projectId}/subprojects/${subprojectId}/places/${placeId}`

  // Keep a ref to the current placeId so it's always fresh in callbacks
  // without this users can only click toNext or toPrevious once
  const placeIdRef = useRef(placeId2 ?? placeId)
  useEffect(() => {
    placeIdRef.current = placeId2 ?? placeId
  }, [placeId, placeId2])

  const addRow = async () => {
    const newPlaceId = await createPlace({
      projectId: projectId!,
      subprojectId: subprojectId!,
      parentId: placeId2 ? placeId! : null,
      level: placeId2 ? 2 : 1,
    })

    await ensurePlacesLayer(projectId!, placeId2 ? 2 : 1)

    navigate({ to: siblingRecordPath(basePath, newPlaceId, 'place') })
    autoFocusRef?.current?.focus()
  }

  const deleteRow = () =>
    requestDelete({
      table: 'places',
      rowIdName: 'place_id',
      rowId: (placeId2 ?? placeId)!,
      navigateTo: isForm ? ('../..' as '..') : '..',
    })

  const toSibling = async (direction: 1 | -1) => {
    try {
      const { rows: placeIds } = await siblings()
      const len = placeIds.length
      const index = placeIds.findIndex((p) => p.place_id === placeIdRef.current)
      if (index < 0) return
      const sibling = placeIds[(index + len + direction) % len]
      navigate({ to: siblingRecordPath(basePath, sibling.place_id, isForm ? 'place' : undefined) })
    } catch (error) {
      console.error(error)
    }
  }

  return (
    <FormHeader
      title={nameSingular ?? 'Place'}
      addRow={addRow}
      deleteRow={deleteRow}
      toNext={() => toSibling(1)}
      toPrevious={() => toSibling(-1)}
      tableName={nameSingular}
      formDesignTable={isForm ? 'places' : undefined}
      siblings={
        <>
          <Geometry
            table="places"
            rowId={placeId2 ?? placeId}
            level={placeId2 ? 2 : 1}
          />
          {placeId && (
            <ChildGeometryMenu key={placeId2 ?? placeId} owner="place" id={placeId2 ?? placeId} />
          )}
          <HistoryToggleButton
            historiesPath={`${basePath}/histories`}
            formPath={`${basePath}/place`}
            historyTable="places_history"
            rowIdField="place_id"
            rowId={placeId2 ?? placeId}
          />
        </>
      }
    />
  )
}
