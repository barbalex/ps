import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'
import { isEqual } from 'es-toolkit'
import { useIntl } from 'react-intl'

import { treeOpenNodesSetAtom } from '../store.ts'
import { buildNavLabel } from './buildNavLabel.ts'
import { validationMarkSql, type ValidationMark } from './validationAccess.ts'
import { useSubprojectValidationCounts } from './useSubprojectValidationCounts.ts'
import { useValidationScopeNavs } from './useValidationScopeNavs.ts'
import { withValidationScopeNavs } from './validationScopes.ts'

type Props = {
  projectId: string
  subprojectId: string
  goalId: string
}

type NavData = {
  id: string
  label: string | null
  validation_mark?: ValidationMark
  goal_reports_count: number
  goal_reports_in_goal?: boolean | null
}

export const useGoalNavData = ({ projectId, subprojectId, goalId }: Props) => {
  const [openNodesSet] = useAtom(treeOpenNodesSetAtom)
  const { formatMessage } = useIntl()
  const validationCounts = useSubprojectValidationCounts(
    'goal_reports',
    subprojectId,
    goalId,
  )
  const validationScopes = useValidationScopeNavs(subprojectId, goalId)

  const res = useLiveQuery(
    `
      WITH 
        goal_reports_count AS (SELECT count(*) FROM goal_reports WHERE goal_id = '${goalId}')
      SELECT
        g.goal_id AS id,
        g.label,
        ${validationMarkSql('goals', 'g')} AS validation_mark,
        p.goal_reports_in_goal AS goal_reports_in_goal,
        goal_reports_count.count AS goal_reports_count
      FROM 
        goals g
        INNER JOIN subprojects sp ON sp.subproject_id = g.subproject_id
        INNER JOIN projects p ON p.project_id = sp.project_id,
        goal_reports_count
      WHERE 
        g.goal_id = '${goalId}'`,
  )
  const loading = res === undefined

  const nav = res?.rows?.[0] as NavData | undefined

  const parentArray = [
    'data',
    'projects',
    projectId,
    'subprojects',
    subprojectId,
    'goals',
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
    validation_mark: nav?.validation_mark,
    notFound,
    navs: [
      ...(nav?.goal_reports_in_goal === false ?
        [
          {
            id: 'goal',
            label: formatMessage({ id: 'Ikw+kl', defaultMessage: 'Ziel' }),
          },
        ]
      : []),
      ...(nav?.goal_reports_in_goal === false ?
        [
          {
            id: 'reports',
            validation_counts: validationCounts,
            label: buildNavLabel({
              loading,
              countFiltered: nav?.goal_reports_count ?? 0,
              namePlural: formatMessage({
                id: 'SmwFfB',
                defaultMessage: 'Ziel-Berichte',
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
