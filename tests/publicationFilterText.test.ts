import { describe, expect, it } from 'vitest'

import {
  conditionPart,
  filterParts,
} from '../src/modules/publicationFilterText.ts'
import {
  availablePropertiesOf,
  hasListFilter,
  isPublishable,
  publicationFilter,
  publicationProperties,
} from '../src/modules/vectorLayerPublications.ts'
import { filterStringFromFilter } from '../src/modules/rowFilterSql.mjs'
import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'

// The publication form's own rules: which layers can be published, what a
// stored filter says, and which properties a layer has.

describe('isPublishable / hasListFilter', () => {
  it('publishes upload layers and own layers of places, actions, checks and the project area', () => {
    expect(isPublishable({ type: 'upload', own_table: null })).toBe(true)
    for (const own_table of [
      'places',
      'actions',
      'checks',
      'current_project_area',
    ] as const)
      expect(isPublishable({ type: 'own', own_table }), own_table).toBe(true)
  })

  it('publishes neither observations (imported data) nor wfs layers', () => {
    expect(
      isPublishable({ type: 'own', own_table: 'observations_to_assess' }),
    ).toBe(false)
    expect(
      isPublishable({ type: 'own', own_table: 'observations_assigned' }),
    ).toBe(false)
    expect(isPublishable({ type: 'wfs', own_table: null })).toBe(false)
  })

  it('offers the current list filter for the tables that have a list view', () => {
    for (const own_table of ['places', 'actions', 'checks'] as const)
      expect(hasListFilter({ type: 'own', own_table }), own_table).toBe(true)
    expect(
      hasListFilter({ type: 'own', own_table: 'current_project_area' }),
    ).toBe(false)
    expect(hasListFilter({ type: 'upload', own_table: null })).toBe(false)
  })
})

describe('the columns of a publication', () => {
  it('reads the filter and the properties, whatever else is stored there', () => {
    expect(publicationFilter(null)).toEqual([])
    expect(publicationFilter([{ a: 1 }])).toEqual([{ a: 1 }])
    expect(publicationFilter({ no: 'array' })).toEqual([])
    expect(publicationProperties(null)).toBeNull()
    expect(publicationProperties(['name'])).toEqual(['name'])
    expect(publicationProperties('name')).toBeNull()
  })
})

describe('conditionPart', () => {
  it('names the field, not its storage', () => {
    expect(conditionPart('data.typ', { $eq: 'fv' })).toEqual({
      kind: 'equals',
      name: 'typ',
      value: 'fv',
    })
    expect(conditionPart('date', { $ne: '2019' })).toEqual({
      kind: 'not',
      name: 'date',
      value: '2019',
    })
  })

  it('tells contains, exact, empty and multiselect apart', () => {
    expect(conditionPart('label', 'Teich')).toEqual({
      kind: 'like',
      name: 'label',
      value: 'Teich',
    })
    expect(conditionPart('year', 2019)).toEqual({
      kind: 'equals',
      name: 'year',
      value: '2019',
    })
    expect(conditionPart('done', true)).toEqual({
      kind: 'equals',
      name: 'done',
      value: 'true',
    })
    for (const empty of [null, undefined, ''])
      expect(conditionPart('note', empty), String(empty)).toEqual({
        kind: 'empty',
        name: 'note',
      })
    expect(conditionPart('data.tags', { $all: ['a', 1] })).toEqual({
      kind: 'all',
      name: 'tags',
      value: 'a, 1',
    })
    expect(conditionPart('data.tags', { $any: ['b'] })).toEqual({
      kind: 'any',
      name: 'tags',
      value: 'b',
    })
  })

  it('groups a filter as the service compiles it: OR-groups of AND-conditions', () => {
    const filter = [{ a: 'x', 'data.b': { $ne: 'y' } }, { c: null }]
    expect(filterParts(filter)).toEqual([
      [
        { kind: 'like', name: 'a', value: 'x' },
        { kind: 'not', name: 'b', value: 'y' },
      ],
      [{ kind: 'empty', name: 'c' }],
    ])
    expect(filterParts(null)).toEqual([])
    // every part stands for a condition the filter compiler accepts
    expect(filterStringFromFilter(filter as never)).toBe(
      `("a"::text ILIKE E'\\045x\\045' AND data ->> E'b'::text IS DISTINCT FROM E'y') OR "c" IS NULL`,
    )
  })
})

describe('availablePropertiesOf', () => {
  let fixture: TestFixture
  it('names the properties by the service’s rules', async () => {
    fixture = await createTestDb()
    try {
      const upload = await availablePropertiesOf(fixture.db, {
        project_id: fixture.ids.project,
        type: 'upload',
        own_table: null,
        own_table_level: 1,
        properties: ['Art', 'art', 'id'],
      })
      expect(upload.map((property) => property.name)).toEqual([
        'Art',
        'art_2',
        'id_2',
      ])

      const checks = await availablePropertiesOf(fixture.db, {
        project_id: fixture.ids.project,
        type: 'own',
        own_table: 'checks',
        own_table_level: 2,
        properties: null,
      })
      expect(checks.map((property) => property.name)).toEqual([
        'check_id',
        'place_id',
        'date',
        'gps_accuracy_m',
        'relevant_for_reports',
        'validation_state',
        'validation_comment',
        'validation_by',
        'validation_at',
        'label',
        'created_at',
        'updated_at',
        'updated_by',
        'place_id_label',
      ])

      expect(
        (
          await availablePropertiesOf(fixture.db, {
            project_id: fixture.ids.project,
            type: 'wfs',
            own_table: null,
            own_table_level: 1,
            properties: ['x'],
          })
        ).length,
      ).toBe(0)
    } finally {
      await fixture.db.close()
    }
  })
})
