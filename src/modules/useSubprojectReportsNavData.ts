import { useUrlFilter } from './useUrlFilter.ts'
import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'
import { useLocation } from '@tanstack/react-router'
import { isEqual } from 'es-toolkit'
import { useIntl } from 'react-intl'

import { filterStringFromFilter } from './filterStringFromFilter.ts'
import { buildNavLabel } from './buildNavLabel.ts'
import { useProjectRowOrder } from './useProjectRowOrder.ts'
import { spatialListQuery } from './spatialListQuery.ts'
import { treeOpenNodesSetAtom } from '../store.ts'
import { validationMarkSql, type ValidationMark } from './validationAccess.ts'
import { useSubprojectValidationCounts } from './useSubprojectValidationCounts.ts'

type Props = {
  projectId: string
  subprojectId: string
  forceRows?: boolean
}

type NavDataOpen = {
  id: string
  label: string
  validation_mark?: ValidationMark
  count_unfiltered: number
  count_filtered: number
}

type NavDataClosed = {
  count_unfiltered: number
  count_filtered: number
}

export const useSubprojectReportsNavData = ({
  projectId,
  subprojectId,
  forceRows = false,
}: Props) => {
  const [openNodesSet] = useAtom(treeOpenNodesSetAtom)
  const location = useLocation()
  const { formatMessage } = useIntl()
  const validationCounts = useSubprojectValidationCounts(
    'subproject_reports',
    subprojectId,
  )

  const parentArray = [
    'data',
    'projects',
    projectId,
    'subprojects',
    subprojectId,
  ]
  const ownArray = [...parentArray, 'reports']
  // needs to work not only works for urlPath, for all opened paths!
  const isOpen = openNodesSet.has(ownArray.join('/'))

  const [filter] = useUrlFilter('subprojectReports')
  const filterString = filterStringFromFilter(
    filter as Record<string, unknown> & typeof filter,
    '',
  )
  const isFiltered = !!filterString

  // the project's designed order (see useProjectRowOrder)
  const order = useProjectRowOrder('subproject_reports', projectId)
  const open = isOpen || forceRows
  const sql = spatialListQuery({
    open,
    select: `subproject_report_id AS id, label, ${validationMarkSql('subproject_reports')} AS validation_mark, ${order.sourceColumns.join(', ')}`,
    from: 'subproject_reports',
    where: `subproject_id = '${subprojectId}'`,
    filter: filterString,
    orderBy: order.sql,
    listFieldsOnly: true,
  })
  const res = useLiveQuery(sql, open ? order.params : [])

  const loading = res === undefined

  const navs = (res?.rows ?? []) as NavDataOpen[] | NavDataClosed[]
  const countUnfiltered = navs[0]?.count_unfiltered ?? 0
  const countFiltered = navs[0]?.count_filtered ?? 0

  const parentUrl = `/${parentArray.join('/')}`
  const ownUrl = `/${ownArray.join('/')}`
  const urlPath = location.pathname.split('/').filter((p) => p !== '')
  const isInActiveNodeArray = ownArray.every((part, i) => urlPath[i] === part)
  const isActive = isEqual(urlPath, ownArray)

  const navData = {
    isInActiveNodeArray,
    isActive,
    isOpen,
    parentUrl,
    ownArray,
    urlPath,
    ownUrl,
    label: buildNavLabel({
      loading,
      isFiltered,
      countFiltered,
      countUnfiltered,
      namePlural: formatMessage({ id: 'CiJ0SG', defaultMessage: 'Berichte' }),
    }),
    nameSingular: formatMessage({
      id: 'OGDgRl',
      defaultMessage: 'Teilprojekt-Bericht',
    }),
    navs,
    validation_counts: validationCounts,
  }

  return { loading, navData, isFiltered }
}
