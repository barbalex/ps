import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'
import { useLocation } from '@tanstack/react-router'
import { isEqual } from 'es-toolkit'
import { useIntl } from 'react-intl'

import { useUrlFilter } from './useUrlFilter.ts'
import { type ValidationMark } from './validationAccess.ts'
import { filterStringFromFilter } from './filterStringFromFilter.ts'
import { useProjectAreaFilter } from './useProjectAreaFilter.ts'
import { andFilters } from './projectAreaFilter.ts'
import { buildNavLabel } from './buildNavLabel.ts'
import { useProjectOrderRow } from './useProjectRowOrder.ts'
import { usePlaceValidationCounts } from './usePlaceValidationCounts.ts'
import { viewListQuery } from './tableViewRowOrder.ts'
import { treeOpenNodesSetAtom, languageAtom } from '../store.ts'
import type { TableRowFilter } from '../store.ts'
import {
  isLegacyToValidateView,
  openValidationFilter,
} from './toValidateView.ts'
import { validationScopeTitle } from './validationScopeTitle.tsx'

type Props = {
  projectId: string
  subprojectId: string
  placeId: string
  placeId2?: string
  tableViewId: string
}

type ViewData = {
  table_view_id: string
  table_name: string | null
  filter: unknown
  label_by: unknown
  order_by: string | null
  label_recipe: unknown
  name_singular_de: string | null
  name_singular_en: string | null
  name_singular_fr: string | null
  name_singular_it: string | null
  name_plural_de: string | null
  name_plural_en: string | null
  name_plural_fr: string | null
  name_plural_it: string | null
}

type NavData = {
  id: string
  label: string
  validation_mark?: ValidationMark
  count_unfiltered?: number
  count_filtered?: number
}[]

export const useTableChecksNavData = ({
  projectId,
  subprojectId,
  placeId,
  placeId2,
  tableViewId,
}: Props) => {
  const { formatMessage } = useIntl()
  const [openNodesSet] = useAtom(treeOpenNodesSetAtom)
  const [language] = useAtom(languageAtom)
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
  const ownArray = [...parentArray, 'table-views', tableViewId, 'checks']
  const ownUrl = `/${ownArray.join('/')}`
  // needs to work not only works for urlPath, for all opened paths!
  const isOpen = openNodesSet.has(ownArray.join('/'))

  const resView = useLiveQuery<ViewData>(
    `SELECT * FROM table_views WHERE table_view_id = $1`,
    [tableViewId],
  )
  const view = resView?.rows?.[0]

  // the view's static filter defines which rows belong to it
  const legacy = !!view && isLegacyToValidateView(view)
  const viewFilter = (
    legacy ? openValidationFilter : (view?.filter ?? [])) as TableRowFilter[]
  const viewFilterString = filterStringFromFilter(viewFilter)

  // the user's runtime filter on top of the view
  const [filter] = useUrlFilter(`tableView-${tableViewId}`)
  const area = useProjectAreaFilter(projectId)
  const filterString = andFilters(
    filterStringFromFilter(filter),
    area.matches('checks'),
  )
  const isFiltered = !!filterString

  // without an order of its own the view takes its project's
  const project = useProjectOrderRow(projectId)
  const { sql, params } = viewListQuery(
    'checks',
    view,
    placeId2 ?? placeId,
    isOpen,
    viewFilterString,
    filterString,
    project,
  )
  const res = useLiveQuery<NavData[number]>(sql, params)

  const loading = res === undefined
  const validationCounts = usePlaceValidationCounts(
    'checks',
    placeId2 ?? placeId,
    viewFilterString,
  )

  const navs: NavData = res?.rows.filter((row) => row.id) ?? []
  const countUnfiltered = res?.rows[0]?.count_unfiltered ?? 0
  const countFiltered = res?.rows[0]?.count_filtered ?? 0

  const urlPath = location.pathname.split('/').filter((p) => p !== '')
  const isInActiveNodeArray = ownArray.every((part, i) => urlPath[i] === part)
  const isActive = isEqual(urlPath, ownArray)

  const namePlural =
    legacy ?
      validationScopeTitle(
        {
          table_name: 'checks',
          name: null,
          level: placeId2 ? 2 : 1,
          project_type: null,
        },
        formatMessage,
      )
    : (view?.[`name_plural_${language}`] ??
      view?.name_plural_de ??
      formatMessage({ id: 'oPMDm+', defaultMessage: 'Kontrollen' }))
  const nameSingular =
    view?.[`name_singular_${language}`] ??
    view?.name_singular_de ??
    formatMessage({ id: 'ZCwpER', defaultMessage: 'Kontrolle' })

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
    validationCounts,
    namePlural,
    nameSingular,
    navs,
  }

  return { loading, navData, isFiltered, view }
}
