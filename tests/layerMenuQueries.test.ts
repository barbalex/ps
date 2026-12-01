import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'
import {
  layerOfListSql,
  listRowsExtentSql,
} from '../src/modules/layerMenuQueries.ts'
import { filterStringFromFilter } from '../src/modules/filterStringFromFilter.ts'
import { queryExtent } from '../src/modules/geoQueries.ts'

/**
 * What the LayerMenu of a list goes by (layerMenuQueries.ts): the layer it
 * offers and the rows it zooms to. A list that shows a table view offers that
 * view's layer and zooms to the view's rows; a table's own list, to the
 * table's layer and all of its rows.
 */

let fixture: TestFixture

beforeAll(async () => {
  fixture = await createTestDb()
  const { db, ids } = fixture

  // two views on checks, as apflora has them
  await db.exec(`
    INSERT INTO table_views(table_view_id, project_id, table_name, name_plural_de, filter) VALUES
      ('${VIEW_FELD}', '${ids.project}', 'checks', 'Feld-Kontrollen', '${JSON.stringify(
        [{ 'data.typ': { $eq: 'Kontrolle' } }],
      )}'::jsonb),
      ('${VIEW_FREIW}', '${ids.project}', 'checks', 'Freiwilligen-Kontrollen', '${JSON.stringify(
        [{ 'data.typ': { $eq: 'Freiwilligen-Kontrolle' } }],
      )}'::jsonb);
  `)
  // the layers the rule makes: the table's own, and one per view and level
  // (the second level's of one view, to tell it apart)
  await db.exec(`
    INSERT INTO vector_layers(vector_layer_id, project_id, type, own_table, own_table_level, table_view_id, name) VALUES
      ('${LAYER_CHECKS}', '${ids.project}', 'own', 'checks', 1, NULL, 'checks_1'),
      ('${LAYER_FELD_1}', '${ids.project}', 'own', 'checks', 1, '${VIEW_FELD}', 'view_1_${VIEW_FELD}'),
      ('${LAYER_FELD_2}', '${ids.project}', 'own', 'checks', 2, '${VIEW_FELD}', 'view_2_${VIEW_FELD}'),
      ('${LAYER_FREIW_1}', '${ids.project}', 'own', 'checks', 1, '${VIEW_FREIW}', 'view_1_${VIEW_FREIW}');
  `)
  // two checks at the place, far apart, one per view
  await db.exec(`
    INSERT INTO checks(check_id, place_id, date, data, geometry) VALUES
      ('${CHECK_FELD}', '${ids.place}', '2024-01-01', '{"typ": "Kontrolle"}'::jsonb,
        ${point(8, 47)}),
      ('${CHECK_FREIW}', '${ids.place}', '2024-01-02', '{"typ": "Freiwilligen-Kontrolle"}'::jsonb,
        ${point(12, 50)});
  `)
}, 120_000)

afterAll(async () => {
  await fixture?.db.close()
})

const VIEW_FELD = '70000000-0000-7000-8000-000000000001'
const VIEW_FREIW = '70000000-0000-7000-8000-000000000002'
const LAYER_CHECKS = '74000000-0000-7000-8000-000000000001'
const LAYER_FELD_1 = '74000000-0000-7000-8000-000000000002'
const LAYER_FELD_2 = '74000000-0000-7000-8000-000000000003'
const LAYER_FREIW_1 = '74000000-0000-7000-8000-000000000004'
const CHECK_FELD = '71000000-0000-7000-8000-000000000001'
const CHECK_FREIW = '71000000-0000-7000-8000-000000000002'

// a point as the geometry columns take it: a GeometryCollection in 4326
const point = (lng: number, lat: number) =>
  `ST_SetSRID(ST_GeomFromGeoJSON('{"type":"GeometryCollection","geometries":[{"type":"Point","coordinates":[${lng},${lat}]}]}'), 4326)`

// the layer the menu of a list offers
const layerOfList = async (tableViewId: string | null, level: 1 | 2 = 1) => {
  const res = await fixture.db.query<{ vl_vector_layer_id: string }>(
    layerOfListSql,
    [fixture.ids.project, 'checks', level, tableViewId],
  )
  expect(res.rows).toHaveLength(1)
  return res.rows[0]!.vl_vector_layer_id
}

describe('the layer a list offers', () => {
  it("a table's own list: the table's layer", async () => {
    expect(await layerOfList(null)).toBe(LAYER_CHECKS)
  })

  it("a view's list: that view's layer at the list's level", async () => {
    expect(await layerOfList(VIEW_FELD)).toBe(LAYER_FELD_1)
    expect(await layerOfList(VIEW_FREIW)).toBe(LAYER_FREIW_1)
    expect(await layerOfList(VIEW_FELD, 2)).toBe(LAYER_FELD_2)
  })

  it('a list of a view without a layer finds none', async () => {
    const res = await fixture.db.query(layerOfListSql, [
      fixture.ids.project,
      'checks',
      2,
      VIEW_FREIW,
    ])
    expect(res.rows).toEqual([])
  })
})

describe('where a list zooms', () => {
  const places = () => [fixture.ids.place]

  it("a table's own list: all of its rows", async () => {
    const extent = await queryExtent(fixture.db, listRowsExtentSql('checks'), [
      places(),
    ])
    // both checks, from the one at (8, 47) to the one at (12, 50)
    expect(extent).toEqual({ xMin: 8, yMin: 47, xMax: 12, yMax: 50 })
  })

  it("a view's list: the view's rows only", async () => {
    const feld = ` AND (${filterStringFromFilter([{ 'data.typ': { $eq: 'Kontrolle' } }])})`
    const freiw = ` AND (${filterStringFromFilter([{ 'data.typ': { $eq: 'Freiwilligen-Kontrolle' } }])})`
    expect(
      await queryExtent(fixture.db, listRowsExtentSql('checks', feld), [
        places(),
      ]),
    ).toEqual({ xMin: 8, yMin: 47, xMax: 8, yMax: 47 })
    expect(
      await queryExtent(fixture.db, listRowsExtentSql('checks', freiw), [
        places(),
      ]),
    ).toEqual({ xMin: 12, yMin: 50, xMax: 12, yMax: 50 })
  })
})
