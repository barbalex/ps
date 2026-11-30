import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'

import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'

/**
 * Client-only sync triggers. Electric keeps a shape's whole log, and a new
 * client replays it: a child row whose parent was deleted comes as an old
 * insert, failed the deferred foreign key — and stopped the sync for good.
 * Such a row is parked now, and written once its parent is there.
 */

type Tx = Parameters<Parameters<PGlite['transaction']>[0]>[0]
type Parked = { table_name: string; row_key: string }

let ctx: TestFixture

// what a sync apply is: one transaction under electric.syncing
const apply = (statements: (tx: Tx) => Promise<void>) =>
  ctx.db.transaction(async (tx) => {
    await tx.exec(`SET LOCAL electric.syncing = 'true'`)
    await statements(tx)
  })

const parked = async (): Promise<Parked[]> =>
  (
    await ctx.db.query<Parked>(
      `SELECT table_name, row_key FROM _ps_sync_parked ORDER BY table_name, row_key`,
    )
  ).rows

const displaysOf = async (vectorLayerId: string) =>
  (
    await ctx.db.query(
      `SELECT * FROM vector_layer_displays WHERE vector_layer_id = $1 ORDER BY vector_layer_display_id`,
      [vectorLayerId],
    )
  ).rows

const projectIds = async (projectId: string) =>
  (
    await ctx.db.query(
      `SELECT project_id FROM projects WHERE project_id = $1`,
      [projectId],
    )
  ).rows

const layer = '10000000-0000-7000-8000-000000000100'
const display = '20000000-0000-7000-8000-000000000100'

beforeAll(async () => {
  ctx = await createTestDb()
  await ctx.db.exec(
    readFileSync(
      new URL('../src/sql/syncParkOrphanedRows.sql', import.meta.url),
      'utf8',
    ),
  )
}, 120_000)

afterAll(async () => {
  await ctx?.db.close()
})

describe('syncParkOrphanedRows', () => {
  it('guards every table with a single-column foreign key, and finishes the commit of every table referred to', async () => {
    const { rows } = await ctx.db.query<{ relname: string; guarded: boolean }>(
      `SELECT c.relname,
              EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid
                 AND t.tgname = c.relname || '_sync_park_orphaned_trigger') AS guarded
       FROM pg_constraint k
       JOIN pg_class c ON c.oid = k.conrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND k.contype = 'f' AND array_length(k.conkey, 1) = 1`,
    )
    // some tables carry more than one foreign key: one row each is enough
    expect(
      new Set(rows.filter((row) => !row.guarded).map((row) => row.relname)),
    ).toEqual(new Set())
    expect(rows.length).toBeGreaterThan(20)

    const parents = await ctx.db.query<{ relname: string; finishes: boolean }>(
      `SELECT p.relname,
              EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = p.oid
                 AND t.tgname = p.relname || '_sync_insert_parked_trigger'
                 AND t.tgdeferrable AND t.tginitdeferred) AS finishes
       FROM pg_constraint k
       JOIN pg_class p ON p.oid = k.confrelid
       JOIN pg_namespace n ON n.oid = p.relnamespace
       WHERE n.nspname = 'public' AND k.contype = 'f'`,
    )
    expect(
      new Set(
        parents.rows.filter((row) => !row.finishes).map((row) => row.relname),
      ),
    ).toEqual(new Set())
  })

  it('a replayed display whose layer is gone no longer stops the apply', async () => {
    const gone = 'a0000000-0000-7000-8000-000000000001'
    await apply((tx) =>
      tx.query(
        `INSERT INTO vector_layer_displays (vector_layer_display_id, vector_layer_id) VALUES ($1, $2)`,
        [display, gone],
      ),
    )
    expect(await displaysOf(gone)).toEqual([])
    expect(await parked()).toEqual([
      { table_name: 'vector_layer_displays', row_key: display },
    ])

    // what waited this long will not get its parent: the next commit that
    // inserts into the table it refers to drops it
    await ctx.db.query(
      `UPDATE _ps_sync_parked SET parked_at = now() - interval '1 minute'`,
    )
    await apply((tx) =>
      tx.query(
        `INSERT INTO vector_layers (vector_layer_id, project_id, name, type) VALUES ($1, $2, 'unrelated', 'wfs')`,
        ['a0000000-0000-7000-8000-000000000002', ctx.ids.project],
      ),
    )
    expect(await parked()).toEqual([])
    expect(await displaysOf(gone)).toEqual([])
  })

  it('a parked row that cannot be written is dropped — the commit of an unrelated transaction still holds', async () => {
    const waiting = 'a0000000-0000-7000-8000-000000000004'
    await apply((tx) =>
      tx.query(
        `INSERT INTO vector_layer_displays (vector_layer_display_id, vector_layer_id) VALUES ($1, $2)`,
        ['20000000-0000-7000-8000-000000000004', waiting],
      ),
    )
    // as if the row had arrived damaged: an integer column that is no number
    await ctx.db.query(
      `UPDATE _ps_sync_parked SET data = data || '{"weight": "no number"}'::jsonb WHERE row_key = '20000000-0000-7000-8000-000000000004'`,
    )
    await apply((tx) =>
      tx.query(
        `INSERT INTO vector_layer_displays (vector_layer_display_id, vector_layer_id) VALUES ($1, $2)`,
        ['20000000-0000-7000-8000-000000000005', waiting],
      ),
    )
    await apply(async (tx) => {
      await tx.query(
        `INSERT INTO vector_layers (vector_layer_id, project_id, name, type) VALUES ($1, $2, 'parent of both', 'wfs')`,
        [waiting, ctx.ids.project],
      )
      await tx.query(
        `INSERT INTO vector_layers (vector_layer_id, project_id, name, type) VALUES ($1, $2, 'unrelated, commits too', 'wfs')`,
        ['a0000000-0000-7000-8000-000000000006', ctx.ids.project],
      )
    })
    expect(await displaysOf(waiting)).toEqual([
      expect.objectContaining({
        vector_layer_display_id: '20000000-0000-7000-8000-000000000005',
      }),
    ])
    expect(await parked()).toEqual([])
  })

  it('a parked row that is the parent of another one is written first, both in one commit', async () => {
    const subproject = '20000000-0000-7000-8000-000000000201'
    const place = '30000000-0000-7000-8000-000000000401'
    const check = '40000000-0000-7000-8000-000000000401'
    await apply(async (tx) => {
      // the check first: its place is missing too
      await tx.query(
        `INSERT INTO checks (check_id, place_id) VALUES ($1, $2)`,
        [check, place],
      )
      await tx.query(
        `INSERT INTO places (place_id, subproject_id, level) VALUES ($1, $2, 1)`,
        [place, subproject],
      )
    })
    expect((await parked()).map((row) => row.table_name).sort()).toEqual([
      'checks',
      'places',
    ])
    // not fresh any more: still written, both, once the subproject is there
    await ctx.db.query(
      `UPDATE _ps_sync_parked SET parked_at = now() - interval '1 minute'`,
    )
    await apply((tx) =>
      tx.query(
        `INSERT INTO subprojects (subproject_id, project_id, name) VALUES ($1, $2, 'late')`,
        [subproject, ctx.ids.project],
      ),
    )
    expect(
      (
        await ctx.db.query(
          `SELECT c.check_id FROM checks c JOIN places p ON p.place_id = c.place_id
             JOIN subprojects s ON s.subproject_id = p.subproject_id
            WHERE s.subproject_id = $1 AND c.check_id = $2`,
          [subproject, check],
        )
      ).rows,
    ).toEqual([{ check_id: check }])
    expect(await parked()).toEqual([])
  })

  it('a display applied before its layer, in the same commit, arrives with the layer', async () => {
    await apply(async (tx) => {
      await tx.query(
        `INSERT INTO vector_layer_displays (vector_layer_display_id, vector_layer_id, color, fill)
         VALUES ($1, $2, '#ff0000', false)`,
        [display, layer],
      )
      // parked until commit: read on the transaction, it holds the connection
      expect(
        (
          await tx.query(
            `SELECT vector_layer_display_id FROM vector_layer_displays WHERE vector_layer_id = $1`,
            [layer],
          )
        ).rows,
      ).toEqual([])
      await tx.query(
        `INSERT INTO vector_layers (vector_layer_id, project_id, name, type) VALUES ($1, $2, 'kept', 'wfs')`,
        [layer, ctx.ids.project],
      )
    })
    expect(await displaysOf(layer)).toEqual([
      expect.objectContaining({
        vector_layer_display_id: display,
        color: '#ff0000',
        fill: false,
        // defaults and the generated column, as for any written row
        marker_type: 'circle',
        line_cap: 'round',
        label: 'Single',
      }),
    ])
    expect(await parked()).toEqual([])
  })

  it('a display whose layer is applied by a later commit arrives with that commit', async () => {
    const laterLayer = '10000000-0000-7000-8000-000000000101'
    await apply((tx) =>
      tx.query(
        `INSERT INTO vector_layer_displays (vector_layer_display_id, vector_layer_id) VALUES ($1, $2)`,
        ['20000000-0000-7000-8000-000000000101', laterLayer],
      ),
    )
    expect((await parked()).map((row) => row.table_name)).toEqual([
      'vector_layer_displays',
    ])

    await apply((tx) =>
      tx.query(
        `INSERT INTO vector_layers (vector_layer_id, project_id, name, type) VALUES ($1, $2, 'later', 'wfs')`,
        [laterLayer, ctx.ids.project],
      ),
    )
    expect(await displaysOf(laterLayer)).toHaveLength(1)
    expect(await parked()).toEqual([])
  })

  it('a row is parked once', async () => {
    const once = 'a0000000-0000-7000-8000-000000000003'
    for (const color of ['#ff0000', '#00ff00']) {
      await apply((tx) =>
        tx.query(
          `INSERT INTO vector_layer_displays (vector_layer_display_id, vector_layer_id, color) VALUES ($1, $2, $3)`,
          [display, once, color],
        ),
      )
    }
    expect(await parked()).toEqual([
      { table_name: 'vector_layer_displays', row_key: display },
    ])
    await ctx.db.exec(`DELETE FROM _ps_sync_parked`)
  })

  it('a row whose parents are there is written at once', async () => {
    const place = '30000000-0000-7000-8000-000000000101'
    await apply((tx) =>
      tx.query(
        `INSERT INTO places (place_id, subproject_id, level) VALUES ($1, $2, 1)`,
        [place, ctx.ids.subproject],
      ),
    )
    expect(await parked()).toEqual([])
    expect(
      (
        await ctx.db.query(`SELECT place_id FROM places WHERE place_id = $1`, [
          place,
        ])
      ).rows,
    ).toHaveLength(1)
  })

  it('a place applied before the place it lies in — one bulk statement, as a snapshot is written — arrives with it', async () => {
    const parent = '30000000-0000-7000-8000-000000000201'
    const child = '30000000-0000-7000-8000-000000000202'
    await apply((tx) =>
      tx.query(
        `INSERT INTO "places" ("place_id","subproject_id","parent_id","level","name")
         SELECT x."place_id",x."subproject_id",x."parent_id",x."level",x."name"
         FROM json_to_recordset($1) AS x("place_id" uuid,"subproject_id" uuid,"parent_id" uuid,"level" integer,"name" text)`,
        [
          JSON.stringify([
            {
              place_id: child,
              subproject_id: ctx.ids.subproject,
              parent_id: parent,
              level: 2,
              name: 'child',
            },
            {
              place_id: parent,
              subproject_id: ctx.ids.subproject,
              parent_id: null,
              level: 1,
              name: 'parent',
            },
          ]),
        ],
      ),
    )
    expect(
      (
        await ctx.db.query(
          `SELECT place_id, parent_id, level, name FROM places WHERE place_id = ANY($1) ORDER BY name`,
          [[child, parent]],
        )
      ).rows,
    ).toEqual([
      expect.objectContaining({
        place_id: child,
        parent_id: parent,
        level: 2,
        name: 'child',
      }),
      expect.objectContaining({
        place_id: parent,
        parent_id: null,
        level: 1,
        name: 'parent',
      }),
    ])
    expect(await parked()).toEqual([])
  })

  it('a parked row comes back as it was: geometry, jsonb, date', async () => {
    const place = '30000000-0000-7000-8000-000000000301'
    const check = '40000000-0000-7000-8000-000000000301'
    const geometry =
      'SRID=4326;GEOMETRYCOLLECTION(POINT(8.541234567 47.371234567))'
    await apply(async (tx) => {
      await tx.query(
        `INSERT INTO checks (check_id, place_id, date, data, geometry)
         VALUES ($1, $2, '2026-05-06', '{"a": [1, null]}'::jsonb, ST_GeomFromText($3, 4326))`,
        [check, place, geometry],
      )
      await tx.query(
        `INSERT INTO places (place_id, subproject_id, level) VALUES ($1, $2, 1)`,
        [place, ctx.ids.subproject],
      )
    })
    expect(
      (
        await ctx.db.query(
          `SELECT date::text AS date, data, ST_AsEWKT(geometry) AS geometry FROM checks WHERE check_id = $1`,
          [check],
        )
      ).rows,
    ).toEqual([{ date: '2026-05-06', data: { a: [1, null] }, geometry }])
  })

  it('projects, units and lists refer to each other: none is parked for another, whichever comes first', async () => {
    // a project's default unit, a unit's list and project, a list's project
    // — one stage writes them in one transaction (syncStages.ts). Parked for
    // each other, all three stayed unwritten for good, and with them every
    // table below a project: a fresh client of any user saw no project
    const rows = {
      project: (ids: Record<string, string>, tx: Tx) =>
        tx.query(
          `INSERT INTO projects (project_id, account_id, name, check_taxa_default_unit_id)
           VALUES ($1, $2, 'cycle', $3)`,
          [ids.project, ctx.ids.account, ids.unit],
        ),
      unit: (ids: Record<string, string>, tx: Tx) =>
        tx.query(
          `INSERT INTO units (unit_id, project_id, list_id, name) VALUES ($1, $2, $3, 'count')`,
          [ids.unit, ids.project, ids.list],
        ),
      list: (ids: Record<string, string>, tx: Tx) =>
        tx.query(
          `INSERT INTO lists (list_id, project_id, name) VALUES ($1, $2, 'taxonomy')`,
          [ids.list, ids.project],
        ),
    }
    for (const [suffix, order] of [
      ['1', ['project', 'unit', 'list']],
      ['2', ['list', 'unit', 'project']],
    ] as const) {
      const ids = {
        project: `10000000-0000-7000-8000-000000000c0${suffix}`,
        unit: `70000000-0000-7000-8000-000000000c0${suffix}`,
        list: `80000000-0000-7000-8000-000000000c0${suffix}`,
      }
      await apply(async (tx) => {
        for (const table of order) await rows[table](ids, tx)
      })
      expect(await projectIds(ids.project)).toEqual([
        { project_id: ids.project },
      ])
      expect(
        (
          await ctx.db.query(
            `SELECT unit_id, list_id FROM units WHERE unit_id = $1`,
            [ids.unit],
          )
        ).rows,
      ).toEqual([{ unit_id: ids.unit, list_id: ids.list }])
      expect(await parked()).toEqual([])
    }
  })

  it('the guards of the cycle tables keep a parent outside the cycle: a project without its account waits for it', async () => {
    const project = '10000000-0000-7000-8000-000000000c11'
    const account = '60000000-0000-7000-8000-000000000c11'
    await apply((tx) =>
      tx.query(
        `INSERT INTO projects (project_id, account_id, name) VALUES ($1, $2, 'no account yet')`,
        [project, account],
      ),
    )
    expect(await projectIds(project)).toEqual([])
    expect(await parked()).toEqual([
      { table_name: 'projects', row_key: project },
    ])

    await apply((tx) =>
      tx.query(
        `INSERT INTO accounts (account_id, user_id, email, type) VALUES ($1, $2, 'writer@example.com', 'free')`,
        [account, ctx.ids.writer],
      ),
    )
    expect(await projectIds(project)).toEqual([{ project_id: project }])
    expect(await parked()).toEqual([])
  })

  it('the guards leave out the cycle and a self-reference keeps its guard', async () => {
    const { rows } = await ctx.db.query<{ proname: string; prosrc: string }>(
      `SELECT proname, prosrc FROM pg_proc
        WHERE proname = ANY ($1)`,
      [
        [
          'sync_park_orphaned_projects',
          'sync_park_orphaned_units',
          'sync_park_orphaned_lists',
          'sync_park_orphaned_places',
        ],
      ],
    )
    const source = Object.fromEntries(
      rows.map((row) => [row.proname, row.prosrc]),
    )
    expect(rows).toHaveLength(4)
    // the account is not in the cycle, the default units are
    expect(source.sync_park_orphaned_projects).toContain(
      'FROM public.accounts p',
    )
    expect(source.sync_park_orphaned_projects).not.toContain(
      'FROM public.units p',
    )
    // a unit's and a list's parents are all in the cycle: no guard is left
    expect(source.sync_park_orphaned_units).not.toContain('FROM public.')
    expect(source.sync_park_orphaned_lists).not.toContain('FROM public.')
    // a place's parent place is not a cycle: a deleted one is still parked
    expect(source.sync_park_orphaned_places).toMatch(
      /NEW\.parent_id IS NOT NULL\s+AND NOT EXISTS \(SELECT 1 FROM public\.places p/,
    )
  })

  it('the parked rows are local bookkeeping: not part of a user data export', async () => {
    const { exportableTables } =
      await import('../src/modules/userDump/ownedData.ts')
    const tables = await exportableTables(ctx.db)
    expect(tables).toContain('vector_layer_displays')
    expect(tables).not.toContain('_ps_sync_parked')
  })

  it('outside a sync apply nothing is parked: the foreign key still fires', async () => {
    await ctx.db.exec(`DELETE FROM _ps_sync_parked`)
    await expect(
      ctx.db.query(
        `INSERT INTO vector_layer_displays (vector_layer_display_id, vector_layer_id) VALUES ($1, $2)`,
        [
          '20000000-0000-7000-8000-0000000000ff',
          'a0000000-0000-7000-8000-0000000000ff',
        ],
      ),
    ).rejects.toThrow(/vector_layer_displays_vector_layer_id_fkey/)
    expect(await parked()).toEqual([])
  })
})
