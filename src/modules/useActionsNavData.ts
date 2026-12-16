import { useUrlFilter } from './useUrlFilter.ts'
import { useProjectAreaFilter } from './useProjectAreaFilter.ts'
import { andFilters } from './projectAreaFilter.ts'
import { spatialListQuery } from './spatialListQuery.ts'
import { type ValidationMark, validationMarkSql } from './validationAccess.ts'
import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'
import { useLocation } from '@tanstack/react-router'
import { isEqual } from 'es-toolkit'
import { useIntl } from 'react-intl'

import { filterStringFromFilter } from './filterStringFromFilter.ts'
import { buildNavLabel } from './buildNavLabel.ts'
import { usePlaceValidationCounts } from './usePlaceValidationCounts.ts'
import { useProjectRowOrder } from './useProjectRowOrder.ts'
import { treeOpenNodesSetAtom } from '../store.ts'

type Props = {
  projectId: string
  subprojectId: string
  placeId: string
  placeId2?: string
}

type NavData = {
  id: string
  label: string
  validation_mark?: ValidationMark
  count_unfiltered?: number
  count_filtered?: number
}[]

export const useActionsNavData = ({
  projectId,
  subprojectId,
  placeId,
  placeId2,
}: Props) => {
  const { formatMessage } = useIntl()
  const [openNodesSet] = useAtom(treeOpenNodesSetAtom)
  const location = useLocation()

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
  const parentUrl = `/${parentArray.join('/')}`
  const ownArray = [...parentArray, 'actions']
  const ownUrl = `/${ownArray.join('/')}`
  // needs to work not only works for urlPath, for all opened paths!
  const isOpen = openNodesSet.has(ownArray.join('/'))

  const [filter] = useUrlFilter(placeId2 ? 'actions2' : 'actions1')
  const area = useProjectAreaFilter(projectId)
  const filterString = andFilters(
    filterStringFromFilter(filter),
    area.matches('actions'),
  )
  const isFiltered = !!filterString

  // the project's designed order (see useProjectRowOrder)
  const order = useProjectRowOrder('actions', projectId)
  const sql = spatialListQuery({
    open: isOpen,
    select: `action_id AS id, label, ${validationMarkSql('actions')} AS validation_mark, ${order.sourceColumns.join(', ')}`,
    from: 'actions',
    where: `place_id = '${placeId2 ?? placeId}'`,
    filter: filterString,
    orderBy: order.sql,
    listFieldsOnly: true,
  })
  const res = useLiveQuery<NavData[number]>(sql, isOpen ? order.params : [])

  const loading = res === undefined
  const validationCounts = usePlaceValidationCounts(
    'actions',
    placeId2 ?? placeId,
  )

  const navs: NavData = res?.rows.filter((row) => row.id) ?? []
  const countUnfiltered = res?.rows[0]?.count_unfiltered ?? 0
  const countFiltered = res?.rows[0]?.count_filtered ?? 0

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
      namePlural: formatMessage({ id: 'eJfllL', defaultMessage: 'Massnahmen' }),
    }),
    validationCounts,
    nameSingular: formatMessage({ id: 'upa2nh', defaultMessage: 'Massnahme' }),
    navs,
  }

  return { loading, navData, isFiltered }
}
