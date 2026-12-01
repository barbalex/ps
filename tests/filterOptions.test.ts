import { expect, it } from 'vitest'

import { filterOptions, type FilterOption } from '../src/modules/filterOptions.ts'

/**
 * The filter of the filterable combobox — the layer picker of a WMS/WFS
 * service (a service like the federal one lists several hundred layers) and
 * the service dropdowns of the forms.
 */

const layers: FilterOption[] = [
  { value: 'ch.bafu.bundesinventare-amphibien', label: 'Amphibian spawning areas' },
  { value: 'e2e:amphibien-2', label: 'Amphibienlaichgebiete Süd' },
  { value: 'ch.bafu.bundesinventare-bln', label: null },
  { value: 'e2e:layer-7', label: 'E2e Layer 7' },
]

it('keeps the options whose label or name contains the search, either way round in case', () => {
  expect(filterOptions(layers, 'AMPHIB').map((l) => l.value)).toEqual([
    'ch.bafu.bundesinventare-amphibien',
    'e2e:amphibien-2',
  ])
  // by name, the identifier
  expect(filterOptions(layers, 'bln').map((l) => l.value)).toEqual([
    'ch.bafu.bundesinventare-bln',
  ])
  // by label alone
  expect(filterOptions(layers, 'süd').map((l) => l.value)).toEqual([
    'e2e:amphibien-2',
  ])
})

it('returns every option for a search of whitespace only, and none for no match', () => {
  expect(filterOptions(layers, '   ')).toBe(layers)
  expect(filterOptions(layers, 'nothing of the sort')).toEqual([])
})
