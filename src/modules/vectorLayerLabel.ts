import { useMemo } from 'react'
import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'

import { getOwnLayerLabels } from './ownLayerLabels.ts'
import { useProjectLabel } from './navRollupsContext.ts'
import { languageAtom } from '../store.ts'
import type { Language } from '../store.ts'
import type VectorLayers from '../models/public/VectorLayers.ts'
import type PlaceLevels from '../models/public/PlaceLevels.ts'

// Own (places/actions/checks/observations) vector layers do not store a label —
// their display label is derived from the project's place_levels at render time.
// This replaces the old updateTableVectorLayerLabels.ts, which wrote the derived
// label back into vector_layers.label on every load (producing spurious pending
// operations). See plan: "vector_layers labels redesign".

// Language-specific name with German fallback: projects may define place
// level names in German only, and a specific German name ('Populationen')
// beats the generic i18n fallback ('Places') in any language
const pluralName = (
  pl: PlaceLevels | undefined,
  language: Language,
): string | null | undefined => {
  if (!pl) return undefined
  switch (language) {
    case 'en':
      return pl.name_plural_en ?? pl.name_plural_de
    case 'fr':
      return pl.name_plural_fr ?? pl.name_plural_de
    case 'it':
      return pl.name_plural_it ?? pl.name_plural_de
    default:
      return pl.name_plural_de
  }
}

const singularName = (
  pl: PlaceLevels | undefined,
  language: Language,
): string | null | undefined => {
  if (!pl) return undefined
  switch (language) {
    case 'en':
      return pl.name_singular_en ?? pl.name_singular_de
    case 'fr':
      return pl.name_singular_fr ?? pl.name_singular_de
    case 'it':
      return pl.name_singular_it ?? pl.name_singular_de
    default:
      return pl.name_singular_de
  }
}

/** Display label for an own (places/actions/checks/observations) vector layer. */
export const getOwnVectorLayerLabel = (
  vectorLayer: Pick<VectorLayers, 'own_table' | 'own_table_level'>,
  language: Language,
  placeLevels: PlaceLevels[] | undefined,
  projectLabel?: string,
): string => {
  const labels = getOwnLayerLabels(language)
  const placeLevel = placeLevels?.find(
    (pl) => pl.level == vectorLayer.own_table_level,
  )
  const singular = singularName(placeLevel, language)

  switch (vectorLayer.own_table) {
    case 'current_project_area':
      return labels.projectAreaLabel(projectLabel)
    case 'places':
      return pluralName(placeLevel, language) ?? labels.placesLabel
    case 'actions':
      return singular ?
          labels.actionsByPlaceLabel(singular)
        : labels.actionsLabel
    case 'checks':
      return singular ? labels.checksByPlaceLabel(singular) : labels.checksLabel
    case 'observations_assigned':
      return singular ?
          labels.observationsAssignedByPlaceLabel(singular)
        : labels.observationsAssignedLabel
    case 'observations_assigned_lines':
      return singular ?
          labels.observationsAssignedLinesLabel(singular)
        : labels.observationsAssignedLinesLabel(labels.placesLabel)
    case 'observations_to_assess':
      return labels.observationsToAssessLabel
    case 'observations_not_to_assign':
      return labels.observationsNotToAssignLabel
    default:
      return vectorLayer.own_table ?? ''
  }
}

// what a layer that is not an own table layer carries: label_<language> with
// de fallback
const storedLabel = (
  vectorLayer: Pick<VectorLayers, `label_${Language}` | 'label_de'>,
  language: Language,
) => vectorLayer[`label_${language}`]?.trim() || vectorLayer.label_de

/**
 * Display label for the layer of a table view: the place level's plural name
 * before the view's own — 'Sub-Populations: Field checks' — so that a view of
 * the same name on another level is told apart ('Populations: Field checks').
 * As for the other own layers, the level's part comes from place_levels at
 * render time: a renamed level renames these labels too. The view's part is
 * what the layer carries (own_vector_layers_needed copies the view's plural
 * names; a renamed view renames its layers). Either falls back to German; a
 * level without any name leaves the view's name alone.
 */
export const getOwnViewLayerLabel = (
  vectorLayer: Pick<
    VectorLayers,
    'own_table_level' | 'label_de' | `label_${Language}`
  >,
  language: Language,
  placeLevels: PlaceLevels[] | undefined,
): string => {
  const view = storedLabel(vectorLayer, language)?.trim()
  const placeLevel = placeLevels?.find(
    (pl) => pl.level == vectorLayer.own_table_level,
  )
  const place = pluralName(placeLevel, language)?.trim()
  return place && view ?
      getOwnLayerLabels(language).viewByPlaceLabel(place, view)
    : (view ?? '')
}

/**
 * Unified display label for any vector layer.
 * - own layers: derived from place_levels + language
 * - the layer of a table view: '{place level}: {view}' (getOwnViewLayerLabel)
 * - wfs/upload: stored label_<language> with de fallback, then name, then id
 */
export const getVectorLayerLabel = (
  vectorLayer: VectorLayers | null | undefined,
  language: Language,
  placeLevels: PlaceLevels[] | undefined,
  projectLabel?: string,
): string => {
  if (!vectorLayer) return ''
  const label =
    vectorLayer.type !== 'own' ? storedLabel(vectorLayer, language)
    : vectorLayer.table_view_id ?
      getOwnViewLayerLabel(vectorLayer, language, placeLevels)
    : getOwnVectorLayerLabel(vectorLayer, language, placeLevels, projectLabel)
  return (
    label?.trim() || vectorLayer.name?.trim() || vectorLayer.vector_layer_id
  )
}

/** Loads the place_levels for a project (single shared query for label lookup). */
export const usePlaceLevels = (projectId?: string): PlaceLevels[] => {
  const res = useLiveQuery<PlaceLevels>(
    `SELECT * FROM place_levels WHERE project_id = $1`,
    [projectId],
  )
  return res?.rows ?? []
}

/** Display label for a single vector layer, loading place_levels as needed. */
export const useVectorLayerLabel = (
  vectorLayer: VectorLayers | null | undefined,
  projectId?: string,
): string => {
  const [language] = useAtom(languageAtom)
  const placeLevels = usePlaceLevels(projectId)
  const projectLabel = useProjectLabel(projectId)
  return getVectorLayerLabel(vectorLayer, language, placeLevels, projectLabel)
}

/** Map a list of vector layers to their display labels. */
export const useVectorLayerLabels = (
  vectorLayers: VectorLayers[],
  projectId?: string,
): string[] => {
  const [language] = useAtom(languageAtom)
  const placeLevels = usePlaceLevels(projectId)
  const projectLabel = useProjectLabel(projectId)
  return useMemo(
    () =>
      vectorLayers.map((vl) =>
        getVectorLayerLabel(vl, language, placeLevels, projectLabel),
      ),
    [vectorLayers, language, placeLevels, projectLabel],
  )
}
