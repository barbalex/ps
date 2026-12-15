import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'

import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'
import { buildProjectDump } from '../src/modules/projectDump/exportProjectDump.ts'
import { parseProjectDump } from '../src/modules/projectDump/parseProjectDump.ts'
import type { ExportedMapPreferences } from '../src/modules/mapPreferencesExport.ts'

/**
 * The in-app import against the real server function: every batch goes
 * through apply_operations in its own transaction (as PostgREST does), with
 * the write-permission triggers loaded and the importer identified via the
 * JWT claims GUC.
 */

const WRITER = '00000000-0000-7000-8000-000000000002' // owns the fixture account

const target = vi.hoisted(() => ({ db: null as PGlite | null, calls: 0 }))

vi.mock('../src/modules/applyOperations.ts', () => ({
  applyOperations: async (
    ops: {
      table: string
      operation: string
      rowIdName?: string
      rowId?: unknown
      draft?: unknown
      time: string
    }[],
  ) => {
    target.calls += 1
    const res = await target.db!.query<{
      op_index: number
      status: string
      detail: string | null
    }>(`SELECT * FROM apply_operations($1::jsonb)`, [
      JSON.stringify(
        ops.map((o) => ({
          ...o,
          rowId: o.rowId == null ? null : String(o.rowId),
        })),
      ),
    ])
    return ops.map(
      (_, index) =>
        res.rows.find((r) => r.op_index === index) ?? {
          op_index: index,
          status: 'error',
          detail: 'missing result',
        },
    )
  },
}))

// the module under test reads navigator.onLine
vi.stubGlobal('navigator', { onLine: true })

const { importProjectDump } =
  await import('../src/modules/projectDump/importProjectDump.ts')

let source: TestFixture
let server: TestFixture

// what the simple fixture lacks: a place level that enables a table view,
// the view with the field group it shows and its form design, the view's
// layer with presentation and publication, and a tile layer with its
// presentation
const id = {
  level: '70000000-0000-7000-8000-000000000010',
  group: '70000000-0000-7000-8000-000000000011',
  view: '70000000-0000-7000-8000-000000000012',
  design: '70000000-0000-7000-8000-000000000013',
  tile: '70000000-0000-7000-8000-000000000014',
  tilePresentation: '70000000-0000-7000-8000-000000000015',
  viewLayer: '70000000-0000-7000-8000-000000000016',
  viewPresentation: '70000000-0000-7000-8000-000000000017',
  publication: '70000000-0000-7000-8000-000000000018',
  viewDisplay: '70000000-0000-7000-8000-000000000019',
}

beforeAll(async () => {
  source = await createTestDb()
  // 29: the triggers that make a project's own layers follow its
  // configuration, as on the server
  server = await createTestDb([
    '12_writePermissionTriggers.sql',
    '29_ownVectorLayerTriggers.sql',
    '14_applyOperations.sql',
  ])
  target.db = server.db

  // a unit referenced by the project (projects → units → projects cycle)
  // and a child place (self reference) in the source
  await source.db.exec(`
    INSERT INTO units (unit_id, project_id, name) VALUES
      ('80000000-0000-7000-8000-000000000001', '${source.ids.project}', 'Triebe');
    UPDATE projects SET check_taxa_default_unit_id = '80000000-0000-7000-8000-000000000001'
      WHERE project_id = '${source.ids.project}';
    INSERT INTO places (place_id, parent_id, subproject_id, level, name) VALUES
      ('30000000-0000-7000-8000-000000000009', '${source.ids.place}', '${source.ids.subproject}', 2, 'child');
    INSERT INTO place_levels (place_level_id, project_id, level, name_singular_de, name_plural_de, table_views) VALUES
      ('${id.level}', '${source.ids.project}', 1, 'Population', 'Populationen', '{"${id.view}": true}'::jsonb);
    INSERT INTO field_groups (field_group_id, project_id, table_name, name, sorted_field_ids) VALUES
      ('${id.group}', '${source.ids.project}', 'places', 'Kern', '[]'::jsonb);
    INSERT INTO table_views (table_view_id, project_id, table_name, name_plural_de, field_group_id) VALUES
      ('${id.view}', '${source.ids.project}', 'places', 'Wiesen', '${id.group}');
    INSERT INTO form_designs (form_design_id, project_id, table_name, table_view_id, active, design) VALUES
      ('${id.design}', '${source.ids.project}', 'places', '${id.view}', true, '{"rows":[]}'::jsonb);
    INSERT INTO tile_layers (tile_layer_id, project_id, label, url_template) VALUES
      ('${id.tile}', '${source.ids.project}', 'OSM', 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png');
    INSERT INTO layer_presentations (layer_presentation_id, project_id, tile_layer_id, active) VALUES
      ('${id.tilePresentation}', '${source.ids.project}', '${id.tile}', true);
    INSERT INTO vector_layers (vector_layer_id, project_id, type, own_table, own_table_level, name, label_de, table_view_id) VALUES
      ('${id.viewLayer}', '${source.ids.project}', 'own', 'places', 1, 'Wiesen', 'Wiesen', '${id.view}');
    INSERT INTO layer_presentations (layer_presentation_id, vector_layer_id, project_id, active, cluster_markers) VALUES
      ('${id.viewPresentation}', '${id.viewLayer}', '${source.ids.project}', true, false);
    -- the browser's trigger gave the layer a display of default values, as
    -- it does a trigger-made one: the dump carries the one set in the app
    DELETE FROM vector_layer_displays
      WHERE vector_layer_id = '${id.viewLayer}' AND vector_layer_display_id <> '${id.viewDisplay}';
    INSERT INTO vector_layer_displays (vector_layer_display_id, vector_layer_id, fill_opacity_percent) VALUES
      ('${id.viewDisplay}', '${id.viewLayer}', 50);
    INSERT INTO vector_layer_publications (vector_layer_publication_id, vector_layer_id, label_de) VALUES
      ('${id.publication}', '${id.viewLayer}', 'Veröffentlicht');
  `)
  // the server has the same users but not the project (the permission
  // triggers are loaded: use the sync escape hatch for the fixture cleanup)
  await server.db.exec(
    `SET electric.syncing TO 'true';
     DELETE FROM projects WHERE project_id = '${source.ids.project}';
     SET electric.syncing TO DEFAULT;
     SET request.jwt.claims = '{"role":"app_user","user_id":"${WRITER}"}';`,
  )
}, 120_000)

afterAll(async () => {
  await source?.db.close()
  await server?.db.close()
})

describe('project dump import through apply_operations', () => {
  it('imports in FK-safe chunks, defers the unit cycle, grants the importer own', async () => {
    const { parts } = await buildProjectDump(source.db, source.ids.project)
    const dump = parseProjectDump(parts.join(''))

    const progress: number[] = []
    const result = await importProjectDump({
      db: server.db,
      dump,
      accountId: source.ids.account,
      onProgress: ({ rows }) => progress.push(rows),
    })
    expect(result.projectId).toBe(source.ids.project)
    expect(target.calls).toBeGreaterThan(1)
    expect(progress.at(-1)).toBe(result.rowCount)

    const project = await server.db.query<{
      account_id: string
      check_taxa_default_unit_id: string
    }>(
      `SELECT account_id, check_taxa_default_unit_id FROM projects WHERE project_id = $1`,
      [source.ids.project],
    )
    expect(project.rows[0]).toEqual({
      account_id: source.ids.account,
      check_taxa_default_unit_id: '80000000-0000-7000-8000-000000000001',
    })

    const places = await server.db.query<{ n: number }>(
      `SELECT count(*)::int n FROM places WHERE subproject_id = $1`,
      [source.ids.subproject],
    )
    expect(places.rows[0]?.n).toBe(3)

    // access rows are not imported: only the owner trigger's own role exists
    const roles = await server.db.query<{ email: string; role: string }>(
      `SELECT pu.email, pr.role FROM project_roles pr
       JOIN project_users pu USING (project_user_id)
       WHERE pr.project_id = $1`,
      [source.ids.project],
    )
    expect(roles.rows).toEqual([{ email: 'writer@example.com', role: 'own' }])
  })

  it('refuses when the project already exists locally', async () => {
    const { parts } = await buildProjectDump(source.db, source.ids.project)
    const dump = parseProjectDump(parts.join(''))
    await expect(
      importProjectDump({ db: source.db, dump, accountId: source.ids.account }),
    ).rejects.toMatchObject({ reason: 'exists' })
  })

  it('restores the exporter’s map views through the importing member callback', async () => {
    const membership = (
      await source.db.query<{ project_user_id: string }>(
        `SELECT project_user_id FROM project_users
         WHERE project_id = $1 AND email = 'writer@example.com'`,
        [source.ids.project],
      )
    ).rows[0]!.project_user_id
    const preferences: ExportedMapPreferences[] = [
      {
        projectId: source.ids.project,
        current: {
          layers: [],
          filter: [],
          area: 'all',
          bounds: [45, 5, 48, 9],
        },
        initial: {
          layers: [],
          filter: [{ name: "O'Brien" }],
          area: 'inside',
          bounds: [45, 5, 48, 9],
        },
        membership,
      },
    ]
    const { parts } = await buildProjectDump(
      source.db,
      source.ids.project,
      undefined,
      preferences,
    )
    const dump = parseProjectDump(parts.join(''))
    await server.db.query('DELETE FROM projects WHERE project_id = $1', [
      source.ids.project,
    ])
    let restored:
      | {
          projectId: string
          preferences: Pick<ExportedMapPreferences, 'current' | 'initial'>
        }
      | undefined

    await importProjectDump({
      db: server.db,
      dump,
      accountId: source.ids.account,
      restoreMapPreferences: async (projectId, views) => {
        restored = { projectId, preferences: views }
      },
    })

    expect(restored).toEqual({
      projectId: source.ids.project,
      preferences: {
        current: preferences[0]!.current,
        initial: preferences[0]!.initial,
      },
    })
  })

  it('keeps the provisioned area layer when restoring a pre-boundary dump', async () => {
    const project = source.ids.project
    await source.db.query(
      `DELETE FROM vector_layers WHERE project_id = $1 AND own_table = 'current_project_area'`,
      [project],
    )
    await server.db.query('DELETE FROM projects WHERE project_id = $1', [
      project,
    ])
    const { parts } = await buildProjectDump(source.db, project)
    await importProjectDump({
      db: server.db,
      dump: parseProjectDump(parts.join('')),
      accountId: source.ids.account,
    })
    expect(
      (
        await server.db.query(
          `SELECT active FROM vector_layers JOIN vector_layer_displays USING (vector_layer_id)
       JOIN layer_presentations USING (project_id, vector_layer_id)
       WHERE project_id = $1 AND own_table = 'current_project_area'`,
          [project],
        )
      ).rows,
    ).toEqual([{ active: true }])
  })

  it('lets the dump’s map providers replace the ones the new project was seeded with', async () => {
    const project = source.ids.project
    // the dumped project has its seeded services minus one, and one of its own
    await source.db.exec(`
      SET electric.syncing TO 'true';
      DELETE FROM wms_services WHERE project_id = '${project}' AND url = 'https://wms.geo.admin.ch/';
      INSERT INTO wfs_services (wfs_service_id, project_id, url)
        VALUES ('81000000-0000-7000-8000-000000000001', '${project}', 'https://example.org/wfs');
      SET electric.syncing TO DEFAULT;
    `)
    await server.db.query('DELETE FROM projects WHERE project_id = $1', [
      project,
    ])

    // inserting the project makes the server's trigger seed the services
    // under their derived ids — the same the dump carries for the ones it has
    const { parts } = await buildProjectDump(source.db, project)
    await importProjectDump({
      db: server.db,
      dump: parseProjectDump(parts.join('')),
      accountId: source.ids.account,
    })

    const urlsOf = (db: PGlite, table: string) =>
      db
        .query<{ url: string }>(
          `SELECT url FROM ${table} WHERE project_id = $1 ORDER BY url`,
          [project],
        )
        .then((res) => res.rows.map((row) => row.url))
    for (const table of ['wms_services', 'wfs_services']) {
      const expected = await urlsOf(source.db, table)
      const imported = await urlsOf(server.db, table)
      // exactly what was dumped: no copy of the trigger's on top
      expect(imported).toEqual(expected)
      expect(new Set(imported).size).toBe(imported.length)
    }
    expect(await urlsOf(server.db, 'wms_services')).not.toContain(
      'https://wms.geo.admin.ch/',
    )
    expect(await urlsOf(server.db, 'wfs_services')).toContain(
      'https://example.org/wfs',
    )
  })

  it('carries the views, their groups and designs, the tile layers and the publications', async () => {
    const project = source.ids.project
    await server.db.query('DELETE FROM projects WHERE project_id = $1', [
      project,
    ])
    // the server makes a layer when a view arrives: the import has to
    // replace it with the dump's own
    expect(
      (
        await server.db.query(
          `SELECT tgname FROM pg_trigger
           WHERE tgrelid = 'table_views'::regclass AND NOT tgisinternal`,
        )
      ).rows.map((row) => row.tgname),
    ).toContain('table_views_follow_configuration_trigger')

    const { parts } = await buildProjectDump(source.db, project)
    const result = await importProjectDump({
      db: server.db,
      dump: parseProjectDump(parts.join('')),
      accountId: source.ids.account,
    })
    expect(result.validatedRecords).toBe(0)

    const counts = await server.db.query<{
      groups: number
      views: number
      designs: number
      tiles: number
      tile_presentations: number
      publications: number
    }>(
      `SELECT
         (SELECT count(*)::int FROM field_groups WHERE project_id = $1) AS groups,
         (SELECT count(*)::int FROM table_views WHERE project_id = $1) AS views,
         (SELECT count(*)::int FROM form_designs WHERE project_id = $1) AS designs,
         (SELECT count(*)::int FROM tile_layers WHERE project_id = $1) AS tiles,
         (SELECT count(*)::int FROM layer_presentations
           WHERE project_id = $1 AND tile_layer_id IS NOT NULL) AS tile_presentations,
         (SELECT count(*)::int FROM vector_layer_publications p
           JOIN vector_layers l USING (vector_layer_id) WHERE l.project_id = $1) AS publications`,
      [project],
    )
    expect(counts.rows[0]).toEqual({
      groups: 1,
      views: 1,
      designs: 1,
      tiles: 1,
      tile_presentations: 1,
      publications: 1,
    })

    // the layers are the dump's — the one the view's arrival made is gone,
    // with its display — and the place level still enables the view
    const layers = await server.db.query<{
      own_table: string
      name: string
      view: string | null
    }>(
      `SELECT own_table::text AS own_table, name, table_view_id::text AS view
       FROM vector_layers WHERE project_id = $1 ORDER BY own_table, name`,
      [project],
    )
    expect(layers.rows).toEqual([
      {
        own_table: 'current_project_area',
        name: expect.any(String),
        view: null,
      },
      { own_table: 'places', name: 'Wiesen', view: id.view },
    ])
    // the dump's display of its layer is the one non-area display: the one
    // the view's arrival made went with its layer
    expect(
      (
        await server.db.query(
          `SELECT d.vector_layer_display_id::text AS id
           FROM vector_layer_displays d JOIN vector_layers l USING (vector_layer_id)
           WHERE l.project_id = $1 AND l.own_table <> 'current_project_area'`,
          [project],
        )
      ).rows,
    ).toEqual([{ id: id.viewDisplay }])
    // and the area layer keeps the one it was provisioned with
    expect(
      (
        await server.db.query(
          `SELECT count(*)::int AS n FROM vector_layer_displays d
           JOIN vector_layers l USING (vector_layer_id)
           WHERE l.project_id = $1 AND l.own_table = 'current_project_area'`,
          [project],
        )
      ).rows[0]!.n,
    ).toBe(1)
    // the presentations of vector layers: the dump's, and the area layer's
    expect(
      (
        await server.db.query(
          `SELECT p.vector_layer_id::text AS id, l.own_table::text AS own_table
           FROM layer_presentations p JOIN vector_layers l USING (vector_layer_id)
           WHERE p.project_id = $1 ORDER BY l.own_table::text`,
          [project],
        )
      ).rows,
    ).toEqual([
      { id: expect.any(String), own_table: 'current_project_area' },
      { id: id.viewLayer, own_table: 'places' },
    ])
    expect(
      (
        await server.db.query(
          `SELECT table_views FROM place_levels WHERE place_level_id = $1`,
          [id.level],
        )
      ).rows[0]!.table_views,
    ).toEqual({ [id.view]: true })
  })

  it('imports records with a validation: the server sets the result anew, and the count is said', async () => {
    const project = source.ids.project
    // as the sync would bring them: a validated place, a discussed action
    await source.db.exec(`
      SET electric.syncing TO 'true';
      UPDATE places SET validation_state = 'validated' WHERE place_id = '${source.ids.place}';
      UPDATE actions SET validation_state = 'returned',
        validation_discussion = '[{"text":"please look again"}]'::jsonb
        WHERE action_id = '${source.ids.action}';
      SET electric.syncing TO DEFAULT;
    `)
    await server.db.query('DELETE FROM projects WHERE project_id = $1', [
      project,
    ])

    const { parts } = await buildProjectDump(source.db, project)
    const dump = parseProjectDump(parts.join(''))
    // the file has them: a psql restore keeps a validation
    const action = dump.statements
      .find((s) => s.table === 'actions')!
      .rows.find((row) => row.action_id === source.ids.action)!
    expect(action.validation_discussion).toEqual([
      { text: 'please look again' },
    ])

    // through the app the server would refuse the discussion — and resets
    // the result on an insert anyway: neither is sent
    const result = await importProjectDump({
      db: server.db,
      dump,
      accountId: source.ids.account,
    })
    expect(result.validatedRecords).toBe(2)
    for (const [table, key, value] of [
      ['places', 'place_id', source.ids.place],
      ['actions', 'action_id', source.ids.action],
    ] as const) {
      const rows = await server.db.query(
        `SELECT validation_state, validation_discussion, validation_comment,
                validation_by, validation_at
         FROM ${table} WHERE ${key} = $1`,
        [value],
      )
      expect(rows.rows[0]).toEqual({
        validation_state: null, // validation is not enabled in this project
        validation_discussion: [],
        validation_comment: null,
        validation_by: null,
        validation_at: null,
      })
    }
  })

  it('reads a dump written before the table views were renamed', async () => {
    const project = source.ids.project
    await server.db.query('DELETE FROM projects WHERE project_id = $1', [
      project,
    ])
    const { parts } = await buildProjectDump(source.db, project)
    // as the app wrote it until 11 November 2026: the table, its key, and
    // the column of place_levels under their old names (a jsonb sorts its
    // keys, so the key is not the first)
    const old = parts
      .join('')
      .split('\n')
      .map((line) =>
        line.startsWith('INSERT INTO "table_views"') ?
          line
            .replaceAll('"table_views"', '"filtered_views"')
            .replaceAll('"table_view_id"', '"filtered_view_id"')
        : line.startsWith('INSERT INTO "place_levels"') ?
          line.replaceAll('"table_views"', '"filtered_views"')
        : line,
      )
      .join('\n')
    // the column list is the table's order, the rows' keys a jsonb's
    expect(old).toContain('INSERT INTO "filtered_views" ("filtered_view_id"')
    expect(old).toContain(`"filtered_view_id":"${id.view}"`)
    expect(
      old
        .split('\n')
        .find((line) => line.startsWith('INSERT INTO "filtered_views"')),
    ).not.toContain('"table_view_id"')

    await importProjectDump({
      db: server.db,
      dump: parseProjectDump(old),
      accountId: source.ids.account,
    })
    const view = await server.db.query(
      `SELECT field_group_id::text AS field_group_id, name_plural_de,
              (SELECT table_views FROM place_levels WHERE place_level_id = $2) AS enabled
       FROM table_views WHERE table_view_id = $1`,
      [id.view, id.level],
    )
    expect(view.rows[0]).toEqual({
      field_group_id: id.group,
      name_plural_de: 'Wiesen',
      enabled: { [id.view]: true },
    })
  })
})
