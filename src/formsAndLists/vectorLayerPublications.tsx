import { useNavigate, useParams } from '@tanstack/react-router'

import { ListHeader } from '../components/ListHeader.tsx'
import { Loading } from '../components/shared/Loading.tsx'
import { Row } from '../components/shared/Row.tsx'
import { createVectorLayerPublication } from '../modules/createVectorLayerPublication.ts'
import { useVectorLayerPublicationsNavData } from '../modules/useVectorLayerPublicationsNavData.ts'
import { useMayDesignProject } from '../modules/useMayDesignProject.ts'
import { NotFound } from '../components/NotFound.tsx'

import '../form.css'

/**
 * The publications of a vector layer: each is a collection the OGC API –
 * Features service serves (oapif.mjs). They live here and not in the layer
 * form because one layer can be published several times, each with its own
 * filter and properties.
 */
export const VectorLayerPublications = () => {
  const params = useParams({ strict: false })
  const { projectId, vectorLayerId } = params
  const navigate = useNavigate()

  const { loading, navData } = useVectorLayerPublicationsNavData({
    projectId: projectId!,
    vectorLayerId: vectorLayerId!,
  })
  const { navs, label, nameSingular } = navData

  // publishing is designer work: the page is not there for anyone else, and
  // the server would only refuse what the add button starts
  const mayDesign = useMayDesignProject(projectId)
  if (!mayDesign) {
    return (
      <NotFound
        table={label}
        id=""
      />
    )
  }

  const add = async () => {
    const id = await createVectorLayerPublication({
      vectorLayerId: vectorLayerId!,
    })
    if (!id) return
    // the new publication opens at once: its label and what it serves are set in its form
    navigate({
      to: `${id}/vector-layer-publication`,
      params: (prev: Record<string, unknown>) => ({
        ...prev,
        vectorLayerPublicationId: id,
      }),
      // the list's filter (an f-* param) comes along: the form offers it
      search: (prev: Record<string, unknown>) => prev,
    } as unknown as Parameters<typeof navigate>[0])
  }

  return (
    <div className="list-view">
      <ListHeader
        label={label}
        nameSingular={nameSingular}
        addRow={add}
      />
      <div className="list-container">
        {loading ?
          <Loading />
        : navs.map(({ id, label }) => (
            <Row
              key={id}
              to={`${id}/vector-layer-publication`}
              label={label ?? id}
            />
          ))
        }
      </div>
    </div>
  )
}
