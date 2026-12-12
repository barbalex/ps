import { afterAll, beforeAll, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { live } from '@electric-sql/pglite/live'

import {
  parseRowOrder,
  placeRowOrder,
  serializeRowOrder,
} from '../src/modules/rowOrder.ts'
import { spatialListQuery } from '../src/modules/spatialListQuery.ts'
import {
  viewListQuery,
  viewSiblingQuery,
} from '../src/modules/tableViewRowOrder.ts'

const db = new PGlite({ extensions: { live } })
const field = "number%'$1\\"

beforeAll(async () => {
  await db.exec(`CREATE TABLE places (place_id int, label text, name text, data jsonb);
    CREATE SCHEMA ps_validation;
    CREATE TABLE ps_validation.records (row_id int, table_name text, validation_state text);
    CREATE TABLE checks (check_id int, place_id text, date date, label text, data jsonb, validation_state text DEFAULT NULL);
    CREATE TABLE actions (action_id int, place_id text, date date, label text, data jsonb, validation_state text DEFAULT NULL);
    CREATE FUNCTION ps_label_from_recipe(jsonb, jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS
      'SELECT $2->''data''->>($1->>0)'`)
  for (const [id, label, name, nr] of [
    [1, 'A', 'a', '10'],
    [2, 'Z', 'a', '2'],
    [3, 'B', 'z', '2'],
    [4, 'C', 'z', null],
  ] as const) {
    await db.query('INSERT INTO places VALUES ($1, $2, $3, $4)', [
      id,
      label,
      name,
      { [field]: nr },
    ])
    for (const table of ['checks', 'actions']) {
      await db.query(`INSERT INTO ${table} VALUES ($1, $2, $3, $4, $5)`, [
        id,
        'place',
        id === 4 ? null : '2024-06-02',
        label,
        { [field]: nr, title: name },
      ])
    }
  }
})
afterAll(() => db.close())

it('keeps the original check year and date independent, including explicit nulls', async () => {
  for (const [id, date, data] of [
    [5, '2000-01-01', { apflora_jahr: null, apflora_datum: '2000-01-01' }],
    [6, '2026-01-01', { apflora_jahr: 2011, apflora_datum: null }],
    [7, '2011-07-01', {}],
    [8, '2005-01-01', { apflora_jahr: 2011, apflora_datum: '2005-01-01' }],
  ] as const) {
    await db.query('INSERT INTO checks VALUES ($1, $2, $3, $4, $5)', [
      id,
      'imported',
      date,
      'x',
      data,
    ])
  }
  const { sql, params } = viewListQuery(
    'checks',
    { order_by: 'column:source_year,column:source_date' },
    'imported',
    true,
    '',
    '',
  )
  expect((await db.query(sql, params)).rows.map(({ id }) => id)).toEqual([
    8, 7, 6, 5,
  ])
})

it('round trips field names containing delimiters, quotes or a direction', () => {
  const fields = [
    { field: 'data:a,"b', descending: false },
    { field: 'data:my DESC', descending: true },
    { field: 'column:year', descending: false },
  ]
  expect(parseRowOrder(serializeRowOrder(fields))).toEqual(fields)
})

it('orders an open places list by its level, falling back to project fields then label', async () => {
  const rows = async (value: string | null, legacy: unknown) => {
    const order = placeRowOrder(value, legacy)
    const sql = spatialListQuery({
      open: true,
      select: ['place_id AS id', 'label', ...order.sourceColumns].join(', '),
      from: 'places',
      where: 'TRUE',
      filter: '',
      orderBy: order.sql,
    })
    const result = await db.live.query<{ id: number }>(sql, order.params)
    await result.unsubscribe()
    return result.initialResults.rows.map(({ id }) => id)
  }
  expect(await rows(`data:${field},column:name DESC`, 'unused')).toEqual([
    3, 2, 1, 4,
  ])
  expect(await rows(null, `{${field}}`)).toEqual([3, 2, 1, 4])
  expect(await rows('', null)).toEqual([1, 3, 4, 2])
  expect(await rows('column:name; DROP TABLE places', null)).toEqual([
    1, 3, 4, 2,
  ])
})

it.each(['checks', 'actions'] as const)(
  'uses the same configured %s order in the view and sibling navigation',
  async (table) => {
    const id = table === 'checks' ? 'check_id' : 'action_id'
    const view = {
      label_recipe: ['title'],
      order_by: `column:date DESC,data:${field} ASC`,
    }
    const query = viewListQuery(table, view, 'place', true, '', '')
    const list = await db.live.query<{ id: number }>(query.sql, query.params)
    expect(list.initialResults.rows.map(({ id }) => id)).toEqual([2, 3, 1, 4])
    await list.unsubscribe()

    const siblings = viewSiblingQuery(table, view, `${id} <> 1`, 'place')
    expect(
      (await db.query(siblings.sql, siblings.params)).rows.map(
        (row) => row[id],
      ),
    ).toEqual([2, 3, 4])
    const fallback = viewSiblingQuery(
      table,
      { ...view, order_by: null },
      '',
      'place',
    )
    expect(
      (await db.query(fallback.sql, fallback.params)).rows.map(
        (row) => row[id],
      ),
    ).toEqual([1, 3, 4, 2])
  },
)
