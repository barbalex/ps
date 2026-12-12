import { useUrlFilter } from './useUrlFilter.ts'
import { useProjectAreaFilter } from './useProjectAreaFilter.ts'
import { andFilters } from './projectAreaFilter.ts'
import { spatialListQuery } from './spatialListQuery.ts'
import { placeRowOrder } from './rowOrder.ts'
import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'
import { useLocation } from '@tanstack/react-router'
import { isEqual } from 'es-toolkit'
import { useIntl } from 'react-intl'

import { filterStringFromFilter } from './filterStringFromFilter.ts'
import { buildNavLabel } from './buildNavLabel.ts'
import { getPlaceLevelNames } from './placeNameFallback.ts'
import { useNavRollups } from './navRollupsContext.ts'
import { pendingLabels, pendingReviewSql } from './validationAccess.ts'
import { treeOpenNodesSetAtom, languageAtom } from '../store.ts'

type Props = {
  projectId: string
  subprojectId: string
  placeId?: string
  navigation?: boolean
}

type NavDataOpen = {
  id: string
  label: string | null
  to_validate: boolean
  count_unfiltered: number
  count_filtered: number
}

type NavDataClosed = {
  count_unfiltered: number
  count_filtered: number
}

export const usePlacesNavData = ({
  projectId,
  subprojectId,
  placeId,
  navigation = false,
}: Props) => {
  const [openNodesSet] = useAtom(treeOpenNodesSetAtom)
  const [language] = useAtom(languageAtom)
  const location = useLocation()
  const { formatMessage } = useIntl()

  const parentArray = [
    'data',
    'projects',
    projectId,
    'subprojects',
    subprojectId,
    ...(placeId ? ['places', placeId] : []),
  ]
  const ownArray = [...parentArray, 'places']
  // needs to work not only works for urlPath, for all opened paths!
  const isOpen = openNodesSet.has(ownArray.join('/'))

  const [filter] = useUrlFilter(placeId ? 'places2' : 'places1')
  const area = useProjectAreaFilter(projectId)
  const filterString = andFilters(
    filterStringFromFilter(filter, 'places'),
    navigation ? area.navigationPlaces(!placeId) : area.matches('places'),
  )
  const isFiltered = !!filterString

  // shared lookups (see NavDataProvider) instead of per-sibling queries for
  // the projects row and the place_levels names
  const rollups = useNavRollups()
  const project = rollups.projectRow(projectId)
  const levelNames = rollups.placeLevel(projectId, placeId ? 2 : 1)

  const projectType = project?.type
  const order = placeRowOrder(levelNames?.order_by, project?.places_order_by, 3)

  const sql = spatialListQuery({
    open: isOpen,
    select: [
      'place_id AS id',
      'label',
      `${pendingReviewSql('places')} AS to_validate`,
      ...order.sourceColumns,
    ].join(', '),
    from: 'places',
    where: 'subproject_id = $1 AND parent_id IS NOT DISTINCT FROM $2::uuid',
    filter: filterString,
    orderBy: order.sql,
    listFieldsOnly: true,
  })
  const res = useLiveQuery(sql, [
    subprojectId,
    placeId ?? null,
    ...(isOpen ? order.params : []),
  ])

  const level = placeId ? 2 : 1
  const { singular: nameSingular, plural: namePlural } = getPlaceLevelNames(
    levelNames,
    language,
    projectType,
    level,
    formatMessage,
  )

  const loading = res === undefined

  const navs = pendingLabels(
    res?.rows as NavDataOpen[] | undefined,
    formatMessage({
      id: 'validationToValidate',
      defaultMessage: 'Zu validieren',
    }),
  )
  const counts = res?.rows[0] as NavDataClosed | undefined
  const countUnfiltered = counts?.count_unfiltered ?? 0
  const countFiltered = counts?.count_filtered ?? 0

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
      namePlural,
    }),
    nameSingular,
    namePlural,
    navs,
  }

  return { loading, navData, isFiltered }
}
