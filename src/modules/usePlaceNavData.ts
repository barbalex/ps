import { useUrlFilter } from './useUrlFilter.ts'
import { useProjectAreaFilter } from './useProjectAreaFilter.ts'
import { andFilters } from './projectAreaFilter.ts'
import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'
import { isEqual } from 'es-toolkit'
import { useIntl } from 'react-intl'

import { treeOpenNodesSetAtom, languageAtom } from '../store.ts'
import type { TableRowFilter } from '../store.ts'
import { buildNavLabel } from './buildNavLabel.ts'
import { filterStringFromFilter } from './filterStringFromFilter.ts'
import { getPlaceFallbackNames } from './placeNameFallback.ts'
import { filesScopeWhere } from './filesScopeWhere.ts'
import { useValidationScopeNavs } from './useValidationScopeNavs.ts'
import { withValidationScopeNavs } from './validationScopes.ts'
import { isLegacyToValidateView } from './toValidateView.ts'
import {
  type ValidationMark,
  placeValidationCountsSql,
  validationMarkSql,
} from './validationAccess.ts'

type Props = {
  projectId: string
  subprojectId: string
  placeId?: string
  placeId2?: string
}

type NavData = {
  id: string
  label: string | null
  name_singular: string | null
  child_name_plural: string | null
  places_count_unfiltered: number
  places_count_filtered: number
  checks_count_unfiltered: number
  checks_count_filtered: number
  actions_count_unfiltered: number
  actions_count_filtered: number
  check_reports_count_unfiltered: number
  check_reports_count_filtered: number
  action_reports_count_unfiltered: number
  action_reports_count_filtered: number
  checks_to_validate_count: number
  checks_returned_count: number
  actions_to_validate_count: number
  actions_returned_count: number
  check_reports_to_validate_count: number
  check_reports_returned_count: number
  action_reports_to_validate_count: number
  action_reports_returned_count: number
  validation_mark: ValidationMark
  observations_count: number
  place_roles_count: number
  files_count_unfiltered: number
  files_count_filtered: number
}

export const usePlaceNavData = ({
  projectId,
  subprojectId,
  placeId,
  placeId2,
}: Props) => {
  const [openNodesSet] = useAtom(treeOpenNodesSetAtom)
  const [language] = useAtom(languageAtom)
  const { formatMessage } = useIntl()
  const validationScopes = useValidationScopeNavs(
    subprojectId,
    placeId2 ?? placeId,
  )

  const area = useProjectAreaFilter(projectId)
  const [placesFilter] = useUrlFilter('places2')
  const placesFilterString = andFilters(
    filterStringFromFilter(placesFilter),
    area.navigationPlaces(false),
  )
  const placesIsFiltered = !!placesFilterString

  const [checksFilter] = useUrlFilter(placeId2 ? 'checks2' : 'checks1')
  const checksFilterString = andFilters(
    filterStringFromFilter(checksFilter),
    area.matches('checks'),
  )
  const checksIsFiltered = !!checksFilterString

  const [actionsFilter] = useUrlFilter(placeId2 ? 'actions2' : 'actions1')
  const actionsFilterString = andFilters(
    filterStringFromFilter(actionsFilter),
    area.matches('actions'),
  )
  const actionsIsFiltered = !!actionsFilterString

  const [checkReportsFilter] = useUrlFilter(
    placeId2 ? 'checkReports2' : 'checkReports1',
  )
  const checkReportsFilterString = filterStringFromFilter(checkReportsFilter)
  const checkReportsIsFiltered = !!checkReportsFilterString

  const [actionReportsFilter] = useUrlFilter(
    placeId2 ? 'actionReports2' : 'actionReports1',
  )
  const actionReportsFilterString = filterStringFromFilter(actionReportsFilter)
  const actionReportsIsFiltered = !!actionReportsFilterString

  const [filesFilter] = useUrlFilter('files')
  const filesFilterString = filterStringFromFilter(filesFilter)
  const filesIsFiltered = !!filesFilterString

  const sql = `
      WITH
        names AS (SELECT name_singular_${language} FROM place_levels WHERE project_id = '${projectId}' AND level = ${placeId2 ? 2 : 1}),
        child_names as (SELECT name_plural_${language} FROM place_levels WHERE project_id = '${projectId}' AND level = 2),
        places_count_unfiltered AS (SELECT count(*) FROM places WHERE subproject_id = '${subprojectId}' AND parent_id ${
          placeId ? `= '${placeId}'` : `IS NULL`
        }),
        places_count_filtered AS (SELECT count(*) FROM places WHERE subproject_id = '${subprojectId}' AND parent_id ${
          placeId ? `= '${placeId}'` : `IS NULL`
        } ${placesIsFiltered ? ` AND ${placesFilterString}` : ''}),
        checks_count_unfiltered AS (SELECT count(*) FROM checks WHERE place_id = '${placeId2 ?? placeId}'),
        checks_count_filtered AS (SELECT count(*) FROM checks WHERE place_id = '${placeId2 ?? placeId}' ${checksIsFiltered ? ` AND ${checksFilterString}` : ''}),
        actions_count_unfiltered AS (SELECT count(*) FROM actions WHERE place_id = '${placeId2 ?? placeId}'),
        actions_count_filtered AS (SELECT count(*) FROM actions WHERE place_id = '${placeId2 ?? placeId}' ${actionsIsFiltered ? ` AND ${actionsFilterString}` : ''}),
        checks_validation_counts AS (${placeValidationCountsSql('checks', placeId2 ?? placeId)}),
        actions_validation_counts AS (${placeValidationCountsSql('actions', placeId2 ?? placeId)}),
        check_reports_validation_counts AS (${placeValidationCountsSql('check_reports', placeId2 ?? placeId)}),
        action_reports_validation_counts AS (${placeValidationCountsSql('action_reports', placeId2 ?? placeId)}),
        check_reports_count_unfiltered AS (SELECT count(*) FROM check_reports WHERE place_id = '${placeId2 ?? placeId}'),
        check_reports_count_filtered AS (SELECT count(*) FROM check_reports WHERE place_id = '${placeId2 ?? placeId}' ${checkReportsIsFiltered ? ` AND ${checkReportsFilterString}` : ''}),
        action_reports_count_unfiltered AS (SELECT count(*) FROM action_reports WHERE place_id = '${placeId2 ?? placeId}'),
        action_reports_count_filtered AS (SELECT count(*) FROM action_reports WHERE place_id = '${placeId2 ?? placeId}' ${actionReportsIsFiltered ? ` AND ${actionReportsFilterString}` : ''}),
        observations_count AS (SELECT count(*) FROM observations WHERE place_id = '${placeId2 ?? placeId}' ${area.mode !== 'all' ? `AND ${area.matches('observations')}` : ''}),
        place_roles_count AS (SELECT count(*) FROM place_roles WHERE place_id = '${placeId2 ?? placeId}'),
        files_count_unfiltered AS (SELECT count(*) FROM files WHERE ${filesScopeWhere({ placeId: placeId2 ?? placeId })}),
        files_count_filtered AS (SELECT count(*) FROM files WHERE ${filesScopeWhere({ placeId: placeId2 ?? placeId })} ${filesIsFiltered ? ` AND ${filesFilterString}` : ''})
      SELECT
        place_id AS id,
        label,
        names.name_singular_${language} AS name_singular,
        child_names.name_plural_${language} AS child_name_plural,
        places_count_unfiltered.count AS places_count_unfiltered,
        places_count_filtered.count AS places_count_filtered,
        checks_count_unfiltered.count AS checks_count_unfiltered,
        checks_count_filtered.count AS checks_count_filtered,
        actions_count_unfiltered.count AS actions_count_unfiltered,
        actions_count_filtered.count AS actions_count_filtered,
        checks_validation_counts.to_validate AS checks_to_validate_count,
        checks_validation_counts.returned AS checks_returned_count,
        actions_validation_counts.to_validate AS actions_to_validate_count,
        actions_validation_counts.returned AS actions_returned_count,
        check_reports_validation_counts.to_validate AS check_reports_to_validate_count,
        check_reports_validation_counts.returned AS check_reports_returned_count,
        action_reports_validation_counts.to_validate AS action_reports_to_validate_count,
        action_reports_validation_counts.returned AS action_reports_returned_count,
        check_reports_count_unfiltered.count AS check_reports_count_unfiltered,
        check_reports_count_filtered.count AS check_reports_count_filtered,
        action_reports_count_unfiltered.count AS action_reports_count_unfiltered,
        action_reports_count_filtered.count AS action_reports_count_filtered,
        observations_count.count AS observations_count,
        place_roles_count.count AS place_roles_count,
        ${validationMarkSql('places')} AS validation_mark,
        files_count_unfiltered.count AS files_count_unfiltered,
        files_count_filtered.count AS files_count_filtered
      FROM 
        places
        LEFT JOIN names ON true
        LEFT JOIN child_names ON true,
        places_count_unfiltered,
        places_count_filtered,
        checks_count_unfiltered,
        checks_count_filtered,
        actions_count_unfiltered,
        actions_count_filtered,
        checks_validation_counts,
        actions_validation_counts,
        check_reports_validation_counts,
        action_reports_validation_counts,
        check_reports_count_unfiltered,
        check_reports_count_filtered,
        action_reports_count_unfiltered,
        action_reports_count_filtered,
        observations_count,
        place_roles_count,
        files_count_unfiltered,
        files_count_filtered
      WHERE 
        places.place_id = '${placeId2 ?? placeId}'`
  const res = useLiveQuery(sql)
  const loading = res === undefined

  const projectTypeRes = useLiveQuery(
    `SELECT type FROM projects WHERE project_id = $1`,
    [projectId],
  )
  const projectType = projectTypeRes?.rows?.[0]?.type as
    string | null | undefined

  const resPlaceLevel = useLiveQuery(
    `SELECT place_roles_in_place, place_files, place_files_in_place, table_views, checks, check_reports, actions, action_reports, observations, validate_places, validate_checks, validate_actions FROM place_levels WHERE project_id = $1 AND level = $2`,
    [projectId, placeId2 ? 2 : 1],
  )
  const placeLevel = resPlaceLevel?.rows?.[0]
  const showFiles = placeLevel?.place_files !== false
  const filesInPlace = placeLevel?.place_files_in_place !== false
  const currentLevel: 1 | 2 = placeId2 ? 2 : 1
  const usersInTree = placeLevel?.place_roles_in_place === false

  // table views enabled on this place level (design mode shows all):
  // row-list views on checks and actions, form views on places
  const resTableViews = useLiveQuery(
    `SELECT table_view_id, table_name, filter,
        name_singular_de, name_singular_en, name_singular_fr, name_singular_it,
        name_plural_de, name_plural_en, name_plural_fr, name_plural_it
     FROM table_views
     WHERE project_id = $1 AND table_name IN ('checks', 'actions', 'places')
     ORDER BY sort, label`,
    [projectId],
  )
  const tableViews = (resTableViews?.rows ?? []) as {
    table_view_id: string
    table_name: string | null
    filter: unknown
    name_singular_de: string | null
    name_singular_en: string | null
    name_singular_fr: string | null
    name_singular_it: string | null
    name_plural_de: string | null
    name_plural_en: string | null
    name_plural_fr: string | null
    name_plural_it: string | null
  }[]
  const tableViewsMap = (placeLevel?.table_views ?? {}) as Record<
    string,
    boolean | null
  >
  const enabledTableViews = tableViews.filter(
    (view) =>
      tableViewsMap[view.table_view_id] === true &&
      !isLegacyToValidateView(view),
  )
  const enabledTableViewsWithCounts = enabledTableViews.filter(
    (view) => view.table_name === 'checks' || view.table_name === 'actions',
  )

  // one count per enabled row-list view (checks/actions), with its open
  // validations: like a table folder's, they ignore the user's filters
  const viewCountsRes = useLiveQuery<{
    table_view_id: string
    count: number
    to_validate: number
    returned: number
  }>(
    enabledTableViewsWithCounts.length > 0 ?
      enabledTableViewsWithCounts
        .map((view) => {
          const viewFilterString = filterStringFromFilter(
            (view.filter ?? []) as TableRowFilter[],
          )
          const conditions = andFilters(
            viewFilterString,
            area.matches(view.table_name!),
          )
          return `SELECT '${view.table_view_id}' AS table_view_id, (SELECT count(*) FROM ${view.table_name} WHERE place_id = '${placeId2 ?? placeId}'${conditions ? ` AND ${conditions}` : ''}) AS count, v.to_validate, v.returned
            FROM (${placeValidationCountsSql(view.table_name as 'checks' | 'actions', placeId2 ?? placeId, viewFilterString)}) v`
        })
        .join(' UNION ALL ')
    : `SELECT 1 AS table_view_id, 0 AS count, 0 AS to_validate, 0 AS returned WHERE false`,
  )
  const viewCounts = new Map(
    (viewCountsRes?.rows ?? []).map((r) => [
      r.table_view_id,
      {
        count: Number(r.count),
        toValidate: Number(r.to_validate),
        returned: Number(r.returned),
      },
    ]),
  )
  const viewNav = (viewId: string, namePlural: string) => {
    const counts = viewCounts.get(viewId)
    return {
      label: buildNavLabel({
        loading,
        countFiltered: counts?.count ?? 0,
        namePlural,
      }),
      validation_counts: {
        toValidate: counts?.toValidate ?? 0,
        returned: counts?.returned ?? 0,
      },
    }
  }
  const fallbackCurrent = getPlaceFallbackNames(
    projectType,
    currentLevel,
    formatMessage,
  )
  const fallbackChild = getPlaceFallbackNames(projectType, 2, formatMessage)

  const nav = res?.rows?.[0] as NavData | undefined
  const nameSingular = nav?.name_singular ?? fallbackCurrent.singular
  const childNamePlural = nav?.child_name_plural ?? fallbackChild.plural

  const parentArray = [
    'data',
    'projects',
    projectId,
    'subprojects',
    subprojectId,
    ...(placeId && placeId2 ? ['places', placeId] : []),
    'places',
  ]
  const parentUrl = `/${parentArray.join('/')}`
  const ownArray = [...parentArray, placeId2 ?? placeId]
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

  const navData = {
    isInActiveNodeArray,
    isActive,
    isOpen,
    level: 2,
    parentUrl,
    ownArray,
    urlPath,
    ownUrl,
    label,
    validationMark: nav?.validation_mark ?? null,
    notFound,
    nameSingular,
    navs: [
      { id: 'place', label: nameSingular },
      ...(!placeId2 ?
        [
          {
            id: 'places',
            label: buildNavLabel({
              loading,
              isFiltered: placesIsFiltered,
              countFiltered: nav?.places_count_filtered ?? 0,
              countUnfiltered: nav?.places_count_unfiltered ?? 0,
              namePlural: childNamePlural,
            }),
          },
        ]
      : []),
      ...(placeLevel?.checks ?
        [
          {
            id: 'checks',
            label: buildNavLabel({
              loading,
              isFiltered: checksIsFiltered,
              countFiltered: nav?.checks_count_filtered ?? 0,
              countUnfiltered: nav?.checks_count_unfiltered ?? 0,
              namePlural: formatMessage({
                id: 'oPMDm+',
                defaultMessage: 'Kontrollen',
              }),
            }),
            validation_counts: {
              toValidate: nav?.checks_to_validate_count ?? 0,
              returned: nav?.checks_returned_count ?? 0,
            },
          },
        ]
      : []),
      ...enabledTableViews
        .filter((view) => view.table_name === 'checks')
        .map((view) => ({
          id: `table-views/${view.table_view_id}/checks`,
          ...viewNav(
            view.table_view_id,
            view?.[`name_plural_${language}`] ??
              view?.name_plural_de ??
              formatMessage({
                id: 'oPMDm+',
                defaultMessage: 'Kontrollen',
              }),
          ),
        })),
      ...(placeLevel?.actions ?
        [
          {
            id: 'actions',
            label: buildNavLabel({
              loading,
              isFiltered: actionsIsFiltered,
              countFiltered: nav?.actions_count_filtered ?? 0,
              countUnfiltered: nav?.actions_count_unfiltered ?? 0,
              namePlural: formatMessage({
                id: 'eJfllL',
                defaultMessage: 'Massnahmen',
              }),
            }),
            validation_counts: {
              toValidate: nav?.actions_to_validate_count ?? 0,
              returned: nav?.actions_returned_count ?? 0,
            },
          },
        ]
      : []),
      ...enabledTableViews
        .filter((view) => view.table_name === 'actions')
        .map((view) => ({
          id: `table-views/${view.table_view_id}/actions`,
          ...viewNav(
            view.table_view_id,
            view?.[`name_plural_${language}`] ??
              view?.name_plural_de ??
              formatMessage({
                id: 'eJfllL',
                defaultMessage: 'Massnahmen',
              }),
          ),
        })),
      ...enabledTableViews
        .filter((view) => view.table_name === 'places')
        .map((view) => ({
          // a places view is a leaf: a restricted form on this place row
          id: `table-views/${view.table_view_id}`,
          label:
            view?.[`name_singular_${language}`] ??
            view?.name_singular_de ??
            view.table_view_id,
        })),
      ...(placeLevel?.check_reports ?
        [
          {
            id: 'check-reports',
            label: buildNavLabel({
              loading,
              isFiltered: checkReportsIsFiltered,
              countFiltered: nav?.check_reports_count_filtered ?? 0,
              countUnfiltered: nav?.check_reports_count_unfiltered ?? 0,
              namePlural: formatMessage({
                id: 'CiJ0SG',
                defaultMessage: 'Kontroll-Berichte',
              }),
            }),
            validation_counts: {
              toValidate: nav?.check_reports_to_validate_count ?? 0,
              returned: nav?.check_reports_returned_count ?? 0,
            },
          },
        ]
      : []),
      ...(placeLevel?.action_reports ?
        [
          {
            id: 'action-reports',
            label: buildNavLabel({
              loading,
              isFiltered: actionReportsIsFiltered,
              countFiltered: nav?.action_reports_count_filtered ?? 0,
              countUnfiltered: nav?.action_reports_count_unfiltered ?? 0,
              namePlural: formatMessage({
                id: 'mARBts',
                defaultMessage: 'Massnahmen-Berichte',
              }),
            }),
            validation_counts: {
              toValidate: nav?.action_reports_to_validate_count ?? 0,
              returned: nav?.action_reports_returned_count ?? 0,
            },
          },
        ]
      : []),
      ...(placeLevel?.observations ?
        [
          {
            id: 'observations',
            label: buildNavLabel({
              loading,
              countFiltered: nav?.observations_count ?? 0,
              namePlural: formatMessage({
                id: 'OaXR/X',
                defaultMessage: 'Beobachtungen zugeordnet',
              }),
            }),
          },
        ]
      : []),
      ...(usersInTree ?
        [
          {
            id: 'users',
            label: buildNavLabel({
              loading,
              countFiltered: nav?.place_roles_count ?? 0,
              namePlural: formatMessage({
                id: 'eZ3yEB',
                defaultMessage: 'Benutzer',
              }),
            }),
          },
        ]
      : []),
      ...(showFiles && !filesInPlace ?
        [
          {
            id: 'files',
            label: buildNavLabel({
              loading,
              isFiltered: filesIsFiltered,
              countFiltered: nav?.files_count_filtered ?? 0,
              countUnfiltered: nav?.files_count_unfiltered ?? 0,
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

  return {
    navData: {
      ...navData,
      navs: withValidationScopeNavs(navData.navs, validationScopes.navs),
    },
    loading,
  }
}
