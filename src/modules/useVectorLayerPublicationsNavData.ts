import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'
import { useLocation } from '@tanstack/react-router'
import { isEqual } from 'es-toolkit'
import { useIntl } from 'react-intl'

import { buildNavLabel } from './buildNavLabel.ts'
import { treeOpenNodesSetAtom } from '../store.ts'

type Props = {
  projectId: string
  vectorLayerId: string
}

type NavData = {
  id: string
  label: string
}

/** the publications of a vector layer: the collections it serves */
export const useVectorLayerPublicationsNavData = ({
  projectId,
  vectorLayerId,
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
      WHERE vector_layer_id = $1
      ORDER BY label`,
    [vectorLayerId],
  )

  const loading = res === undefined

  const navs: NavData[] = res?.rows ?? []
  const parentArray = [
    'data',
    'projects',
    projectId,
    'vector-layers',
    vectorLayerId,
  ]
  const parentUrl = `/${parentArray.join('/')}`
  const ownArray = [...parentArray, 'publications']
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
      countUnfiltered: navs.length,
      namePlural: formatMessage({ id: '1t7JV6', defaultMessage: 'Publikationen' }),
      loading,
    }),
    nameSingular: formatMessage({
      id: 'r3c0KI',
      defaultMessage: 'Publikation',
    }),
    navs,
  }

  return { loading, navData }
}
