import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'
import { useLocation } from '@tanstack/react-router'
import { isEqual } from 'es-toolkit'
import { useIntl } from 'react-intl'

import { buildNavLabel } from './buildNavLabel.ts'
import { useProjectRowOrder } from './useProjectRowOrder.ts'
import { spatialListQuery } from './spatialListQuery.ts'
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

  // the project's designed order (see useProjectRowOrder); $1 is the goal
  const order = useProjectRowOrder('goal_reports', projectId, 2)
  const res = useLiveQuery<NavData[number]>(
    spatialListQuery({
      open: true,
      select: `goal_report_id AS id, label, ${validationMarkSql('goal_reports')} AS validation_mark, ${order.sourceColumns.join(', ')}`,
      from: 'goal_reports',
      where: 'goal_id = $1',
      filter: '',
      orderBy: order.sql,
      listFieldsOnly: true,
    }),
    [goalId, ...order.params],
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
