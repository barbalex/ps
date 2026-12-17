import { useParams, useNavigate, useLocation } from '@tanstack/react-router'
import { useLiveQuery } from '@electric-sql/pglite-react'
import * as fluentUiReactComponents from '@fluentui/react-components'
const { Button } = fluentUiReactComponents
import {
  EyeRegular,
  PrintRegular,
  ArrowLeftRegular,
} from '@fluentui/react-icons'
import { useRef, useEffect } from 'react'
import { useIntl } from 'react-intl'

import { createProjectReport } from '../../modules/createRows.ts'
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
  const { projectId, projectReportId } = useParams({ strict: false })
  const basePath = `/data/projects/${projectId}/reports/${projectReportId}`
  const navigate = useNavigate()
  const location = useLocation()
  const requestDelete = useRequestRowDelete()
  const { formatMessage } = useIntl()

  const isPrintView = location.pathname.endsWith('/print')

  const onClickPdf = () =>
    navigate({
      to: './print',
      params: (prev: Record<string, string | undefined>) => prev,
    } as unknown as Parameters<typeof navigate>[0])

  const onClickPrint = () => window.print()

  const onClickBack = () =>
    navigate({
      to: '..',
      params: (prev: Record<string, string | undefined>) => prev,
    })

  // the reports in the order their list shows them
  const siblingRows = useSiblingRows('project_reports', projectId)

  // Keep a ref to the current projectReportId so it's always fresh in callbacks
  // without this users can only click toNext or toPrevious once
  const projectReportIdRef = useRef(projectReportId)
  useEffect(() => {
    projectReportIdRef.current = projectReportId
  }, [projectReportId])

  const countRes = useLiveQuery(
    `SELECT COUNT(*) as count FROM project_reports WHERE project_id = '${projectId}'`,
  )
  const rowCount = Number(countRes?.rows?.[0]?.count ?? 2)

  const addRow = async () => {
    const id = await createProjectReport({ projectId: projectId! })
    if (!id) return
    navigate({
      to: `../${id}`,
      params: (prev) => ({
        ...prev,
        projectReportId: id,
      }),
    })
    autoFocusRef?.current?.focus()
  }

  const deleteRow = () =>
    requestDelete({
      table: 'project_reports',
      rowIdName: 'project_report_id',
      rowId: projectReportId!,
      navigateTo: '..',
    })

  const toNext = async () => {
    try {
      // the list's order (see useSiblingRows)
      const rows = await siblingRows<{ project_report_id: string }>(
        'project_id = $1',
        [projectId],
      )
      const len = rows.length
      const index = rows.findIndex(
        (p) => p.project_report_id === projectReportIdRef.current,
      )
      const next = rows[(index + 1) % len]
      navigate({
        to: `../${next.project_report_id}`,
        params: (prev) => ({
          ...prev,
          projectReportId: next.project_report_id,
        }),
      })
    } catch (error) {
      console.error(error)
    }
  }

  const toPrevious = async () => {
    try {
      // the list's order (see useSiblingRows)
      const rows = await siblingRows<{ project_report_id: string }>(
        'project_id = $1',
        [projectId],
      )
      const len = rows.length
      const index = rows.findIndex(
        (p) => p.project_report_id === projectReportIdRef.current,
      )
      const previous = rows[(index + len - 1) % len]
      navigate({
        to: `../${previous.project_report_id}`,
        params: (prev) => ({
          ...prev,
          projectReportId: previous.project_report_id,
        }),
      })
    } catch (error) {
      console.error(error)
    }
  }

  const siblings =
    isPrintView ?
      <>
        <Button
          icon={<ArrowLeftRegular />}
          onClick={onClickBack}
          title={formatMessage({
            id: 'bB3EfG',
            defaultMessage: 'Zurück zum Bericht',
          })}
        />
        <Button
          icon={<PrintRegular />}
          onClick={onClickPrint}
          title={formatMessage({ id: 'bB5IjK', defaultMessage: 'Drucken' })}
        />
      </>
    : <>
        <Button
          icon={<EyeRegular />}
          onClick={onClickPdf}
          title={formatMessage({
            id: 'bB2DeF',
            defaultMessage: 'Bericht-Vorschau',
          })}
        />
        <HistoryToggleButton
          historiesPath={`${basePath}/histories`}
          formPath={basePath}
          historyTable="project_reports_history"
          rowIdField="project_report_id"
          rowId={projectReportId}
        />
      </>

  return (
    <FormHeader
      title={
        isPrintView ?
          formatMessage({
            id: 'bB1CdE',
            defaultMessage: 'Projekt-Bericht Druckvorschau',
          })
        : formatMessage({ id: 'bB0++E', defaultMessage: 'Projekt-Bericht' })
      }
      addRow={addRow}
      deleteRow={deleteRow}
      toNext={toNext}
      toPrevious={toPrevious}
      toNextDisabled={rowCount <= 1}
      toPreviousDisabled={rowCount <= 1}
      tableName="project report"
      siblings={siblings}
    />
  )
}
