import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'
import { useLocation } from '@tanstack/react-router'
import { isEqual } from 'es-toolkit'
import { useIntl } from 'react-intl'

import { buildNavLabel } from './buildNavLabel.ts'
import { treeOpenNodesSetAtom } from '../store.ts'

type Props = {
  projectId: string
  listId: string
}

export type NavData = {
  id: string
  label: string
}[]

export const useListValuesNavData = ({ projectId, listId }: Props) => {
  const [openNodesSet] = useAtom(treeOpenNodesSetAtom)
  const location = useLocation()
  const { formatMessage } = useIntl()

  const res = useLiveQuery(
    `
      SELECT
        list_value_id AS id,
        label 
      FROM list_values 
      WHERE list_id = $1 
      ORDER BY sort NULLS LAST, label, list_value_id`,
    [listId],
  )

  const loading = res === undefined

  const navs = (res?.rows ?? []) as NavData
  const parentArray = ['data', 'projects', projectId, 'lists', listId]
  const parentUrl = `/${parentArray.join('/')}`
  const ownArray = [...parentArray, 'values']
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
        id: 'eDeRVI',
        defaultMessage: 'Listen-Werte',
      }),
      loading,
    }),
    nameSingular: formatMessage({
      id: 'QMOyrE',
      defaultMessage: 'Listen-Wert',
    }),
    navs,
  }

  return { loading, navData }
}
