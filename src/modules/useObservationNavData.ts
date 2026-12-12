import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'
import { useLocation } from '@tanstack/react-router'
import { isEqual } from 'es-toolkit'
import { useIntl } from 'react-intl'

import { treeOpenNodesSetAtom } from '../store.ts'
import {
  type ValidationMark,
  validationMarker,
  validationMarkSql,
} from './validationAccess.ts'

type Props = {
  projectId: string
  subprojectId: string
  placeId?: string
  placeId2?: string
  observationId: string
  isToAssess?: boolean
  isNotToAssign?: boolean
}

type NavData = {
  id: string
  label: string | null
  validation_mark: ValidationMark
}

export const useObservationNavData = ({
  projectId,
  subprojectId,
  placeId,
  placeId2,
  observationId,
  isToAssess = false,
  isNotToAssign = false,
}: Props) => {
  const [openNodesSet] = useAtom(treeOpenNodesSetAtom)
  const location = useLocation()
  const { formatMessage } = useIntl()

  const res = useLiveQuery<NavData>(
    `
    SELECT
      observation_id AS id,
      label, ${validationMarkSql('observations')} AS validation_mark
    FROM observations
    WHERE observation_id = $1`,
    [observationId],
  )

  const loading = res === undefined

  const nav: NavData | undefined = res?.rows?.[0]
  const parentArray = [
    'data',
    'projects',
    projectId,
    'subprojects',
    subprojectId,
    ...(placeId ? ['places', placeId] : []),
    ...(placeId2 ? ['places', placeId2] : []),
    ...(isToAssess ? ['observations-to-assess']
    : isNotToAssign ? ['observations-not-to-assign']
    : ['observations']),
  ]
  const parentUrl = `/${parentArray.join('/')}`
  const ownArray = [...parentArray, observationId]
  const ownUrl = `/${ownArray.join('/')}`
  // needs to work not only works for urlPath, for all opened paths!
  const isOpen = openNodesSet.has(ownArray.join('/'))
  const urlPath = location.pathname.split('/').filter((p) => p !== '')
  const isInActiveNodeArray = ownArray.every((part, i) => urlPath[i] === part)
  const isActive = isEqual(urlPath, ownArray)
  const nameSingular =
    isToAssess ?
      formatMessage({
        id: 'tfUHK5',
        defaultMessage: 'zu beurteilende Beobachtung',
      })
    : isNotToAssign ?
      formatMessage({
        id: 'aanYYz',
        defaultMessage: 'nicht zuzuordnende Beobachtung',
      })
    : formatMessage({
        id: 'gKq4qF',
        defaultMessage: 'zugeordnete Beobachtung',
      })

  const notFound = !!res && !nav
  const label =
    notFound ?
      formatMessage({ id: 'p+ORxp', defaultMessage: 'Nicht gefunden' })
    : (nav?.label ?? nav?.id)
  const validationLabel = validationMarker(nav?.validation_mark, formatMessage)

  const navData = {
    isInActiveNodeArray,
    isActive,
    isOpen,
    parentUrl,
    ownArray,
    urlPath,
    ownUrl,
    label: validationLabel ? `${label}${validationLabel}` : label,
    notFound,
    nameSingular,
  }

  return { loading, navData }
}
