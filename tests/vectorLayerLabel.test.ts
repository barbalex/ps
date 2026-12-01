import { describe, expect, it } from 'vitest'

import { getVectorLayerLabel } from '../src/modules/vectorLayerLabel.ts'
import type VectorLayers from '../src/models/public/VectorLayers.ts'
import type PlaceLevels from '../src/models/public/PlaceLevels.ts'

/**
 * Display labels of vector layers. The layers of table views carry the view's
 * plural names and get the place level's plural name put before them — so
 * that a view of the same name on another level is told apart.
 */

// a project with two place levels, names as a project may fill them: German
// everywhere, English everywhere, Italian only for the second
const placeLevels = [
  {
    level: 1,
    name_plural_de: 'Populationen',
    name_plural_en: 'Populations',
    name_singular_de: 'Population',
    name_singular_en: 'Population',
  },
  {
    level: 2,
    name_plural_de: 'Teil-Populationen',
    name_plural_en: 'Sub-Populations',
    name_plural_it: 'Sotto-popolazioni',
    name_singular_de: 'Teil-Population',
    name_singular_en: 'Sub-Population',
  },
] as unknown as PlaceLevels[]

const viewLayer = (
  level: 1 | 2,
  names: Partial<VectorLayers> = {},
): VectorLayers =>
  ({
    vector_layer_id: '0190a000-0000-7000-8000-000000000001',
    project_id: '0190a000-0000-7000-8000-000000000002',
    type: 'own',
    own_table: 'checks',
    own_table_level: level,
    table_view_id: '0190a000-0000-7000-8000-000000000003',
    name: `view_${level}_0190a000-0000-7000-8000-000000000003`,
    label_de: 'Feld-Kontrollen',
    label_en: 'Field checks',
    label_fr: null,
    label_it: null,
    ...names,
  }) as VectorLayers

const checksLayer = (level: 1 | 2): VectorLayers =>
  ({
    vector_layer_id: '0190a000-0000-7000-8000-000000000011',
    type: 'own',
    own_table: 'checks',
    own_table_level: level,
    table_view_id: null,
    name: `checks_${level}`,
  }) as VectorLayers

describe('the layer of a table view', () => {
  it('is named after its place level, then its view', () => {
    expect(getVectorLayerLabel(viewLayer(2), 'en', placeLevels)).toBe(
      'Sub-Populations: Field checks',
    )
    expect(getVectorLayerLabel(viewLayer(2), 'de', placeLevels)).toBe(
      'Teil-Populationen: Feld-Kontrollen',
    )
  })

  it('is told apart from a view of the same name on another level', () => {
    expect(getVectorLayerLabel(viewLayer(1), 'en', placeLevels)).toBe(
      'Populations: Field checks',
    )
    expect(getVectorLayerLabel(viewLayer(2), 'en', placeLevels)).toBe(
      'Sub-Populations: Field checks',
    )
  })

  it('falls back to German for either part, as the other own layers do', () => {
    // the second level's name in Italian, the view's not
    expect(getVectorLayerLabel(viewLayer(2), 'it', placeLevels)).toBe(
      'Sotto-popolazioni: Feld-Kontrollen',
    )
    // neither in French
    expect(getVectorLayerLabel(viewLayer(2), 'fr', placeLevels)).toBe(
      'Teil-Populationen: Feld-Kontrollen',
    )
    // the view's German name only
    expect(
      getVectorLayerLabel(viewLayer(2, { label_en: null }), 'en', placeLevels),
    ).toBe('Sub-Populations: Feld-Kontrollen')
  })

  it('shows the view’s name alone where no place level is known', () => {
    expect(getVectorLayerLabel(viewLayer(2), 'en', undefined)).toBe(
      'Field checks',
    )
    expect(getVectorLayerLabel(viewLayer(2), 'en', [])).toBe('Field checks')
  })

  it('has a name that follows a renamed place level, as it is read at render time', () => {
    const renamed = placeLevels.map((pl) =>
      pl.level === 2 ? { ...pl, name_plural_en: 'Part populations' } : pl,
    )
    expect(getVectorLayerLabel(viewLayer(2), 'en', renamed)).toBe(
      'Part populations: Field checks',
    )
  })

  it('falls back to the layer’s name when the view has no names', () => {
    expect(
      getVectorLayerLabel(
        viewLayer(2, { label_de: null, label_en: null }),
        'en',
        placeLevels,
      ),
    ).toBe('view_2_0190a000-0000-7000-8000-000000000003')
  })
})

describe('the other own layers', () => {
  it('keep their labels: the level’s singular name before the table', () => {
    expect(getVectorLayerLabel(checksLayer(2), 'en', placeLevels)).toBe(
      'Sub-Population: Checks',
    )
    expect(getVectorLayerLabel(checksLayer(2), 'de', placeLevels)).toBe(
      'Teil-Population: Kontrollen',
    )
  })
})
