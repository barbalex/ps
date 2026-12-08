import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { compileRowOrder } from '../src/modules/rowOrder.ts'
import { createTestDb } from './helpers/createTestDb.ts'

const project = '0195a101-0000-7000-8000-000000000101'
const hash = createHash('md5')
  .update('apflora-migrated:companion:c1000000-0000-4000-8000-00000000f016')
  .digest('hex')
const uuid = `${hash.slice(0, 12)}7${hash.slice(13, 16)}8${hash.slice(17)}`
const reportField = `${uuid.slice(0, 8)}-${uuid.slice(8, 12)}-${uuid.slice(12, 16)}-${uuid.slice(16, 20)}-${uuid.slice(20)}`
const check = '10000000-0000-7000-8000-000000000011'
const counts = [
  '10000000-0000-7000-8000-000000000021',
  '10000000-0000-7000-8000-000000000022',
  '10000000-0000-7000-8000-000000000023',
]
const keys = [
  'typ',
  'entwicklung',
  'idbiotuebereinst',
  'einheit',
  'methode',
  'massnTyp',
  'massnErfbeurt',
  'apErfkrit',
  'apErfbeurtkrit',
  'ekAbrechnungstyp',
  'zielTyp',
  'popStatus',
  'apberRelevantGrund',
  'apBearbstand',
  'apUmsetzung',
]

const fixture = () => ({
  meta: { extractedAt: '2020-01-01' },
  werte: {
    ...Object.fromEntries(
      keys.map((key) => [
        key,
        [
          { code: 1, text: `${key} active`, sort: 2, historic: false },
          { code: 2, text: `${key} old`, sort: 1, historic: true },
        ],
      ]),
    ),
    typ: [{ code: 1, text: 'Kontrolle', sort: 1, historic: false }],
    einheit: [{ code: 3, text: 'Plants', sort: 1, historic: false }],
  },
  adressen: [],
  arts: [
    {
      taxonomie: {
        id: '10000000-0000-7000-8000-000000000001',
        taxid: '123',
        artname: 'Fixture',
      },
      ap: { id: '10000000-0000-7000-8000-000000000002', start_jahr: 2020 },
      pops: [
        {
          id: '10000000-0000-7000-8000-000000000003',
          tpops: [
            {
              id: '10000000-0000-7000-8000-000000000004',
              massnahmen: [],
              kontrollen: [
                {
                  id: check,
                  zaehl: counts.map((id) => ({
                    id,
                    anzahl: null,
                    einheit: 3,
                    methode: 1,
                  })),
                },
              ],
            },
          ],
        },
      ],
    },
  ],
})

describe('apflora value-list import', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ps-apflora-values-test-'))
  const input = join(dir, 'input.json')
  const output = join(dir, 'output.sql')
  const generate = (
    data: ReturnType<typeof fixture>,
    configurationOnly = true,
    target: 'example' | 'migrated' = 'migrated',
  ) => {
    writeFileSync(input, JSON.stringify(data))
    return spawnSync(
      process.execPath,
      ['backend/db/generate_apflora_example_sql.mjs'],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          APF2_PROJECT: target,
          APF2_OWNER_EMAIL: 'owner@example.test',
          APF2_JSON: input,
          APF2_SQL: output,
          APF2_CONFIGURATION_ONLY: configurationOnly ? '1' : '0',
        },
      },
    )
  }
  let db: Awaited<ReturnType<typeof createTestDb>>['db']

  beforeAll(async () => {
    ;({ db } = await createTestDb([
      '08_syncIgnoreDuplicateInsertTriggers.sql',
      '12_writePermissionTriggers.sql',
    ]))
    await db.exec(`
      SET electric.syncing = 'true';
      INSERT INTO projects (project_id, name) VALUES ('${project}', 'fixture');
      INSERT INTO field_types (field_type_id) VALUES
        ('018ca19e-7a23-7bf4-8523-ff41e3b60807'),
        ('018ca19f-2923-7ae5-9ae6-a5c81ab65042'),
        ('018ca19f-3ec9-7dab-b77a-bb20ea7d188b'),
        ('018ca19f-51ef-7c43-bc3f-e87e259b742b');
      INSERT INTO widget_types (widget_type_id) VALUES
        ('018ca1a0-f187-7fdf-955b-4eaadaa92553'),
        ('018ca1a1-0868-7f1e-80aa-119fa3932538'),
        ('018ca1a1-f095-7fa2-8935-3abe52ee718d'),
        ('018ca1a1-9ea1-77a0-a89e-e7dfa92e2cfe'),
        ('018ca1a1-c94b-7d29-b21c-42053ade0411');
      INSERT INTO fields (field_id, project_id, table_name, name, field_type_id, widget_type_id)
        VALUES ('${reportField}', '${project}', 'subproject_reports', 'beurteilung',
          '018ca19e-7a23-7bf4-8523-ff41e3b60807', '018ca1a1-0868-7f1e-80aa-119fa3932538');
      INSERT INTO subprojects (subproject_id, project_id)
        VALUES ('10000000-0000-7000-8000-000000000002', '${project}');
      INSERT INTO places (place_id, subproject_id, level)
        VALUES ('10000000-0000-7000-8000-000000000004', '10000000-0000-7000-8000-000000000002', 2);
      INSERT INTO checks (check_id, place_id) VALUES ('${check}', '10000000-0000-7000-8000-000000000004');
      INSERT INTO check_taxa (check_taxon_id, check_id, data, created_at, updated_at) VALUES
        ('${counts[0]}', '${check}', NULL, '2020-01-01', '2020-01-01'),
        ('${counts[1]}', '${check}', '{"methode":"edited"}', '2020-01-01', '2021-01-01');
      RESET electric.syncing;
    `)
  })

  afterAll(async () => {
    await db?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it.each([
    ['example', '0195a101-0000-7000-8000-000000000001'],
    ['migrated', project],
  ] as const)(
    'sets and upgrades %s row orders without replacing designer choices',
    async (target, id) => {
      expect(generate(fixture(), false, target).status).toBe(0)
      const seed = readFileSync(output, 'utf8')
      const placeLevels = seed.slice(
        seed.indexOf('-- place levels\n'),
        seed.indexOf('-- own vector layers'),
      )
      const views = seed.slice(
        seed.indexOf('-- table views ('),
        seed.indexOf('-- subprojects ('),
      )
      const backfill = readFileSync(
        'backend/db/init/33_apfloraRowOrder.sql',
        'utf8',
      )
      const orders = async () =>
        (
          await db.query<{ order_by: string | null }>(
            `
      SELECT order_by FROM (
        SELECT level AS n, order_by FROM place_levels WHERE project_id = $1
        UNION ALL
        SELECT sort + 2, order_by FROM table_views WHERE project_id = $1
      ) AS configured ORDER BY n`,
            [id],
          )
        ).rows.map((r) => r.order_by)
      const expected = [
        'data:nr,data:name',
        'data:nr,data:flurname',
        'column:source_year,column:source_date',
        'column:source_year,column:source_date',
      ]
      await db.exec("BEGIN; SET LOCAL electric.syncing = 'true';")
      try {
        await db.query(
          `INSERT INTO projects(project_id) VALUES ($1) ON CONFLICT DO NOTHING`,
          [id],
        )
        await db.exec(placeLevels + views)
        expect(await orders()).toEqual(expected)
        await db.query(
          `UPDATE projects SET places_order_by = 'nr,name,flurname' WHERE project_id = $1`,
          [id],
        )
        await db.query(
          `UPDATE place_levels SET order_by = NULL WHERE project_id = $1`,
          [id],
        )
        await db.query(
          `UPDATE table_views SET order_by = NULL WHERE project_id = $1`,
          [id],
        )
        await db.exec(backfill)
        expect(await orders()).toEqual(expected)
        await db.query(
          `UPDATE projects SET places_order_by = 'custom' WHERE project_id = $1`,
          [id],
        )
        await db.query(
          `UPDATE place_levels SET order_by = CASE WHEN level = 1 THEN 'custom DESC' END WHERE project_id = $1`,
          [id],
        )
        await db.query(
          `UPDATE table_views SET order_by = 'column:date DESC' WHERE project_id = $1 AND sort = 1`,
          [id],
        )
        await db.exec(backfill + placeLevels + views)
        expect(await orders()).toEqual([
          'custom DESC',
          null,
          'column:date DESC',
          'column:source_year,column:source_date',
        ])
      } finally {
        await db.exec('ROLLBACK')
      }
    },
  )

  it('orders imported checks by original year and date, not the normalized app date', async () => {
    const data = fixture()
    const place = data.arts[0].pops[0].tpops[0]
    // The existing check was imported before source keys were preserved.
    const source = [
      [check, 2020, null],
      ['10000000-0000-7000-8000-000000000012', 2020, '2020-12-01'],
      ['10000000-0000-7000-8000-000000000013', 2020, '2020-02-01'],
      ['10000000-0000-7000-8000-000000000014', 2019, '2021-06-01'],
      ['10000000-0000-7000-8000-000000000015', null, '2018-03-01'],
    ] as const
    place.kontrollen = source.map(([id, jahr, datum]) => ({
      id,
      jahr,
      datum,
      zaehl: [],
    }))
    expect(generate(data, false).status).toBe(0)
    const seed = readFileSync(output, 'utf8')
    const views = seed.slice(
      seed.indexOf('-- table views ('),
      seed.indexOf('-- subprojects ('),
    )
    const checks = seed.slice(
      seed.indexOf('-- checks (apf2:'),
      seed.indexOf('-- actions are re-created'),
    )
    await db.exec("BEGIN; SET LOCAL electric.syncing = 'true';")
    try {
      await db.query(
        `UPDATE checks SET date = '2020-01-01', data = '{"note":"edited"}' WHERE check_id = $1`,
        [check],
      )
      await db.exec(views + checks)
      const {
        rows: [view],
      } = await db.query<{ order_by: string }>(
        `SELECT order_by FROM table_views WHERE project_id = $1 AND sort = 1`,
        [project],
      )
      const order = compileRowOrder('checks', view.order_by)
      const { rows } = await db.query<{ check_id: string }>(
        `SELECT check_id FROM checks WHERE place_id = $${order.params.length + 1} ORDER BY ${order.sql}`,
        [...order.params, place.id],
      )
      expect(rows.map((r) => r.check_id)).toEqual(
        [3, 2, 1, 0, 4].map((i) => source[i][0]),
      )
      expect(
        (
          await db.query(
            `SELECT date::text, data FROM checks WHERE check_id = $1`,
            [check],
          )
        ).rows[0],
      ).toEqual({
        date: '2020-01-01',
        data: { note: 'edited', apflora_jahr: 2020, apflora_datum: null },
      })
    } finally {
      await db.exec('ROLLBACK')
    }
  })

  it('imports all lists and safely upgrades existing counts and designer edits', async () => {
    expect(generate(fixture(), false).status).toBe(0)
    const seed = readFileSync(output, 'utf8')
    const originalLists = seed.slice(
      seed.indexOf('INSERT INTO lists('),
      seed.indexOf('-- units from apf2'),
    )
    await db.exec(`BEGIN; SET LOCAL electric.syncing = 'true';
      ${originalLists}
      DELETE FROM lists WHERE project_id = '${project}' AND name IN
        ('Zählmethode', 'Zieltyp', 'Erfolgskriterien', 'Erfolgsbeurteilungskriterien', 'EK-Abrechnungstyp');
      DELETE FROM list_values WHERE value_text = 'entwicklung active';
      COMMIT;`)
    const result = generate(fixture())
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    const sql = readFileSync(output, 'utf8')
    await db.exec(sql)
    expect(
      (
        await db.query(
          'SELECT count(*)::int AS n FROM lists WHERE project_id = $1',
          [project],
        )
      ).rows[0],
    ).toEqual({ n: 15 })
    expect(
      (
        await db.query(
          `SELECT count(*)::int AS n FROM list_values WHERE value_text = 'entwicklung active'`,
        )
      ).rows[0],
    ).toEqual({ n: 0 })
    expect(
      (
        await db.query(
          `SELECT lv.value_text, lv.sort, lv.obsolete FROM list_values lv JOIN lists l USING (list_id) WHERE l.project_id = $1 AND l.name = 'Zählmethode' ORDER BY lv.sort`,
          [project],
        )
      ).rows,
    ).toEqual([
      { value_text: 'methode old', sort: 1, obsolete: true },
      { value_text: 'methode active', sort: 2, obsolete: false },
    ])
    expect(
      (
        await db.query(
          'SELECT check_taxon_id, data FROM check_taxa WHERE check_id = $1 ORDER BY check_taxon_id',
          [check],
        )
      ).rows,
    ).toEqual([
      { check_taxon_id: counts[0], data: { methode: 'methode active' } },
      { check_taxon_id: counts[1], data: { methode: 'edited' } },
    ])
    expect(
      (
        await db.query(
          `SELECT table_name, name FROM fields WHERE project_id = $1 AND (table_name, name) IN (('check_taxa', 'methode'), ('goals', 'typ')) ORDER BY table_name`,
          [project],
        )
      ).rows,
    ).toEqual([
      { table_name: 'check_taxa', name: 'methode' },
      { table_name: 'goals', name: 'typ' },
    ])
    expect(
      (
        await db.query(
          `SELECT l.name, f.widget_type_id FROM fields f JOIN lists l USING (list_id) WHERE f.field_id = $1`,
          [reportField],
        )
      ).rows[0],
    ).toEqual({
      name: 'Erfolgskriterien',
      widget_type_id: '018ca1a1-9ea1-77a0-a89e-e7dfa92e2cfe',
    })
    await db.exec(
      `UPDATE list_values SET sort = 42 WHERE value_text = 'methode active'`,
    )
    await db.exec(`SET electric.syncing = 'true';
      UPDATE list_values SET sort = NULL, obsolete = false, updated_at = created_at
      WHERE value_text = 'methode old';
      DELETE FROM list_values WHERE value_text = 'zielTyp active';
      DELETE FROM fields WHERE project_id = '${project}' AND table_name = 'goals' AND name = 'typ';
      RESET electric.syncing;`)
    await db.exec(sql)
    expect(
      (
        await db.query(
          `SELECT sort FROM list_values WHERE value_text = 'methode active'`,
        )
      ).rows[0],
    ).toEqual({ sort: 42 })
    expect(
      (
        await db.query(
          `SELECT sort, obsolete FROM list_values WHERE value_text = 'methode old'`,
        )
      ).rows[0],
    ).toEqual({ sort: 1, obsolete: true })
    expect(
      (
        await db.query(
          `SELECT count(*)::int AS n FROM list_values WHERE value_text = 'zielTyp active'`,
        )
      ).rows[0],
    ).toEqual({ n: 0 })
    expect(
      (
        await db.query(
          `SELECT count(*)::int AS n FROM fields WHERE project_id = $1 AND table_name = 'goals' AND name = 'typ'`,
          [project],
        )
      ).rows[0],
    ).toEqual({ n: 0 })
  })

  it('refuses conflicting designer lists without changing the project', async () => {
    const conflictingList = '10000000-0000-7000-8000-000000000099'
    await db.exec(`SET electric.syncing = 'true'`)
    await db.query(
      'INSERT INTO lists(list_id, project_id, name) VALUES ($1, $2, $3)',
      [conflictingList, project, 'Zählmethode'],
    )
    expect(generate(fixture()).status).toBe(0)
    await expect(db.exec(readFileSync(output, 'utf8'))).rejects.toThrow(
      'a different list already uses an imported list name',
    )
    await db.exec('ROLLBACK')
    await db.query('DELETE FROM lists WHERE list_id = $1', [conflictingList])
    await db.exec('RESET electric.syncing')
  })

  it('rejects stale extracts and unknown count methods', () => {
    const stale = fixture()
    delete (stale.werte as Record<string, unknown>).apErfbeurtkrit
    expect(generate(stale).stderr).toContain('Re-extract the source dump')
    const invalid = fixture()
    invalid.arts[0].pops[0].tpops[0].kontrollen[0].zaehl[0].methode = 999
    expect(generate(invalid).stderr).toContain('Unknown counting method code')
  })

  it('retains observations with missing source IDs and warns on a full import', () => {
    const data = fixture()
    Object.assign(data.arts[0], {
      beobachtungen: [
        {
          id: '10000000-0000-7000-8000-000000000033',
          quelle: 'fixture',
          id_field: 'source',
          data: {},
        },
      ],
    })
    expect(generate(data).status).toBe(0)
    const full = generate(data, false)
    expect(full.status).toBe(0)
    expect(full.stderr).toContain('1 observation has no source ID')
    expect(readFileSync(output, 'utf8')).toMatch(/::jsonb, null, null,/)
  })

  it('includes method-only counts in a fresh seed', () => {
    const result = generate(fixture(), false)
    expect(result.status).toBe(0)
    const sql = readFileSync(output, 'utf8')
    expect(sql).toContain('"methode":"methode active"')
    expect(sql).toContain('-- check taxa (apf2: tpopkontrzaehl) (3 rows)')
  })

  it('upgrades existing history partitions idempotently', async () => {
    const isolated = await PGlite.create()
    try {
      await isolated.exec(`
        CREATE TABLE list_values (id integer);
        CREATE TABLE check_taxa (id integer);
        CREATE TABLE list_values_history (id integer) PARTITION BY RANGE (id);
        CREATE TABLE check_taxa_history (id integer) PARTITION BY RANGE (id);
        CREATE TABLE list_values_history_old PARTITION OF list_values_history FOR VALUES FROM (0) TO (10);
        CREATE TABLE check_taxa_history_old PARTITION OF check_taxa_history FOR VALUES FROM (0) TO (10);
      `)
      const sql = readFileSync(
        'backend/db/init/04_apfloraValueFields.sql',
        'utf8',
      )
      await isolated.exec(sql)
      await isolated.exec(sql)
      expect(
        (
          await isolated.query(`SELECT table_name, column_name FROM information_schema.columns
          WHERE table_name IN ('list_values_history_old', 'check_taxa_history_old')
          AND column_name IN ('sort', 'data') ORDER BY table_name`)
        ).rows,
      ).toEqual([
        { table_name: 'check_taxa_history_old', column_name: 'data' },
        { table_name: 'list_values_history_old', column_name: 'sort' },
      ])
    } finally {
      await isolated.close()
    }
  })
})
