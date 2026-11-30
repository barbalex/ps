import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

import {
  filterStringFromFilter,
  orFilterToSql,
} from '../backend/auth/rowFilterSql.mjs'

// The compiler as it was before it moved to the shared module (it lived in
// src/modules/orFilterToSql.ts): every value kind, with the exact SQL it
// produced. List views, table views, exports and published OGC API – Features
// collections all rely on it, in the browser as on the server.
// The fixture keeps one entry per line; its key ends with the table prefix.
type Baseline = Record<
  string,
  {
    or?: Record<string, unknown>
    filter?: Record<string, unknown>[]
    sql?: string
    error?: string
  }
>
const baseline = JSON.parse(
  readFileSync(
    new URL('./helpers/rowFilterSqlBaseline.json', import.meta.url),
    'utf8',
  ),
) as Baseline

const tablePrefixOf = (key: string) => {
  const prefix = key.slice(key.lastIndexOf('|') + 1)
  return prefix === 'undefined' ? undefined : prefix
}

it('compiles every value kind to the SQL it always did', () => {
  let checked = 0
  for (const [key, entry] of Object.entries(baseline)) {
    if (!entry.or) continue
    checked += 1
    if (entry.error) {
      expect(
        () => orFilterToSql(entry.or, tablePrefixOf(key)),
        key,
      ).toThrowError(entry.error)
    } else {
      expect(orFilterToSql(entry.or, tablePrefixOf(key)), key).toBe(entry.sql)
    }
  }
  expect(checked).toBeGreaterThan(100)
})

it('joins the OR-groups of a filter with OR', () => {
  let checked = 0
  for (const [key, entry] of Object.entries(baseline)) {
    if (!entry.filter) continue
    checked += 1
    if (entry.error) {
      expect(
        () => filterStringFromFilter(entry.filter!, tablePrefixOf(key)),
        key,
      ).toThrowError(entry.error)
    } else {
      expect(
        filterStringFromFilter(entry.filter!, tablePrefixOf(key)),
        key,
      ).toBe(entry.sql)
    }
  }
  expect(checked).toBe(10)
})

it('compiles the values JSON cannot hold', () => {
  expect(orFilterToSql({ level: undefined }, '')).toBe('"level" IS NULL')
  // not finite numbers and bigints have no SQL the list views could run
  expect(() => orFilterToSql({ x: NaN }, '')).toThrowError(TypeError)
  expect(() => orFilterToSql({ x: Infinity }, '')).toThrowError(TypeError)
  expect(() => orFilterToSql({ x: 10n }, '')).toThrowError(TypeError)
})

it('escapes quotes, backslashes, percent signs and dollar signs', () => {
  // percent signs and $n stay out of the formatting pass of PGlite queries
  expect(orFilterToSql({ label: "O'Brien's 100% $1" }, '')).toBe(
    "\"label\"::text ILIKE E'\\045O''Brien''s 100\\045 \\0441\\045'",
  )
})

it('tells a UUID from other text', () => {
  const uuid = '71000000-0000-7000-8000-000000000001'
  expect(orFilterToSql({ place_id: uuid }, '')).toBe(
    `"place_id"::uuid = '${uuid}'`,
  )
  // braces, an unknown version or a wrong character make it plain text
  for (const text of [
    `{${uuid}}`,
    uuid.replace('-7000', '-9000'),
    `${uuid}g`,
  ]) {
    expect(orFilterToSql({ id: text }, ''), text).toContain('ILIKE')
  }
})
