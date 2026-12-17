import { useParams, useNavigate } from '@tanstack/react-router'
import { useIntl } from 'react-intl'
import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useRef, useEffect } from 'react'

import { filterStringFromFilter } from '../../modules/filterStringFromFilter.ts'
import { useProjectOrderRow } from '../../modules/useProjectRowOrder.ts'
import type { TableRowFilter } from '../../store.ts'

import { createCheck } from '../../modules/createRows.ts'
import { siblingRecordPath } from '../../modules/siblingRecordPath.ts'
import { viewSiblingQuery } from '../../modules/tableViewRowOrder.ts'
import { FormHeader } from '../../components/FormHeader/index.tsx'
import { Geometry } from '../../components/FormMenu/Geometry.tsx'
import { HistoryToggleButton } from '../../components/shared/HistoryCompare/HistoryToggleButton.tsx'
import { useRequestRowDelete } from '../../modules/deleteRow.ts'

export const Header = ({
  autoFocusRef,
  from,
  allInline = false,
}: {
  autoFocusRef?: React.RefObject<HTMLInputElement | null>
  from: string
  allInline?: boolean
}) => {
  // works for plain checks and for checks of a filtered view
  const isForm = from.endsWith('/checks/$checkId_/check')
  const { formatMessage, locale } = useIntl()
  const { projectId, subprojectId, placeId, placeId2, tableViewId, checkId } =
    useParams({
      strict: false,
    })

  // names of the filtered view this check belongs to (if any)
  const resTableView = useLiveQuery(
    tableViewId ?
      `SELECT name_singular_de, name_singular_en, name_singular_fr, name_singular_it, filter, label_recipe, label_by, order_by FROM table_views WHERE table_view_id = $1`
    : `SELECT 1 WHERE false`,
    tableViewId ? [tableViewId] : [],
  )
  const lang = locale.split('-')[0]
  const tableView = resTableView?.rows?.[0] as
    Record<string, unknown> | undefined
  const checkTitle =
    (tableViewId &&
      ((tableView?.[`name_singular_${lang}`] as string | null) ??
        (tableView?.name_singular_de as string | null))) ||
    formatMessage({ id: 'ZCwpER', defaultMessage: 'Kontrolle' })

  const requestDelete = useRequestRowDelete()
  const navigate = useNavigate()

  const db = usePGlite()
  // without an order of its own the view takes its project's
  const project = useProjectOrderRow(projectId)

  // Keep a ref to the current checkId so it's always fresh in callbacks
  // without this users can only click toNext or toPrevious once
  const checkIdRef = useRef(checkId)
  useEffect(() => {
    checkIdRef.current = checkId
  }, [checkId])

  // the view's static filter narrows counts and sibling navigation
  const viewFilterString =
    tableViewId ?
      filterStringFromFilter((tableView?.filter ?? []) as TableRowFilter[])
    : ''
  const hasViewFilter = !!viewFilterString
  const siblings = () => {
    const { sql, params } = viewSiblingQuery(
      'checks',
      tableView,
      viewFilterString,
      (placeId2 ?? placeId)!,
      project,
    )
    return db.query<{ check_id: string }>(sql, params)
  }

  const basePath = `${placeId2 ? `/data/projects/${projectId}/subprojects/${subprojectId}/places/${placeId}/places/${placeId2}` : `/data/projects/${projectId}/subprojects/${subprojectId}/places/${placeId}`}${tableViewId ? `/table-views/${tableViewId}` : ''}/checks/${checkId}`

  const countRes = useLiveQuery(
    `SELECT COUNT(*) as count FROM checks WHERE place_id = $1${hasViewFilter ? ` AND (${viewFilterString})` : ''}`,
    [placeId2 ?? placeId],
  )
  const rowCount = (countRes?.rows?.[0]?.count as number) ?? 2

  const addRow = async () => {
    const id = await createCheck({
      projectId: projectId!,
      placeId: placeId2 ?? placeId!,
      tableViewId,
    })
    if (!id) return
    navigate({
      to: siblingRecordPath(basePath, id, allInline ? undefined : 'check'),
    })
    autoFocusRef?.current?.focus()
  }

  const deleteRow = () =>
    requestDelete({
      table: 'checks',
      rowIdName: 'check_id',
      rowId: checkId!,
      navigateTo: isForm ? ('../..' as '..') : '..',
    })

  const toSibling = async (direction: 1 | -1) => {
    try {
      const { rows: checks } = await siblings()
      const len = checks.length
      const index = checks.findIndex((p) => p.check_id === checkIdRef.current)
      if (index < 0) return
      const sibling = checks[(index + len + direction) % len]
      navigate({
        to: siblingRecordPath(
          basePath,
          sibling.check_id,
          isForm && !allInline ? 'check' : undefined,
        ),
      })
    } catch (error) {
      console.error('Error navigating to sibling check:', error)
    }
  }

  return (
    <FormHeader
      title={checkTitle}
      addRow={addRow}
      deleteRow={deleteRow}
      toNext={() => toSibling(1)}
      toPrevious={() => toSibling(-1)}
      toNextDisabled={rowCount <= 1}
      toPreviousDisabled={rowCount <= 1}
      tableName={checkTitle}
      formDesignTable={isForm ? 'checks' : undefined}
      siblings={
        <>
          <Geometry
            table="checks"
            rowId={checkId}
            level={placeId2 ? 2 : 1}
          />
          <HistoryToggleButton
            historiesPath={`${basePath}/histories`}
            formPath={`${basePath}/check`}
            historyTable="checks_history"
            rowIdField="check_id"
            rowId={checkId}
          />
        </>
      }
    />
  )
}
