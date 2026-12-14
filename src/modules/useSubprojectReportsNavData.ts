import { useUrlFilter } from './useUrlFilter.ts'
import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'
import { useLocation } from '@tanstack/react-router'
import { isEqual } from 'es-toolkit'
import { useIntl } from 'react-intl'

import { filterStringFromFilter } from './filterStringFromFilter.ts'
import { buildNavLabel } from './buildNavLabel.ts'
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

  const sql =
    isOpen || forceRows ?
      `
      WITH
        count_unfiltered AS (SELECT count(*) FROM subproject_reports WHERE subproject_id = '${subprojectId}'),
        count_filtered AS (SELECT count(*) FROM subproject_reports WHERE subproject_id = '${subprojectId}' ${isFiltered ? ` AND ${filterString}` : ''})
      SELECT
        subproject_report_id AS id,
        label,
        ${validationMarkSql('subproject_reports')} AS validation_mark,
        count_unfiltered.count AS count_unfiltered,
        count_filtered.count AS count_filtered
      FROM subproject_reports, count_unfiltered, count_filtered
      WHERE
        subproject_id = '${subprojectId}'
        ${isFiltered ? ` AND ${filterString}` : ''}
      ORDER BY label
    `
    : `
      WITH
        count_unfiltered AS (SELECT count(*) FROM subproject_reports WHERE subproject_id = '${subprojectId}'),
        count_filtered AS (SELECT count(*) FROM subproject_reports WHERE subproject_id = '${subprojectId}' ${isFiltered ? ` AND ${filterString}` : ''})
      SELECT
        count_unfiltered.count AS count_unfiltered,
        count_filtered.count AS count_filtered
      FROM count_unfiltered, count_filtered
    `
  const res = useLiveQuery(sql)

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
