import { useParams, useNavigate } from '@tanstack/react-router'
import { useLiveQuery } from '@electric-sql/pglite-react'
import { useRef, useEffect } from 'react'
import { useIntl } from 'react-intl'

import { createActionReport } from '../../modules/createRows.ts'
import { siblingRecordPath } from '../../modules/siblingRecordPath.ts'
import { useSiblingRows } from '../../modules/useProjectRowOrder.ts'
import { FormHeader } from '../../components/FormHeader/index.tsx'
import { HistoryToggleButton } from '../../components/shared/HistoryCompare/HistoryToggleButton.tsx'
import { useRequestRowDelete } from '../../modules/deleteRow.ts'

export const Header = ({
  autoFocusRef,
}: {
  autoFocusRef?: React.RefObject<HTMLInputElement | null>
  from?: string
}) => {
  const { projectId, subprojectId, placeId, placeId2, actionReportId } =
    useParams({ strict: false })
  const navigate = useNavigate()
  const requestDelete = useRequestRowDelete()
  const { formatMessage } = useIntl()

  // the action reports in the order their list shows them
  const siblingRows = useSiblingRows('action_reports', projectId)

  const actionReportIdRef = useRef(actionReportId)
  useEffect(() => {
    actionReportIdRef.current = actionReportId
  }, [actionReportId])

  const combinedRes = useLiveQuery(
    `SELECT (SELECT COUNT(*) FROM action_reports WHERE place_id = $1) AS count
    FROM place_levels pl
    WHERE pl.project_id = $2 AND pl.level = $3`,
    [placeId2 ?? placeId, projectId, placeId2 ? 2 : 1],
  )
  const rowCount = Number(combinedRes?.rows?.[0]?.count ?? 2)

  const title = formatMessage({
    id: 'YMGqLf',
    defaultMessage: 'Massnahmen-Bericht',
  })
  const basePath =
    placeId2 ?
      `/data/projects/${projectId}/subprojects/${subprojectId}/places/${placeId}/places/${placeId2}/action-reports/${actionReportId}`
    : `/data/projects/${projectId}/subprojects/${subprojectId}/places/${placeId}/action-reports/${actionReportId}`

  const addRow = async () => {
    const id = await createActionReport({
      projectId: projectId!,
      placeId: (placeId2 ?? placeId)!,
    })
    if (!id) return
    navigate({ to: siblingRecordPath(basePath, id) })
    autoFocusRef?.current?.focus()
  }

  const deleteRow = () =>
    requestDelete({
      table: 'action_reports',
      rowIdName: 'place_action_report_id',
      rowId: actionReportId!,
      navigateTo: '..',
    })

  const toNext = async () => {
    try {
      // the list's order (see useSiblingRows)
      const placeReports = await siblingRows<{
        place_action_report_id: string
      }>('place_id = $1', [placeId2 ?? placeId])
      const len = placeReports.length
      const index = placeReports.findIndex(
        (p) => p.place_action_report_id === actionReportIdRef.current,
      )
      const next = placeReports[(index + 1) % len]
      navigate({
        to: `../${next.place_action_report_id}`,
        params: (prev) => ({
          ...prev,
          actionReportId: next.place_action_report_id,
        }),
      })
    } catch (error) {
      console.error(error)
    }
  }

  const toPrevious = async () => {
    try {
      // the list's order (see useSiblingRows)
      const placeReports = await siblingRows<{
        place_action_report_id: string
      }>('place_id = $1', [placeId2 ?? placeId])
      const len = placeReports.length
      const index = placeReports.findIndex(
        (p) => p.place_action_report_id === actionReportIdRef.current,
      )
      const previous = placeReports[(index + len - 1) % len]
      navigate({
        to: `../${previous.place_action_report_id}`,
        params: (prev) => ({
          ...prev,
          actionReportId: previous.place_action_report_id,
        }),
      })
    } catch (error) {
      console.error(error)
    }
  }

  return (
    <FormHeader
      title={title}
      addRow={addRow}
      deleteRow={deleteRow}
      toNext={toNext}
      toPrevious={toPrevious}
      toNextDisabled={rowCount <= 1}
      toPreviousDisabled={rowCount <= 1}
      tableName="place action report"
      siblings={
        <HistoryToggleButton
          historiesPath={`${basePath}/histories`}
          formPath={`${basePath}/report`}
          historyTable="action_reports_history"
          rowIdField="place_action_report_id"
          rowId={actionReportId}
        />
      }
    />
  )
}
