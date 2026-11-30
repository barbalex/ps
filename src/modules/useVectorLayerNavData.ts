import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'
import { useLocation } from '@tanstack/react-router'
import { isEqual } from 'es-toolkit'
import { useIntl } from 'react-intl'

import { treeOpenNodesSetAtom, languageAtom } from '../store.ts'
import { buildNavLabel } from './buildNavLabel.ts'
import { getVectorLayerLabel } from './vectorLayerLabel.ts'
import { useProjectLabel } from './navRollupsContext.ts'
import { useMayDesignProject } from './useMayDesignProject.ts'
import { isPublishable } from './vectorLayerPublications.ts'
import type VectorLayers from '../models/public/VectorLayers.ts'
import type PlaceLevels from '../models/public/PlaceLevels.ts'

type Props = {
  projectId: string
  vectorLayerId: string
}

type NavData = {
  id: string
  name: string | null
  label: string | null
  type: VectorLayers['type']
  own_table: VectorLayers['own_table']
  own_table_level: VectorLayers['own_table_level']
  // set for the layer of a table view, whose label is the view's name
  table_view_id: VectorLayers['table_view_id']
  vector_layer_displays_count_unfiltered: number
  vector_layer_publications_count_unfiltered: number
}

export const useVectorLayerNavData = ({ projectId, vectorLayerId }: Props) => {
  const [openNodesSet] = useAtom(treeOpenNodesSetAtom)
  const [language] = useAtom(languageAtom)
  const location = useLocation()
  const projectLabel = useProjectLabel(projectId)
  const { formatMessage } = useIntl()
  // publishing is designer work: the node is not there for anyone else
  const mayDesign = useMayDesignProject(projectId)

  const res = useLiveQuery(
    `
    WITH
      vector_layer_displays_count_unfiltered AS (SELECT count(*) FROM vector_layer_displays WHERE vector_layer_id = '${vectorLayerId}'),
      vector_layer_publications_count_unfiltered AS (SELECT count(*) FROM vector_layer_publications WHERE vector_layer_id = '${vectorLayerId}')
    SELECT
      vector_layer_id AS id,
      name,
      type,
      own_table,
      own_table_level,
      table_view_id,
      label_de,
      label_en,
      label_fr,
      label_it,
      vector_layer_displays_count_unfiltered.count AS vector_layer_displays_count_unfiltered,
      vector_layer_publications_count_unfiltered.count AS vector_layer_publications_count_unfiltered
    FROM
      vector_layers,
      vector_layer_displays_count_unfiltered,
      vector_layer_publications_count_unfiltered
    WHERE
      vector_layers.vector_layer_id = '${vectorLayerId}'`,
  )
  const placeLevelsRes = useLiveQuery(
    `SELECT * FROM place_levels WHERE project_id = $1`,
    [projectId],
  )
  const placeLevels = (placeLevelsRes?.rows ?? []) as unknown as PlaceLevels[]

  const loading = res === undefined

  const nav = res?.rows?.[0] as NavData | undefined

  const parentArray = ['data', 'projects', projectId, 'vector-layers']
  const parentUrl = `/${parentArray.join('/')}`
  const ownArray = [...parentArray, nav?.id]
  const ownUrl = `/${ownArray.join('/')}`
  // needs to work not only works for urlPath, for all opened paths!
  const isOpen = openNodesSet.has(ownArray.join('/'))
  const urlPath = location.pathname.split('/').filter((p) => p !== '')
  const isInActiveNodeArray = ownArray.every((part, i) => urlPath[i] === part)
  const isActive = isEqual(urlPath, ownArray)

  // nor for a layer that cannot be published
  const mayPublish = mayDesign && !!nav && isPublishable(nav)
  const notFound = !!res && !nav
  const label =
    notFound ?
      formatMessage({ id: 'p+ORxp', defaultMessage: 'Nicht gefunden' })
    : getVectorLayerLabel(
        { ...nav, vector_layer_id: nav?.id } as VectorLayers,
        language,
        placeLevels,
        projectLabel,
      ) || nav?.id

  const navData = {
    isInActiveNodeArray,
    isActive,
    isOpen,
    parentUrl,
    ownArray,
    urlPath,
    ownUrl,
    label,
    name: nav?.name,
    type: nav?.type,
    own_table: nav?.own_table,
    own_table_level: nav?.own_table_level,
    notFound,
    nameSingular: formatMessage({
      id: 'fN0sZQ',
      defaultMessage: 'Vektor-Ebene',
    }),
    navs: [
      {
        id: 'vector-layer',
        label: formatMessage({ id: 'fN0sZQ', defaultMessage: 'Vektor-Ebene' }),
      },
      {
        id: 'displays',
        label: buildNavLabel({
          loading,
          countFiltered: nav?.vector_layer_displays_count_unfiltered ?? 0,
          namePlural: formatMessage({
            id: 'yM1M0B',
            defaultMessage: 'Anzeigen',
          }),
        }),
      },
      ...(mayPublish ?
        [
          {
            id: 'publications',
            label: buildNavLabel({
              loading,
              countFiltered:
                nav?.vector_layer_publications_count_unfiltered ?? 0,
              namePlural: formatMessage({
                id: '1t7JV6',
                defaultMessage: 'Publikationen',
              }),
            }),
          },
        ]
      : []),
    ],
  }

  return { loading, navData }
}
