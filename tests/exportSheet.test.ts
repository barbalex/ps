import { randomUUID } from 'node:crypto'
import { beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'

import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'
import { objectsToSheet } from '../src/modules/spreadsheet.ts'
import { queryExport } from '../src/modules/validatedOnly.ts'

// the sheet an export downloads: the rows of its query through
// objectsToSheet, as the three views that run an export do
const first = '00000000-0000-4000-8000-000000000001'
const second = '00000000-0000-4000-8000-000000000002'

let db: PGlite
let ids: TestFixture['ids']

beforeAll(async () => {
  ;({ db, ids } = await createTestDb())
  const observationImport = randomUUID()
  await db.query(
    'INSERT INTO observation_imports (observation_import_id, subproject_id) VALUES ($1, $2)',
    [observationImport, ids.subproject],
  )
  // what an import leaves in an observation: the row as it came, in data,
  // and the point it names — a collection, as the import writes it, for the
  // column is typed so
  await db.query(
    `INSERT INTO observations (observation_id, observation_import_id, label, data, geometry)
     VALUES
       ($1, $3, 'A', '{"date": "2024-01-10", "person": "AL", "lv95_x": 2600000.5}',
        ST_SetSRID(ST_GeomFromGeoJSON('{"type":"GeometryCollection","geometries":[{"type":"Point","coordinates":[8.376,46.718]}]}'), 4326)),
       ($2, $3, 'B', '{"date": "2024-01-11", "person": "BK", "comment": "new"}', NULL)`,
    [first, second, observationImport],
  )
})

it('gives the data of an observation a column per key, where the column stood', async () => {
  const rows = await queryExport(db, {
    sql: 'SELECT * FROM observations ORDER BY observation_id',
  })
  const [header, a, b] = objectsToSheet(rows) as [
    string[],
    unknown[],
    unknown[],
  ]
  // the keys as jsonb orders them, shortest first and then alphabetically;
  // one only the second row has follows
  expect(header).toEqual([
    'observation_id',
    'observation_import_id',
    'place_id',
    'not_to_assign',
    'absence',
    'validation_state',
    'validation_comment',
    'validation_by',
    'validation_at',
    'comment',
    'data_date',
    'data_lv95_x',
    'data_person',
    'data_comment',
    'id_in_source',
    'geometry',
    'label',
    'sys_period',
    'created_at',
    'updated_at',
    'updated_by',
    'validation_discussion',
  ])
  const cell = (row: unknown[], name: string) => row[header.indexOf(name)]
  expect(cell(a, 'data_date')).toBe('2024-01-10')
  expect(cell(a, 'data_person')).toBe('AL')
  expect(cell(a, 'data_lv95_x')).toBe(2600000.5)
  expect(cell(a, 'data_comment')).toBeNull()
  expect(cell(b, 'data_date')).toBe('2024-01-11')
  expect(cell(b, 'data_person')).toBe('BK')
  expect(cell(b, 'data_lv95_x')).toBeNull()
  expect(cell(b, 'data_comment')).toBe('new')
  // the rest of the row is as the query gave it
  expect(cell(a, 'observation_id')).toBe(first)
  expect(cell(a, 'label')).toBe('A')
  expect(cell(a, 'comment')).toBeNull()
  expect(cell(a, 'created_at')).toBeInstanceOf(Date)
  // a geometry is text, no record: it stays the one column it was
  expect(cell(a, 'geometry')).toMatch(/^0107000020E6100000/)
  expect(cell(b, 'geometry')).toBeNull()
})

it('leaves the column to the SQL that gives it as text', async () => {
  const rows = await queryExport(db, {
    sql: 'SELECT data::text AS data FROM observations ORDER BY observation_id',
  })
  const [header, a, b] = objectsToSheet(rows) as [string[], string[], string[]]
  expect(header).toEqual(['data'])
  // the whole object in one cell, as the exports page tells a designer to
  // select it
  expect(JSON.parse(a[0])).toEqual({
    date: '2024-01-10',
    person: 'AL',
    lv95_x: 2600000.5,
  })
  expect(JSON.parse(b[0])).toEqual({
    date: '2024-01-11',
    person: 'BK',
    comment: 'new',
  })
})
