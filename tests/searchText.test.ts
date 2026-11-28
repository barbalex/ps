import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'

/**
 * src/sql/searchText.sql on the real schema: the browser-only search_text
 * that the global search matches on.
 *
 * It is computed as a row arrives — through a sync too, unlike every other
 * trigger — because the server does not have the column. And a rename
 * rewrites what sits below it, without that counting as an edit.
 */

// the two places the fixture seeds are the top-level ones here; their ids
// are only known once the fixture exists
const ids: {
  placeA: string
  placeB: string
  childOfA: string
  moved: string
  check2015: string
  check2016: string
  checkOnChild: string
  checkOnB: string
  checkOnMoved: string
  checkOffline: string
  actionOnA: string
  report2015: string
} = {
  placeA: '',
  placeB: '',
  childOfA: '72000000-0000-7000-8000-000000000003',
  moved: '73000000-0000-7000-8000-000000000004',
  check2015: '74000000-0000-7000-8000-000000000001',
  check2016: '75000000-0000-7000-8000-000000000002',
  checkOnChild: '76000000-0000-7000-8000-000000000003',
  checkOnB: '79000000-0000-7000-8000-000000000002',
  checkOnMoved: '79000000-0000-7000-8000-000000000003',
  checkOffline: '79000000-0000-7000-8000-000000000001',
  actionOnA: '77000000-0000-7000-8000-000000000001',
  report2015: '78000000-0000-7000-8000-000000000001',
}

const pkOf = {
  places: 'place_id',
  checks: 'check_id',
  actions: 'action_id',
  check_reports: 'place_check_report_id',
} as const

let fixture: TestFixture

// the value's words in a fixed order: string_agg(DISTINCT) chooses its own
// folded: accents are removed (Süd → sud), capitals lowered
const words = async (table: keyof typeof pkOf, id: string) =>
  (
    await fixture.db.query<{ search_text: string | null }>(
      `SELECT search_text FROM ${table} WHERE ${pkOf[table]} = $1`,
      [id],
    )
  ).rows[0]?.search_text
    ?.split(' | ')
    .toSorted()

// as text: PGlite hands timestamps back as Date objects, which never
// compare equal by identity
const updatedAt = async (table: keyof typeof pkOf, id: string) =>
  (
    await fixture.db.query<{ updated_at: string }>(
      `SELECT updated_at::text FROM ${table} WHERE ${pkOf[table]} = $1`,
      [id],
    )
  ).rows[0]?.updated_at

// what the triggers would compute now, for every row: anything else is stale
const staleCount = async () =>
  (
    await fixture.db.query<{ n: number }>(`
      SELECT
        (SELECT count(*) FROM places p
          WHERE p.search_text IS DISTINCT FROM ps_place_search_text(p.subproject_id, p.parent_id, p.name, p.label))
        + (SELECT count(*) FROM checks c
          WHERE c.search_text IS DISTINCT FROM ps_scoped_search_text(c.place_id))
        + (SELECT count(*) FROM actions a
          WHERE a.search_text IS DISTINCT FROM ps_scoped_search_text(a.place_id))
        + (SELECT count(*) FROM check_reports r
          WHERE r.search_text IS DISTINCT FROM ps_scoped_search_text(r.place_id))
        AS n`)
  ).rows[0]?.n

// a statement applied the way a sync applies it
const synced = async (sql: string) => {
  await fixture.db.exec(`SET electric.syncing TO 'true';`)
  try {
    await fixture.db.exec(sql)
  } finally {
    await fixture.db.exec(`SET electric.syncing TO DEFAULT;`)
  }
}

beforeAll(async () => {
  fixture = await createTestDb()
  ids.placeA = fixture.ids.place
  ids.placeB = fixture.ids.otherPlace
  // labels follow names, as the seeds configure it; unnamed places would
  // otherwise be labelled by their id
  await fixture.db.exec(`
    UPDATE projects SET places_label_by = 'name'
    WHERE project_id = '${fixture.ids.project}';
  `)
  // rows as a sync applies them. It ships labels with the rows, so they are
  // set here too: the label trigger itself stays out of the way while syncing.
  await synced(`
    UPDATE places SET name = 'Aesch', label = 'Aesch', level = 1
      WHERE place_id = '${ids.placeA}';
    UPDATE places SET name = 'Biel', label = 'Biel', level = 1
      WHERE place_id = '${ids.placeB}';

    INSERT INTO places (place_id, subproject_id, parent_id, level, name, label)
      VALUES ('${ids.childOfA}', '${fixture.ids.subproject}', '${ids.placeA}', 2, 'Aesch Süd', 'Aesch Süd');

    INSERT INTO checks (check_id, place_id, date)
      VALUES ('${ids.check2015}', '${ids.placeA}', '2015-03-19'),
             ('${ids.check2016}', '${ids.placeA}', '2016-05-20'),
             ('${ids.checkOnChild}', '${ids.childOfA}', '2015-03-19');

    INSERT INTO actions (action_id, place_id, date)
      VALUES ('${ids.actionOnA}', '${ids.placeA}', '2015-06-01');

    INSERT INTO check_reports (place_check_report_id, place_id, year)
      VALUES ('${ids.report2015}', '${ids.placeA}', 2015);
  `)
})

afterAll(async () => {
  await fixture?.db.close()
})

describe('search_text', () => {
  it('gives rows that arrive through a sync their value, folded', async () => {
    expect(await words('places', ids.placeA)).toEqual([
      'aesch',
      'test subproject',
    ])
    expect(await words('places', ids.childOfA)).toEqual([
      'aesch',
      'aesch sud',
      'test subproject',
    ])
    // a check holds what lies above it, not its own date: label is a
    // generated column, which does not exist yet when a BEFORE INSERT
    // trigger reads NEW
    expect(await words('checks', ids.check2015)).toEqual([
      'aesch',
      'test subproject',
    ])
    expect(await words('actions', ids.actionOnA)).toEqual([
      'aesch',
      'test subproject',
    ])
    expect(await words('check_reports', ids.report2015)).toEqual([
      'aesch',
      'test subproject',
    ])
  })

  it('leaves the project name out', async () => {
    const res = await fixture.db.query<{ n: number }>(`
      SELECT count(*) AS n FROM places p
      JOIN subprojects sp USING (subproject_id)
      JOIN projects pr USING (project_id)
      WHERE position(ps_fold(pr.name) IN coalesce(p.search_text, '')) > 0`)
    expect(Number(res.rows[0]?.n)).toBe(0)
  })

  it('gives a row the user writes while offline its value too', async () => {
    await fixture.db.exec(`
      INSERT INTO checks (check_id, place_id, date)
        VALUES ('${ids.checkOffline}', '${ids.childOfA}', '2017-01-01');
    `)
    expect(await words('checks', ids.checkOffline)).toEqual([
      'aesch',
      'aesch sud',
      'test subproject',
    ])
  })

  it('rewrites what sits below a renamed place, by hand and through a sync', async () => {
    const checksBefore = await updatedAt('checks', ids.check2015)

    // the user's own rename
    await fixture.db.exec(`
      UPDATE places SET name = 'Aesch Nord' WHERE place_id = '${ids.placeA}';
    `)
    expect(await words('places', ids.placeA)).toEqual([
      'aesch nord',
      'test subproject',
    ])
    expect(await words('places', ids.childOfA)).toEqual([
      'aesch nord',
      'aesch sud',
      'test subproject',
    ])
    expect(await words('checks', ids.check2015)).toEqual([
      'aesch nord',
      'test subproject',
    ])
    expect(await words('checks', ids.checkOnChild)).toEqual([
      'aesch nord',
      'aesch sud',
      'test subproject',
    ])
    expect(await words('actions', ids.actionOnA)).toEqual([
      'aesch nord',
      'test subproject',
    ])
    expect(await words('check_reports', ids.report2015)).toEqual([
      'aesch nord',
      'test subproject',
    ])

    // a colleague's rename, arriving through a sync
    await synced(`
      UPDATE places SET name = 'Aesch (BL)', label = 'Aesch (BL)'
        WHERE place_id = '${ids.placeA}';
    `)
    expect(await words('places', ids.childOfA)).toEqual([
      'aesch (bl)',
      'aesch sud',
      'test subproject',
    ])
    expect(await words('checks', ids.checkOnChild)).toEqual([
      'aesch (bl)',
      'aesch sud',
      'test subproject',
    ])
    expect(await words('check_reports', ids.report2015)).toEqual([
      'aesch (bl)',
      'test subproject',
    ])

    // a rewrite by the cascade is not an edit
    expect(await updatedAt('checks', ids.check2015)).toBe(checksBefore)
    expect(await staleCount()).toBe(0)
  })

  it('leaves the rows of other places alone', async () => {
    await fixture.db.exec(`
      INSERT INTO checks (check_id, place_id, date)
        VALUES ('${ids.checkOnB}', '${ids.placeB}', '2015-03-19');
    `)
    expect(await words('checks', ids.checkOnB)).toEqual([
      'biel',
      'test subproject',
    ])
  })

  it('rewrites everything below a renamed subproject', async () => {
    await fixture.db.exec(`
      UPDATE subprojects SET name = 'Sterna'
        WHERE subproject_id = '${fixture.ids.subproject}';
    `)
    expect(await words('places', ids.placeA)).toEqual(['aesch (bl)', 'sterna'])
    expect(await words('checks', ids.checkOnChild)).toEqual([
      'aesch (bl)',
      'aesch sud',
      'sterna',
    ])
    expect(await words('actions', ids.actionOnA)).toEqual([
      'aesch (bl)',
      'sterna',
    ])
    expect(await staleCount()).toBe(0)
  })

  it('rewrites nothing on a renamed project', async () => {
    const placeBefore = await updatedAt('places', ids.childOfA)
    const checksBefore = await updatedAt('checks', ids.checkOnChild)
    await fixture.db.exec(`
      UPDATE projects SET name = 'Renamed Project'
        WHERE project_id = '${fixture.ids.project}';
    `)
    expect(await words('places', ids.placeA)).toEqual(['aesch (bl)', 'sterna'])
    expect(await updatedAt('places', ids.childOfA)).toBe(placeBefore)
    expect(await updatedAt('checks', ids.checkOnChild)).toBe(checksBefore)
    expect(await staleCount()).toBe(0)
  })

  it('follows a place that is moved to another parent', async () => {
    await fixture.db.exec(`
      INSERT INTO places (place_id, subproject_id, parent_id, level, name)
        VALUES ('${ids.moved}', '${fixture.ids.subproject}', '${ids.placeA}', 2, 'Biel Nord');
      INSERT INTO checks (check_id, place_id, date)
        VALUES ('${ids.checkOnMoved}', '${ids.moved}', '2015-03-19');
    `)
    expect(await words('places', ids.moved)).toEqual([
      'aesch (bl)',
      'biel nord',
      'sterna',
    ])
    expect(await words('checks', ids.checkOnMoved)).toEqual([
      'aesch (bl)',
      'biel nord',
      'sterna',
    ])

    await fixture.db.exec(`
      UPDATE places SET parent_id = '${ids.placeB}'
        WHERE place_id = '${ids.moved}';
    `)
    expect(await words('places', ids.moved)).toEqual([
      'biel',
      'biel nord',
      'sterna',
    ])
    expect(await words('checks', ids.checkOnMoved)).toEqual([
      'biel',
      'biel nord',
      'sterna',
    ])
    expect(await staleCount()).toBe(0)
  })

  it('rewrites nothing when a place is re-synced unchanged', async () => {
    const childBefore = await updatedAt('places', ids.childOfA)
    const checksBefore = await updatedAt('checks', ids.checkOnChild)
    // a synced update lists every column: the WHEN must see that none changed
    await synced(`
      UPDATE places
        SET name = name, label = label, parent_id = parent_id, subproject_id = subproject_id
        WHERE place_id = '${ids.placeA}';
    `)
    expect(await updatedAt('places', ids.childOfA)).toBe(childBefore)
    expect(await updatedAt('checks', ids.checkOnChild)).toBe(checksBefore)
    expect(await staleCount()).toBe(0)
  })

  it('still counts a real edit as one', async () => {
    const checksBefore = await updatedAt('checks', ids.check2015)
    await fixture.db.exec(`
      UPDATE checks SET date = '2015-04-19' WHERE check_id = '${ids.check2015}';
    `)
    expect(await updatedAt('checks', ids.check2015)).not.toBe(checksBefore)
  })

  it('still counts a label recomputed by the label trigger as an edit', async () => {
    // places_label_by relabels every place of the project from inside a
    // trigger. The map layer redraws because that bumps updated_at, so the
    // places trigger compares the row instead of the trigger depth.
    const placeBefore = await updatedAt('places', ids.placeA)
    await fixture.db.exec(`
      UPDATE projects SET places_label_by = 'level'
        WHERE project_id = '${fixture.ids.project}';
    `)
    expect(await updatedAt('places', ids.placeA)).not.toBe(placeBefore)
    // the level is the label now, so it is part of the text
    expect(await words('places', ids.placeA)).toEqual([
      '1',
      'aesch (bl)',
      'sterna',
    ])
    expect(await staleCount()).toBe(0)

    await fixture.db.exec(`
      UPDATE projects SET places_label_by = 'name'
        WHERE project_id = '${fixture.ids.project}';
    `)
    expect(await words('places', ids.placeA)).toEqual(['aesch (bl)', 'sterna'])
  })

  it('updates a place whose geometry GeoJSON cannot encode', async () => {
    // the nested GeometryCollection older draw controls made: ST_AsGeoJSON
    // fails on it. The places trigger once cast the whole row to jsonb to
    // tell an edit from a search rewrite — which made every update of such
    // a place fail
    const place = '7a000000-0000-7000-8000-000000000001'
    await fixture.db.exec(`
      INSERT INTO places (place_id, subproject_id, level, name)
      VALUES ('${place}', '${fixture.ids.subproject}', 1, 'Nested');
      UPDATE places
        SET geometry = ST_GeomFromGeoJSON('{"type":"GeometryCollection","geometries":[{"type":"GeometryCollection","geometries":[{"type":"Point","coordinates":[8.545,47.375]},{"type":"LineString","coordinates":[[8.545,47.376],[8.546,47.377]]}]},{"type":"Point","coordinates":[8.547,47.378]}]}')
        WHERE place_id = '${place}';
    `)
    const before = await updatedAt('places', place)

    // the edit, and the label the label trigger writes after it
    await fixture.db.exec(`
      UPDATE places SET name = 'Nested Edited' WHERE place_id = '${place}';
    `)
    expect(await updatedAt('places', place)).not.toBe(before)

    // and a search rewrite through the same row is still not an edit: a
    // renamed subproject rewrites every place below it, this one included
    const edited = await updatedAt('places', place)
    await fixture.db.exec(`
      UPDATE subprojects SET name = 'Sterna II'
        WHERE subproject_id = '${fixture.ids.subproject}';
    `)
    expect(await words('places', place)).toEqual(['nested edited', 'sterna ii'])
    expect(await updatedAt('places', place)).toBe(edited)
    expect(await staleCount()).toBe(0)

    // as found
    await fixture.db.exec(`
      UPDATE subprojects SET name = 'Sterna'
        WHERE subproject_id = '${fixture.ids.subproject}';
    `)
  })

  it('can be applied again to a database that already has it', async () => {
    const sql = readFileSync(
      new URL('../src/sql/searchText.sql', import.meta.url),
      'utf8',
    )
    await fixture.db.exec(sql)
    expect(await staleCount()).toBe(0)

    const duplicates = await fixture.db.query<{ n: number }>(`
      SELECT count(*) AS n FROM (
        SELECT tgname, tgrelid FROM pg_trigger
        WHERE tgname LIKE '%search_text%' OR tgname LIKE 'update_%_updated_at'
        GROUP BY tgname, tgrelid HAVING count(*) > 1) d`)
    expect(Number(duplicates.rows[0]?.n)).toBe(0)
  })

  it('fills the rows a database from before the column already holds', async () => {
    const sql = readFileSync(
      new URL('../src/sql/searchText.sql', import.meta.url),
      'utf8',
    )
    // back to the state before searchText.sql: no column, no triggers of
    // its own — and rows that are already there
    await fixture.db.exec(`
      DO $$ DECLARE t record; BEGIN
        FOR t IN SELECT tgname, tgrelid::regclass AS rel FROM pg_trigger
                 WHERE tgname LIKE '%search_text%' LOOP
          EXECUTE format('DROP TRIGGER %I ON %s', t.tgname, t.rel);
        END LOOP;
      END $$;
      ALTER TABLE places DROP COLUMN search_text;
      ALTER TABLE checks DROP COLUMN search_text;
      ALTER TABLE actions DROP COLUMN search_text;
      ALTER TABLE check_reports DROP COLUMN search_text;
      ALTER TABLE action_reports DROP COLUMN search_text;
    `)

    const checksBefore = await updatedAt('checks', ids.checkOnChild)
    await fixture.db.exec(sql)

    // every row that was already there has its value again
    const filled = await fixture.db.query<{ n: number }>(`
      SELECT count(*) AS n FROM (
        SELECT search_text FROM places
        UNION ALL SELECT search_text FROM checks
        UNION ALL SELECT search_text FROM actions
        UNION ALL SELECT search_text FROM check_reports
        UNION ALL SELECT search_text FROM action_reports
      ) r
      WHERE search_text IS NOT NULL`)
    expect(Number(filled.rows[0]?.n)).toBeGreaterThan(0)
    expect(await staleCount()).toBe(0)
    // filling is not an edit either
    expect(await updatedAt('checks', ids.checkOnChild)).toBe(checksBefore)
  })
})
