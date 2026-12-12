import { useParams, useNavigate } from '@tanstack/react-router'
import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useRef, useEffect } from 'react'

import { createSubproject } from '../../modules/createRows.ts'
import { FormHeader } from '../../components/FormHeader/index.tsx'
import { ChildGeometryMenu } from '../../components/shared/ChildGeometryMenu.tsx'
import { HistoryToggleButton } from '../../components/shared/HistoryCompare/HistoryToggleButton.tsx'
import { useRequestRowDelete } from '../../modules/deleteRow.ts'
import { ValidationQueueButton } from '../../components/shared/ValidationQueueButton.tsx'

export const Header = ({
  autoFocusRef,
  nameSingular = 'Subproject',
  from,
}: {
  autoFocusRef?: React.RefObject<HTMLInputElement | null>
  nameSingular?: string
  from: string
}) => {
  const isForm =
    from === '/data/projects/$projectId_/subprojects/$subprojectId_/subproject'
  const { projectId, subprojectId } = useParams({ strict: false })
  const navigate = useNavigate()
  const requestDelete = useRequestRowDelete()

  const db = usePGlite()
  const basePath = `/data/projects/${projectId}/subprojects/${subprojectId}`

  // Keep a ref to the current subprojectId so it's always fresh in callbacks
  // without this users can only click toNext or toPrevious once
  const subprojectIdRef = useRef(subprojectId)
  useEffect(() => {
    subprojectIdRef.current = subprojectId
  }, [subprojectId])

  const countRes = useLiveQuery(
    `SELECT COUNT(*) as count FROM subprojects WHERE project_id = '${projectId}'`,
  )
  const rowCount = Number(countRes?.rows?.[0]?.count ?? 2)

  const nameSingularLower = nameSingular?.toLowerCase?.()

  const addRow = async () => {
    const subprojectId = await createSubproject({ projectId: projectId! })
    navigate({
      to: '/data/projects/$projectId/subprojects/$subprojectId/subproject',
      params: { projectId: projectId!, subprojectId },
    })
    autoFocusRef?.current?.focus()
  }

  const deleteRow = () =>
    requestDelete({
      table: 'subprojects',
      rowIdName: 'subproject_id',
      rowId: subprojectId!,
      navigateTo: isForm ? ('../..' as '..') : '..',
    })

  const toNext = async () => {
    try {
      const res = await db.query(
        `SELECT subproject_id FROM subprojects WHERE project_id = $1 order by label`,
        [projectId],
      )
      const rows = res?.rows as { subproject_id: string }[]
      const len = rows.length
      const index = rows.findIndex(
        (p) => p.subproject_id === subprojectIdRef.current,
      )
      const next = rows[(index + 1) % len]
      navigate({
        to:
          isForm ?
            `../../${next.subproject_id}/subproject`
          : `../${next.subproject_id}`,
        params: (prev) => ({
          ...prev,
          subprojectId: next.subproject_id,
        }),
      })
    } catch (error) {
      console.error('Error navigating to next subproject:', error)
    }
  }

  const toPrevious = async () => {
    try {
      const res = await db.query(
        `SELECT subproject_id FROM subprojects WHERE project_id = $1 order by label`,
        [projectId],
      )
      const rows = res?.rows as { subproject_id: string }[]
      const len = rows.length
      const index = rows.findIndex(
        (p) => p.subproject_id === subprojectIdRef.current,
      )
      const previous = rows[(index + len - 1) % len]
      navigate({
        to:
          isForm ?
            `../../${previous.subproject_id}/subproject`
          : `../${previous.subproject_id}`,
        params: (prev) => ({
          ...prev,
          subprojectId: previous.subproject_id,
        }),
      })
    } catch (error) {
      console.error('Error navigating to previous subproject:', error)
    }
  }

  return (
    <FormHeader
      title={nameSingular}
      addRow={addRow}
      deleteRow={deleteRow}
      toNext={toNext}
      toPrevious={toPrevious}
      toNextDisabled={rowCount <= 1}
      toPreviousDisabled={rowCount <= 1}
      tableName={nameSingularLower}
      formDesignTable={isForm ? 'subprojects' : undefined}
      siblings={
        <>
          {projectId && subprojectId && (
            <ValidationQueueButton
              projectId={projectId}
              subprojectId={subprojectId}
            />
          )}
          {subprojectId && (
            <ChildGeometryMenu
              key={subprojectId}
              owner="subproject"
              id={subprojectId}
            />
          )}
          <HistoryToggleButton
            historiesPath={`${basePath}/histories`}
            formPath={`${basePath}/subproject`}
            historyTable="subprojects_history"
            rowIdField="subproject_id"
            rowId={subprojectId}
          />
        </>
      }
    />
  )
}
