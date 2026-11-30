import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'
import { useLocation } from '@tanstack/react-router'
import { isEqual } from 'es-toolkit'
import { useIntl } from 'react-intl'

import { treeOpenNodesSetAtom } from '../store.ts'

type Props = {
  projectId: string
  vectorLayerId: string
  vectorLayerPublicationId: string
}

type NavData = {
  id: string
  label: string | null
}

/** one publication of a vector layer: one served collection */
export const useVectorLayerPublicationNavData = ({
  projectId,
  vectorLayerId,
  vectorLayerPublicationId,
}: Props) => {
  const [openNodesSet] = useAtom(treeOpenNodesSetAtom)
  const location = useLocation()
  const { formatMessage } = useIntl()

  const res = useLiveQuery<NavData>(
    `
      SELECT
        vector_layer_publication_id AS id,
        label
      FROM vector_layer_publications
      WHERE vector_layer_publication_id = $1`,
    [vectorLayerPublicationId],
  )

  const loading = res === undefined

  const nav: NavData | undefined = res?.rows?.[0]
  const parentArray = [
    'data',
    'projects',
    projectId,
    'vector-layers',
    vectorLayerId,
    'publications',
  ]
  const parentUrl = `/${parentArray.join('/')}`
  const ownArray = [...parentArray, vectorLayerPublicationId]
  const ownUrl = `/${ownArray.join('/')}`
  // needs to work not only works for urlPath, for all opened paths!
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
    parentUrl,
    ownArray,
    urlPath,
    ownUrl,
    label,
    notFound,
    nameSingular: formatMessage({
      id: 'r3c0KI',
      defaultMessage: 'Publikation',
    }),
  }

  return { loading, navData }
}
