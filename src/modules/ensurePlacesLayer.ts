import { pgliteDbAtom, store } from '../store.ts'
import { createVectorLayer } from './createRows.ts'

/**
 * The places layer of the level a new place belongs to, as creating a place
 * ensures it. The first level's is the base — it exists before any level is
 * configured. The second level has one only while it is configured
 * (own_vector_layers_needed, 04_ownVectorLayers.sql): the client removes
 * places_2 the moment its place level is gone, so building it for a project
 * without that level would only churn — the layer appearing, and going again
 * at once. Nothing is built then: the place is created all the same, and is
 * drawn once the level is configured. Returns the layer's id, or null when
 * the level is not.
 */
export const ensurePlacesLayer = async (projectId: string, level: 1 | 2) => {
  if (level === 2) {
    const db = store.get(pgliteDbAtom)
    const levelHere = await db?.query(
      `SELECT 1 FROM place_levels WHERE project_id = $1 AND level = 2 LIMIT 1`,
      [projectId],
    )
    if (!levelHere?.rows?.length) return null
  }
  return createVectorLayer({
    projectId,
    type: 'own',
    ownTable: 'places',
    ownTableLevel: level,
    name: `places_${level}`,
  })
}
