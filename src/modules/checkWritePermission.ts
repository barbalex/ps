import type { QueryableDb } from './geoQueries.ts'
import {
  configureValidationSql,
  validatePlaceSql,
  validateObservationSql,
  validationKeys,
  validationSettings,
  projectValidationSettings,
  validateSubprojectSql,
  validateGoalSql,
} from './validationAccess.ts'

type RowData = Record<string, unknown>
type Permission = 'write-specific' | 'write-all' | 'design'

type CheckConfig = {
  /** SQL returning a single `role` column. $1 = projectUserIds (uuid[]), $2 = parentId */
  sql: string
  getParentId: (row: RowData) => string | null | undefined
  minPermission?: Permission
}

const ROLE_ORDER = [
  'read-specific',
  'read-all',
  'write-specific',
  'write-all',
  'design',
  'own',
]

function hasPermission(
  role: string | undefined,
  min: Permission = 'write-specific',
): boolean {
  if (!role) return false
  return ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(min)
}

// Tables where no role check is needed: user-owned data, global reference data.
// qcs and exports have an owner since 2026-12: see checkAccountOwnedDefinition
const SKIP_TABLES = new Set([
  'users',
  'accounts',
  'auth_sessions',
  'auth_accounts',
  'auth_verifications',
  'auth_two_factors',
  'auth_passkeys',
  'field_types',
  'widget_types',
  'widgets_for_fields',
  'crs',
  'qcs',
  'exports',
  'messages',
  'user_messages',
])

// Resolves an auth user to their project directory rows: the rows they
// claimed (auth_user_id), plus the invites nobody has claimed that carry
// their e-mail. An entry somebody else claimed is that user's alone, whatever
// address it carries (the same rule as user_project_user_ids on the server)
async function projectUserIds(
  db: QueryableDb,
  userId: string,
): Promise<string[] | null> {
  const res = await db.query<{ project_user_id: string }>(
    `SELECT pu.project_user_id
     FROM project_users pu
     WHERE pu.auth_user_id = $1
        OR (pu.auth_user_id IS NULL
            AND pu.email = (SELECT email FROM users WHERE user_id = $1))`,
    [userId],
  )
  const ids = res.rows.map((r) => r.project_user_id)
  return ids.length > 0 ? ids : null
}

const projectDirect = (col = 'project_id'): CheckConfig => ({
  sql: `SELECT role FROM project_roles WHERE project_id = $2 AND project_user_id = ANY($1) LIMIT 1`,
  getParentId: (row) => row[col] as string,
})
const projectDesign = (col = 'project_id'): CheckConfig => ({
  ...projectDirect(col),
  minPermission: 'design',
})

const subprojectDirect = (col = 'subproject_id'): CheckConfig => ({
  sql: `SELECT role FROM subproject_roles WHERE subproject_id = $2 AND project_user_id = ANY($1) LIMIT 1`,
  getParentId: (row) => row[col] as string,
})

const placeDirect = (col = 'place_id'): CheckConfig => ({
  sql: `SELECT role FROM place_roles WHERE place_id = $2 AND project_user_id = ANY($1) LIMIT 1`,
  getParentId: (row) => row[col] as string,
})

const TABLE_CONFIG: Record<string, CheckConfig> = {
  // Directory and role management — require designer
  project_users: projectDesign(),
  project_roles: projectDesign(),
  subproject_roles: {
    sql: `SELECT max(role) AS role FROM (
      SELECT role FROM subproject_roles WHERE subproject_id = $2 AND project_user_id = ANY($1)
      UNION ALL SELECT role FROM project_roles JOIN subprojects USING (project_id)
        WHERE subproject_id = $2 AND project_user_id = ANY($1)
    ) roles`,
    getParentId: (row) => row.subproject_id as string,
    minPermission: 'design',
  },
  place_roles: {
    sql: `SELECT max(role) AS role FROM (
      SELECT role FROM place_roles WHERE place_id = $2 AND project_user_id = ANY($1)
      UNION ALL SELECT role FROM subproject_roles JOIN places USING (subproject_id)
        WHERE place_id = $2 AND project_user_id = ANY($1)
      UNION ALL SELECT role FROM project_roles JOIN subprojects USING (project_id)
        JOIN places USING (subproject_id) WHERE place_id = $2 AND project_user_id = ANY($1)
    ) roles`,
    getParentId: (row) => row.place_id as string,
    minPermission: 'design',
  },

  // Project-level — direct project_id
  // subprojects itself is governed by the project (backend: enforce_subprojects_write);
  // inserts require design+ via checkSubprojectInsert above
  projects: projectDirect(),
  place_levels: projectDirect(),
  taxonomies: projectDirect(),
  lists: projectDirect(),
  units: projectDirect(),
  fields: projectDirect(),
  table_views: projectDirect(),
  field_groups: projectDirect(),
  field_sorts: projectDirect(),
  form_designs: projectDirect(),
  subproject_report_designs: projectDirect(),
  project_reports: projectDirect(),
  project_report_designs: projectDirect(),
  project_report_subdesigns: projectDirect(),
  wms_services: projectDirect(),
  wms_layers: projectDirect(),
  wfs_services: projectDirect(),
  vector_layers: { ...projectDirect(), minPermission: 'write-all' },
  tile_layers: projectDirect(),
  project_crs: projectDirect(),
  qc_assignments: projectDirect(),
  export_assignments: projectDesign(),
  project_exports: projectDesign(),
  project_export_assignments: projectDesign(),

  // Project-level — via join
  taxa: {
    sql: `SELECT pr.role FROM project_roles pr JOIN taxonomies t ON t.project_id = pr.project_id WHERE t.taxonomy_id = $2 AND pr.project_user_id = ANY($1) LIMIT 1`,
    getParentId: (row) => row.taxonomy_id as string,
  },
  list_values: {
    sql: `SELECT pr.role FROM project_roles pr JOIN lists l ON l.project_id = pr.project_id WHERE l.list_id = $2 AND pr.project_user_id = ANY($1) LIMIT 1`,
    getParentId: (row) => row.list_id as string,
  },
  wms_service_layers: {
    sql: `SELECT pr.role FROM project_roles pr JOIN wms_services ws ON ws.project_id = pr.project_id WHERE ws.wms_service_id = $2 AND pr.project_user_id = ANY($1) LIMIT 1`,
    getParentId: (row) => row.wms_service_id as string,
  },
  wfs_service_layers: {
    sql: `SELECT pr.role FROM project_roles pr JOIN wfs_services ws ON ws.project_id = pr.project_id WHERE ws.wfs_service_id = $2 AND pr.project_user_id = ANY($1) LIMIT 1`,
    getParentId: (row) => row.wfs_service_id as string,
  },
  vector_layer_geoms: {
    minPermission: 'write-all',
    sql: `SELECT pr.role FROM project_roles pr JOIN vector_layers vl ON vl.project_id = pr.project_id WHERE vl.vector_layer_id = $2 AND pr.project_user_id = ANY($1) LIMIT 1`,
    getParentId: (row) => row.vector_layer_id as string,
  },
  vector_layer_displays: {
    minPermission: 'write-all',
    sql: `SELECT pr.role FROM project_roles pr JOIN vector_layers vl ON vl.project_id = pr.project_id WHERE vl.vector_layer_id = $2 AND pr.project_user_id = ANY($1) LIMIT 1`,
    getParentId: (row) => row.vector_layer_id as string,
  },
  // publishing hands a layer's rows to people without an app role: the
  // backend's enforce_vector_layer_publication_write requires a designer
  vector_layer_publications: {
    minPermission: 'design',
    sql: `SELECT pr.role FROM project_roles pr JOIN vector_layers vl ON vl.project_id = pr.project_id WHERE vl.vector_layer_id = $2 AND pr.project_user_id = ANY($1) LIMIT 1`,
    getParentId: (row) => row.vector_layer_id as string,
  },

  // Subproject-level — direct subproject_id
  // subprojects inserts go through checkSubprojectInsert above
  subprojects: projectDirect(),
  subproject_taxa: subprojectDirect(),
  observation_imports: subprojectDirect(),
  goals: subprojectDirect(),
  subproject_reports: subprojectDirect(),

  // Subproject-level — via join
  goal_reports: {
    sql: `SELECT sr.role FROM subproject_roles sr JOIN goals g ON g.subproject_id = sr.subproject_id WHERE g.goal_id = $2 AND sr.project_user_id = ANY($1) LIMIT 1`,
    getParentId: (row) => row.goal_id as string,
  },

  // Place-level — direct place_id
  // places itself is special-cased in checkWritePermission (checkPlaces):
  // the backend governs it by the subproject/project, never by place_roles
  checks: placeDirect(),
  check_reports: placeDirect(),
  action_reports: placeDirect(),
  observations: placeDirect(),
  actions: placeDirect(),

  // Place-level — via join
  action_quantities: {
    sql: `SELECT plr.role FROM place_roles plr JOIN actions a ON a.place_id = plr.place_id WHERE a.action_id = $2 AND plr.project_user_id = ANY($1) LIMIT 1`,
    getParentId: (row) => row.action_id as string,
  },
  action_taxa: {
    sql: `SELECT plr.role FROM place_roles plr JOIN actions a ON a.place_id = plr.place_id WHERE a.action_id = $2 AND plr.project_user_id = ANY($1) LIMIT 1`,
    getParentId: (row) => row.action_id as string,
  },
  check_quantities: {
    sql: `SELECT plr.role FROM place_roles plr JOIN checks c ON c.place_id = plr.place_id WHERE c.check_id = $2 AND plr.project_user_id = ANY($1) LIMIT 1`,
    getParentId: (row) => row.check_id as string,
  },
  check_taxa: {
    sql: `SELECT plr.role FROM place_roles plr JOIN checks c ON c.place_id = plr.place_id WHERE c.check_id = $2 AND plr.project_user_id = ANY($1) LIMIT 1`,
    getParentId: (row) => row.check_id as string,
  },
  check_report_quantities: {
    sql: `SELECT plr.role FROM place_roles plr JOIN check_reports cr ON cr.place_id = plr.place_id WHERE cr.place_check_report_id = $2 AND plr.project_user_id = ANY($1) LIMIT 1`,
    getParentId: (row) => row.place_check_report_id as string,
  },
  action_report_quantities: {
    sql: `SELECT plr.role FROM place_roles plr JOIN action_reports ar ON ar.place_id = plr.place_id WHERE ar.place_action_report_id = $2 AND plr.project_user_id = ANY($1) LIMIT 1`,
    getParentId: (row) => row.place_action_report_id as string,
  },
}

/**
 * Given a table name and row data (merged prev + draft), determine if the
 * current user has permission to write.
 * `operation` ('insert' | 'update' | ...) distinguishes create flows, where
 * anchor tables can't be checked by their own id yet.
 * Returns an object: { allowed: boolean; userRole?: string }
 */
export async function checkWritePermission(
  db: QueryableDb,
  userId: string,
  table: string,
  row: RowData,
  operation?: string,
  draft?: RowData,
): Promise<{ allowed: boolean; userRole?: string }> {
  if (operation === 'validationReply') {
    if (!Object.hasOwn(validationKeys, table)) return { allowed: false }
    const writer =
      table === 'observations' ?
        await db.query<{ allowed: boolean }>(
          `SELECT user_can_write_subproject(
             (SELECT subproject_id FROM observation_imports WHERE observation_import_id=$1), $2)
           AND ($3::uuid IS NULL OR user_can_write_place($3, $2)) AS allowed`,
          [row.observation_import_id, userId, row.place_id ?? null],
        ).then(({ rows }) => ({ allowed: rows[0]?.allowed === true }))
      : await checkWritePermission(db, userId, table, row, 'update')
    if (writer.allowed || draft?.resubmit === true) return writer
    return checkWritePermission(db, userId, table, row, 'update', {
      validation_state: 'returned',
      validation_comment: null,
    })
  }
  if (SKIP_TABLES.has(table)) {
    if (table === 'qcs' || table === 'exports') {
      return checkAccountOwnedDefinition(db, userId, table, row)
    }
    return { allowed: true }
  }

  if (operation === 'update' && draft) {
    const keys = Object.keys(draft)
    const settingsKeys: readonly string[] =
      table === 'place_levels' ? validationSettings
      : table === 'projects' ? projectValidationSettings
      : []
    if (settingsKeys.some((key) => key in draft)) {
      const { rows } = await db.query<{ allowed: boolean }>(
        configureValidationSql,
        [row.project_id, userId],
      )
      if (!rows[0].allowed || keys.every((key) => settingsKeys.includes(key))) {
        return { allowed: rows[0].allowed }
      }
    }
    if (
      Object.hasOwn(validationKeys, table) &&
      'validation_state' in draft &&
      keys.every((k) => k === 'validation_state' || k === 'validation_comment')
    ) {
      const { rows } = await db.query<{ allowed: boolean }>(
        table === 'observations' ? validateObservationSql
        : table === 'goal_reports' ? validateGoalSql
        : table === 'goals' || table === 'subproject_reports' ?
          validateSubprojectSql
        : validatePlaceSql,
        [
          table === 'observations' ? row.observation_id
          : table === 'goal_reports' ? row.goal_id
          : table === 'goals' || table === 'subproject_reports' ?
            row.subproject_id
          : row.place_id,
          userId,
        ],
      )
      // Writers can also resubmit a returned row under their ordinary role.
      if (
        rows[0].allowed ||
        table === 'observations' ||
        draft.validation_state !== 'to_validate'
      ) {
        return { allowed: rows[0].allowed }
      }
    }
  }

  // The backend (enforce_projects_write) lets only the owner of the account
  // create a project in it; projects_insert_owner_trigger adds them to the
  // directory with the own role
  if (table === 'projects' && operation === 'insert') {
    return checkProjectInsert(db, userId, row)
  }

  // The backend (enforce_subprojects_write) requires design or own on the
  // parent project to create a subproject; writers may only edit existing ones
  if (table === 'subprojects' && operation === 'insert') {
    return checkSubprojectInsert(db, userId, row)
  }

  // Files and charts carry multiple optional parent IDs; check the most specific.
  if (table === 'files' || table === 'charts') {
    return checkMultiParent(db, userId, row)
  }
  if (table === 'chart_subjects') {
    return checkChartSubjects(db, userId, row)
  }
  // Layer presentations can link to wms_layer or vector_layer
  if (table === 'layer_presentations') {
    return checkLayerPresentation(db, userId, row)
  }
  // The backend (enforce_places_write) governs places by their subproject
  // or the subproject's project — place_roles is never consulted for them,
  // and a newly created place has no place_roles rows anyway
  if (table === 'places') {
    return checkPlaces(db, userId, row)
  }
  if ((table === 'checks' || table === 'actions') && row.place_id) {
    const res = await db.query<{ allowed: boolean }>(
      'SELECT user_can_write_place($1, $2) AS allowed',
      [row.place_id, userId],
    )
    return { allowed: res.rows[0].allowed }
  }
  const config = TABLE_CONFIG[table]
  if (!config) {
    // Unknown table — allow by default so we don't disrupt unknown flows
    console.warn(
      `checkWritePermission: no config for table "${table}", allowing write`,
    )
    return { allowed: true }
  }

  const puIds = await projectUserIds(db, userId)
  if (!puIds) return { allowed: false }

  const parentId = config.getParentId(row)
  if (!parentId) return { allowed: true }

  const res = await db.query<{ role: string }>(config.sql, [puIds, parentId])
  const role = res.rows[0]?.role
  return { allowed: hasPermission(role, config.minPermission), userRole: role }
}

// Mirrors the backend's enforce_projects_write: only the owner of the
// account (accounts.user_id) may create a project in it. A missing or
// foreign account_id is denied.
async function checkProjectInsert(
  db: QueryableDb,
  userId: string,
  row: RowData,
): Promise<{ allowed: boolean; userRole?: string }> {
  if (!row.account_id) return { allowed: false }
  const res = await db.query<{ allowed: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM accounts WHERE account_id = $2 AND user_id = $1) AS allowed`,
    [userId, row.account_id],
  )
  return { allowed: Boolean(res.rows[0]?.allowed) }
}

// Mirrors the backend's enforce_subprojects_write: creating a subproject
// requires design or own on its parent project. A missing project_id is
// denied (every creation flow carries one).
async function checkSubprojectInsert(
  db: QueryableDb,
  userId: string,
  row: RowData,
): Promise<{ allowed: boolean; userRole?: string }> {
  if (!row.project_id) return { allowed: false }
  const puIds = await projectUserIds(db, userId)
  if (!puIds) return { allowed: false }
  const res = await db.query<{ role: string }>(
    `SELECT role FROM project_roles WHERE project_id = $2 AND project_user_id = ANY($1) LIMIT 1`,
    [puIds, row.project_id],
  )
  const role = res.rows[0]?.role
  return { allowed: hasPermission(role, 'design'), userRole: role }
}

async function checkMultiParent(
  db: QueryableDb,
  userId: string,
  row: RowData,
): Promise<{ allowed: boolean; userRole?: string }> {
  const puIds = await projectUserIds(db, userId)
  if (!puIds) return { allowed: false }

  // Check by most specific scope: place > subproject > project
  if (row.place_id) {
    const res = await db.query<{ role: string }>(
      `SELECT role FROM place_roles WHERE place_id = $2 AND project_user_id = ANY($1) LIMIT 1`,
      [puIds, row.place_id],
    )
    const role = res.rows[0]?.role
    return { allowed: hasPermission(role), userRole: role }
  }
  if (row.subproject_id) {
    const res = await db.query<{ role: string }>(
      `SELECT role FROM subproject_roles WHERE subproject_id = $2 AND project_user_id = ANY($1) LIMIT 1`,
      [puIds, row.subproject_id],
    )
    const role = res.rows[0]?.role
    return { allowed: hasPermission(role), userRole: role }
  }
  if (row.project_id) {
    const res = await db.query<{ role: string }>(
      `SELECT role FROM project_roles WHERE project_id = $2 AND project_user_id = ANY($1) LIMIT 1`,
      [puIds, row.project_id],
    )
    const role = res.rows[0]?.role
    return { allowed: hasPermission(role), userRole: role }
  }
  return { allowed: true }
}

async function checkChartSubjects(
  db: QueryableDb,
  userId: string,
  row: RowData,
): Promise<{ allowed: boolean; userRole?: string }> {
  if (!row.chart_id) return { allowed: true }
  // Join through charts to find the owning scope
  const chartRes = await db.query<{
    project_id: string | null
    subproject_id: string | null
    place_id: string | null
  }>(
    `SELECT project_id, subproject_id, place_id FROM charts WHERE chart_id = $1`,
    [row.chart_id],
  )
  const chart = chartRes.rows[0]
  if (!chart) return { allowed: true }
  return checkMultiParent(db, userId, chart as RowData)
}

async function checkLayerPresentation(
  db: QueryableDb,
  userId: string,
  row: RowData,
): Promise<{ allowed: boolean; userRole?: string }> {
  const puIds = await projectUserIds(db, userId)
  if (!puIds) return { allowed: false }

  // The wms_layer, vector_layer and tile_layer belong to a project; check
  // whichever is set. Partial rows (e.g. the map drawer's layer list carries
  // only layer_presentation_id and active) resolve their parent from the db —
  // denying those would block layer activation for users with every right
  let wmsLayerId = row.wms_layer_id as string | undefined
  let vectorLayerId = row.vector_layer_id as string | undefined
  let tileLayerId = row.tile_layer_id as string | undefined
  if (
    !wmsLayerId &&
    !vectorLayerId &&
    !tileLayerId &&
    row.layer_presentation_id
  ) {
    const res = await db.query<{
      wms_layer_id: string | null
      vector_layer_id: string | null
      tile_layer_id: string | null
    }>(
      `SELECT wms_layer_id, vector_layer_id, tile_layer_id FROM layer_presentations WHERE layer_presentation_id = $1`,
      [row.layer_presentation_id],
    )
    wmsLayerId = res.rows[0]?.wms_layer_id ?? undefined
    vectorLayerId = res.rows[0]?.vector_layer_id ?? undefined
    tileLayerId = res.rows[0]?.tile_layer_id ?? undefined
  }

  if (wmsLayerId) {
    const res = await db.query<{ role: string }>(
      `SELECT pr.role FROM project_roles pr JOIN wms_layers wl ON wl.project_id = pr.project_id WHERE wl.wms_layer_id = $2 AND pr.project_user_id = ANY($1) LIMIT 1`,
      [puIds, wmsLayerId],
    )
    const role = res.rows[0]?.role
    if (role) return { allowed: hasPermission(role), userRole: role }
  }
  if (vectorLayerId) {
    const res = await db.query<{ role: string }>(
      `SELECT pr.role FROM project_roles pr JOIN vector_layers vl ON vl.project_id = pr.project_id WHERE vl.vector_layer_id = $2 AND pr.project_user_id = ANY($1) LIMIT 1`,
      [puIds, vectorLayerId],
    )
    const role = res.rows[0]?.role
    if (role) return { allowed: hasPermission(role), userRole: role }
  }
  if (tileLayerId) {
    const res = await db.query<{ role: string }>(
      `SELECT pr.role FROM project_roles pr JOIN tile_layers tl ON tl.project_id = pr.project_id WHERE tl.tile_layer_id = $2 AND pr.project_user_id = ANY($1) LIMIT 1`,
      [puIds, tileLayerId],
    )
    const role = res.rows[0]?.role
    if (role) return { allowed: hasPermission(role), userRole: role }
  }
  return { allowed: false }
}

// Mirrors the backend's enforce_places_write: places are governed by the
// role on their subproject or on the subproject's project. Level-2 places
// carry parent_id instead of subproject_id, so navigate up one level.
async function checkPlaces(
  db: QueryableDb,
  userId: string,
  row: RowData,
): Promise<{ allowed: boolean; userRole?: string }> {
  const puIds = await projectUserIds(db, userId)
  if (!puIds) return { allowed: false }

  let subprojectId = row.subproject_id as string | null | undefined
  if (!subprojectId && row.parent_id) {
    const parentRes = await db.query<{ subproject_id: string | null }>(
      `SELECT subproject_id FROM places WHERE place_id = $1`,
      [row.parent_id],
    )
    subprojectId = parentRes.rows[0]?.subproject_id ?? null
  }
  if (!subprojectId) return { allowed: true }

  const res = await db.query<{
    sub_role: string | null
    proj_role: string | null
  }>(
    `SELECT
      (SELECT role FROM subproject_roles WHERE subproject_id = $2 AND project_user_id = ANY($1)
         LIMIT 1) AS sub_role,
      (SELECT pr.role FROM project_roles pr
        JOIN subprojects sp ON sp.project_id = pr.project_id
        WHERE sp.subproject_id = $2 AND pr.project_user_id = ANY($1)
          LIMIT 1) AS proj_role`,
    [puIds, subprojectId],
  )
  const subRole = res.rows[0]?.sub_role ?? undefined
  const projRole = res.rows[0]?.proj_role ?? undefined
  return {
    allowed: hasPermission(subRole) || hasPermission(projRole),
    userRole: subRole ?? projRole,
  }
}

// Mirrors the backend's enforce_account_owned_definition: a root quality
// control or export with an account is its owner's to change; one without an
// account is the installation's and everybody's. A row that names neither its
// account nor its id (an edit carries the changed columns only) is left to the
// backend, like the other partial rows
async function checkAccountOwnedDefinition(
  db: QueryableDb,
  userId: string,
  table: 'qcs' | 'exports',
  row: RowData,
): Promise<{ allowed: boolean; userRole?: string }> {
  const idName = table === 'qcs' ? 'qcs_id' : 'exports_id'
  let accountId = row.account_id as string | null | undefined
  if (!accountId && row[idName]) {
    const res = await db.query<{ account_id: string | null }>(
      `SELECT account_id FROM ${table} WHERE ${idName} = $1`,
      [row[idName]],
    )
    accountId = res.rows[0]?.account_id
  }
  if (!accountId) return { allowed: true }
  const res = await db.query<{ allowed: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM accounts WHERE account_id = $2 AND user_id = $1) AS allowed`,
    [userId, accountId],
  )
  return { allowed: Boolean(res.rows[0]?.allowed) }
}
