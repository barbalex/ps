import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom, useAtomValue } from 'jotai'
import { isEqual } from 'es-toolkit'
import { useIntl } from 'react-intl'

import { treeOpenNodesSetAtom, isDesigningAtom } from '../store.ts'
import { useNavRollups } from './navRollupsContext.ts'
import { pendingReviewSql } from './validationAccess.ts'
import { buildNavLabel } from './buildNavLabel.ts'

type Props = {
  projectId: string
  subprojectId: string
  placeId: string
  placeId2?: string
  tableViewId?: string
  checkId: string
}

type NavData = {
  id: string
  label: string
  to_validate: boolean
  check_quantities_count: number
  check_taxa_count: number
  files_count: number
}

export const useCheckNavData = ({
  projectId,
  subprojectId,
  placeId,
  placeId2,
  tableViewId,
  checkId,
}: Props) => {
  const { formatMessage } = useIntl()
  const [openNodesSet] = useAtom(treeOpenNodesSetAtom)
  const isDesigning = useAtomValue(isDesigningAtom(projectId))

  const sql = `
      WITH
        check_quantities_count AS (SELECT count(*) FROM check_quantities WHERE check_id = '${checkId}'),
        check_taxa_count AS (SELECT count(*) FROM check_taxa WHERE check_id = '${checkId}'),
        files_count AS (SELECT count(*) FROM files WHERE check_id = '${checkId}')
      SELECT
        check_id AS id,
        label,
        ${pendingReviewSql('checks')} AS to_validate,
        check_quantities_count.count AS check_quantities_count,
        check_taxa_count.count AS check_taxa_count,
        files_count.count AS files_count
      FROM 
        checks,
        check_quantities_count,
        check_taxa_count,
        files_count
      WHERE 
        checks.check_id = '${checkId}'`
  const res = useLiveQuery<NavData>(sql)
  const loading = res === undefined
  const nav: NavData | undefined = res?.rows?.[0]

  // shared lookup (see NavDataProvider) instead of a per-node place_levels query
  const rollups = useNavRollups()
  const placeLevel = rollups.placeLevel(projectId, placeId2 ? 2 : 1)
  const quantitiesInCheck = placeLevel?.check_quantities_in_check !== false
  const taxaInCheck = placeLevel?.check_taxa_in_check !== false
  const filesInCheck =
    (isDesigning || placeLevel?.check_files !== false) &&
    placeLevel?.check_files_in_check !== false

  const parentArray = [
    'data',
    'projects',
    projectId,
    'subprojects',
    subprojectId,
    'places',
    placeId,
    ...(placeId2 ? ['places', placeId2] : []),
    ...(tableViewId ? ['table-views', tableViewId] : []),
    'checks',
  ]
  const parentUrl = `/${parentArray.join('/')}`
  const ownArray = [...parentArray, nav?.id]
  const ownUrl = `/${ownArray.join('/')}`
  const isOpen = openNodesSet.has(ownArray.join('/'))
  const urlPath = location.pathname.split('/').filter((p) => p !== '')
  const isInActiveNodeArray = ownArray.every((part, i) => urlPath[i] === part)
  const isActive = isEqual(urlPath, ownArray)

  const notFound = !!res && !nav
  const label =
    notFound ?
      formatMessage({ id: 'p+ORxp', defaultMessage: 'Nicht gefunden' })
    : (nav?.label ?? nav?.id)
  const validationLabel =
    nav?.to_validate ?
      ` · ${formatMessage({
        id: 'validationToValidate',
        defaultMessage: 'Zu validieren',
      })}`
    : ''

  const showQuantitiesNav =
    !quantitiesInCheck &&
    (isDesigning || placeLevel?.check_quantities !== false)
  const showTaxaNav =
    !taxaInCheck && (isDesigning || placeLevel?.check_taxa !== false)
  const showFilesNav =
    !filesInCheck && (isDesigning || placeLevel?.check_files !== false)
  // When all child items are shown inline (or disabled), the check form renders
  // at the check's root URL — no need for a separate 'check' sub-nav entry
  const allInline = !showQuantitiesNav && !showTaxaNav && !showFilesNav

  const navData = {
    isInActiveNodeArray,
    isActive,
    isOpen,
    level: 2,
    parentUrl,
    ownArray,
    urlPath,
    ownUrl,
    label: validationLabel ? `${label}${validationLabel}` : label,
    notFound,
    navs: [
      ...(!allInline ?
        [
          {
            id: 'check',
            label: formatMessage({
              id: 'ZCwpER',
              defaultMessage: 'Kontrolle',
            }),
          },
        ]
      : []),
      ...(showQuantitiesNav ?
        [
          {
            id: 'quantities',
            label: buildNavLabel({
              loading,
              countFiltered: nav?.check_quantities_count ?? 0,
              namePlural: formatMessage({
                id: 'Xuj/Gy',
                defaultMessage: 'Mengen',
              }),
            }),
          },
        ]
      : []),
      ...(showTaxaNav ?
        [
          {
            id: 'taxa',
            label: buildNavLabel({
              loading,
              countFiltered: nav?.check_taxa_count ?? 0,
              namePlural: formatMessage({
                id: '7sVbg1',
                defaultMessage: 'Taxa',
              }),
            }),
          },
        ]
      : []),
      ...(showFilesNav ?
        [
          {
            id: 'files',
            label: buildNavLabel({
              loading,
              countFiltered: nav?.files_count ?? 0,
              namePlural: formatMessage({
                id: 'mn58Sh',
                defaultMessage: 'Dateien',
              }),
            }),
          },
        ]
      : []),
    ],
  }

  return { navData, loading }
}
