import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { postgis } from '@electric-sql/pglite-postgis'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'

import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'
import {
  existingDatabaseStatements,
  firstRunFiles,
  loadedSources,
} from './helpers/sqlInitializerSource.ts'
import {
  dedupLayerPresentationsSql,
  dedupServiceLayersSql,
  healExistingDbSql,
} from '../src/modules/localDbHeals.ts'
import { buildProjectDump } from '../src/modules/projectDump/exportProjectDump.ts'
import type { ExportedMapPreferences } from '../src/modules/mapPreferencesExport.ts'
import { dumpOwnedDataSql } from '../src/modules/userDump/exportUserSql.ts'
import { keysOf, orderTables } from '../src/modules/userDump/importOrder.ts'
import {
  catalogOf,
  compareCatalogs,
  reportImport,
  type Catalog,
} from '../src/modules/userDump/importPreflight.ts'
import { parseUserDump } from '../src/modules/userDump/parseUserDump.ts'
import { openExportDatabase } from '../src/modules/userDump/scratchDb.ts'
import {
  upgradeExportDatabase,
  upgradeSteps,
} from '../src/modules/userDump/upgradeSteps.ts'
import { UserDumpError } from '../src/modules/userDump/UserDumpError.ts'

/**
 * The import of a user data export against the real server function: the
 * file is loaded into a database of the import's own, brought up to date,
 * cut down to what will be imported, and uploaded through apply_operations
 * — every request in its own transaction, as PostgREST does, with the
 * write-permission triggers loaded and the importer identified by the JWT
 * claims.
 */

const PENDING_KEY = 'ps-user-dump-import-pending'

// the server the upload goes to, and what it does with one table
const h = vi.hoisted(() => ({
  server: null as PGlite | null,
  failOn: null as string | null,
}))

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
    const refused = ops.map((op, index) =>
      op.table === h.failOn ?
        { op_index: index, status: 'error', detail: 'refused by the test' }
      : null,
    )
    const applicable = ops.filter((op) => op.table !== h.failOn)
    let applied: { op_index: number; status: string; detail: string | null }[] =
      []
    if (applicable.length) {
      const res = await h.server!.query(
        `SELECT * FROM apply_operations($1::jsonb)`,
        [
          JSON.stringify(
            applicable.map((op) => ({
              ...op,
              rowId: op.rowId == null ? null : String(op.rowId),
            })),
          ),
        ],
      )
      applied = res.rows
    }
    return ops.map((op, index) => {
      if (refused[index])
        return { ...refused[index], detail: 'refused by the test' }
      const at = applicable.indexOf(op)
      return (
        applied.find((row) => row.op_index === at) ?? {
          op_index: index,
          status: 'error',
          detail: 'missing result',
        }
      )
    })
  },
}))

// the module under test reads navigator.onLine and keeps its marker in
// localStorage
const storage = new Map<string, string>()
vi.stubGlobal('navigator', { onLine: true })
vi.stubGlobal('localStorage', {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => void storage.set(key, value),
  removeItem: (key: string) => void storage.delete(key),
})

const id = {
  writer: '00000000-0000-7000-8000-000000000002', // the fixture's writer
  account: '60000000-0000-7000-8000-000000000001', // the fixture's account
  target: '60000000-0000-7000-8000-000000000009', // what the import goes into
  fieldType: '018ca19e-7a23-7bf4-8523-ff41e3b60807',
  widgetType: '018ca19e-7a23-7bf4-8523-ff41e3b60808',
  alpha: 'a1000000-0000-7000-8000-000000000001',
  beta: 'a1000000-0000-7000-8000-000000000002',
  subproject: 'a2000000-0000-7000-8000-000000000001',
  level: 'a3000000-0000-7000-8000-000000000001',
  place: 'a4000000-0000-7000-8000-000000000001',
  child: 'a4000000-0000-7000-8000-000000000002',
  list: 'a5000000-0000-7000-8000-000000000001',
  value: 'a6000000-0000-7000-8000-000000000001',
  unit: 'a7000000-0000-7000-8000-000000000001',
  view: 'a8000000-0000-7000-8000-000000000001',
  group: 'a9000000-0000-7000-8000-000000000001',
  design: 'aa000000-0000-7000-8000-000000000001',
  field: 'ab000000-0000-7000-8000-000000000001',
  accountField: 'ab000000-0000-7000-8000-000000000002',
  layer: 'ac000000-0000-7000-8000-000000000001',
  display: 'ad000000-0000-7000-8000-000000000001',
  presentation: 'ae000000-0000-7000-8000-000000000001',
  tile: 'af000000-0000-7000-8000-000000000001',
  taxonomy: 'b1000000-0000-7000-8000-000000000001',
  taxon: 'b2000000-0000-7000-8000-000000000001',
  qc: '71000000-0000-7000-8000-000000000002',
  installationQc: '71000000-0000-7000-8000-000000000001',
  qcAssignment: '73000000-0000-7000-8000-000000000002',
  rootActivation: '73000000-0000-7000-8000-000000000001',
  rootOfOwn: '73000000-0000-7000-8000-000000000003',
  exp: '72000000-0000-7000-8000-000000000002',
  installationExport: '72000000-0000-7000-8000-000000000001',
  projectQc: 'c1000000-0000-7000-8000-000000000001',
}

// the installation's reference data, the same ids on every database here
const catalogs = `
  INSERT INTO field_types(field_type_id, name, sort) VALUES
    ('${id.fieldType}', 'text', 1);
  INSERT INTO widget_types(widget_type_id, name, needs_list, sort) VALUES
    ('${id.widgetType}', 'text', false, 1);
`

const extensions = { extensions: { postgis, unaccent, pg_trgm } }
const column = async (db: PGlite, sql: string, params: string[] = []) =>
  (await db.query(sql, params)).rows.map((row) => row.v)

/** a database of the import's own with the file loaded into it */
const scratchOf = async (text: string) => {
  const db = await PGlite.create(extensions)
  await openExportDatabase(db, text)
  return db
}

let source: TestFixture
let server: TestFixture
let local: TestFixture
let file: string
let preferences: ExportedMapPreferences[]

beforeAll(async () => {
  source = await createTestDb()
  server = await createTestDb([
    '12_writePermissionTriggers.sql',
    '14_applyOperations.sql',
  ])
  local = await createTestDb()
  h.server = server.db

  // the writer's own data: two projects with what the fixed list of the
  // project dump leaves out (table views, field groups, form designs, tile
  // layers), the account's fields and root definitions, and the
  // installation's beside them
  await source.db.exec(`
    ${catalogs}
    INSERT INTO projects (project_id, name, account_id) VALUES
      ('${id.alpha}', 'Alpha', '${id.account}'),
      ('${id.beta}', 'Beta', '${id.account}');
    INSERT INTO subprojects (subproject_id, project_id, name) VALUES
      ('${id.subproject}', '${id.alpha}', 'Part');
    INSERT INTO place_levels (place_level_id, project_id, level, name_singular_de, name_plural_de)
      VALUES ('${id.level}', '${id.alpha}', 1, 'Ort', 'Orte');
    INSERT INTO places (place_id, subproject_id, level, name, geometry) VALUES
      ('${id.place}', '${id.subproject}', 1, 'First',
       ST_SetSRID(ST_GeomFromGeoJSON('{"type":"GeometryCollection","geometries":[{"type":"Point","coordinates":[8.5,47.4]}]}'), 4326)),
      ('${id.child}', '${id.subproject}', 1, 'Child', NULL);
    UPDATE places SET parent_id = '${id.place}' WHERE place_id = '${id.child}';

    INSERT INTO lists (list_id, project_id, name, value_type) VALUES
      ('${id.list}', '${id.alpha}', 'Kategorie', 'text');
    INSERT INTO list_values (list_value_id, list_id, value_text, sort) VALUES
      ('${id.value}', '${id.list}', 'A', 2);
    INSERT INTO units (unit_id, project_id, list_id, name, summable, type) VALUES
      ('${id.unit}', '${id.alpha}', '${id.list}', 'Anzahl', true, 'integer');
    UPDATE projects SET actions_default_unit_id = '${id.unit}'
      WHERE project_id = '${id.alpha}';

    INSERT INTO table_views (table_view_id, project_id, table_name, name_singular_de, name_plural_de)
      VALUES ('${id.view}', '${id.alpha}', 'places', 'Beobachtung', 'Beobachtungen');
    INSERT INTO field_groups (field_group_id, project_id, table_name, name, sorted_field_ids)
      VALUES ('${id.group}', '${id.alpha}', 'places', 'Kern', '["${id.field}"]'::jsonb);
    INSERT INTO form_designs (form_design_id, project_id, table_name, table_view_id, active, design)
      VALUES ('${id.design}', '${id.alpha}', 'places', '${id.view}', true, '{"rows":[]}'::jsonb);
    INSERT INTO fields (field_id, project_id, table_name, level, field_type_id, widget_type_id, name, field_label, list_id)
      VALUES ('${id.field}', '${id.alpha}', 'places', 1, '${id.fieldType}', '${id.widgetType}',
        'kategorie', 'Kategorie', '${id.list}');
    INSERT INTO fields (field_id, project_id, account_id, table_name, field_type_id, widget_type_id, name, field_label)
      VALUES ('${id.accountField}', NULL, '${id.account}', 'projects', '${id.fieldType}', '${id.widgetType}',
        'projektnummer', 'Projektnummer');

    INSERT INTO vector_layers (vector_layer_id, project_id, type, own_table, own_table_level, name, label_de)
      VALUES ('${id.layer}', '${id.alpha}', 'own', 'places', 1, 'Eigene Orte', 'Eigene Orte');
    INSERT INTO vector_layer_displays (vector_layer_display_id, vector_layer_id, fill_opacity_percent)
      VALUES ('${id.display}', '${id.layer}', 50);
    INSERT INTO layer_presentations (layer_presentation_id, vector_layer_id, project_id, active, cluster_markers)
      VALUES ('${id.presentation}', '${id.layer}', '${id.alpha}', true, false);
    INSERT INTO tile_layers (tile_layer_id, project_id, label, url_template)
      VALUES ('${id.tile}', '${id.alpha}', 'OSM', 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png');
    INSERT INTO taxonomies (taxonomy_id, project_id, name) VALUES
      ('${id.taxonomy}', '${id.alpha}', 'Flora');
    INSERT INTO taxa (taxon_id, taxonomy_id, name) VALUES
      ('${id.taxon}', '${id.taxonomy}', 'Abies alba');

    INSERT INTO qcs (qcs_id, name_de, account_id) VALUES
      ('${id.installationQc}', 'Installation QC', NULL),
      ('${id.qc}', 'Import QC', '${id.account}');
    INSERT INTO qc_assignments (qc_assignment_id, project_id, subproject_id, qc_id) VALUES
      ('${id.qcAssignment}', '${id.alpha}', '${id.subproject}', '${id.qc}');
    INSERT INTO qc_assignments (qc_assignment_id, qc_id) VALUES
      ('${id.rootActivation}', '${id.installationQc}'),
      ('${id.rootOfOwn}', '${id.qc}');
    INSERT INTO exports (exports_id, name_de, account_id) VALUES
      ('${id.installationExport}', 'Installation export', NULL),
      ('${id.exp}', 'Import export', '${id.account}');
    INSERT INTO project_qcs (project_qc_id, project_id, name_de) VALUES
      ('${id.projectQc}', '${id.alpha}', 'Alpha QC');

    -- as the sync would bring a validated record
    SET electric.syncing TO 'true';
    UPDATE places SET validation_state = 'validated',
      validation_discussion = '[{"text":"looked at"}]'::jsonb
      WHERE place_id = '${id.place}';
    SET electric.syncing TO DEFAULT;
  `)
  const membership = (
    await source.db.query<{ project_user_id: string }>(
      `SELECT project_user_id FROM project_users
       WHERE project_id = $1 AND email = 'writer@example.com'`,
      [id.alpha],
    )
  ).rows[0]!.project_user_id
  const view = {
    layers: [],
    filter: [],
    area: 'all' as const,
    bounds: [45, 5, 48, 9] as [number, number, number, number],
  }
  preferences = [
    { projectId: id.alpha, current: view, initial: view, membership },
  ]
  file = await dumpOwnedDataSql(source.db, id.writer, preferences)

  // the server: the same users and catalogs, an account of the writer's to
  // import into, and none of the data. The permission triggers are loaded:
  // the sync escape hatch stands in for the session while it is set up
  await server.db.exec(`
    ${catalogs}
    SET electric.syncing TO 'true';
    DELETE FROM projects WHERE project_id = '${source.ids.project}';
    INSERT INTO accounts (account_id, user_id, email, type) VALUES
      ('${id.target}', '${id.writer}', 'writer@example.com', 'free');
    SET electric.syncing TO DEFAULT;
    SET request.jwt.claims = '{"role":"app_user","user_id":"${id.writer}"}';
  `)
  // the browser's synced database before any of it arrived
  await local.db.exec(catalogs)
}, 240_000)

afterAll(async () => {
  await source?.db.close()
  await server?.db.close()
  await local?.db.close()
})

/** what the import left on the server, and what a test put there */
const resetServer = async () => {
  h.failOn = null
  storage.clear()
  await server.db.exec(`
    SET electric.syncing TO 'true';
    DELETE FROM projects WHERE project_id IN ('${id.alpha}', '${id.beta}');
    DELETE FROM qcs WHERE qcs_id = '${id.qc}' OR name_de = 'Import QC';
    DELETE FROM exports WHERE exports_id = '${id.exp}' OR name_de = 'Import export';
    DELETE FROM fields WHERE project_id IS NULL AND account_id = '${id.target}';
    SET electric.syncing TO DEFAULT;
  `)
}

describe('the statements an export’s database is brought up to date with', () => {
  // the three the initializer does not load from a file
  const inline: Record<string, string> = {
    dedupLayerPresentationsSql,
    dedupServiceLayersSql,
    healExistingDbSql,
  }

  it('are the initializer’s for a database that exists, statement by statement', () => {
    expect(upgradeSteps.map((step) => step.label)).toEqual(
      existingDatabaseStatements().map(({ label }) => label),
    )
  })

  it('run the text the initializer runs', () => {
    const files = loadedSources()
    const initializer = new Map(
      existingDatabaseStatements().map(({ statement, label }) => [
        label,
        statement,
      ]),
    )
    for (const step of upgradeSteps) {
      const statement = initializer.get(step.label)
      expect(statement, step.label).toBeDefined()
      if (!('sql' in step)) continue
      const file = files[statement!]
      expect(step.sql, step.label).toBe(
        file ?
          readFileSync(new URL(`../src/sql/${file}`, import.meta.url), 'utf8')
        : inline[statement!],
      )
    }
  })

  it('give back to an older database what today’s model has, its rows kept', async () => {
    const db = await scratchOf(file)
    try {
      // a file of before 3 December (label recipes), 8 December (order_by)
      // and 15 December (the account of root definitions)
      await db.exec(`
        ALTER TABLE place_levels DROP COLUMN order_by;
        ALTER TABLE table_views DROP COLUMN label_recipe;
        ALTER TABLE qcs DROP COLUMN account_id;
      `)
      await upgradeExportDatabase(db)
      const names = await column(
        db,
        `SELECT string_agg(table_name || '.' || column_name, ',' ORDER BY table_name, column_name) AS v
         FROM information_schema.columns
         WHERE (table_name, column_name) IN (('place_levels', 'order_by'),
           ('table_views', 'label_recipe'), ('qcs', 'account_id'))`,
      )
      expect(names).toEqual([
        'place_levels.order_by,qcs.account_id,table_views.label_recipe',
      ])
      expect(await column(db, 'SELECT count(*)::int AS v FROM qcs')).toEqual([
        2,
      ])
      expect(
        await column(db, 'SELECT count(*)::int AS v FROM place_levels'),
      ).toEqual([1])
    } finally {
      await db.close()
    }
  }, 180_000)

  it('end the import when one of them fails, before anything is written', async () => {
    const db = await scratchOf(file)
    try {
      // a table a statement names without a guard: the one that gives the
      // root quality controls their account
      await db.exec(`ALTER TABLE qcs RENAME TO qcs_of_the_file`)
      await expect(upgradeExportDatabase(db)).rejects.toMatchObject({
        reason: 'upgrade',
        message: expect.stringContaining('accountOwned.sql'),
      })
    } finally {
      await db.close()
    }
  }, 180_000)
})

describe('reading the file', () => {
  it('splits it into the schema of its day and the rows, with the map preferences', () => {
    const parsed = parseUserDump(file)
    expect(parsed.schemaSql).toContain('CREATE TABLE IF NOT EXISTS places(')
    expect(parsed.schemaSql).toContain(
      'CREATE SCHEMA IF NOT EXISTS map_preferences;',
    )
    expect(parsed.schemaSql).not.toContain('INSERT INTO "projects"')
    // the rows as statements: the import opens their transaction itself
    expect(parsed.rowsSql.startsWith('INSERT INTO ')).toBe(true)
    expect(parsed.rowsSql).not.toContain('BEGIN;')
    expect(parsed.rowsSql).not.toContain('SET LOCAL')
    expect(parsed.exportedAt).toBeInstanceOf(Date)
    expect(parsed.tables).toContain('projects')
    expect(parsed.tables).toContain('table_views')
    expect(parsed.mapPreferences).toEqual(preferences)
  })

  it('is not fooled by another file', async () => {
    const { parts } = await buildProjectDump(source.db, source.ids.project)
    const projectDump = parts.join('')
    // a change among the rows, where the schema may carry the same words
    const at = file.indexOf('-- the data')
    const inRows = (from: string, to: string) =>
      file.slice(0, at) + file.slice(at).replace(from, to)
    for (const [text, detail] of [
      [projectDump, 'the first line'],
      [`${file}\nDELETE FROM projects;\n`, 'after the end of the rows'],
      [
        inRows('BEGIN;\n', 'BEGIN;\nDROP TABLE projects;\n'),
        'a statement among the rows',
      ],
      [
        inRows(
          "SET LOCAL electric.syncing = 'true';",
          "SET LOCAL statement_timeout = '1s';",
        ),
        'a setting in the rows',
      ],
      [
        inRows('ON CONFLICT DO NOTHING;', 'ON CONFLICT DO NOTHING; --x'),
        'something after a row statement',
      ],
    ] as const) {
      expect(() => parseUserDump(text), detail).toThrow(UserDumpError)
    }
  })

  it('loads the rows under the sync flag even where the file does not set it', async () => {
    // without the flag the schema's owner trigger would make a directory row
    // ahead of the dumped one, which is then skipped, and the dumped roles
    // pointing at the dumped row would fail
    const at = file.indexOf('-- the data')
    const unflagged =
      file.slice(0, at) +
      file.slice(at).replace("SET LOCAL electric.syncing = 'true';\n", '')
    const db = await PGlite.create(extensions)
    try {
      await openExportDatabase(db, unflagged)
      expect(
        await column(
          db,
          'SELECT count(*)::int AS v FROM project_users WHERE project_id = ANY($1::uuid[])',
          [[id.alpha, id.beta]],
        ),
      ).toEqual([2])
    } finally {
      await db.close()
    }
  }, 180_000)

  it('tells a file that is not this app’s from one whose rows do not fit its schema', async () => {
    const broken = file.replace(
      'INSERT INTO "places" (',
      'INSERT INTO "places" ("no_such_column",',
    )
    const db = await PGlite.create(extensions)
    try {
      await expect(openExportDatabase(db, broken)).rejects.toMatchObject({
        reason: 'invalid',
        message: expect.stringContaining('do not load'),
      })
    } finally {
      await db.close()
    }
  }, 180_000)
})

describe('the file loaded and brought up to date', () => {
  it('has the model of a first run', async () => {
    const [scratch, firstRun] = await Promise.all([
      scratchOf(file),
      PGlite.create(extensions).then(async (db) => {
        for (const file of firstRunFiles()) {
          await db.exec(
            file === 'postgis extension' ?
              'CREATE EXTENSION IF NOT EXISTS postgis;'
            : readFileSync(
                new URL(`../src/sql/${file}`, import.meta.url),
                'utf8',
              ),
          )
        }
        return db
      }),
    ])
    try {
      expect(await catalogOf(scratch)).toEqual(await catalogOf(firstRun))
    } finally {
      await scratch.close()
      await firstRun.close()
    }
  }, 240_000)

  it('is in the order of its keys, the projects before what refers to them', async () => {
    const { foreignKeys } = await keysOf(local.db)
    const order = orderTables(
      [
        'taxa',
        'places',
        'qc_assignments',
        'lists',
        'units',
        'projects',
        'qcs',
        'subprojects',
      ],
      foreignKeys,
    )
    const at = (table: string) => order.indexOf(table)
    expect(order).toHaveLength(8)
    for (const [child, parent] of [
      ['subprojects', 'projects'],
      ['places', 'subprojects'],
      ['qc_assignments', 'qcs'],
      ['qc_assignments', 'subprojects'],
      ['units', 'lists'],
    ] as const) {
      expect(at(child), `${child} after ${parent}`).toBeGreaterThan(at(parent))
    }
  })
})

describe('what an import will do, found out before anything is written', () => {
  it('is compared by the model: what has no place is reported, what is required blocks', () => {
    const text = {
      type: 'text',
      nullable: true,
      hasDefault: false,
      generated: false,
    }
    const integer = { ...text, type: 'integer' }
    const file: Catalog = {
      places: [
        { name: 'place_id', ...text },
        { name: 'old_thing', ...text },
        { name: 'level', ...text },
        { name: 'geometry', ...text },
      ],
      old_table: [{ name: 'old_id', ...text }],
      qcs: [{ name: 'name_de', ...text }],
    }
    const current: Catalog = {
      places: [
        { name: 'place_id', ...text },
        { name: 'level', ...integer },
        { name: 'geometry', ...text },
        { name: 'new_column', ...integer },
        { name: 'label', ...text, generated: true },
        { name: 'required_since', ...integer, nullable: false },
      ],
      qcs: [{ name: 'name_de', ...text }],
    }
    const changes = compareCatalogs(
      file,
      current,
      ['places', 'old_table', 'qcs'],
      new Map([
        ['places', 10],
        ['old_table', 3],
      ]),
    )
    expect(changes).toEqual({
      removedTables: [{ table: 'old_table', rows: 3 }],
      removedColumns: [{ table: 'places', column: 'old_thing', values: 0 }],
      // both of today's that the file has not, the required one too
      addedColumns: 2,
      blocking: [
        'places.level is text in the file and integer today',
        'places.required_since is required today and the file has no values for it',
      ],
    })
  })

  it('lists the projects, the definitions and what stays out', async () => {
    const scratch = await scratchOf(file)
    try {
      const report = await reportImport(scratch, local.db)
      expect(report.projects).toEqual([
        { id: id.alpha, name: 'Alpha' },
        { id: id.beta, name: 'Beta' },
      ])
      expect(report.accountsInFile).toBe(1)
      expect(report.skipped).toEqual({
        existingProjects: [],
        existingDefinitions: [],
        installationDefinitions: 2,
        // the other root activation went with the installation's quality control
        rootActivations: 1,
        references: [],
      })
      // the validated record will be one to validate again
      expect(report.validatedRows).toBe(1)
      expect(report.model).toEqual({
        removedTables: [],
        removedColumns: [],
        addedColumns: 0,
        blocking: [],
      })
      const tables = new Map(
        report.tables.map(({ table, rows }) => [table, rows]),
      )
      // what the fixed list of the project dump leaves out is imported
      for (const table of [
        'table_views',
        'field_groups',
        'form_designs',
        'tile_layers',
        'qcs',
        'exports',
        // the project's own; the account's makes the second
        'taxonomies',
      ]) {
        expect(tables.get(table), table).toBe(1)
      }
      expect(tables.get('fields')).toBe(2)
      // access rows and the installation's are not anybody's to move, and
      // what the file's extension made is not data
      for (const table of [
        'project_users',
        'project_roles',
        'users',
        'accounts',
        'field_types',
        'spatial_ref_sys',
      ]) {
        expect(tables.has(table), table).toBe(false)
      }
      expect(report.rowCount).toBe(
        [...tables.values()].reduce((sum, rows) => sum + rows, 0),
      )
    } finally {
      await scratch.close()
    }
  }, 240_000)

  it('leaves out what the browser has already, with the rows that belong to it', async () => {
    const scratch = await scratchOf(file)
    try {
      await local.db.query(
        `INSERT INTO projects (project_id, name) VALUES ($1, 'Alpha')`,
        [id.alpha],
      )
      try {
        const report = await reportImport(scratch, local.db)
        expect(report.projects).toEqual([{ id: id.beta, name: 'Beta' }])
        expect(report.skipped.existingProjects).toEqual([
          { id: id.alpha, name: 'Alpha' },
        ])
        // the validated record belongs to the project that stays out
        expect(report.validatedRows).toBe(0)
      } finally {
        await local.db.query(`DELETE FROM projects WHERE project_id = $1`, [
          id.alpha,
        ])
      }
      // its rows are gone from the database of the import, by the keys
      for (const table of [
        'subprojects',
        'places',
        'table_views',
        'tile_layers',
      ]) {
        expect(
          await column(scratch, `SELECT count(*)::int AS v FROM ${table}`),
          table,
        ).toEqual([0])
      }
      expect(
        await column(scratch, 'SELECT count(*)::int AS v FROM qc_assignments'),
      ).toEqual([0])
      expect(
        await column(scratch, `SELECT name_de AS v FROM qcs ORDER BY 1`),
      ).toEqual(['Import QC'])
    } finally {
      await scratch.close()
    }
  }, 240_000)

  it('reports a table and a column today’s model has not, with how much is in them', async () => {
    const scratch = await scratchOf(file)
    try {
      await scratch.exec(`
        ALTER TABLE places ADD COLUMN old_thing text;
        UPDATE places SET old_thing = 'kept then' WHERE place_id = '${id.place}';
        CREATE TABLE old_table (project_id uuid, note text);
        INSERT INTO old_table VALUES ('${id.alpha}', 'gone today');
      `)
      const report = await reportImport(scratch, local.db)
      expect(report.model).toEqual({
        removedTables: [{ table: 'old_table', rows: 1 }],
        removedColumns: [{ table: 'places', column: 'old_thing', values: 1 }],
        addedColumns: 0,
        blocking: [],
      })
    } finally {
      await scratch.close()
    }
  }, 240_000)
})

describe('the upload, through apply_operations', () => {
  const load = async () => {
    const scratch = await scratchOf(file)
    const parsed = parseUserDump(file)
    return { scratch, parsed }
  }
  const layersOf = (db: PGlite) =>
    db
      .query(
        `SELECT vector_layer_id, name, label_de FROM vector_layers
         WHERE project_id = $1 ORDER BY name, vector_layer_id`,
        [id.alpha],
      )
      .then(({ rows }) => rows)

  it('brings the projects with everything of them into the chosen account, and the account’s definitions', async () => {
    const { scratch, parsed } = await load()
    await resetServer()
    const startedAt = new Date()
    const restore = vi.fn(async () => undefined)
    const progress: number[] = []
    try {
      const pruned = await reportImport(scratch, local.db)
      const toArrive = await countProjectRowsOf(scratch, pruned)
      const result = await importUserDumpOf({
        scratch,
        local: local.db,
        pruned,
        accountId: id.target,
        mapPreferences: parsed.mapPreferences,
        onProgress: ({ rows }) => progress.push(rows),
        restoreMapPreferences: restore,
      })

      expect(result.projects).toEqual([
        { id: id.alpha, name: 'Alpha' },
        { id: id.beta, name: 'Beta' },
      ])
      expect(result.skippedDefinitions).toEqual([])
      expect(result.rowCount).toBe(pruned.rowCount)
      expect(progress.at(-1)).toBe(pruned.rowCount)
      expect(toArrive).toBeGreaterThan(0)
      expect(toArrive).toBe(await countProjectRowsOf(source.db, pruned))

      // the projects are the target account's, and were made now
      expect(
        (
          await server.db.query(
            `SELECT project_id, account_id, created_at >= $2 AS now,
               actions_default_unit_id
             FROM projects WHERE project_id = ANY($1::uuid[]) ORDER BY name`,
            [[id.alpha, id.beta], startedAt],
          )
        ).rows,
      ).toEqual([
        {
          project_id: id.alpha,
          account_id: id.target,
          now: true,
          actions_default_unit_id: id.unit,
        },
        {
          project_id: id.beta,
          account_id: id.target,
          now: true,
          actions_default_unit_id: null,
        },
      ])
      // what the fixed list of the project dump leaves out
      for (const table of [
        'table_views',
        'field_groups',
        'form_designs',
        'tile_layers',
      ]) {
        expect(
          await column(
            server.db,
            `SELECT count(*)::int AS v FROM ${table} WHERE project_id = $1`,
            [id.alpha],
          ),
          table,
        ).toEqual([1])
      }
      // the layers are the file's, not the server's own made ones
      const layers = await layersOf(source.db)
      expect(layers.length).toBeGreaterThan(1)
      expect(await layersOf(server.db)).toEqual(layers)
      // the validated record arrives as one to validate again
      expect(
        (
          await server.db.query(
            `SELECT validation_state, validation_discussion, validation_comment,
               ST_X(ST_GeometryN(geometry, 1)) = 8.5 AS placed
             FROM places WHERE place_id = $1`,
            [id.place],
          )
        ).rows[0],
      ).toEqual({
        validation_state: null,
        validation_discussion: [],
        validation_comment: null,
        placed: true,
      })
      // access rows are not imported: only the owner trigger's role exists
      expect(
        (
          await server.db.query(
            `SELECT pu.email, pr.role FROM project_roles pr
             JOIN project_users pu USING (project_user_id)
             WHERE pr.project_id = $1`,
            [id.alpha],
          )
        ).rows,
      ).toEqual([{ email: 'writer@example.com', role: 'own' }])
      // the account's definitions went to the chosen account; the
      // installation's and the root activations are nobody's to move
      expect(
        (
          await server.db.query(
            `SELECT 'qcs' AS t, name_de, account_id FROM qcs
             UNION ALL SELECT 'exports', name_de, account_id FROM exports
             ORDER BY 1`,
          )
        ).rows,
      ).toEqual([
        { t: 'exports', name_de: 'Import export', account_id: id.target },
        { t: 'qcs', name_de: 'Import QC', account_id: id.target },
      ])
      expect(
        await column(
          server.db,
          `SELECT qc_id AS v FROM qc_assignments WHERE project_id = $1`,
          [id.alpha],
        ),
      ).toEqual([id.qc])
      expect(
        (
          await server.db.query(
            `SELECT project_id, account_id, name FROM fields
             WHERE field_id = ANY($1::uuid[]) ORDER BY name`,
            [[id.field, id.accountField]],
          )
        ).rows,
      ).toEqual([
        // a project's own field carries no account
        { project_id: id.alpha, account_id: null, name: 'kategorie' },
        // the account's went to the chosen account
        { project_id: null, account_id: id.target, name: 'projektnummer' },
      ])
      // the map preferences, per project that has them
      expect(restore).toHaveBeenCalledTimes(1)
      expect(restore).toHaveBeenCalledWith(id.alpha, {
        current: preferences[0]!.current,
        initial: preferences[0]!.initial,
      })
      // nothing is left to clean up
      expect(storage.has(PENDING_KEY)).toBe(false)
    } finally {
      await scratch.close()
      await resetServer()
    }
  }, 240_000)

  it('leaves out what the server has already: a definition by its name, its assignments with it', async () => {
    const { scratch, parsed } = await load()
    await resetServer()
    try {
      // a quality control of that name exists, under another id
      await server.db.exec(`
        SET electric.syncing TO 'true';
        INSERT INTO qcs (qcs_id, name_de, account_id) VALUES
          ('71000000-0000-7000-8000-000000000009', 'Import QC', '${id.target}');
        SET electric.syncing TO DEFAULT;
      `)
      const pruned = await reportImport(scratch, local.db)
      const result = await importUserDumpOf({
        scratch,
        local: local.db,
        pruned,
        accountId: id.target,
        mapPreferences: parsed.mapPreferences,
        restoreMapPreferences: async () => undefined,
      })
      expect(result.skippedDefinitions).toEqual([
        { table: 'qcs', name: 'Import QC' },
      ])
      expect(result.projects).toHaveLength(2)
      expect(
        await column(
          server.db,
          'SELECT count(*)::int AS v FROM qc_assignments',
        ),
      ).toEqual([0])
      expect(
        await column(
          server.db,
          `SELECT account_id AS v FROM exports WHERE name_de = 'Import export'`,
        ),
      ).toEqual([id.target])
    } finally {
      await scratch.close()
      await resetServer()
    }
  }, 240_000)

  it('removes everything it had made when the server refuses a table', async () => {
    const { scratch, parsed } = await load()
    await resetServer()
    h.failOn = 'taxa'
    try {
      const pruned = await reportImport(scratch, local.db)
      await expect(
        importUserDumpOf({
          scratch,
          local: local.db,
          pruned,
          accountId: id.target,
          mapPreferences: parsed.mapPreferences,
          restoreMapPreferences: async () => undefined,
        }),
      ).rejects.toMatchObject({
        reason: 'server',
        message: expect.stringContaining('taxa: error'),
      })
      expect(
        await column(server.db, 'SELECT count(*)::int AS v FROM projects'),
      ).toEqual([0])
      expect(
        await column(server.db, 'SELECT count(*)::int AS v FROM qcs'),
      ).toEqual([0])
      expect(
        await column(server.db, 'SELECT count(*)::int AS v FROM exports'),
      ).toEqual([0])
      expect(
        await column(server.db, 'SELECT count(*)::int AS v FROM fields'),
      ).toEqual([0])
      expect(
        await column(server.db, 'SELECT count(*)::int AS v FROM place_levels'),
      ).toEqual([0])
      expect(storage.has(PENDING_KEY)).toBe(false)
    } finally {
      await scratch.close()
      await resetServer()
    }
  }, 240_000)

  it('leaves out a project the server has and the browser has not, and imports the rest', async () => {
    const { scratch, parsed } = await load()
    await resetServer()
    try {
      // another user's on this installation, or one deleted locally only
      await server.db.exec(`
        SET electric.syncing TO 'true';
        INSERT INTO projects (project_id, name, account_id) VALUES
          ('${id.alpha}', 'Kept on the server', '${id.target}');
        SET electric.syncing TO DEFAULT;
      `)
      const pruned = await reportImport(scratch, local.db)
      const restored: string[] = []
      let progress: { rows: number; total: number } | undefined
      const result = await importUserDumpOf({
        scratch,
        local: local.db,
        pruned,
        accountId: id.target,
        mapPreferences: parsed.mapPreferences,
        restoreMapPreferences: async (projectId) => {
          restored.push(projectId)
        },
        onProgress: (state) => {
          progress = state
        },
      })
      expect(result.skippedProjects).toEqual([{ id: id.alpha, name: 'Alpha' }])
      expect(result.projects).toEqual([{ id: id.beta, name: 'Beta' }])
      // what was left out is not waited for: the progress ends full
      expect(progress?.rows).toBe(progress?.total)
      // the server's row stayed as it was, with nothing of the file's in it
      expect(
        await column(
          server.db,
          'SELECT name AS v FROM projects WHERE project_id = $1',
          [id.alpha],
        ),
      ).toEqual(['Kept on the server'])
      expect(
        await column(
          server.db,
          'SELECT count(*)::int AS v FROM subprojects WHERE project_id = $1',
          [id.alpha],
        ),
      ).toEqual([0])
      expect(
        await column(
          server.db,
          'SELECT count(*)::int AS v FROM places WHERE subproject_id = $1',
          [id.subproject],
        ),
      ).toEqual([0])
      // the file's view belongs to that project: not restored anywhere
      expect(restored).toEqual([])
      // the other project, made in the same request, and the definitions
      expect(
        await column(
          server.db,
          'SELECT name AS v FROM projects WHERE project_id = $1',
          [id.beta],
        ),
      ).toEqual(['Beta'])
      expect(
        await column(
          server.db,
          'SELECT account_id::text AS v FROM projects WHERE project_id = $1',
          [id.beta],
        ),
      ).toEqual([id.target])
      expect(
        await column(server.db, 'SELECT count(*)::int AS v FROM exports'),
      ).toEqual([1])
      expect(storage.has(PENDING_KEY)).toBe(false)
    } finally {
      await scratch.close()
      await resetServer()
    }
  }, 240_000)

  it('keeps what it made while it runs, for the next start to remove', async () => {
    const { scratch, parsed } = await load()
    await resetServer()
    let seen: string | null = null
    const pruned = await reportImport(scratch, local.db)
    await importUserDumpOf({
      scratch,
      local: local.db,
      pruned,
      accountId: id.target,
      mapPreferences: parsed.mapPreferences,
      restoreMapPreferences: async () => undefined,
      onProgress: () => {
        seen = storage.get(PENDING_KEY) ?? seen
      },
    })
    // while the later tables upload, the projects and the definitions are on record
    expect(seen).not.toBe(null)
    const pending = JSON.parse(seen!) as {
      projects: { id: string }[]
      definitions: { table: string; id: string }[]
      fields: string[]
    }
    expect(pending.projects.map(({ id }) => id).sort()).toEqual(
      [id.alpha, id.beta].sort(),
    )
    expect(pending.definitions.map(({ table }) => table).sort()).toEqual([
      'exports',
      'qcs',
    ])
    expect(pending.fields).toEqual([id.accountField])
    try {
      // what the next start does with it
      const results = await removeUserDumpImportOf(pending)
      expect(results.map(({ status }) => status)).toEqual(
        results.map(() => 'applied'),
      )
      expect(
        await column(server.db, 'SELECT count(*)::int AS v FROM projects'),
      ).toEqual([0])
      expect(
        await column(server.db, 'SELECT count(*)::int AS v FROM qcs'),
      ).toEqual([0])
      expect(
        await column(server.db, 'SELECT count(*)::int AS v FROM fields'),
      ).toEqual([0])
    } finally {
      await scratch.close()
      await resetServer()
    }
  }, 240_000)
})

// the module under test is imported after the mock of the upload is in place
const {
  countProjectRows: countProjectRowsOf,
  importUserDump: importUserDumpOf,
  removeUserDumpImport: removeUserDumpImportOf,
} = await import('../src/modules/userDump/importUserDump.ts')
