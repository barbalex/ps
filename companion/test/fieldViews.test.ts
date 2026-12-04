import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { syncFieldViews } from '../src/agent/fieldViews.ts'
import {
  asSync,
  createAgentDb,
  ids,
  resetFixture,
  seedFields,
  seedFieldValues,
} from './helpers.ts'

let db: PGlite

// the schema is set up once per file: it takes seconds, the reset does not
beforeAll(async () => {
  db = await createAgentDb()
})

beforeEach(async () => {
  await resetFixture(db)
  await seedFields(db)
})

afterAll(async () => {
  await db.close()
})

type CatalogColumn = { column_name: string; data_type: string }

const columnsOf = async (view: string): Promise<CatalogColumn[]> => {
  const { rows } = await db.query<CatalogColumn>(
    `SELECT column_name, data_type FROM information_schema.columns
     WHERE table_schema = 'gis' AND table_name = $1
     ORDER BY ordinal_position`,
    [view],
  )
  return rows
}

const namesOf = async (view: string) =>
  (await columnsOf(view)).map((column) => column.column_name)

/** which column of the view is which field */
const lookupOf = async (view: string) => {
  const { rows } = await db.query<{
    column_name: string
    field: string
    label: string
    kind: string
    data_type: string
  }>(
    `SELECT column_name, field, label, kind, data_type FROM gis.field_columns
     WHERE view_name = $1 ORDER BY column_name`,
    [`gis.${view}`],
  )
  return rows
}

const oidOf = async (view: string) => {
  const { rows } = await db.query<{ oid: number }>(
    `SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'gis' AND c.relname = $1`,
    [view],
  )
  return rows[0]!.oid
}

const triggersOn = async (view: string) => {
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM pg_trigger t
     JOIN pg_class c ON c.oid = t.tgrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'gis' AND c.relname = $1 AND NOT t.tgisinternal`,
    [view],
  )
  return rows[0]!.n
}

const nineViews = [
  'places_points',
  'places_lines',
  'places_polygons',
  'actions_points',
  'actions_lines',
  'actions_polygons',
  'checks_points',
  'checks_lines',
  'checks_polygons',
]

describe('the typed views', () => {
  it('exist for every table and geometry type, with their fixed columns, when there are no fields', async () => {
    await resetFixture(db)

    const change = await db.transaction((tx) => syncFieldViews(tx))

    // they exist from the start of the database, with their fixed columns: nothing to do
    expect(change).toEqual({ created: [], extended: [], recreated: [] })
    expect(await namesOf('places_points')).toEqual([
      'place_id',
      'name',
      'label',
      'level',
      'project',
      'subproject',
      'parent',
      'updated_at',
      'edit_state',
      'geometry',
    ])
    expect(await namesOf('checks_polygons')).toEqual([
      'check_id',
      'date',
      'label',
      'place',
      'project',
      'subproject',
      'updated_at',
      'edit_state',
      'geometry',
    ])
    expect(await lookupOf('places_points')).toEqual([])
    for (const view of nineViews) expect(await triggersOn(view), view).toBe(3)
  })

  it('have a typed column per field of the app, appended to the fixed ones', async () => {
    const change = await db.transaction((tx) => syncFieldViews(tx))

    expect(change.extended.sort()).toEqual([...nineViews].sort())
    expect(await namesOf('places_points')).toEqual([
      'place_id',
      'name',
      'label',
      'level',
      'project',
      'subproject',
      'parent',
      'updated_at',
      'edit_state',
      'geometry',
      'f_field_2x',
      'f_a_b',
      'f_a_b_2',
      'f_bemerkung_de',
      'f_conflict',
      'f_detail',
      'f_hoehe',
      'f_mystery',
      'f_nr',
      'f_nr_bad',
      'f_rank',
      'f_scores',
      'f_seen_at',
      'f_start',
      'f_status',
      'f_status_unklar',
      'f_tags',
      'f_visited',
    ])
    expect(
      Object.fromEntries(
        (await columnsOf('places_points')).map((column) => [
          column.column_name,
          column.data_type,
        ]),
      ),
    ).toMatchObject({
      f_nr: 'integer',
      f_status_unklar: 'boolean',
      f_hoehe: 'numeric',
      f_visited: 'date',
      f_seen_at: 'timestamp with time zone',
      f_start: 'time without time zone',
      // a choice from a list: the list's own value
      f_status: 'text',
      f_rank: 'integer',
      // a multi-select: its values as text
      f_tags: 'text',
      f_scores: 'text',
      // no type to go by, and fields of one name that differ: text
      f_mystery: 'text',
      f_conflict: 'text',
    })
    // the other tables get theirs
    expect((await namesOf('actions_points')).slice(-2)).toEqual([
      'geometry',
      'f_aktion',
    ])
    expect((await namesOf('checks_polygons')).slice(-2)).toEqual([
      'geometry',
      'f_kontrolle',
    ])
    // and every view says which column is which field
    expect(await lookupOf('places_lines')).toEqual(
      expect.arrayContaining([
        {
          column_name: 'f_nr',
          field: 'nr',
          label: 'Nr',
          kind: 'integer',
          data_type: 'integer',
        },
        {
          column_name: 'f_status',
          field: 'status',
          label: 'Status',
          kind: 'text',
          data_type: 'text',
        },
        {
          column_name: 'f_tags',
          field: 'tags',
          label: 'Tags',
          kind: 'multi',
          data_type: 'text',
        },
        {
          column_name: 'f_bemerkung_de',
          field: 'Bemerkung (de)',
          label: 'Bemerkung',
          kind: 'text',
          data_type: 'text',
        },
      ]),
    )
    for (const view of nineViews) {
      expect((await lookupOf(view)).length, view).toBe(
        view.startsWith('places') ? 18 : 1,
      )
      expect(await triggersOn(view), view).toBe(3)
    }
  })

  it('read their columns without a function call per field and row', async () => {
    await db.transaction((tx) => syncFieldViews(tx))

    // field_text is inlined into the view's query, folded down to the one
    // branch a column's kind takes. As a call per field per row it made
    // reading 1,455 places with 43 fields take 700 ms through the socket;
    // inlined, 31 (sql/gis-schema.sql).
    const { rows } = await db.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN (VERBOSE, COSTS OFF)
       SELECT f_nr, f_status_unklar, f_hoehe, f_visited, f_seen_at, f_start,
         f_status, f_rank, f_tags, f_scores FROM gis.places_points`,
    )
    const plan = rows.map((row) => row['QUERY PLAN']).join(' ')
    // the view's own expression is there, and no call left in it
    expect(plan).toContain("p.data -> 'nr'")
    expect(plan).not.toContain('ps_gis.field_text(')
  })

  it('show the values as the app does, and NULL where a value is absent or of another kind', async () => {
    await db.transaction((tx) => syncFieldViews(tx))
    await seedFieldValues(db)

    const { rows } = await db.query<Record<string, unknown>>(
      `SELECT f_nr, f_nr_bad, f_status_unklar, f_hoehe::text AS f_hoehe,
         f_visited::text AS f_visited, f_seen_at::text AS f_seen_at,
         f_start::text AS f_start, f_status, f_rank, f_tags, f_scores,
         f_mystery, f_conflict, f_field_2x, f_a_b, f_a_b_2, f_bemerkung_de,
         f_detail, name
       FROM gis.places_points WHERE place_id = $1`,
      [ids.point],
    )
    expect(rows[0]).toEqual({
      // the view's own name column, next to the field columns
      name: 'A point',
      f_nr: 503,
      // a text where the field is an integer: not shown, and no error
      f_nr_bad: null,
      f_status_unklar: true,
      f_hoehe: '486.5',
      f_visited: '2026-05-01',
      f_seen_at: '2026-05-01 08:30:00+00',
      f_start: '10:30:00',
      f_status: 'ursprünglich, aktuell',
      f_rank: 2,
      f_tags: 'A, B',
      f_scores: '2.5, 0',
      f_mystery: '?',
      f_conflict: '7',
      f_field_2x: 'zwei',
      f_a_b: 'mit Bindestrich',
      f_a_b_2: 'mit Unterstrich',
      f_bemerkung_de: 'hallo',
      // a field of the second place level
      f_detail: null,
    })

    // the place of the second level has that level's field
    const child = await db.query(
      `SELECT f_nr, f_detail, f_status_unklar FROM gis.places_points WHERE place_id = $1`,
      [ids.child],
    )
    expect(child.rows).toEqual([
      { f_nr: 7, f_detail: 'genau', f_status_unklar: null },
    ])
  })

  it('change nothing when the fields did not, and append the column of a field gained', async () => {
    // from views without field columns, whatever the tests before left
    await resetFixture(db)
    await db.transaction((tx) => syncFieldViews(tx))
    await seedFields(db)

    const first = await db.transaction((tx) => syncFieldViews(tx))
    first.extended.sort()
    expect(first).toEqual({
      created: [],
      extended: [...nineViews].sort(),
      recreated: [],
    })
    expect(await db.transaction((tx) => syncFieldViews(tx))).toEqual({
      created: [],
      extended: [],
      recreated: [],
    })

    const before = await oidOf('places_points')
    // sorts before every column there is — and still comes last
    await asSync(
      db,
      `INSERT INTO fields (project_id, table_name, level, field_type_id, name)
       VALUES ('${ids.project}', 'places', 1,
         (SELECT field_type_id FROM field_types WHERE name = 'text'), 'aaa');`,
    )
    const change = await db.transaction((tx) => syncFieldViews(tx))

    expect(change).toEqual({
      created: [],
      extended: ['places_points', 'places_lines', 'places_polygons'],
      recreated: [],
    })
    expect((await namesOf('places_points')).slice(-2)).toEqual([
      'f_visited',
      'f_aaa',
    ])
    // the same view, not a new one under the old name: a GIS layer saved against it still fits
    expect(await oidOf('places_points')).toBe(before)
    expect(await triggersOn('places_points')).toBe(3)
  })

  it('rebuild the view when a field is gone, or changed its type', async () => {
    await db.transaction((tx) => syncFieldViews(tx))
    const before = await oidOf('places_points')

    await asSync(
      db,
      `UPDATE fields SET obsolete = true WHERE table_name = 'places' AND name = 'nr';`,
    )
    const gone = await db.transaction((tx) => syncFieldViews(tx))

    expect(gone.recreated.sort()).toEqual(nineViews.slice(0, 3).sort())
    expect(await namesOf('places_points')).not.toContain('f_nr')
    expect(await oidOf('places_points')).not.toBe(before)
    expect(await triggersOn('places_points')).toBe(3)

    await asSync(
      db,
      `UPDATE fields SET field_type_id = (SELECT field_type_id FROM field_types WHERE name = 'text')
       WHERE table_name = 'places' AND name = 'hoehe';`,
    )
    const retyped = await db.transaction((tx) => syncFieldViews(tx))

    expect(retyped.recreated.sort()).toEqual(nineViews.slice(0, 3).sort())
    expect(
      (await columnsOf('places_points')).find(
        (column) => column.column_name === 'f_hoehe',
      ),
    ).toEqual({ column_name: 'f_hoehe', data_type: 'text' })
  })
})

describe('editing through a typed view', () => {
  const MOVED = `ST_SetSRID(ST_MakePoint(8.6, 47.6), 4326)::geometry(MultiPoint, 4326)`

  beforeEach(async () => {
    await db.transaction((tx) => syncFieldViews(tx))
  })

  it('still takes a geometry, with the field columns there', async () => {
    await db.exec(
      `UPDATE gis.places_points SET geometry = ${MOVED} WHERE place_id = '${ids.point}'`,
    )
    const { rows } = await db.query(
      `SELECT state, ST_AsText(geometry)::text AS geometry FROM ps_gis.geometry_edits`,
    )
    expect(rows).toEqual([
      { state: 'pending', geometry: 'MULTIPOINT((8.6 47.6))' },
    ])
  })

  it('refuses a change to a field, and says where it is made', async () => {
    await expect(
      db.exec(
        `UPDATE gis.places_points SET f_nr = 5 WHERE place_id = '${ids.point}'`,
      ),
    ).rejects.toThrow(
      'From a GIS only the geometry is edited: change other attributes in promote-species.app. Changed here: f_nr',
    )
    const { rows } = await db.query(
      `SELECT count(*)::int AS n FROM ps_gis.geometry_edits`,
    )
    expect(rows).toEqual([{ n: 0 }])
  })
})
