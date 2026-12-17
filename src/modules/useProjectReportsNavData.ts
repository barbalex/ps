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

type Props = {
  projectId: string
}

type NavDataOpen = {
  id: string
  label: string
  count_unfiltered?: number
  count_filtered?: number
}[]

type NavDataClosed = {
  count_unfiltered: number
  count_filtered: number
}[]

export const useProjectReportsNavData = ({ projectId }: Props) => {
  const [openNodesSet] = useAtom(treeOpenNodesSetAtom)
  const location = useLocation()
  const { formatMessage } = useIntl()

  const parentArray = ['data', 'projects', projectId]
  const ownArray = [...parentArray, 'reports']
  // needs to work not only works for urlPath, for all opened paths!
  const isOpen = openNodesSet.has(ownArray.join('/'))

  const [filter] = useUrlFilter('projectReports')
  const filterString = filterStringFromFilter(filter)
  const isFiltered = !!filterString

  // the project's designed order (see useProjectRowOrder)
  const order = useProjectRowOrder('project_reports', projectId)
  const sql = spatialListQuery({
    open: isOpen,
    select: `project_report_id AS id, label, ${order.sourceColumns.join(', ')}`,
    from: 'project_reports',
    where: `project_id = '${projectId}'`,
    filter: filterString,
    orderBy: order.sql,
    listFieldsOnly: true,
  })
  const res = useLiveQuery(sql, isOpen ? order.params : [])

  const loading = res === undefined

  const navs = (res?.rows ?? []) as NavDataOpen | NavDataClosed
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
      id: 'bB0++E',
      defaultMessage: 'Projekt-Bericht',
    }),
    navs,
  }

  return { loading, navData, isFiltered }
}
