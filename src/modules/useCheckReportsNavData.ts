import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'
import { useLocation } from '@tanstack/react-router'
import { isEqual } from 'es-toolkit'
import { useIntl } from 'react-intl'

import { useUrlFilter } from './useUrlFilter.ts'
import { filterStringFromFilter } from './filterStringFromFilter.ts'
import { buildNavLabel } from './buildNavLabel.ts'
import { useProjectRowOrder } from './useProjectRowOrder.ts'
import { spatialListQuery } from './spatialListQuery.ts'
import { treeOpenNodesSetAtom } from '../store.ts'
import { usePlaceValidationCounts } from './usePlaceValidationCounts.ts'
import { type ValidationMark, validationMarkSql } from './validationAccess.ts'

type Props = {
  projectId: string
  subprojectId: string
  placeId: string
  placeId2?: string
}

type NavDataOpen = {
  id: string
  label: string
  validation_mark?: ValidationMark
  count_unfiltered?: number
  count_filtered?: number
}[]

type NavDataClosed = {
  count_unfiltered: number
  count_filtered: number
}[]

export const useCheckReportsNavData = ({
  projectId,
  subprojectId,
  placeId,
  placeId2,
}: Props) => {
  const [openNodesSet] = useAtom(treeOpenNodesSetAtom)
  const location = useLocation()
  const { formatMessage } = useIntl()

  const parentArray = [
    'data',
    'projects',
    projectId,
    'subprojects',
    subprojectId,
    'places',
    placeId,
    ...(placeId2 ? ['places', placeId2] : []),
  ]
  const ownArray = [...parentArray, 'check-reports']
  // needs to work not only works for urlPath, for all opened paths!
  const isOpen = openNodesSet.has(ownArray.join('/'))

  const [filter] = useUrlFilter(placeId2 ? 'checkReports2' : 'checkReports1')
  const filterString = filterStringFromFilter(filter)
  const isFiltered = !!filterString

  // the project's designed order (see useProjectRowOrder)
  const order = useProjectRowOrder('check_reports', projectId)
  const sql = spatialListQuery({
    open: isOpen,
    select: `place_check_report_id AS id, label, ${validationMarkSql('check_reports')} AS validation_mark, ${order.sourceColumns.join(', ')}`,
    from: 'check_reports',
    where: `place_id = '${placeId2 ?? placeId}'`,
    filter: filterString,
    orderBy: order.sql,
    listFieldsOnly: true,
  })
  const res = useLiveQuery<NavDataOpen[number]>(sql, isOpen ? order.params : [])

  const loading = res === undefined
  const validationCounts = usePlaceValidationCounts(
    'check_reports',
    placeId2 ?? placeId,
  )

  const navs: NavDataOpen | NavDataClosed = res?.rows ?? []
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
      namePlural: formatMessage({
        id: 'bCSxTz',
        defaultMessage: 'Kontroll-Berichte',
      }),
    }),
    validationCounts,
    nameSingular: formatMessage({
      id: 'bCSwTx',
      defaultMessage: 'Kontroll-Bericht',
    }),
    navs,
  }

  return { loading, navData, isFiltered }
}
