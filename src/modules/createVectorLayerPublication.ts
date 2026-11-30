import { v7 as uuidv7 } from 'uuid'

import { addOperationAtom, pgliteDbAtom, store, type Language } from '../store.ts'
import { availablePropertiesOf } from './vectorLayerPublications.ts'
import { getVectorLayerLabel } from './vectorLayerLabel.ts'
import type PlaceLevels from '../models/public/PlaceLevels.ts'

const LANGUAGES: readonly Language[] = ['de', 'en', 'fr', 'it']
import type VectorLayers from '../models/public/VectorLayers.ts'

/**
 * A new publication of a layer: one collection of the OGC API – Features
 * service. Like any other row it is written to the local database at once
 * and queued for the server; the collection is addressable from here, and
 * the server serves it once the row has synced.
 *
 * The label is pre-filled with the owner, the project and the layer — "FNS
 * Kt. ZH: apflora – Kontrollen" — so cantons with the same project name are
 * told apart where GIS users read it. Every property the layer has is
 * published at first; the designer narrows that in the form.
 * Returns null when there is no such layer.
 */
export const createVectorLayerPublication = async ({
  vectorLayerId,
}: {
  vectorLayerId: string
}): Promise<string | null> => {
  const db = store.get(pgliteDbAtom)!
  const {
    rows: [layer],
  } = await db.query<VectorLayers>(
    `SELECT * FROM vector_layers WHERE vector_layer_id = $1`,
    [vectorLayerId],
  )
  if (!layer) return null

  const properties = (await availablePropertiesOf(db, layer)).map(
    (property) => property.name,
  )
  const {
    rows: [project],
  } = await db.query<{ name: string | null; owner: string | null }>(
    `SELECT p.name, a.label AS owner
     FROM projects p LEFT JOIN accounts a USING (account_id)
     WHERE p.project_id = $1`,
    [layer.project_id],
  )
  const { rows: placeLevels } = await db.query<PlaceLevels>(
    `SELECT * FROM place_levels WHERE project_id = $1`,
    [layer.project_id],
  )
  const projectName = project?.name?.trim() || null
  const owner = project?.owner?.trim() || null
  const labels = Object.fromEntries(
    LANGUAGES.map((language) => [
      `label_${language}`,
      [
        [owner, projectName].filter(Boolean).join(': '),
        getVectorLayerLabel(layer, language, placeLevels, projectName ?? undefined),
      ]
        .filter(Boolean)
        .join(' – '),
    ]),
  )

  const vector_layer_publication_id = uuidv7()
  await db.query(
    `INSERT INTO vector_layer_publications
       (vector_layer_publication_id, vector_layer_id, label_de, label_en, label_fr, label_it, properties)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      vector_layer_publication_id,
      vectorLayerId,
      labels.label_de,
      labels.label_en,
      labels.label_fr,
      labels.label_it,
      JSON.stringify(properties),
    ],
  )
  store.set(addOperationAtom, {
    table: 'vector_layer_publications',
    operation: 'insert',
    draft: {
      vector_layer_publication_id,
      vector_layer_id: vectorLayerId,
      ...labels,
      properties,
    },
  })
  return vector_layer_publication_id
}
