import { describe, expect, it } from 'vitest'

import { buildSyncShapes } from '../src/modules/syncShapes.ts'
import { shapeDefinitions } from '../src/modules/shapeDefinitions.mjs'
import { mapColumnsByTable } from '../src/modules/mapColumns.ts'

/**
 * The shapes pglite-sync subscribes to are built once, for the browser and
 * for the desktop companion alike. The auth server authorizes a request only
 * when its table, where, caller parameter and columns match a definition, so
 * the built shape has to carry exactly those.
 */
const headers = { Authorization: 'Bearer token' }
const shapes = buildSyncShapes({ url: '/v1/shape', userId: 'user-1', headers })

describe('buildSyncShapes', () => {
  it('builds one shape per definition, keyed and named by its table', () => {
    expect(Object.keys(shapes).sort()).toEqual(
      Object.keys(shapeDefinitions).sort(),
    )
    for (const [table, shape] of Object.entries(shapes)) {
      expect(shape.table).toBe(table)
      expect(shape.shape.params?.table).toBe(table)
    }
  })

  it('sends the where unchanged and the signed-in user as its only parameter', () => {
    const table = 'places'
    expect(shapes[table]!.shape.params).toEqual({
      table,
      where: shapeDefinitions[table]!.where,
      params: { '1': 'user-1' },
    })
  })

  it('sends no where and no parameter for a table every user reads', () => {
    const table = Object.entries(shapeDefinitions).find(
      ([, definition]) => definition.where === undefined,
    )![0]
    expect(shapes[table]!.shape.params).toEqual({ table })
  })

  it('sends the column list only where a definition has one', () => {
    const withColumns = Object.entries(shapeDefinitions).filter(
      ([, definition]) => definition.columns !== undefined,
    )
    expect(withColumns.length).toBeGreaterThan(0)
    for (const [table, definition] of withColumns) {
      expect(shapes[table]!.shape.params!.columns).toEqual(definition.columns)
    }
    for (const [table, shape] of Object.entries(shapes)) {
      if (shapeDefinitions[table]!.columns === undefined) {
        expect(shape.shape.params).not.toHaveProperty('columns')
      }
    }
  })

  it('keeps the primary key, the table mapping and the safe clear of a table', () => {
    for (const [table, shape] of Object.entries(shapes)) {
      expect(shape.primaryKey).toEqual(shapeDefinitions[table]!.primaryKey)
      expect(typeof shape.onMustRefetch).toBe('function')
      // an absent field is not SQL NULL: only tables with a mapping get one
      expect(shape.mapColumns).toBe(mapColumnsByTable[table])
    }
  })

  it('takes the endpoint, the headers and — only when given — a fetch of its own', () => {
    expect(shapes.places!.shape.url).toBe('/v1/shape')
    expect(shapes.places!.shape.headers).toBe(headers)
    expect(shapes.places!.shape).not.toHaveProperty('fetchClient')
    const fetchClient: typeof fetch = (input, init) => fetch(input, init)
    const withFetch = buildSyncShapes({
      url: '/v1/shape',
      userId: 'user-1',
      headers,
      fetchClient,
    })
    expect(withFetch.places!.shape.fetchClient).toBe(fetchClient)
  })
})
