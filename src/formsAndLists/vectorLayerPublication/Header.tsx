import { useNavigate, useParams } from '@tanstack/react-router'
import { useLiveQuery } from '@electric-sql/pglite-react'
import { useEffect, useRef } from 'react'
import { useIntl } from 'react-intl'

import { FormHeader } from '../../components/FormHeader/index.tsx'
import { createVectorLayerPublication } from '../../modules/createVectorLayerPublication.ts'
import { useRequestRowDelete } from '../../modules/deleteRow.ts'

export const Header = ({
  vectorLayerPublicationId,
  autoFocusRef,
}: {
  vectorLayerPublicationId: string
  autoFocusRef?: React.RefObject<HTMLInputElement | null>
}) => {
  const requestDelete = useRequestRowDelete()
  const navigate = useNavigate()
  const { formatMessage } = useIntl()
  const { projectId, vectorLayerId } = useParams({ strict: false })

  // Keep a ref to the current id so it's always fresh in callbacks:
  // without this users can only click toNext or toPrevious once
  const idRef = useRef(vectorLayerPublicationId)
  useEffect(() => {
    idRef.current = vectorLayerPublicationId
  }, [vectorLayerPublicationId])

  // the publications of the same layer, in the order of the list
  const res = useLiveQuery<{ id: string }>(
    `SELECT vector_layer_publication_id AS id
     FROM vector_layer_publications
     WHERE vector_layer_id = (SELECT vector_layer_id FROM vector_layer_publications
                              WHERE vector_layer_publication_id = $1)
     ORDER BY label, vector_layer_publication_id`,
    [vectorLayerPublicationId],
  )
  const siblings = (res?.rows ?? []).map((sibling) => sibling.id)

  // opening a sibling stays on its form
  // the search comes along: the list's filter (an f-* param) stays visible to
  // the form's Rows section
  const openFrom = (id: string) =>
    navigate({
      to: `../${id}/vector-layer-publication`,
      params: (prev: Record<string, unknown>) => ({
        ...prev,
        vectorLayerPublicationId: id,
      }),
      search: (prev: Record<string, unknown>) => prev,
    } as unknown as Parameters<typeof navigate>[0])

  const addRow = async () => {
    const id = await createVectorLayerPublication({
      vectorLayerId: vectorLayerId!,
    })
    if (!id) return
    // relative to the new row's place in the list: the same list, one row further
    navigate({
      to: `/data/projects/${projectId}/vector-layers/${vectorLayerId}/publications/${id}/vector-layer-publication`,
      params: (prev: Record<string, unknown>) => ({
        ...prev,
        vectorLayerPublicationId: id,
      }),
      search: (prev: Record<string, unknown>) => prev,
    } as unknown as Parameters<typeof navigate>[0])
    autoFocusRef?.current?.focus()
  }

  const deleteRow = () =>
    requestDelete({
      table: 'vector_layer_publications',
      rowIdName: 'vector_layer_publication_id',
      rowId: vectorLayerPublicationId,
      navigateTo: '..' as const,
    })

  const step = (offset: number) => {
    if (siblings.length < 2) return
    const at = siblings.indexOf(idRef.current)
    openFrom(siblings[(at + offset + siblings.length) % siblings.length]!)
  }

  return (
    <FormHeader
      title={formatMessage({ id: 'r3c0KI', defaultMessage: 'Publikation' })}
      addRow={addRow}
      deleteRow={deleteRow}
      toNext={() => step(1)}
      toPrevious={() => step(-1)}
      toNextDisabled={siblings.length < 2}
      toPreviousDisabled={siblings.length < 2}
      tableName={formatMessage({ id: 'r3c0KI', defaultMessage: 'Publikation' })}
    />
  )
}
