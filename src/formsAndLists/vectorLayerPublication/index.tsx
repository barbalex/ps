import { useRef, useState } from 'react'
import { useParams } from '@tanstack/react-router'
import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useSetAtom } from 'jotai'

import { getValueFromChange } from '../../modules/getValueFromChange.ts'
import { useMayDesignProject } from '../../modules/useMayDesignProject.ts'
import { Header } from './Header.tsx'
import { ErrorBoundary } from '../../components/shared/ErrorBoundary.tsx'
import { Loading } from '../../components/shared/Loading.tsx'
import { NotFound } from '../../components/NotFound.tsx'
import { PublicationForm } from './Form.tsx'
import { addOperationAtom } from '../../store.ts'
import type { FieldChangeData } from '../../components/shared/fieldChange.ts'
import type VectorLayerPublications from '../../models/public/VectorLayerPublications.ts'

import '../../form.css'

type Validations = Record<
  string,
  { state: 'error'; message: string } | undefined
>

/**
 * A publication of a vector layer: one collection of the OGC API – Features
 * service. Like every form it writes the local database at once and queues
 * the change for the server, where only a designer's or owner's write passes.
 */
export const VectorLayerPublication = () => {
  const params = useParams({ strict: false })
  const vectorLayerPublicationId = params.vectorLayerPublicationId
  const db = usePGlite()
  const addOperation = useSetAtom(addOperationAtom)
  const [validations, setValidations] = useState<Validations>({})
  const autoFocusRef = useRef<HTMLInputElement>(null)

  // with the project of its layer: the form's gate is the designer role there
  const res = useLiveQuery(
    `SELECT p.*, l.project_id AS layer_project_id
     FROM vector_layer_publications p
     JOIN vector_layers l USING (vector_layer_id)
     WHERE p.vector_layer_publication_id = $1`,
    [vectorLayerPublicationId],
  )
  const withProject = res?.rows?.[0] as
    (VectorLayerPublications & { layer_project_id: string }) | undefined
  // the project is not a column of the publication: it must not reach the queue
  const { layer_project_id: layerProjectId, ...publication } = withProject ?? {}
  const row = withProject ? (publication as VectorLayerPublications) : undefined
  // publishing is designer work: nobody else gets the form
  const mayDesign = useMayDesignProject(layerProjectId)

  const onChange = async (
    e: React.ChangeEvent<HTMLElement>,
    // the form also sends lists, for the filter and properties columns
    data?: FieldChangeData | { value: unknown },
  ) => {
    const { name, value } = getValueFromChange(
      e,
      data as FieldChangeData | undefined,
    )
    // only change if value has changed: maybe only focus entered and left
    if (!name || (row as unknown as Record<string, unknown>)[name] === value)
      return

    try {
      // the name is one of the form's own fields
      await db.query(
        `UPDATE vector_layer_publications SET "${name}" = $1 WHERE vector_layer_publication_id = $2`,
        [value, vectorLayerPublicationId],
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
    // add task to update server and rollback PGlite in case of error
    addOperation({
      table: 'vector_layer_publications',
      rowIdName: 'vector_layer_publication_id',
      rowId: vectorLayerPublicationId!,
      operation: 'update',
      draft: { [name]: value },
      prev: { ...row },
    })
  }

  if (!res) return <Loading />

  if (!row || !mayDesign) {
    return (
      <NotFound
        table="Publikation"
        id={vectorLayerPublicationId}
      />
    )
  }

  return (
    <ErrorBoundary>
      <div className="form-outer-container">
        <Header
          autoFocusRef={autoFocusRef}
          vectorLayerPublicationId={vectorLayerPublicationId!}
        />
        <div className="form-container">
          <PublicationForm
            row={row}
            onChange={onChange}
            validations={validations}
          />
        </div>
      </div>
    </ErrorBoundary>
  )
}
