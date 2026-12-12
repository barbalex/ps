import { afterAll, beforeAll, expect, it } from 'vitest'

import {
  allocateNames,
  ownPropertiesOf,
  propertySql,
  quoteIdent,
  selectedProperties,
  unpublishedProperties,
  uploadProperties,
} from '../backend/auth/oapifProperties.mjs'
import { exportOwnGeometries } from '../src/modules/exportOwnGeometries.ts'
import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'

// The properties an OGC API – Features collection publishes, and where
// their values come from. The own layers follow the geometry export.

let fixture: TestFixture
const list = '50000000-1111-4000-8000-000000000001'
const query = (text: string, params?: unknown[]) =>
  fixture.db.query(text, params as never)

beforeAll(async () => {
  fixture = await createTestDb()
  const { db, ids } = fixture
  await db.query(
    `UPDATE places SET geometry=ST_ForceCollection(ST_Point(7,46,4326)),data=$1 WHERE place_id=$2`,
    [
      JSON.stringify({
        name: 'one',
        status: 0,
        choices: [3, 0, 9],
        status_label: 'manual',
        NAME: 'two',
      }),
      ids.place,
    ],
  )
  await db.exec(`UPDATE subprojects SET name='Survey' WHERE subproject_id='${ids.subproject}';
    INSERT INTO lists(list_id,project_id,value_type) VALUES ('${list}','${ids.project}','integer');
    INSERT INTO fields(name,level,list_id,project_id,table_name) VALUES ('status',1,'${list}','${ids.project}','places');
    INSERT INTO fields(name,level,list_id,project_id,table_name) VALUES ('choices',1,'${list}','${ids.project}','places');
    INSERT INTO fields(name,level,project_id,table_name) VALUES ('memo',1,'${ids.project}','places');
    INSERT INTO list_values(list_id,value_integer) VALUES ('${list}',0),('${list}',3);`)
})
afterAll(async () => {
  await fixture?.db.close()
})

it('names an own layer: the table, then the fields, then the labels', async () => {
  const properties = await ownPropertiesOf(query, {
    table: 'places',
    level: 1,
    projectId: fixture.ids.project,
  })
  const base = properties.filter((property) => property.kind === 'column')
  expect(base.map((property) => property.name)).toEqual([
    'place_id',
    'subproject_id',
    'parent_id',
    'level',
    'name',
    'since',
    'until',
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
  ])
  // geometry, data, bbox and sys_period are not offered
  expect(properties.map((property) => property.name)).toEqual([
    ...base.map((property) => property.name),
    'data_choices',
    'data_memo',
    'data_status',
    'subproject_id_label',
    'parent_id_label',
    'data_choices_label',
    'data_status_label',
  ])
})

it('serves the same values as the geometry export', async () => {
  const properties = await ownPropertiesOf(query, {
    table: 'places',
    level: 1,
    projectId: fixture.ids.project,
  })
  const { rows } = await query(
    `SELECT ${properties
      .map(
        (property) =>
          `${propertySql(property)} AS ${quoteIdent(property.name)}`,
      )
      .join(', ')}
     FROM places t WHERE t.place_id = $1`,
    [fixture.ids.place],
  )
  const served = rows[0]

  // the export reads the keys the rows have; a collection publishes the
  // defined fields. Where both have a property, the value is the same
  const blob = await exportOwnGeometries(
    fixture.db,
    'places',
    [fixture.ids.place],
    'geojson',
    {},
  )
  const exported = JSON.parse((await blob!.text()).trim()).features[0]
    .properties
  // objects and arrays are JSON text on both sides. Postgres puts a space
  // after each comma, JSON.stringify does not: compare the JSON
  const jsonText = (value: unknown) =>
    typeof value === 'string' && /^[[{]/.test(value) ? JSON.parse(value) : value
  for (const name of [
    'place_id',
    'subproject_id',
    'subproject_id_label',
    'data_status',
    'data_choices',
    'data_choices_label',
  ]) {
    expect(jsonText(served[name]), name).toEqual(jsonText(exported[name]))
  }
  // the row carries a key of its own named status_label, so the export's
  // generated label moved to status_label_2; the collection has only the
  // generated one, under the plain name
  expect(served.data_status_label).toEqual(exported.data_status_label_2)

  expect(served).toMatchObject({
    subproject_id_label: 'Survey',
    data_status: 0,
    data_status_label: '0',
    parent_id_label: null,
    data_memo: null,
  })
  expect(JSON.parse(served.data_choices)).toEqual([3, 0, 9])
  expect(JSON.parse(served.data_choices_label)).toEqual(['3', '0', null])
})

it("serves the project's area as one feature with the project's name", async () => {
  const properties = await ownPropertiesOf(query, {
    table: 'current_project_area',
    level: null,
    projectId: fixture.ids.project,
  })
  expect(properties.map((property) => property.name)).toEqual([
    'project_id',
    'name',
    'label',
    'type',
    'created_at',
    'updated_at',
    'updated_by',
  ])
  expect(properties.every((property) => property.kind === 'column')).toBe(true)
})

it('keeps names unique ignoring case, earlier ones keep theirs', () => {
  expect(allocateNames(['Art', 'art', 'ART', 'b', 'art'])).toEqual([
    'Art',
    'art_2',
    'ART_3',
    'b',
    'art_4',
  ])
  expect(allocateNames(['id', 'x'], new Set(['ID', 'X']))).toEqual([
    'id_2',
    'x_2',
  ])
})

it('gives an upload layer one property per key, under names a GIS can use', async () => {
  const properties = uploadProperties([
    'Art',
    'art',
    'id',
    'wkt',
    'geom',
    'Art',
  ])
  expect(properties.map((property) => property.name)).toEqual([
    'Art',
    'art_2',
    'geom_2',
    'id_2',
    'wkt_2',
  ])
  // the value still comes from the feature's own key
  expect(properties.map((property) => property.key)).toEqual([
    'Art',
    'art',
    'geom',
    'id',
    'wkt',
  ])
})

it('serves the properties the designer chose, in their order, and keeps the ones the layer lost', async () => {
  const properties = await ownPropertiesOf(query, {
    table: 'places',
    level: 1,
    projectId: fixture.ids.project,
  })
  const chosen = selectedProperties(properties, [
    'data_status_label',
    'no_more',
    'name',
  ])
  expect(chosen.map(({ name }) => name)).toEqual([
    'data_status_label',
    'no_more',
    'name',
  ])
  // a property the layer no longer has has no value: it is served as null
  expect(chosen.map(({ property }) => propertySql(property))).toEqual([
    expect.stringContaining('list_values'),
    null,
    'to_jsonb(t."name")',
  ])
  // a publication that never got a list publishes everything there is; one
  // whose designer unchecked everything publishes none
  expect(selectedProperties(properties, null)).toHaveLength(properties.length)
  expect(selectedProperties(properties, [])).toEqual([])
})

it('tells which properties a publication leaves out', async () => {
  const properties = await ownPropertiesOf(query, {
    table: 'places',
    level: 1,
    projectId: fixture.ids.project,
  })
  const names = properties.map((property) => property.name)
  expect(unpublishedProperties(properties, ['name', 'gone'])).toEqual(
    names.filter((name) => name !== 'name'),
  )
  expect(unpublishedProperties(properties, [])).toEqual(names)
  // only a publication that never got a list publishes everything
  expect(unpublishedProperties(properties, null)).toEqual([])
})

it('offers no labels from a list whose value type it does not know', async () => {
  const properties = await ownPropertiesOf(query, {
    table: 'places',
    level: 1,
    projectId: fixture.ids.project,
  })
  await fixture.db.query(
    `ALTER TYPE list_value_types_enum ADD VALUE IF NOT EXISTS 'json'`,
  )
  await fixture.db.query(
    `UPDATE lists SET value_type = 'json' WHERE list_id = $1`,
    [list],
  )
  const unknown = await ownPropertiesOf(query, {
    table: 'places',
    level: 1,
    projectId: fixture.ids.project,
  })
  expect(unknown.map((property) => property.name)).not.toContain(
    'data_status_label',
  )
  expect(unknown.map((property) => property.name)).toContain('data_status')
  expect(properties.map((property) => property.name)).toContain(
    'data_status_label',
  )
})
