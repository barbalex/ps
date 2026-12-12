import { useParams, useNavigate } from '@tanstack/react-router'
import { useAtomValue, useSetAtom } from 'jotai'
import { useLiveQuery, usePGlite } from '@electric-sql/pglite-react'
import type { PGlite } from '@electric-sql/pglite'
import { useRef, useEffect, useState } from 'react'
import { Button } from '@fluentui/react-components'
import { useIntl } from 'react-intl'

import { FormHeader } from '../../components/FormHeader/index.tsx'
import { HistoryToggleButton } from '../../components/shared/HistoryCompare/HistoryToggleButton.tsx'
import { DesigningButton } from './DesigningButton.tsx'
import { Geometry } from '../../components/FormMenu/Geometry.tsx'
import { ChildGeometryMenu } from '../../components/shared/ChildGeometryMenu.tsx'
import { useMayDesignProject } from '../../modules/useMayDesignProject.ts'
import { useMayConfigureValidation } from '../../modules/useMayValidatePlace.ts'
import { ValidationSettingsDialog } from '../../components/shared/ValidationSettings.tsx'
import { ProjectAreaFilterMenu } from '../../components/shared/ProjectAreaFilter.tsx'
import { ExportDumpButton } from '../projectDump/ExportDumpButton.tsx'
import {
  addOperationAtom,
  addNotificationAtom,
  userIdAtom,
} from '../../store.ts'
import { useAddProject } from '../../modules/useAddProject.ts'
import { checkWritePermission } from '../../modules/checkWritePermission.ts'

interface Props {
  autoFocusRef?: React.RefObject<HTMLInputElement | null>
  from: string
  // label is passed in from List
  label?: string
}

// add this only if user's account equals the account of the project
export const Header = ({ autoFocusRef, from, label }: Props) => {
  const { formatMessage } = useIntl()
  const isForm =
    from === '/data/projects/$projectId_/project' ||
    from === '/data/projects/$projectId_'
  const { projectId } = useParams({ strict: false })
  const basePath = `/data/projects/${projectId}`
  const navigate = useNavigate()
  const addOperation = useSetAtom(addOperationAtom)
  const addNotification = useSetAtom(addNotificationAtom)
  const userId = useAtomValue(userIdAtom)
  const mayDesign = useMayDesignProject(projectId)
  const mayConfigure = useMayConfigureValidation(projectId)
  const [validationOpen, setValidationOpen] = useState(false)

  const countRes = useLiveQuery(`SELECT COUNT(*) as count FROM projects`)
  const rowCount = (countRes?.rows?.[0]?.count as number | undefined) ?? 2

  const db = usePGlite()

  // Keep a ref to the current projectId so it's always fresh in callbacks
  // without this users can only click toNext or toPrevious once
  const projectIdRef = useRef(projectId)
  useEffect(() => {
    projectIdRef.current = projectId
  }, [projectId])

  const addRow = useAddProject((project_id) => {
    navigate({
      to: '/data/projects/$projectId/project',
      params: { projectId: project_id },
    })
    autoFocusRef?.current?.focus()
  })

  const deleteRow = async () => {
    try {
      const prevRes = await db.query(
        `SELECT * FROM projects WHERE project_id = $1`,
        [projectId],
      )
      const prev = (prevRes?.rows?.[0] ?? {}) as Record<string, unknown>
      // checked BEFORE the local delete: its cascade removes the project's
      // role rows, after which addOperation's check would find no role and
      // refuse — leaving the project gone locally but present on the server
      if (userId) {
        const { allowed, userRole } = await checkWritePermission(
          db as unknown as PGlite,
          userId,
          'projects',
          prev,
          'delete',
        )
        if (!allowed) {
          addNotification({
            title: 'Insufficient permissions',
            body:
              userRole ?
                `Your role '${userRole}' does not allow deleting this project. Writer or higher is required.`
              : 'You do not have write access to this project.',
            intent: 'error',
            duration: 10000,
          })
          return
        }
      }
      await db.query(`DELETE FROM projects WHERE project_id = $1`, [projectId])
      addOperation({
        table: 'projects',
        rowIdName: 'project_id',
        rowId: projectId,
        operation: 'delete',
        prev,
        // the role rows are gone locally by now: the check above was it
        skipPermissionCheck: true,
      })
      navigate({ to: isForm ? ('../../..' as '..') : ('../..' as '..') })
    } catch (error) {
      console.error(error)
    }
  }

  const toNext = async () => {
    try {
      const res = await db.query<{ project_id: string }>(
        `SELECT project_id FROM projects order by label`,
      )
      const rows = res?.rows
      const len = rows.length
      const index = rows.findIndex((p) => p.project_id === projectIdRef.current)
      const next = rows[(index + 1) % len]
      navigate({
        to:
          isForm ? `../../${next.project_id}/project` : `../${next.project_id}`,
        params: { projectId: next.project_id },
      })
    } catch (error) {
      console.error(error)
    }
  }

  const toPrevious = async () => {
    try {
      const res = await db.query<{ project_id: string }>(
        `SELECT project_id FROM projects order by label`,
      )
      const rows = res?.rows
      const len = rows.length
      const index = rows.findIndex((p) => p.project_id === projectIdRef.current)
      const previous = rows[(index + len - 1) % len]
      navigate({
        to:
          isForm ?
            `../../${previous.project_id}/project`
          : `../${previous.project_id}`,
        params: { projectId: previous.project_id },
      })
    } catch (error) {
      console.error(error)
    }
  }

  return (
    <>
      <FormHeader
        title={
          label ?? formatMessage({ id: 'fz2AhZ', defaultMessage: 'Projekt' })
        }
        addRow={addRow}
        deleteRow={deleteRow}
        toNext={toNext}
        toPrevious={toPrevious}
        toNextDisabled={rowCount <= 1}
        toPreviousDisabled={rowCount <= 1}
        tableName="project"
        siblings={
          <>
            {projectId && <ProjectAreaFilterMenu projectId={projectId} />}
            {mayDesign && <DesigningButton />}
            {mayConfigure && projectId && (
              <Button onClick={() => setValidationOpen(true)}>
                {formatMessage({
                  id: 'validationSettings',
                  defaultMessage: 'Validierung konfigurieren',
                })}
              </Button>
            )}
            <Geometry
              table="projects"
              rowId={projectId}
              editable={mayDesign}
            />
            {projectId && (
              <ChildGeometryMenu
                key={projectId}
                owner="project"
                id={projectId}
              />
            )}
            {projectId && <ExportDumpButton projectId={projectId} />}
            <HistoryToggleButton
              historiesPath={`${basePath}/histories`}
              formPath={`${basePath}/project`}
              historyTable="projects_history"
              rowIdField="project_id"
              rowId={projectId}
            />
          </>
        }
      />
      {/* outside the menu bar: there a dialog would count as a button and
        vanish with the overflow menu */}
      {validationOpen && projectId && (
        <ValidationSettingsDialog
          projectId={projectId}
          onClose={() => setValidationOpen(false)}
        />
      )}
    </>
  )
}
