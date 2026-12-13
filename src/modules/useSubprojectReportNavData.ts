import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'
import { useLocation } from '@tanstack/react-router'
import { isEqual } from 'es-toolkit'
import { useIntl } from 'react-intl'

import { treeOpenNodesSetAtom } from '../store.ts'
import { validationMarkSql, type ValidationMark } from './validationAccess.ts'

type Props = {
  projectId: string
  subprojectId: string
  subprojectReportId: string
}

type NavData = {
  id: string
  label: string | null
  validation_mark?: ValidationMark
}

export const useSubprojectReportNavData = ({
  projectId,
  subprojectId,
  subprojectReportId,
}: Props) => {
  const [openNodesSet] = useAtom(treeOpenNodesSetAtom)
  const location = useLocation()
  const { formatMessage } = useIntl()

  const res = useLiveQuery<NavData>(
    `
      SELECT
        subproject_report_id AS id,
        label, ${validationMarkSql('subproject_reports')} AS validation_mark
      FROM subproject_reports
      WHERE
        subproject_report_id = $1
    `,
    [subprojectReportId],
  )

  const loading = res === undefined

  const nav: NavData | undefined = res?.rows?.[0]

  const parentArray = [
    'data',
    'projects',
    projectId,
    'subprojects',
    subprojectId,
    'reports',
  ]
  const ownArray = [...parentArray, subprojectReportId]
  // needs to work not only works for urlPath, for all opened paths!
  const isOpen = openNodesSet.has(ownArray.join('/'))
  const parentUrl = `/${parentArray.join('/')}`
  const ownUrl = `/${ownArray.join('/')}`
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
    parentUrl,
    ownArray,
    urlPath,
    ownUrl,
    label,
    validation_mark: nav?.validation_mark,
    notFound,
    nameSingular: formatMessage({
      id: 'OGDgRl',
      defaultMessage: 'Teilprojekt-Bericht',
    }),
  }

  return { loading, navData }
}
