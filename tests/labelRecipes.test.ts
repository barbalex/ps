import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { live } from '@electric-sql/pglite/live'

import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'
import { legacyTableViewRecipe, tableViewLabel } from '../src/modules/tableViewLabel.ts'

let fixture: TestFixture

beforeAll(async () => {
  fixture = await createTestDb()
})

afterAll(async () => {
  await fixture.db.close()
})

describe('place label recipes', () => {
  it('updates only the selected level and follows its field edits', async () => {
    const { db, ids } = fixture
    const firstLevel = '11000000-0000-7000-8000-000000000011'
    const secondLevel = '11000000-0000-7000-8000-000000000012'
    const secondPlace = '11000000-0000-7000-8000-000000000013'
    await db.query('INSERT INTO place_levels(place_level_id, project_id, level) VALUES ($1, $2, 1), ($3, $2, 2)', [
      firstLevel, ids.project, secondLevel,
    ])
    await db.query('INSERT INTO places(place_id, subproject_id, parent_id, level, data) VALUES ($1, $2, $3, 2, $4)', [
      secondPlace, ids.subproject, ids.place, { nr: 3, gemeinde: 'Dorf' },
    ])
    const recipe = [
      { type: 'field', value: 'data:nr', default: '(keine Nr)' },
      { type: 'separator', value: ': ' },
      { type: 'field', value: 'data:flurname', fallback_fields: ['data:gemeinde'], default: '(kein Flurname)' },
    ]
    const firstBefore = await db.query('SELECT label, updated_at FROM places WHERE place_id = $1', [ids.place])
    await db.query('UPDATE place_levels SET label_recipe = $1 WHERE place_level_id = $2', [recipe, secondLevel])
    const getLabel = async () => (await db.query<{label: string}>('SELECT label FROM places WHERE place_id = $1', [secondPlace])).rows[0]!.label
    expect(await getLabel()).toBe('3: Dorf')
    expect((await db.query('SELECT label, updated_at FROM places WHERE place_id = $1', [ids.place])).rows).toEqual(firstBefore.rows)
    await db.query('UPDATE places SET data = $1 WHERE place_id = $2', [{ nr: 4, flurname: 'Alp' }, secondPlace])
    expect(await getLabel()).toBe('4: Alp')
    await db.query('UPDATE places SET data = $1 WHERE place_id = $2', [{}, secondPlace])
    expect(await getLabel()).toBe('(keine Nr): (kein Flurname)')
    await db.query('UPDATE place_levels SET label_recipe = $1 WHERE place_level_id = $2', [[], secondLevel])
    expect(await getLabel()).toBe(secondPlace)
  })

  it('relabels when a level is inserted, moved, or deleted', async () => {
    const { db } = fixture
    const project = '12000000-0000-7000-8000-000000000001'
    const subproject = '22000000-0000-7000-8000-000000000101'
    const level = '44000000-0000-7000-8000-000000000101'
    const first = '33000000-0000-7000-8000-000000000101'
    const second = '33000000-0000-7000-8000-000000000102'
    await db.query("INSERT INTO projects(project_id, places_label_by) VALUES ($1, 'name')", [project])
    await db.query('INSERT INTO subprojects(subproject_id, project_id) VALUES ($1, $2)', [subproject, project])
    await db.query("INSERT INTO places(place_id, subproject_id, level, name) VALUES ($1, $3, 1, 'one'), ($2, $3, 2, 'two')", [first, second, subproject])
    const labels = async () => (await db.query<{ label: string }>('SELECT label FROM places WHERE subproject_id = $1 ORDER BY level', [subproject])).rows.map((row) => row.label)
    await db.query('INSERT INTO place_levels(place_level_id, project_id, level, label_recipe) VALUES ($1, $2, 1, $3)', [level, project, [{ type: 'separator', value: 'custom' }]])
    expect(await labels()).toEqual(['custom', 'two'])
    await db.query('UPDATE place_levels SET level = 2 WHERE place_level_id = $1', [level])
    expect(await labels()).toEqual(['one', 'custom'])
    await db.query('DELETE FROM place_levels WHERE place_level_id = $1', [level])
    expect(await labels()).toEqual(['one', 'two'])
  })

  it('relabels existing places, follows edits, and restores the previous rule', async () => {
    const { db, ids } = fixture
    await db.query(
      'UPDATE projects SET places_label_by = $1 WHERE project_id = $2',
      ['name', ids.project],
    )
    await db.query(
      'UPDATE places SET name = $1, data = $2 WHERE place_id = $3',
      ['Alp', { number: 0 }, ids.place],
    )
    const recipe = [
      { type: 'field', value: 'data:number' },
      { type: 'separator', value: " – ' " },
      { type: 'field', value: 'column:name' },
    ]
    await db.query(
      'UPDATE projects SET places_label_recipe = $1 WHERE project_id = $2',
      [JSON.stringify(recipe), ids.project],
    )
    const label = async () =>
      (
        await db.query<{ label: string }>(
          'SELECT label FROM places WHERE place_id = $1',
          [ids.place],
        )
      ).rows[0]!.label
    expect(await label()).toBe("0 – ' Alp")
    await db.query('UPDATE places SET name = $1 WHERE place_id = $2', [
      'Berg',
      ids.place,
    ])
    expect(await label()).toBe("0 – ' Berg")
    await db.query(
      'UPDATE projects SET places_label_recipe = NULL WHERE project_id = $1',
      [ids.project],
    )
    expect(await label()).toBe('Berg')
  })

  it('falls back to the existing label rule if every part is empty', async () => {
    const { db, ids } = fixture
    await db.query(
      'UPDATE projects SET places_label_recipe = $1 WHERE project_id = $2',
      [JSON.stringify([{ type: 'field', value: 'data:missing' }]), ids.project],
    )
    const result = await db.query<{ label: string }>(
      'SELECT label FROM places WHERE place_id = $1',
      [ids.place],
    )
    expect(result.rows[0]!.label).toBe('Berg')
  })

  it('only updates changed labels in the selected project and skips sync writes', async () => {
    const { db, ids } = fixture
    const otherProject = '11000000-0000-7000-8000-000000000001'
    const otherSubproject = '21000000-0000-7000-8000-000000000001'
    const otherPlace = '31000000-0000-7000-8000-000000000001'
    await db.query('INSERT INTO projects(project_id) VALUES ($1)', [
      otherProject,
    ])
    await db.query(
      'INSERT INTO subprojects(subproject_id, project_id) VALUES ($1, $2)',
      [otherSubproject, otherProject],
    )
    await db.query(
      'INSERT INTO places(place_id, subproject_id, name) VALUES ($1, $2, $3)',
      [otherPlace, otherSubproject, 'Other'],
    )
    const before = await db.query<{ label: string; updated_at: string }>(
      'SELECT label, updated_at FROM places WHERE place_id = $1',
      [otherPlace],
    )
    await db.query(
      'UPDATE projects SET places_label_recipe = $1 WHERE project_id = $2',
      [[{ type: 'field', value: 'column:name' }], ids.project],
    )
    const unchanged = await db.query<{ label: string; updated_at: string }>(
      'SELECT label, updated_at FROM places WHERE place_id = $1',
      [otherPlace],
    )
    expect(unchanged.rows).toEqual(before.rows)
    const ownBefore = await db.query<{ updated_at: string }>(
      'SELECT updated_at FROM places WHERE place_id = $1',
      [ids.place],
    )
    await db.query(
      'UPDATE projects SET places_label_recipe = $1 WHERE project_id = $2',
      [[{ type: 'field', value: 'column:name' }], ids.project],
    )
    expect(
      (
        await db.query('SELECT updated_at FROM places WHERE place_id = $1', [
          ids.place,
        ])
      ).rows,
    ).toEqual(ownBefore.rows)
    await db.exec("SET electric.syncing = 'true'")
    try {
      await db.query(
        'UPDATE places SET name = $1, label = $2 WHERE place_id = $3',
        ['Synced', 'Server label', ids.place],
      )
      expect(
        (
          await db.query<{ label: string }>(
            'SELECT label FROM places WHERE place_id = $1',
            [ids.place],
          )
        ).rows[0]!.label,
      ).toBe('Server label')
    } finally {
      await db.exec('SET electric.syncing TO DEFAULT')
    }
  })
})

describe('existing schemas and live view labels', () => {
  it('backfills both apflora projects only when existing labels agree', async () => {
    const { db } = fixture
    const migration = readFileSync(
      new URL('../backend/db/init/32_apfloraPlaceLabelRecipes.sql', import.meta.url),
      'utf8',
    )
    const projects = [
      '0195a101-0000-7000-8000-000000000001',
      '0195a101-0000-7000-8000-000000000101',
    ]
    for (const [index, project] of projects.entries()) {
      const subproject = `22000000-0000-7000-8000-00000000000${index}`
      const place = `33000000-0000-7000-8000-00000000000${index}`
      const level = `44000000-0000-7000-8000-00000000000${index}`
      await db.query("INSERT INTO projects(project_id, places_label_by) VALUES ($1, 'name')", [project])
      await db.query('INSERT INTO subprojects(subproject_id, project_id) VALUES ($1, $2)', [subproject, project])
      await db.query('INSERT INTO place_levels(place_level_id, project_id, level) VALUES ($1, $2, 1)', [level, project])
      await db.query('INSERT INTO places(place_id, subproject_id, level, name, data) VALUES ($1, $2, 1, $3, $4)', [place, subproject, '4: Alp', { nr: 4, name: 'Alp' }])
    }
    await db.exec(migration)
    await db.exec(migration)
    const recipes = await db.query<{ label_recipe: unknown }>(
      'SELECT label_recipe FROM place_levels WHERE project_id = ANY($1::uuid[]) ORDER BY project_id',
      [projects],
    )
    expect(recipes.rows).toHaveLength(2)
    expect(recipes.rows[0]!.label_recipe).toEqual(recipes.rows[1]!.label_recipe)
    expect(recipes.rows[0]!.label_recipe).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: 'data:name' }),
    ]))

    const custom = [{ type: 'separator', value: 'custom' }]
    await db.query('UPDATE place_levels SET label_recipe = $1 WHERE project_id = $2', [custom, projects[0]])
    await db.exec(migration)
    expect((await db.query<{ label_recipe: unknown }>('SELECT label_recipe FROM place_levels WHERE project_id = $1', [projects[0]])).rows[0]!.label_recipe).toEqual(custom)

    await db.query('UPDATE place_levels SET label_recipe = NULL WHERE project_id = $1', [projects[1]])
    await db.query("UPDATE places SET name = 'different' WHERE subproject_id = $1", ['22000000-0000-7000-8000-000000000001'])
    await expect(db.exec(migration)).rejects.toThrow('existing labels differ')
    expect((await db.query<{ label_recipe: unknown }>('SELECT label_recipe FROM place_levels WHERE project_id = $1', [projects[1]])).rows[0]!.label_recipe).toBeNull()
  })

  it('preserves empty imported names and municipality fallbacks', async () => {
    const { db } = fixture
    const population = [
      { type: 'field', value: 'data:nr', default: '(keine Nr)' },
      { type: 'separator', value: ': ' },
      { type: 'field', value: 'data:name', default: '(kein Name)', allow_empty: true },
    ]
    const subpopulation = [
      { type: 'field', value: 'data:nr', default: '(keine Nr)' },
      { type: 'separator', value: ': ' },
      { type: 'field', value: 'data:flurname', fallback_fields: ['data:gemeinde'], allow_empty_fallback_fields: ['data:gemeinde'], default: '(kein Flurname)' },
    ]
    for (const [recipe, data, expected] of [
      [population, { nr: 1, name: '' }, '1: '],
      [population, {}, '(keine Nr): (kein Name)'],
      [subpopulation, { nr: 1, flurname: '', gemeinde: '' }, '1: '],
      [subpopulation, { nr: 1, flurname: '', gemeinde: 'Dorf' }, '1: Dorf'],
      [subpopulation, {}, '(keine Nr): (kein Flurname)'],
    ] as const) {
      const result = await db.query<{ label: string }>(
        'SELECT ps_label_from_recipe($1::jsonb, $2::jsonb) AS label',
        [recipe, { data }],
      )
      expect(result.rows[0]!.label).toBe(expected)
    }
  })

  it('upgrades an old schema and binds special characters in live queries for both tables', async () => {
    const db = await PGlite.create({ extensions: { live } })
    try {
      await db.exec(`
        CREATE TABLE projects (project_id uuid, places_label_by text);
        CREATE TABLE table_views (table_view_id uuid);
        CREATE TABLE place_levels (place_level_id uuid, project_id uuid, level integer);
        CREATE TABLE subprojects (subproject_id uuid, project_id uuid);
        CREATE TABLE places (place_id uuid, subproject_id uuid, level integer, name text, since integer, until integer, data jsonb, label text);
        CREATE TABLE checks (date date, data jsonb, label text);
        CREATE TABLE actions (date date, data jsonb, label text);
      `)
      const upgrade = readFileSync(
        new URL('../src/sql/labelRecipes.sql', import.meta.url),
        'utf8',
      )
      await db.exec(upgrade)
      await db.exec(upgrade)
      for (const table of ['checks', 'actions'] as const) {
        await db.query(`INSERT INTO ${table} VALUES ($1, $2, $3)`, [
          '2024-01-02',
          { "a%'$\\": 'Value' },
          'legacy',
        ])
        const recipe = [
          { type: 'field', value: "data:a%'$\\" },
          { type: 'separator', value: " % '$\\ " },
          { type: 'field', value: 'column:year' },
        ]
        const label = tableViewLabel(table, { label_recipe: recipe })
        const result = await db.live.query<{ label: string }>(
          `SELECT ${label.sql} AS label FROM ${table}`,
          label.params,
        )
        expect(result.initialResults.rows[0]!.label).toBe("Value % '$\\ 2024")
        await result.unsubscribe()
        const legacy = tableViewLabel(table, { label_by: ["a%'$\\"] })
        const legacyResult = await db.live.query<{ label: string }>(
          `SELECT ${legacy.sql} AS label FROM ${table}`,
          legacy.params,
        )
        expect(legacyResult.initialResults.rows[0]!.label).toBe('2024: Value')
        await legacyResult.unsubscribe()
      }
    } finally {
      await db.close()
    }
  })
})

describe('table view label recipes', () => {
  it('uses the recipe per view, preserving the legacy rule and escaping data', async () => {
    const { db, ids } = fixture
    const id = '71000000-0000-7000-8000-000000000010'
    await db.query(
      'INSERT INTO checks(check_id, place_id, date, data) VALUES ($1, $2, $3, $4)',
      [id, ids.place, '2024-01-02', { typ: "Farmer's check" }],
    )
    const queryLabel = async (config: Parameters<typeof tableViewLabel>[1]) => {
      const { sql, params } = tableViewLabel('checks', config)
      const res = await db.query<{ label: string }>(
        `SELECT ${sql} AS label FROM checks WHERE check_id = '${id}'`,
        params,
      )
      return res.rows[0]!.label
    }
    expect(await queryLabel({ label_by: ['typ'] })).toBe("2024: Farmer's check")
    expect(
      await queryLabel({
        label_recipe: [
          { type: 'field', value: 'data:typ' },
          { type: 'separator', value: " ' / " },
          { type: 'field', value: 'column:year' },
        ],
      }),
    ).toBe("Farmer's check ' / 2024")
    expect(
      await queryLabel({
        label_by: ['typ'],
        label_recipe: [{ type: 'field', value: 'data:missing' }],
      }),
    ).toBe('2024')
  })

  it('represents legacy labels exactly, including missing and empty values', async () => {
    const { db } = fixture
    for (const table of ['checks', 'actions'] as const) {
      for (const labelBy of [null, ['typ'], ['typ', 'detail']]) {
        const legacy = tableViewLabel(table, { label_by: labelBy })
        const recipe = tableViewLabel(table, {
          label_recipe: legacyTableViewRecipe(labelBy),
        })
        const rows = `FROM (VALUES
          ('2024-01-02'::date, '{"typ":"Kontrolle","detail":"A"}'::jsonb),
          (NULL::date, '{}'::jsonb),
          ('2020-01-01'::date, '{"typ":"","detail":""}'::jsonb)
        ) AS ${table}(date, data)`
        const previous = await db.query(`SELECT ${legacy.sql} AS label ${rows}`)
        const migrated = await db.query(
          `SELECT ${recipe.sql} AS label ${rows}`,
          recipe.params,
        )
        expect(migrated.rows).toEqual(previous.rows)
      }
      const empty = tableViewLabel(table, { label_by: ['typ'], label_recipe: [] })
      const result = await db.query<{label: string}>(
        `SELECT ${empty.sql} AS label FROM (VALUES ('2024-01-01'::date, '{"typ":"old"}'::jsonb)) AS ${table}(date, data)`,
        empty.params,
      )
      expect(result.rows[0]!.label).toBe('2024')
    }
  })
})
