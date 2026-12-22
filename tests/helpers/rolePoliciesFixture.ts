import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { shapeDefinitions } from '../../backend/auth/shapeDefinitions.mjs'
import { createTestDb, type TestFixture } from './createTestDb.ts'

/**
 * A database with the role policies of backend/db/init/31_rolePolicies.sql:
 * every protected table holds one row per level in the fixture's project and
 * in a second project, live and in a history table. It ends with every
 * function closed to the anonymous role, as 99_closePublicFunctions.sql
 * closes them last on a real backend — so a write of the API role that
 * needs a function shows it here.
 */

export const POLICY_FILE = '31_rolePolicies.sql'
export const CLOSURE_FILE = '99_closePublicFunctions.sql'

type Db = TestFixture['db']
type Level = 'project' | 'subproject' | 'place'
type ScopeName = 'own' | 'other'
type Scope = {
  name: ScopeName
  project: string
  subproject: string
  place: string
}

export type PolicyFixture = {
  db: Db
  ids: TestFixture['ids']
  /** the fixture's project, subproject and place */
  own: Scope
  /** a second project nobody of the base fixture has a role on */
  other: Scope
  /** a level 2 place under ids.place */
  childPlace: string
  /** users beyond the base fixture: an app admin (by claim only), and a writer of one subproject */
  extra: { admin: string; pinned: string }
  /**
   * a second subproject of the fixture project, which extra.pinned is not
   * in, and the key of its row in each qc and export assignment table
   */
  sibling: { subproject: string; assignments: Record<string, string> }
  /** the key of the row seeded for a table, scope and level */
  rowId: (table: string, scope: ScopeName, level: Level) => string
  /** every row the fixture seeded */
  rows: { table: string; scope: ScopeName; level: Level; id: string }[]
  /** the tables that hold a row per scope and level */
  tables: string[]
}

// the base fixture already provides these, with their lower-level rows
const alreadySeeded = new Set(['projects', 'subprojects', 'places', 'users'])
// tables whose live policy another file owns
const notSeeded = new Set([
  'auth_sessions',
  'auth_accounts',
  'vector_layer_geoms',
  'vector_layer_displays',
  'vector_layer_publications',
])
// like the real database: these have no history table
const noHistory = new Set([
  'layer_presentations',
  'project_qc_assignments',
  'user_messages',
])
// a row that hangs off one parent row: [parent, column naming it]
const parentOf: Record<string, [string, string]> = {
  list_values: ['lists', 'list_id'],
  wms_service_layers: ['wms_services', 'wms_service_id'],
  wfs_service_layers: ['wfs_services', 'wfs_service_id'],
  goal_reports: ['goals', 'goal_id'],
  action_quantities: ['actions', 'action_id'],
  action_taxa: ['actions', 'action_id'],
  check_quantities: ['checks', 'check_id'],
  check_taxa: ['checks', 'check_id'],
  check_report_quantities: ['check_reports', 'place_check_report_id'],
  action_report_quantities: ['action_reports', 'place_action_report_id'],
  chart_subjects: ['charts', 'chart_id'],
}
// reference rows for the tables that must name one
const reference = {
  exports_id: '73000000-0000-7000-8000-000000000001',
  qc_id: '73000000-0000-7000-8000-000000000002',
}
// a column that names a row of another protected table: [table, level of its row]
const parentColumn: Record<string, [string, Level]> = {
  project_qc_id: ['project_qcs', 'project'],
  project_exports_id: ['project_exports', 'project'],
  // a taxon is reached through the taxonomy of its project, an observation
  // through its import
  taxonomy_id: ['taxonomies', 'project'],
  taxon_id: ['taxa', 'project'],
  observation_import_id: ['observation_imports', 'subproject'],
}

export const claimsOf = (userId: string, admin = false) =>
  JSON.stringify({
    role: 'app_user',
    user_id: userId,
    ...(admin ? { admin: true } : {}),
  })

/** the API role, with the given user in the token (none: no token) */
export const asAppUser = async (
  db: Db,
  userId: string | null,
  admin = false,
) => {
  await db.exec('RESET ROLE')
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
    userId ? claimsOf(userId, admin) : '',
  ])
  await db.exec('SET ROLE app_user')
}

export const asSuperuser = async (db: Db) => {
  await db.exec('RESET ROLE')
  await db.query(`SELECT set_config('request.jwt.claims', '', false)`)
}

/**
 * Closes every function to the anonymous role and hands the API role what
 * its writes evaluate, as the last of the init files does. Run it again
 * after loading an init file into a database that already had it: a
 * function made later starts open, on a real backend as here.
 */
export const applyFunctionClosure = async (db: Db) =>
  db.exec(
    readFileSync(
      new URL(`../../backend/db/init/${CLOSURE_FILE}`, import.meta.url),
      'utf8',
    ),
  )

const primaryKeyOf = (table: string) =>
  shapeDefinitions[table as keyof typeof shapeDefinitions]?.primaryKey[0] ??
  `${table.replace(/s$/, '')}_id`

type Column = { column_name: string; data_type: string }

export const createRolePoliciesDb = async (): Promise<PolicyFixture> => {
  // the init files in their order: 18 grants the API role get_jwt_user_id(),
  // which every policy calls, and closes the directory helper to it
  const { db, ids } = await createTestDb([
    '12_writePermissionTriggers.sql',
    '17_syncScope.sql',
    '18_hardenFunctionPrivileges.sql',
    '20_importVectorFeatures.sql',
    '26_vectorLayerPublications.sql',
    '27_oapif.sql',
  ])

  const own: Scope = {
    name: 'own',
    project: ids.project,
    subproject: ids.subproject,
    place: ids.place,
  }
  const other: Scope = {
    name: 'other',
    project: '70000000-0000-7000-8000-000000000001',
    subproject: '71000000-0000-7000-8000-000000000001',
    place: '72000000-0000-7000-8000-000000000001',
  }
  const childPlace = '72000000-0000-7000-8000-000000000002'
  const extra = {
    admin: '00000000-0000-7000-8000-0000000000a1',
    pinned: '00000000-0000-7000-8000-0000000000a2',
  }

  // seeds bypass the write-permission triggers, like the backend seeds do
  await db.exec(`SET electric.syncing TO 'true';`)
  // The base fixture seeds under electric.syncing, where the role triggers
  // stand back. So that its members see what they would on a real backend,
  // this repeats what those triggers write, in their order: a subproject
  // inherits the general project roles, a place the general subproject roles.
  await db.exec(`
    INSERT INTO users (user_id, email) VALUES
      ('${extra.admin}', 'admin@example.com'),
      ('${extra.pinned}', 'pinned@example.com');
    INSERT INTO projects (project_id, name) VALUES ('${other.project}', 'Other Project');
    INSERT INTO subprojects (subproject_id, project_id, name) VALUES
      ('${other.subproject}', '${other.project}', 'Other Subproject');
    INSERT INTO subproject_roles (subproject_id, project_user_id, role)
      SELECT '${ids.subproject}', pu.project_user_id, pr.role
      FROM project_roles pr
      JOIN project_users pu USING (project_user_id)
      WHERE pr.project_id = '${ids.project}' AND pr.role NOT IN ('read-specific', 'write-specific');
    INSERT INTO places (place_id, parent_id, subproject_id, level) VALUES
      ('${other.place}', NULL, '${other.subproject}', 1),
      ('${childPlace}', '${ids.place}', '${ids.subproject}', 2);
    INSERT INTO place_roles (place_id, project_user_id, role)
      SELECT p.place_id, sr.project_user_id, sr.role
      FROM places p
      JOIN subproject_roles sr ON sr.subproject_id = p.subproject_id
      WHERE p.subproject_id = '${ids.subproject}'
        AND sr.role NOT IN ('read-specific', 'write-specific');
    -- a member of one subproject of the fixture project only: specific on
    -- the project, writer of that subproject. A general role on a subproject
    -- reaches every place of it: the cascade, repeated here
    INSERT INTO project_users (project_id, email) VALUES ('${ids.project}', 'pinned@example.com');
    INSERT INTO project_roles (project_id, project_user_id, role)
      SELECT '${ids.project}', project_user_id, 'write-specific' FROM project_users
      WHERE project_id = '${ids.project}' AND email = 'pinned@example.com';
    INSERT INTO subproject_roles (subproject_id, project_user_id, role)
      SELECT '${ids.subproject}', project_user_id, 'write-all' FROM project_users
      WHERE project_id = '${ids.project}' AND email = 'pinned@example.com';
    INSERT INTO place_roles (place_id, project_user_id, role)
      SELECT p.place_id, pu.project_user_id, 'write-all'
      FROM places p
      JOIN project_users pu ON pu.project_id = '${ids.project}' AND pu.email = 'pinned@example.com'
      WHERE p.subproject_id = '${ids.subproject}';
    -- a directory row per project for the seeded rows that name a member:
    -- one who holds no role, so the role tables can take a row
    INSERT INTO project_users (project_id, email) VALUES
      ('${other.project}', 'reader@example.com'),
      ('${ids.project}', 'member@example.com'),
      ('${other.project}', 'member@example.com');
    INSERT INTO exports (exports_id) VALUES ('${reference.exports_id}');
    INSERT INTO qcs (qcs_id) VALUES ('${reference.qc_id}');
  `)

  const tables = Object.keys(shapeDefinitions).filter((table) => {
    const definition = shapeDefinitions[table as keyof typeof shapeDefinitions]
    return definition.where
  })

  const rowIds = new Map<string, string>()
  const rows: PolicyFixture['rows'] = []
  const rowId = (table: string, scope: Scope, level: Level) =>
    rowIds.get([table, scope.name, level].join('/'))

  const columnsOf = async (table: string): Promise<Column[]> =>
    (
      await db.query<Column>(
        `SELECT column_name, data_type FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1 AND is_nullable = 'NO'
           AND column_default IS NULL AND is_generated = 'NEVER'
         ORDER BY ordinal_position`,
        [table],
      )
    ).rows
  const scopeColumnsOf = async (table: string) =>
    new Set(
      (
        await db.query<{ column_name: string }>(
          `SELECT column_name FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = $1
             AND column_name IN ('project_id', 'subproject_id', 'place_id')`,
          [table],
        )
      ).rows.map((column) => column.column_name),
    )
  const columnNamesOf = async (table: string) =>
    new Set(
      (
        await db.query<{ column_name: string }>(
          `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1`,
          [table],
        )
      ).rows.map((column) => column.column_name),
    )
  const memberIn = async (project: string) =>
    (
      await db.query<{ project_user_id: string }>(
        `SELECT project_user_id FROM project_users
         WHERE project_id = $1 AND email = 'member@example.com'`,
        [project],
      )
    ).rows[0].project_user_id

  const levelsOf = async (table: string): Promise<Level[]> => {
    // a child row exists where its parent's does
    if (parentOf[table]) return levelsOf(parentOf[table][0])
    const scopeColumns = await scopeColumnsOf(table)
    if (scopeColumns.has('project_id') && scopeColumns.has('place_id'))
      return ['project', 'subproject', 'place']
    if (scopeColumns.has('place_id')) return ['place']
    if (scopeColumns.has('subproject_id')) return ['subproject']
    return ['project']
  }

  const levelRank: Record<Level, number> = {
    project: 1,
    subproject: 2,
    place: 3,
  }

  /** one row of a table for a scope and level, its key columns filled by meaning */
  const seed = async (table: string, scope: Scope, level: Level) => {
    const pk = primaryKeyOf(table)
    const parent = parentOf[table]
    const scopeColumns = await scopeColumnsOf(table)
    // the mandatory columns by type, for the ones no rule below names
    const types = new Map(
      (await columnsOf(table)).map((column) => [
        column.column_name,
        column.data_type,
      ]),
    )
    // the key, the scope columns up to the level, the parent, and what is mandatory
    const columnNames = new Set(await columnNamesOf(table))
    const names = new Set<string>([pk, ...types.keys()])
    if (parent) names.add(parent[1])
    for (const name of [
      ...Object.keys(reference),
      ...Object.keys(parentColumn),
    ]) {
      if (columnNames.has(name)) names.add(name)
    }
    if (scopeColumns.has('project_id')) names.add('project_id')
    if (scopeColumns.has('subproject_id') && levelRank[level] >= 2)
      names.add('subproject_id')
    if (scopeColumns.has('place_id') && levelRank[level] >= 3)
      names.add('place_id')
    // rows that belong to a person: the reader's
    if (['accounts', 'user_messages'].includes(table)) names.add('user_id')

    const values: Record<string, unknown> = {}
    for (const name of names) {
      if (name === pk) values[name] = randomUUID()
      else if (name === 'project_id') values[name] = scope.project
      else if (name === 'subproject_id') values[name] = scope.subproject
      else if (name === 'place_id') values[name] = scope.place
      else if (name === 'role') values[name] = 'read-all'
      else if (name === 'project_user_id')
        values[name] = await memberIn(scope.project)
      else if (name === 'user_id') values[name] = ids.reader
      else if (name === 'email')
        values[name] = `${scope.name}-${table}-${level}@example.com`
      else if (name === 'table_name') values[name] = 'checks'
      else if (name in reference)
        values[name] = reference[name as keyof typeof reference]
      else if (parent && name === parent[1])
        values[name] = rowId(parent[0], scope, level)
      // the row of the table the column names (project_qc_id → project_qcs)
      else if (name in parentColumn)
        values[name] = rowId(
          parentColumn[name][0],
          scope,
          parentColumn[name][1],
        )
      else
        values[name] = {
          'USER-DEFINED': 'read-all',
          'character varying': 'x',
          text: 'x',
          integer: 1,
          boolean: false,
          jsonb: '{}',
          'double precision': 1,
          numeric: 1,
        }[types.get(name) ?? '']
    }
    const columns = Object.keys(values)
    const inserted = await db.query(
      `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(', ')})
       VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')})
       RETURNING "${pk}"`,
      columns.map((column) => values[column]),
    )
    const id = inserted.rows[0][pk]
    rowIds.set([table, scope.name, level].join('/'), id)
    rows.push({ table, scope: scope.name, level, id })
  }

  // a row can need a row of a table that comes later: pass over the tables until none is left
  let pending = tables.filter(
    (table) => !alreadySeeded.has(table) && !notSeeded.has(table),
  )
  const lastError = new Map<string, string>()
  for (let pass = 0; pending.length > 0 && pass < 8; pass++) {
    const open: string[] = []
    for (const table of pending) {
      try {
        for (const scope of [own, other]) {
          for (const level of await levelsOf(table))
            await seed(table, scope, level)
        }
      } catch (error) {
        open.push(table)
        lastError.set(
          table,
          error instanceof Error ? error.message : String(error),
        )
      }
    }
    pending = open
  }
  if (pending.length > 0) {
    throw new Error(
      `could not seed: ${pending.map((table) => `${table} (${lastError.get(table)})`).join('; ')}`,
    )
  }

  // A second subproject of the fixture project, with the general project
  // roles cascaded into it as the triggers would, and an assignment of each
  // kind. The member of one subproject (extra.pinned) is not in it: a
  // subproject's assignment goes with its subproject, not its project.
  const sibling = {
    subproject: '71000000-0000-7000-8000-000000000002',
    assignments: {
      qc_assignments: '74000000-0000-7000-8000-000000000001',
      project_qc_assignments: '74000000-0000-7000-8000-000000000002',
      export_assignments: '74000000-0000-7000-8000-000000000003',
      project_export_assignments: '74000000-0000-7000-8000-000000000004',
    },
  }
  const ownProjectRow = (table: string) =>
    rowIds.get([table, own.name, 'project'].join('/'))
  await db.exec(`
    INSERT INTO subprojects (subproject_id, project_id, name) VALUES
      ('${sibling.subproject}', '${ids.project}', 'Sibling Subproject');
    INSERT INTO subproject_roles (subproject_id, project_user_id, role)
      SELECT '${sibling.subproject}', pu.project_user_id, pr.role
      FROM project_roles pr
      JOIN project_users pu USING (project_user_id)
      WHERE pr.project_id = '${ids.project}' AND pr.role NOT IN ('read-specific', 'write-specific');
    INSERT INTO qc_assignments (qc_assignment_id, project_id, subproject_id, qc_id) VALUES
      ('${sibling.assignments.qc_assignments}', '${ids.project}', '${sibling.subproject}', '${reference.qc_id}');
    INSERT INTO project_qc_assignments (project_qc_assignment_id, project_id, subproject_id, project_qc_id) VALUES
      ('${sibling.assignments.project_qc_assignments}', '${ids.project}', '${sibling.subproject}', '${ownProjectRow('project_qcs')}');
    INSERT INTO export_assignments (export_assignment_id, project_id, subproject_id, exports_id) VALUES
      ('${sibling.assignments.export_assignments}', '${ids.project}', '${sibling.subproject}', '${reference.exports_id}');
    INSERT INTO project_export_assignments (project_export_assignment_id, project_id, subproject_id, project_exports_id) VALUES
      ('${sibling.assignments.project_export_assignments}', '${ids.project}', '${sibling.subproject}', '${ownProjectRow('project_exports')}');
  `)

  // history tables like 05_createHistoryTables.sql makes them, holding a row per live row
  for (const table of tables) {
    if (notSeeded.has(table) || noHistory.has(table)) continue
    await db.exec(`
      CREATE TABLE "${table}_history" (LIKE "${table}" INCLUDING DEFAULTS)
        PARTITION BY RANGE (updated_at);
      CREATE TABLE "${table}_history_default" PARTITION OF "${table}_history" DEFAULT;
      INSERT INTO "${table}_history" SELECT * FROM "${table}";
    `)
  }
  await db.exec(`SET electric.syncing TO DEFAULT;`)

  // what 00_roles.sql grants on a real backend: on every table and partition,
  // better-auth's included (04_createTables.sql makes them)
  await db.exec(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;`,
  )
  await db.exec(
    readFileSync(
      new URL(`../../backend/db/init/${POLICY_FILE}`, import.meta.url),
      'utf8',
    ),
  )
  await applyFunctionClosure(db)
  await asSuperuser(db)

  return {
    db,
    ids,
    own,
    other,
    childPlace,
    extra,
    sibling,
    rowId: (table, scope, level) => {
      const id = rowId(table, scope === 'own' ? own : other, level)
      if (!id) throw new Error(`no row seeded: ${table} ${scope} ${level}`)
      return id
    },
    rows,
    tables,
  }
}

let cached: Promise<PolicyFixture> | undefined
/** one database per test file: seeding every table takes a while */
export const getPolicyFixture = () => (cached ??= createRolePoliciesDb())
