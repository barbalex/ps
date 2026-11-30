import { useRef, useState } from 'react'
import {
  Outlet,
  useNavigate,
  useParams,
  useLocation,
} from '@tanstack/react-router'
import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useSetAtom } from 'jotai'
import { useIntl } from 'react-intl'
import * as fluentUiReactComponents from '@fluentui/react-components'
import { FaPlus } from 'react-icons/fa'

import { Header } from './Header.tsx'
import { VectorLayerForm as Form } from './Form/index.tsx'
import { VectorLayerDisplays } from '../vectorLayerDisplays.tsx'
import { VectorLayerPublications } from '../vectorLayerPublications.tsx'
import { createVectorLayerDisplay } from '../../modules/createRows.ts'
import { createVectorLayerPublication } from '../../modules/createVectorLayerPublication.ts'
import { Loading } from '../../components/shared/Loading.tsx'
import { getValueFromChange } from '../../modules/getValueFromChange.ts'
import { useMayDesignProject } from '../../modules/useMayDesignProject.ts'
import { isPublishable } from '../../modules/vectorLayerPublications.ts'
import { NotFound } from '../../components/NotFound.tsx'
import { Section } from '../../components/shared/Section.tsx'
import { addOperationAtom } from '../../store.ts'
import type VectorLayers from '../../models/public/VectorLayers.ts'
import styles from './WithDisplays.module.css'

import '../../form.css'
import type { FieldChangeData } from '../../components/shared/fieldChange.ts'

const { Button } = fluentUiReactComponents

export const VectorLayerWithDisplays = ({ from }: { from: string }) => {
  const { projectId, vectorLayerId } = useParams({ strict: false })
  const addOperation = useSetAtom(addOperationAtom)
  const { formatMessage } = useIntl()
  const [validations, setValidations] = useState<
    Record<string, { state: 'error'; message: string }>
  >({})

  const autoFocusRef = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const location = useLocation()

  const db = usePGlite()
  const res = useLiveQuery(
    `SELECT * FROM vector_layers WHERE vector_layer_id = $1`,
    [vectorLayerId],
  )
  const row: VectorLayers | undefined = res?.rows?.[0] as
    VectorLayers | undefined

  const projectRes = useLiveQuery(
    `SELECT vlds_in_vector_layer FROM projects WHERE project_id = $1`,
    [projectId],
  )
  const vldsInVectorLayer =
    projectRes?.rows?.[0]?.vlds_in_vector_layer !== false

  const displayCountRes = useLiveQuery(
    `SELECT COUNT(*)::int AS count FROM vector_layer_displays WHERE vector_layer_id = $1`,
    [vectorLayerId],
  )
  const displayCount = displayCountRes?.rows?.[0]?.count ?? 0

  const vectorLayerBaseUrl = `/data/projects/${projectId}/vector-layers/${vectorLayerId}`
  const displaysUrl = `${vectorLayerBaseUrl}/displays`

  const isDisplaysOpen = location.pathname.includes(
    `/vector-layers/${vectorLayerId}/displays`,
  )
  const isDisplaysList = /\/displays\/?$/.test(location.pathname)

  // publishing is designer work: designers and owners get the section, and
  // only for a layer that can be published at all
  const mayDesign = useMayDesignProject(projectId)
  const mayPublish = !!row && mayDesign && isPublishable(row)
  const publicationCountRes = useLiveQuery(
    `SELECT COUNT(*)::int AS count FROM vector_layer_publications WHERE vector_layer_id = $1`,
    [vectorLayerId],
  )
  const publicationCount = publicationCountRes?.rows?.[0]?.count ?? 0
  const publicationsUrl = `${vectorLayerBaseUrl}/publications`
  const isPublicationsOpen = location.pathname.includes(
    `/vector-layers/${vectorLayerId}/publications`,
  )
  const isPublicationsList = /\/publications\/?$/.test(location.pathname)

  const onClickAddPublication = async () => {
    const id = await createVectorLayerPublication({
      vectorLayerId: vectorLayerId!,
    })
    if (!id) return
    navigate({
      to: `${publicationsUrl}/${id}/vector-layer-publication`,
      params: (prev: Record<string, unknown>) => ({
        ...prev,
        vectorLayerPublicationId: id,
      }),
      // the list's filter (an f-* param) comes along: the form offers it
      search: (prev: Record<string, unknown>) => prev,
    } as unknown as Parameters<typeof navigate>[0])
  }

  const onClickAddDisplay = async () => {
    const id = await createVectorLayerDisplay({ vectorLayerId })
    if (!id) return
    navigate({ to: `${displaysUrl}/${id}/vector-layer-display` })
  }

  const displaysHeaderActions =
    vldsInVectorLayer && isDisplaysList ?
      <>
        <Button
          size="medium"
          title={formatMessage({ id: 'Yt5rMs', defaultMessage: 'neu' })}
          icon={<FaPlus />}
          onClick={onClickAddDisplay}
        />
      </>
    : undefined

  const publicationsHeaderActions =
    mayPublish && isPublicationsList ?
      <>
        <Button
          size="medium"
          title={formatMessage({ id: 'Yt5rMs', defaultMessage: 'neu' })}
          icon={<FaPlus />}
          onClick={onClickAddPublication}
        />
      </>
    : undefined

  const onChange = async (
    e: React.ChangeEvent<HTMLElement>,
    data?: FieldChangeData,
  ) => {
    const { name, value } = getValueFromChange(e, data)
    if ((row as unknown as Record<string, unknown>)[name] === value) return

    try {
      await db.query(
        `UPDATE vector_layers SET ${name} = $1 WHERE vector_layer_id = $2`,
        [value, vectorLayerId],
      )
    } catch (error) {
      setValidations((prev) => ({
        ...prev,
        [name]: {
          state: 'error',
          message: error instanceof Error ? error.message : String(error),
        },
      }))
      return
    }
    setValidations((prev) => {
      const { [name]: _, ...rest } = prev
      return rest
    })
    addOperation({
      table: 'vector_layers',
      rowIdName: 'vector_layer_id',
      rowId: vectorLayerId,
      operation: 'update',
      draft: { [name]: value },
      prev: { ...row },
    })
  }

  if (!res || !projectRes) return <Loading />

  if (!row) {
    return (
      <NotFound
        table={formatMessage({ id: 'fN0sZQ', defaultMessage: 'Vektor-Ebene' })}
        id={vectorLayerId}
      />
    )
  }

  return (
    <div className="form-outer-container">
      <Header
        autoFocusRef={autoFocusRef}
        row={row}
        from={from}
      />
      <div className="form-container">
        <Form
          onChange={onChange}
          validations={validations}
          row={row}
          from={from}
        />
        {vldsInVectorLayer ?
          <Section
            title={`${formatMessage({ id: 'yM1M0B', defaultMessage: 'Anzeigen' })} (${displayCount})`}
            parentUrl={vectorLayerBaseUrl}
            listUrl={displaysUrl}
            isOpen={isDisplaysOpen}
            titleClassName={styles.sectionTitle}
            childrenClassName={styles.sectionChildren}
            headerActions={displaysHeaderActions}
          >
            {isDisplaysOpen &&
              (isDisplaysList ?
                <VectorLayerDisplays hideHeader />
              : <Outlet />)}
          </Section>
        : null}
        {mayPublish ?
          <Section
            title={`${formatMessage({ id: '1t7JV6', defaultMessage: 'Publikationen' })} (${publicationCount})`}
            parentUrl={vectorLayerBaseUrl}
            listUrl={publicationsUrl}
            isOpen={isPublicationsOpen}
            titleClassName={styles.sectionTitle}
            childrenClassName={styles.sectionChildren}
            headerActions={publicationsHeaderActions}
          >
            {isPublicationsOpen &&
              (isPublicationsList ? <VectorLayerPublications /> : <Outlet />)}
          </Section>
        : null}
      </div>
    </div>
  )
}
