import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'
import { useLocation } from '@tanstack/react-router'
import { isEqual } from 'es-toolkit'
import { useIntl } from 'react-intl'

import { buildNavLabel } from './buildNavLabel.ts'
import { treeOpenNodesSetAtom } from '../store.ts'
import { validationMarkSql, type ValidationMark } from './validationAccess.ts'
import { useSubprojectValidationCounts } from './useSubprojectValidationCounts.ts'

type Props = {
  projectId: string
  subprojectId: string
  goalId: string
}

type NavData = {
  id: string
  label: string
  validation_mark?: ValidationMark
}[]

export const useGoalReportsNavData = ({
  projectId,
  subprojectId,
  goalId,
}: Props) => {
  const [openNodesSet] = useAtom(treeOpenNodesSetAtom)
  const location = useLocation()
  const { formatMessage } = useIntl()
  const validationCounts = useSubprojectValidationCounts(
    'goal_reports',
    subprojectId,
    goalId,
  )

  const res = useLiveQuery<NavData[number]>(
    `
      SELECT 
        goal_report_id AS id, 
        label, ${validationMarkSql('goal_reports')} AS validation_mark
      FROM goal_reports 
      WHERE goal_id = $1 
      ORDER BY label`,
    [goalId],
  )

  const loading = res === undefined

  const navs: NavData = res?.rows ?? []
  const parentArray = [
    'data',
    'projects',
    projectId,
    'subprojects',
    subprojectId,
    'goals',
    goalId,
  ]
  const parentUrl = `/${parentArray.join('/')}`
  const ownArray = [...parentArray, 'reports']
  const ownUrl = `/${ownArray.join('/')}`
  // needs to work not only works for urlPath, for all opened paths!
  const isOpen = openNodesSet.has(ownArray.join('/'))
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
      countFiltered: navs.length,
      namePlural: formatMessage({
        id: 'SmwFfB',
        defaultMessage: 'Ziel-Berichte',
      }),
      loading,
    }),
    nameSingular: formatMessage({
      id: 'KkGaeP',
      defaultMessage: 'Ziel-Bericht',
    }),
    navs,
    validation_counts: validationCounts,
  }

  return { loading, navData }
}
