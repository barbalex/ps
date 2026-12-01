import { v7 as uuidv7 } from 'uuid'

import { addOperationAtom, store, pgliteDbAtom, userIdAtom } from '../store.ts'
import { projectTypeNames } from './projectTypeNames.ts'
import type WfsServices from '../models/public/WfsServices.ts'
import type TileLayersModel from '../models/public/TileLayers.ts'

// TODO: run insert query?
const getPresetData = async ({
  projectId = null,
  table,
}: {
  projectId?: string | null
  table: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const fieldsWithPresetsResult = await db.query<{
    name: string
    preset: unknown
  }>(
    `select name, preset from fields where project_id = $1 and table_name = $2 and preset is not null
     and not exists (select 1 from widget_types w where w.widget_type_id = fields.widget_type_id and w.name in ('multiselect-few','multiselect-many','boolean-buttons'))`,
    [projectId, table],
  )
  const fieldsWithPresets = fieldsWithPresetsResult?.rows ?? []
  // TODO: include field_type to set correct data type
  const data: Record<string, unknown> = {}
  fieldsWithPresets.forEach((field) => {
    data[field.name] = field.preset
  })

  return data
}

export const createProject = async (account_id?: string) => {
  const db = store.get(pgliteDbAtom)!
  const userId = store.get(userIdAtom)

  let resolvedAccountId = account_id
  if (!resolvedAccountId) {
    const accountRes = await db.query<{ account_id: string }>(
      `SELECT account_id FROM accounts WHERE user_id = $1 LIMIT 1`,
      [userId],
    )
    resolvedAccountId = accountRes?.rows?.[0]?.account_id
  }
  if (!resolvedAccountId) {
    throw new Error('NO_ACCOUNT')
  }
  const account_id_final = resolvedAccountId

  // find fields with preset values on the data column
  const presetData = await getPresetData({ table: 'projects' })

  const project_id = uuidv7()

  // depending on type, names should be Art/Arten (species) or Lebensraum/Lebensräume (biotope) (in each language)
  const data = {
    project_id,
    account_id: account_id_final,
    type: 'species',
    ...projectTypeNames['species'],
    values_on_multiple_levels: 'first',
    multiple_action_quantities_on_same_level: 'all',
    multiple_check_quantities_on_same_level: 'last',
    files_active_projects: true,
    project_files_in_project: true,
    project_users_in_project: true,
    units_in_project: true,
    fields_in_project: true,
    files_active_subprojects: true,
    goal_reports_in_goal: true,
    subproject_reports_in_subproject: true,
    subproject_taxa_in_subproject: true,
    subproject_roles_in_subproject: true,
    subproject_files_in_subproject: true,

    ...presetData,
  }

  const columns = Object.keys(data).join(',')
  const values = Object.values(data)
    .map((_, i) => `$${i + 1}`)
    .join(',')

  await db.query(
    `insert into projects (${columns}) values (${values})`,
    Object.values(data),
  )

  store.set(addOperationAtom, {
    table: 'projects',
    operation: 'insert',
    draft: data,
  })

  // The local projects_insert_owner_trigger creates the directory row
  // (claimed) and the 'own' project role automatically — locally and,
  // after the queued insert syncs, on the server as well.
  // The area-layer trigger likewise creates the layer, display and
  // presentation with matching IDs on both sides; do not queue those rows.

  return project_id
}

export const createSubproject = async ({
  projectId,
}: {
  projectId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  // find fields with preset values on the data column
  const presetData = await getPresetData({
    projectId,
    table: 'subprojects',
  })

  const subproject_id = uuidv7()
  const data = {
    subproject_id,
    project_id: projectId,

    ...presetData,
  }

  const columns = Object.keys(data).join(',')
  const values = Object.values(data)
    .map((_, i) => `$${i + 1}`)
    .join(',')
  await db.query(
    `insert into subprojects (${columns}) values (${values})`,
    Object.values(data),
  )

  store.set(addOperationAtom, {
    table: 'subprojects',
    operation: 'insert',
    draft: data,
  })

  return subproject_id
}

export const createFile = async ({
  projectId = null,
  subprojectId = null,
  placeId = null,
  actionId = null,
  checkId = null,
  name = null,
  size = null,
  mimetype = null,
  url = null,
  uuid = null,
  width = null,
  height = null,
}: {
  projectId?: string | null
  subprojectId?: string | null
  placeId?: string | null
  actionId?: string | null
  checkId?: string | null
  name?: string | null
  size?: number | null
  mimetype?: string | null
  url?: string | null
  uuid?: string | null
  width?: number | null
  height?: number | null
}) => {
  const db = store.get(pgliteDbAtom)!
  // find fields with preset values on the data column
  const presetData = await getPresetData({ table: 'files' })

  const file_id = uuidv7()
  const data = {
    file_id,
    project_id: projectId,
    subproject_id: subprojectId,
    place_id: placeId,
    action_id: actionId,
    check_id: checkId,

    name,
    size,
    mimetype,
    url,
    uuid,
    width,
    height,
    ...presetData,
  }

  const columns = Object.keys(data).join(',')
  const values = Object.values(data)
    .map((_, i) => `$${i + 1}`)
    .join(',')

  await db.query(
    `insert into files (${columns}) values (${values})`,
    Object.values(data),
  )

  store.set(addOperationAtom, {
    table: 'files',
    operation: 'insert',
    draft: data,
  })

  return file_id
}

type FirstGeometry = {
  geometry: GeoJSON.GeometryCollection
  bbox: GeoJSON.BBox
}

const insertOwnObject = async (
  table: 'places' | 'checks' | 'actions',
  rowIdName: 'place_id' | 'check_id' | 'action_id',
  data: Record<string, unknown>,
  firstGeometry?: FirstGeometry,
) => {
  const db = store.get(pgliteDbAtom)!
  if (firstGeometry) {
    const place = table === 'places'
    const { rows } = await db.query<{ allowed: boolean }>(
      `SELECT ${place ? 'user_can_write_subproject' : 'user_can_write_place'}($1, $2) AS allowed`,
      [place ? data.subproject_id : data.place_id, store.get(userIdAtom)],
    )
    if (!rows[0]?.allowed)
      throw new Error('You do not have permission to create this object.')
  }
  const draft: Record<string, unknown> = { ...data, ...firstGeometry }
  const keys = Object.keys(draft)
  const values = keys.map((key, index) =>
    key === 'geometry' ?
      `ST_GeomFromGeoJSON($${index + 1}::text)`
    : `$${index + 1}`,
  )
  await db.query(
    `INSERT INTO ${table} (${keys.join(',')}) VALUES (${values.join(',')})`,
    keys.map((key) =>
      key === 'geometry' || key === 'bbox' ?
        JSON.stringify(draft[key])
      : draft[key],
    ),
  )
  await store.set(addOperationAtom, {
    table,
    rowIdName,
    rowId: String(data[rowIdName]),
    operation: 'insert',
    draft,
    separateEdit: !!firstGeometry,
    skipPermissionCheck: !!firstGeometry,
  })
}

export const createPlace = async ({
  projectId,
  subprojectId,
  parentId,
  level,
  firstGeometry,
}: {
  projectId: string
  subprojectId: string
  parentId: string | null
  level: number
  firstGeometry?: FirstGeometry
}) => {
  // find fields with preset values on the data column
  const presetData = await getPresetData({
    projectId,
    table: 'places',
  })

  const place_id = uuidv7()
  const data = {
    place_id,
    subproject_id: subprojectId,
    parent_id: parentId,
    level,

    ...(Object.keys(presetData).length ? { data: presetData } : {}),
  }

  await insertOwnObject('places', 'place_id', data, firstGeometry)

  return place_id
}

export const createWidgetForField = async () => {
  const widget_for_field_id = uuidv7()
  const db = store.get(pgliteDbAtom)!
  await db.query(
    `insert into widgets_for_fields (widget_for_field_id) values ($1)`,
    [widget_for_field_id],
  )

  store.set(addOperationAtom, {
    table: 'widgets_for_fields',
    operation: 'insert',
    draft: { widget_for_field_id },
  })

  return widget_for_field_id
}

export const createWidgetType = async () => {
  const widget_type_id = uuidv7()
  const db = store.get(pgliteDbAtom)!
  await db.query(
    `insert into widget_types (widget_type_id, needs_list, sort) values ($1, $2, $3)`,
    [widget_type_id, false, 0],
  )

  store.set(addOperationAtom, {
    table: 'widget_types',
    operation: 'insert',
    draft: { widget_type_id, needs_list: false, sort: 0 },
  })

  return widget_type_id
}

export const createFieldType = async () => {
  const field_type_id = uuidv7()
  const db = store.get(pgliteDbAtom)!
  await db.query(
    `insert into field_types (field_type_id, sort) values ($1, $2) returning field_type_id`,
    [field_type_id, 0],
  )

  store.set(addOperationAtom, {
    table: 'field_types',
    operation: 'insert',
    draft: { field_type_id, sort: 0 },
  })

  return field_type_id
}

export const createAccount = async ({ userId }: { userId: string }) => {
  if (!userId) {
    throw new Error('Cannot create account without userId')
  }
  const account_id = uuidv7()
  const db = store.get(pgliteDbAtom)!
  await db.query(
    `insert into accounts (account_id, user_id, type) values ($1, $2, $3)`,
    [account_id, userId, 'free'],
  )

  store.set(addOperationAtom, {
    table: 'accounts',
    operation: 'insert',
    draft: {
      account_id,
      user_id: userId,
      type: 'free',
    },
  })

  return account_id
}

// users creates the db row to ensure creating the app_state too
export const createUser = async () => {
  const user_id = uuidv7()
  const db = store.get(pgliteDbAtom)!

  await db.query(`INSERT INTO users (user_id) VALUES ($1)`, [user_id])

  store.set(addOperationAtom, {
    table: 'users',
    operation: 'insert',
    draft: { user_id },
  })

  return user_id
}

export const createProjectCrs = async ({
  projectId,
}: {
  projectId: string
}) => {
  const project_crs_id = uuidv7()
  const db = store.get(pgliteDbAtom)!
  await db.query(
    `insert into project_crs (project_crs_id, project_id) values ($1, $2)`,
    [project_crs_id, projectId],
  )

  store.set(addOperationAtom, {
    table: 'project_crs',
    operation: 'insert',
    draft: { project_crs_id, project_id: projectId },
  })

  return project_crs_id
}

export const createProjectQc = async ({ projectId }: { projectId: string }) => {
  const project_qc_id = uuidv7()
  const db = store.get(pgliteDbAtom)!
  await db.query(
    `insert into project_qcs (project_qc_id, project_id) values ($1, $2)`,
    [project_qc_id, projectId],
  )

  store.set(addOperationAtom, {
    table: 'project_qcs',
    operation: 'insert',
    draft: { project_qc_id, project_id: projectId },
  })

  return project_qc_id
}

export const createField = async ({
  projectId = null,
  accountId = null,
  table_name = null,
  level = null,
}: {
  projectId?: string | null
  accountId?: string | null
  table_name?: string | null
  level?: number | null
}) => {
  const db = store.get(pgliteDbAtom)!
  const field_id = uuidv7()
  const resolvedTableName = accountId && !table_name ? 'projects' : table_name
  await db.query(
    `insert into fields (field_id, project_id, account_id, table_name, level, field_type_id, widget_type_id) values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      field_id,
      projectId,
      accountId,
      resolvedTableName,
      level,
      '018ca19e-7a23-7bf4-8523-ff41e3b60807',
      '018ca1a0-f187-7fdf-955b-4eaadaa92553',
    ],
  )

  store.set(addOperationAtom, {
    table: 'fields',
    operation: 'insert',
    draft: {
      field_id,
      project_id: projectId,
      account_id: accountId,
      table_name: resolvedTableName,
      level,
      field_type_id: '018ca19e-7a23-7bf4-8523-ff41e3b60807',
      widget_type_id: '018ca1a0-f187-7fdf-955b-4eaadaa92553',
    },
  })

  return field_id
}

export const createUnit = async ({ projectId }: { projectId: string }) => {
  const unit_id = uuidv7()
  const db = store.get(pgliteDbAtom)!
  await db.query(
    `INSERT INTO units (unit_id, project_id, summable, sort, type) VALUES ($1, $2, $3, $4, $5)`,
    [unit_id, projectId, false, 0, 'integer'],
  )

  store.set(addOperationAtom, {
    table: 'units',
    operation: 'insert',
    draft: {
      unit_id,
      project_id: projectId,
      summable: false,
      sort: 0,
      type: 'integer',
    },
  })

  return unit_id
}

export const createList = async ({
  projectId,
  name = null,
}: {
  projectId: string
  name?: string | null
}) => {
  const db = store.get(pgliteDbAtom)!
  // find fields with preset values on the data column
  const presetData = await getPresetData({ projectId, table: 'lists' })

  const list_id = uuidv7()
  const data = {
    list_id,
    project_id: projectId,
    name,
    obsolete: false,

    ...presetData,
  }
  const columns = Object.keys(data).join(',')
  const values = Object.values(data)
    .map((_, i) => `$${i + 1}`)
    .join(',')

  await db.query(
    `insert into lists (${columns}) values (${values})`,
    Object.values(data),
  )

  store.set(addOperationAtom, {
    table: 'lists',
    operation: 'insert',
    draft: data,
  })

  return list_id
}

export const createTaxonomy = async ({ projectId }: { projectId: string }) => {
  const db = store.get(pgliteDbAtom)!
  // find fields with preset values on the data column
  const presetData = await getPresetData({
    projectId,
    table: 'taxonomies',
  })

  const taxonomy_id = uuidv7()
  const data = {
    taxonomy_id,
    project_id: projectId,
    obsolete: false,

    ...presetData,
  }

  const columns = Object.keys(data).join(',')
  const values = Object.values(data)
    .map((_, i) => `$${i + 1}`)
    .join(',')
  await db.query(
    `insert into taxonomies (${columns}) values (${values})`,
    Object.values(data),
  )

  store.set(addOperationAtom, {
    table: 'taxonomies',
    operation: 'insert',
    draft: data,
  })

  return taxonomy_id
}

export const createProjectUser = async ({
  projectId,
  email,
}: {
  projectId: string
  email: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const normalizedEmail = email.trim().toLowerCase()
  const project_user_id = uuidv7()

  await db.query(
    `insert into project_users (project_user_id, project_id, email) values ($1, $2, $3)
     on conflict (project_id, email) do update set updated_at = now()`,
    [project_user_id, projectId, normalizedEmail],
  )

  store.set(addOperationAtom, {
    table: 'project_users',
    operation: 'insert',
    draft: { project_user_id, project_id: projectId, email: normalizedEmail },
  })

  // default role so the person is visible in the project immediately
  const project_role_id = uuidv7()
  await db.query(
    `insert into project_roles (project_role_id, project_id, project_user_id, role) values ($1, $2, $3, $4)`,
    [project_role_id, projectId, project_user_id, 'read-all'],
  )
  store.set(addOperationAtom, {
    table: 'project_roles',
    operation: 'insert',
    draft: {
      project_role_id,
      project_id: projectId,
      project_user_id,
      role: 'read-all',
    },
  })

  return project_user_id
}

export const createProjectReport = async ({
  projectId,
}: {
  projectId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  // find fields with preset values on the data column
  const presetData = await getPresetData({
    projectId,
    table: 'project_reports',
  })

  const project_report_id = uuidv7()
  const data = {
    project_report_id,
    project_id: projectId,
    year: new Date().getFullYear(),

    ...presetData,
  }
  const columns = Object.keys(data).join(',')
  const values = Object.values(data)
    .map((_, i) => `$${i + 1}`)
    .join(',')

  await db.query(
    `insert into project_reports (${columns}) values (${values})`,
    Object.values(data),
  )

  store.set(addOperationAtom, {
    table: 'project_reports',
    operation: 'insert',
    draft: data,
  })

  return project_report_id
}

export const createPlaceLevel = async ({
  project_id,
}: {
  project_id: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const place_level_id = uuidv7()
  await db.query(
    `insert into place_levels (place_level_id, project_id, level, check_reports, check_report_quantities, check_report_quantities_in_report, action_reports, action_report_quantities, action_report_quantities_in_report, actions, action_quantities, action_quantities_in_action, checks, check_quantities, check_quantities_in_check, check_taxa, check_taxa_in_check, observations, place_roles_in_place, place_files, place_files_in_place, action_files, check_files, check_files_in_check) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24)`,
    [
      place_level_id,
      project_id,
      1,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
    ],
  )

  store.set(addOperationAtom, {
    table: 'place_levels',
    operation: 'insert',
    draft: {
      place_level_id,
      project_id,
      level: 1,
      check_reports: true,
      check_report_quantities: true,
      check_report_quantities_in_report: true,
      action_reports: true,
      action_report_quantities: true,
      action_report_quantities_in_report: true,
      actions: true,
      action_quantities: true,
      action_quantities_in_action: true,
      checks: true,
      check_quantities: true,
      check_quantities_in_check: true,
      check_taxa: true,
      check_taxa_in_check: true,
      observations: true,
      place_roles_in_place: true,
      place_files: true,
      place_files_in_place: true,
      action_files: true,
      check_files: true,
      check_files_in_check: true,
    },
  })

  return place_level_id
}

export const createTaxon = async ({ taxonomyId }: { taxonomyId: string }) => {
  const db = store.get(pgliteDbAtom)!
  const taxon_id = uuidv7()
  await db.query(`insert into taxa (taxon_id, taxonomy_id) values ($1, $2)`, [
    taxon_id,
    taxonomyId,
  ])

  store.set(addOperationAtom, {
    table: 'taxa',
    operation: 'insert',
    draft: { taxon_id, taxonomy_id: taxonomyId },
  })

  return taxon_id
}

export const createListValue = async ({ listId }: { listId: string }) => {
  const db = store.get(pgliteDbAtom)!
  const list_value_id = uuidv7()
  await db.query(
    `
    insert into list_values (list_value_id, list_id, obsolete)
    values ($1, $2, $3)`,
    [list_value_id, listId, false],
  )

  store.set(addOperationAtom, {
    table: 'list_values',
    operation: 'insert',
    draft: {
      list_value_id,
      list_id: listId,
      obsolete: false,
    },
  })

  return list_value_id
}

export const createGoal = async ({
  projectId,
  subprojectId,
}: {
  projectId: string
  subprojectId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  // find fields with preset values on the data column
  const presetData = await getPresetData({
    projectId,
    table: 'goals',
  })

  const goal_id = uuidv7()
  const data = {
    goal_id,
    subproject_id: subprojectId,
    year: new Date().getFullYear(),

    ...presetData,
  }

  const columns = Object.keys(data).join(',')
  const values = Object.values(data)
    .map((_, i) => `$${i + 1}`)
    .join(',')

  await db.query(
    `insert into goals (${columns}) values (${values})`,
    Object.values(data),
  )

  store.set(addOperationAtom, {
    table: 'goals',
    operation: 'insert',
    draft: data,
  })

  return goal_id
}

export const createGoalReport = async ({
  projectId,
  goalId,
}: {
  projectId: string
  goalId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  // find fields with preset values on the data column
  const presetData = await getPresetData({
    projectId,
    table: 'goal_reports',
  })

  const goal_report_id = uuidv7()
  console.log('createGoalReport, goal_report_id:', goal_report_id)
  const data = {
    goal_report_id,
    goal_id: goalId,
    ...presetData,
  }

  const columns = Object.keys(data).join(',')
  const values = Object.values(data)
    .map((_, i) => `$${i + 1}`)
    .join(',')
  const sql = `insert into goal_reports (${columns}) values (${values})`

  console.log('createGoalReport', {
    sql,
    data,
    presetData,
    columns,
    values,
    dataValues: Object.values(data),
    projectId,
    goalId,
  })

  // TODO: invalid input syntax for type json
  try {
    await db.query(sql, Object.values(data))
  } catch (error) {
    // TODO: createGoalReport error: invalid input syntax for type json
    console.log('createGoalReport', error)
  }
  store.set(addOperationAtom, {
    table: 'goal_reports',
    operation: 'insert',
    draft: data,
  })

  return goal_report_id
}

export const createSubprojectRole = async ({
  subprojectId,
  projectUserId,
}: {
  subprojectId: string
  projectUserId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const subproject_role_id = uuidv7()
  await db.query(
    `insert into subproject_roles (subproject_role_id, subproject_id, project_user_id, role) values ($1, $2, $3, $4)`,
    [subproject_role_id, subprojectId, projectUserId, 'read-all'],
  )

  store.set(addOperationAtom, {
    table: 'subproject_roles',
    operation: 'insert',
    draft: {
      subproject_role_id,
      subproject_id: subprojectId,
      project_user_id: projectUserId,
      role: 'read-all',
    },
  })

  return subproject_role_id
}

export const createPlaceRole = async ({
  placeId,
  projectUserId,
}: {
  placeId: string
  projectUserId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const place_role_id = uuidv7()
  await db.query(
    `insert into place_roles (place_role_id, place_id, project_user_id, role) values ($1, $2, $3, $4)`,
    [place_role_id, placeId, projectUserId, 'read-all'],
  )

  store.set(addOperationAtom, {
    table: 'place_roles',
    operation: 'insert',
    draft: {
      place_role_id,
      place_id: placeId,
      project_user_id: projectUserId,
      role: 'read-all',
    },
  })

  return place_role_id
}

export const createSubprojectTaxon = async ({
  subprojectId,
}: {
  subprojectId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const subproject_taxon_id = uuidv7()
  await db.query(
    `insert into subproject_taxa (subproject_taxon_id, subproject_id) values ($1, $2)`,
    [subproject_taxon_id, subprojectId],
  )

  store.set(addOperationAtom, {
    table: 'subproject_taxa',
    operation: 'insert',
    draft: {
      subproject_taxon_id,
      subproject_id: subprojectId,
    },
  })

  return subproject_taxon_id
}

export const createSubprojectReport = async ({
  projectId,
  subprojectId,
}: {
  projectId: string
  subprojectId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  // find fields with preset values on the data column
  const presetData = await getPresetData({
    projectId,
    table: 'subproject_reports',
  })

  // start the report on the project's active design (chooseable on the form)
  const activeDesignRes = await db.query(
    `SELECT subproject_report_design_id FROM subproject_report_designs
     WHERE project_id = $1 AND active = true
     LIMIT 1`,
    [projectId],
  )
  const activeDesignId = (
    activeDesignRes?.rows?.[0] as
      { subproject_report_design_id: string } | undefined
  )?.subproject_report_design_id

  const subproject_report_id = uuidv7()
  const data = {
    subproject_report_id,
    subproject_id: subprojectId,
    subproject_report_design_id: activeDesignId ?? null,
    year: new Date().getFullYear(),
    ...presetData,
  }

  const columns = Object.keys(data).join(',')
  const values = Object.values(data)
    .map((_, i) => `$${i + 1}`)
    .join(',')

  await db.query(
    `insert into subproject_reports (${columns}) values (${values})`,
    Object.values(data),
  )

  store.set(addOperationAtom, {
    table: 'subproject_reports',
    operation: 'insert',
    draft: data,
  })

  return subproject_report_id
}

export const createCheck = async ({
  projectId,
  placeId,
  tableViewId,
  firstGeometry,
}: {
  projectId: string
  placeId: string
  tableViewId?: string
  firstGeometry?: FirstGeometry
}) => {
  // find fields with preset values on the data column
  const presetData = await getPresetData({
    projectId,
    table: 'checks',
  })
  // a filtered view sets the values it filters for
  const viewData: {
    data: Record<string, unknown>
    columns: Record<string, unknown>
  } =
    tableViewId ?
      await getDataFromTableView({ tableViewId })
    : { data: {}, columns: {} }

  const check_id = uuidv7()
  const dataJsonb = { ...presetData, ...viewData.data }
  const data = {
    check_id,
    place_id: placeId,
    date: new Date(),
    relevant_for_reports: true,
    ...(Object.keys(dataJsonb).length > 0 ? { data: dataJsonb } : {}),
    ...viewData.columns,
  }
  await insertOwnObject('checks', 'check_id', data, firstGeometry)

  return check_id
}

/**
 * Extracts the values a filtered view filters for, to set them on new rows.
 * Uses the first OR-condition of the view's filter (a view that combines
 * multiple OR-conditions cannot preset a single matching value).
 * Only "$eq" values define a value to preset; other operators ("$ne") do not.
 */
export const getDataFromTableView = async ({
  tableViewId,
}: {
  tableViewId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const res = await db.query<{ filter: unknown }>(
    `SELECT filter FROM table_views WHERE table_view_id = $1`,
    [tableViewId],
  )
  const view = res?.rows?.[0]
  const firstOrCondition =
    Array.isArray(view?.filter) && view.filter.length > 0 ?
      (view.filter[0] as Record<string, unknown>)
    : {}
  const data: Record<string, unknown> = {}
  const columns: Record<string, unknown> = {}
  for (const [key, wrappedValue] of Object.entries(firstOrCondition)) {
    const isOperatorObject =
      wrappedValue !== null &&
      typeof wrappedValue === 'object' &&
      !Array.isArray(wrappedValue)
    if (isOperatorObject && !('$eq' in wrappedValue)) continue
    const value =
      isOperatorObject ? (wrappedValue as { $eq: unknown }).$eq : wrappedValue
    if (value === null || value === undefined) continue
    if (key.startsWith('data.')) {
      data[key.substring(5)] = value
    } else {
      columns[key] = value
    }
  }
  return { data, columns }
}

export const createTableView = async ({
  projectId,
  tableName,
}: {
  projectId: string
  tableName: string
}) => {
  const db = store.get(pgliteDbAtom)!
  // new views sort after the existing ones of their table
  const maxSortRes = await db.query<{ max_sort: number | null }>(
    `SELECT max(sort) AS max_sort FROM table_views WHERE project_id = $1 AND table_name = $2`,
    [projectId, tableName],
  )
  const sort = (maxSortRes?.rows?.[0]?.max_sort ?? 0) + 1
  const table_view_id = uuidv7()
  await db.query(
    `INSERT INTO table_views (table_view_id, project_id, table_name, sort) VALUES ($1, $2, $3, $4)`,
    [table_view_id, projectId, tableName, sort],
  )

  store.set(addOperationAtom, {
    table: 'table_views',
    operation: 'insert',
    draft: {
      table_view_id,
      project_id: projectId,
      table_name: tableName,
      sort,
    },
  })

  return table_view_id
}

export const createFieldGroup = async ({
  projectId,
  tableName,
}: {
  projectId: string
  tableName: string
}) => {
  const field_group_id = uuidv7()
  const db = store.get(pgliteDbAtom)!
  await db.query(
    `INSERT INTO field_groups (field_group_id, project_id, table_name, sorted_field_ids) VALUES ($1, $2, $3, $4)`,
    [field_group_id, projectId, tableName, []],
  )

  store.set(addOperationAtom, {
    table: 'field_groups',
    operation: 'insert',
    draft: {
      field_group_id,
      project_id: projectId,
      table_name: tableName,
      sorted_field_ids: [],
    },
  })

  return field_group_id
}

export const createFormDesign = async ({
  projectId,
  tableName,
  tableViewId,
}: {
  projectId: string
  tableName: string
  tableViewId?: string
}) => {
  const form_design_id = uuidv7()
  const db = store.get(pgliteDbAtom)!
  // active stays false: the designer toggles the designed form on when it
  // is ready — until then the auto-generated form stays in use
  await db.query(
    `INSERT INTO form_designs (form_design_id, project_id, table_name, table_view_id) VALUES ($1, $2, $3, $4)`,
    [form_design_id, projectId, tableName, tableViewId ?? null],
  )

  store.set(addOperationAtom, {
    table: 'form_designs',
    operation: 'insert',
    draft: {
      form_design_id,
      project_id: projectId,
      table_name: tableName,
      table_view_id: tableViewId ?? null,
    },
  })

  return form_design_id
}

export const createCheckQuantity = async ({ checkId }: { checkId: string }) => {
  const db = store.get(pgliteDbAtom)!

  // inherit the project's default unit if set
  const projectRes = await db.query<{ checks_default_unit_id: string | null }>(
    `SELECT p.checks_default_unit_id
     FROM projects p
     JOIN subprojects sp ON sp.project_id = p.project_id
     JOIN places pl ON pl.subproject_id = sp.subproject_id
     JOIN checks c ON c.place_id = pl.place_id
     WHERE c.check_id = $1
     LIMIT 1`,
    [checkId],
  )
  const defaultUnitId = projectRes.rows?.[0]?.checks_default_unit_id ?? null

  const check_quantity_id = uuidv7()
  const draft = {
    check_quantity_id,
    check_id: checkId,
    ...(defaultUnitId ? { unit_id: defaultUnitId } : {}),
  }
  const cols = Object.keys(draft).join(', ')
  const vals = Object.keys(draft)
    .map((_, i) => `$${i + 1}`)
    .join(', ')
  await db.query(
    `INSERT INTO check_quantities (${cols}) VALUES (${vals})`,
    Object.values(draft),
  )

  store.set(addOperationAtom, {
    table: 'check_quantities',
    operation: 'insert',
    draft,
  })

  return check_quantity_id
}

export const createCheckTaxon = async ({ checkId }: { checkId: string }) => {
  const db = store.get(pgliteDbAtom)!

  // inherit the project's default unit if set
  const projectRes = await db.query<{
    check_taxa_default_unit_id: string | null
  }>(
    `SELECT p.check_taxa_default_unit_id
     FROM projects p
     JOIN subprojects sp ON sp.project_id = p.project_id
     JOIN places pl ON pl.subproject_id = sp.subproject_id
     JOIN checks c ON c.place_id = pl.place_id
     WHERE c.check_id = $1
     LIMIT 1`,
    [checkId],
  )
  const defaultUnitId = projectRes.rows?.[0]?.check_taxa_default_unit_id ?? null

  const check_taxon_id = uuidv7()
  const draft = {
    check_taxon_id,
    check_id: checkId,
    ...(defaultUnitId ? { unit_id: defaultUnitId } : {}),
  }
  const cols = Object.keys(draft).join(', ')
  const vals = Object.keys(draft)
    .map((_, i) => `$${i + 1}`)
    .join(', ')
  await db.query(
    `INSERT INTO check_taxa (${cols}) VALUES (${vals})`,
    Object.values(draft),
  )

  store.set(addOperationAtom, {
    table: 'check_taxa',
    operation: 'insert',
    draft,
  })

  return check_taxon_id
}

export const createActionTaxon = async ({ actionId }: { actionId: string }) => {
  const db = store.get(pgliteDbAtom)!

  // inherit the project's default unit if set
  const projectRes = await db.query<{
    action_taxa_default_unit_id: string | null
  }>(
    `SELECT p.action_taxa_default_unit_id
     FROM projects p
     JOIN subprojects sp ON sp.project_id = p.project_id
     JOIN places pl ON pl.subproject_id = sp.subproject_id
     JOIN actions a ON a.place_id = pl.place_id
     WHERE a.action_id = $1
     LIMIT 1`,
    [actionId],
  )
  const defaultUnitId =
    projectRes.rows?.[0]?.action_taxa_default_unit_id ?? null

  const action_taxon_id = uuidv7()
  const draft = {
    action_taxon_id,
    action_id: actionId,
    ...(defaultUnitId ? { unit_id: defaultUnitId } : {}),
  }
  const cols = Object.keys(draft).join(', ')
  const vals = Object.keys(draft)
    .map((_, i) => `$${i + 1}`)
    .join(', ')
  await db.query(
    `INSERT INTO action_taxa (${cols}) VALUES (${vals})`,
    Object.values(draft),
  )

  store.set(addOperationAtom, {
    table: 'action_taxa',
    operation: 'insert',
    draft,
  })

  return action_taxon_id
}

export const createAction = async ({
  projectId,
  placeId,
  tableViewId,
  firstGeometry,
}: {
  projectId: string
  placeId: string
  tableViewId?: string
  firstGeometry?: FirstGeometry
}) => {
  // find fields with preset values on the data column
  const presetData = await getPresetData({ projectId, table: 'actions' })
  // a table view sets the values it filters for
  const viewData: {
    data: Record<string, unknown>
    columns: Record<string, unknown>
  } =
    tableViewId ?
      await getDataFromTableView({ tableViewId })
    : { data: {}, columns: {} }

  const action_id = uuidv7()
  const dataJsonb = { ...presetData, ...viewData.data }
  const data = {
    action_id,
    place_id: placeId,
    date: new Date(),
    relevant_for_reports: true,
    ...(Object.keys(dataJsonb).length > 0 ? { data: dataJsonb } : {}),
    ...viewData.columns,
  }

  await insertOwnObject('actions', 'action_id', data, firstGeometry)

  return action_id
}

export const createActionQuantity = async ({
  actionId,
  projectId,
}: {
  actionId: string
  projectId: string
}) => {
  const db = store.get(pgliteDbAtom)!

  // inherit the project's default unit if set
  let defaultUnitId: string | null = null
  if (projectId) {
    const projectRes = await db.query<{
      actions_default_unit_id: string | null
    }>(
      `SELECT actions_default_unit_id FROM projects WHERE project_id = $1 LIMIT 1`,
      [projectId],
    )
    defaultUnitId = projectRes.rows?.[0]?.actions_default_unit_id ?? null
  }

  const action_quantity_id = uuidv7()
  const draft = {
    action_quantity_id,
    action_id: actionId,
    ...(defaultUnitId ? { unit_id: defaultUnitId } : {}),
  }
  const cols = Object.keys(draft).join(', ')
  const vals = Object.keys(draft)
    .map((_, i) => `$${i + 1}`)
    .join(', ')
  await db.query(
    `INSERT INTO action_quantities (${cols}) VALUES (${vals})`,
    Object.values(draft),
  )

  store.set(addOperationAtom, {
    table: 'action_quantities',
    operation: 'insert',
    draft,
  })

  return action_quantity_id
}

export const createCheckReport = async ({
  projectId,
  placeId,
}: {
  projectId: string
  placeId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  // find fields with preset values on the data column
  const presetData = await getPresetData({
    projectId,
    table: 'check_reports',
  })

  const place_check_report_id = uuidv7()
  const data = {
    place_check_report_id,
    place_id: placeId,
    year: new Date().getFullYear(),
    ...presetData,
  }

  const columns = Object.keys(data).join(',')
  const values = Object.values(data)
    .map((_, i) => `$${i + 1}`)
    .join(',')

  await db.query(
    `insert into check_reports (${columns}) values (${values})`,
    Object.values(data),
  )

  store.set(addOperationAtom, {
    table: 'check_reports',
    operation: 'insert',
    draft: data,
  })

  return place_check_report_id
}

export const createCheckReportQuantity = async ({
  checkReportId,
}: {
  checkReportId: string
}) => {
  const db = store.get(pgliteDbAtom)!

  // inherit the project's default unit if set
  const projectRes = await db.query<{
    check_reports_default_unit_id: string | null
  }>(
    `SELECT p.check_reports_default_unit_id
     FROM projects p
     JOIN subprojects sp ON sp.project_id = p.project_id
     JOIN places pl ON pl.subproject_id = sp.subproject_id
     JOIN check_reports pr ON pr.place_id = pl.place_id
     WHERE pr.place_check_report_id = $1
     LIMIT 1`,
    [checkReportId],
  )
  const defaultUnitId =
    projectRes.rows?.[0]?.check_reports_default_unit_id ?? null

  const place_check_report_quantity_id = uuidv7()
  const draft = {
    place_check_report_quantity_id,
    place_check_report_id: checkReportId,
    ...(defaultUnitId ? { unit_id: defaultUnitId } : {}),
  }
  const cols = Object.keys(draft).join(', ')
  const vals = Object.keys(draft)
    .map((_, i) => `$${i + 1}`)
    .join(', ')
  await db.query(
    `INSERT INTO check_report_quantities (${cols}) VALUES (${vals})`,
    Object.values(draft),
  )

  store.set(addOperationAtom, {
    table: 'check_report_quantities',
    operation: 'insert',
    draft,
  })

  return place_check_report_quantity_id
}

export const createActionReport = async ({
  projectId,
  placeId,
}: {
  projectId: string
  placeId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  // find fields with preset values on the data column
  const presetData = await getPresetData({
    projectId,
    table: 'action_reports',
  })

  const place_action_report_id = uuidv7()
  const data = {
    place_action_report_id,
    place_id: placeId,
    year: new Date().getFullYear(),
    ...presetData,
  }

  const columns = Object.keys(data).join(',')
  const values = Object.values(data)
    .map((_, i) => `$${i + 1}`)
    .join(',')

  await db.query(
    `insert into action_reports (${columns}) values (${values})`,
    Object.values(data),
  )

  store.set(addOperationAtom, {
    table: 'action_reports',
    operation: 'insert',
    draft: data,
  })

  return place_action_report_id
}

export const createActionReportQuantity = async ({
  actionReportId,
}: {
  actionReportId: string
}) => {
  const db = store.get(pgliteDbAtom)!

  // inherit the project's default unit if set
  const projectRes = await db.query<{
    action_reports_default_unit_id: string | null
  }>(
    `SELECT p.action_reports_default_unit_id
     FROM projects p
     JOIN subprojects sp ON sp.project_id = p.project_id
     JOIN places pl ON pl.subproject_id = sp.subproject_id
     JOIN action_reports pr ON pr.place_id = pl.place_id
     WHERE pr.place_action_report_id = $1
     LIMIT 1`,
    [actionReportId],
  )
  const defaultUnitId =
    projectRes.rows?.[0]?.action_reports_default_unit_id ?? null

  const place_action_report_quantity_id = uuidv7()
  const draft = {
    place_action_report_quantity_id,
    place_action_report_id: actionReportId,
    ...(defaultUnitId ? { unit_id: defaultUnitId } : {}),
  }
  const cols = Object.keys(draft).join(', ')
  const vals = Object.keys(draft)
    .map((_, i) => `$${i + 1}`)
    .join(', ')
  await db.query(
    `INSERT INTO action_report_quantities (${cols}) VALUES (${vals})`,
    Object.values(draft),
  )

  store.set(addOperationAtom, {
    table: 'action_report_quantities',
    operation: 'insert',
    draft,
  })

  return place_action_report_quantity_id
}

export const createMessage = async () => {
  const db = store.get(pgliteDbAtom)!
  const message_id = uuidv7()
  const date = new Date()

  await db.query(`insert into messages (message_id, date) values ($1, $2)`, [
    message_id,
    date,
  ])

  store.set(addOperationAtom, {
    table: 'messages',
    operation: 'insert',
    draft: {
      message_id,
      date,
    },
  })

  return message_id
}

export const createWmsLayer = async ({ projectId }: { projectId: string }) => {
  const db = store.get(pgliteDbAtom)!
  const wms_layer_id = uuidv7()
  await db.query(
    `INSERT INTO wms_layers (wms_layer_id, project_id) VALUES ($1, $2)`,
    [wms_layer_id, projectId],
  )

  store.set(addOperationAtom, {
    table: 'wms_layers',
    operation: 'insert',
    draft: {
      wms_layer_id,
      project_id: projectId,
    },
  })

  return wms_layer_id
}

// tile layers always get their layer_presentation right away: background
// tile layers must render for viewers without write access, so choosing
// them in the Hintergrundkarte section stays pure view state
// fields: a known provider from the catalog arrives prefilled (template,
// attribution, offline policy) — see the add menu of the tile layers
export const createTileLayer = async ({
  projectId,
  fields = {},
}: {
  projectId: string
  fields?: Partial<TileLayersModel>
}) => {
  const db = store.get(pgliteDbAtom)!
  const tile_layer_id = uuidv7()
  const columns = ['tile_layer_id', 'project_id', ...Object.keys(fields)]
  await db.query(
    `INSERT INTO tile_layers (${columns.join(', ')}) VALUES (${columns
      .map((_, index) => `$${index + 1}`)
      .join(', ')})`,
    [tile_layer_id, projectId, ...Object.values(fields)],
  )

  store.set(addOperationAtom, {
    table: 'tile_layers',
    operation: 'insert',
    draft: {
      tile_layer_id,
      project_id: projectId,
      ...fields,
    },
  })

  const layer_presentation_id = uuidv7()
  await db.query(
    `INSERT INTO layer_presentations (layer_presentation_id, tile_layer_id, project_id) VALUES ($1, $2, $3)`,
    [layer_presentation_id, tile_layer_id, projectId],
  )

  store.set(addOperationAtom, {
    table: 'layer_presentations',
    operation: 'insert',
    draft: {
      layer_presentation_id,
      tile_layer_id,
      project_id: projectId,
      active: false,
      opacity_percent: 100,
      grayscale: false,
      transparent: true,
      max_zoom: 19,
      min_zoom: 0,
    },
  })

  return tile_layer_id
}

export const createVectorLayer = async ({
  projectId,
  type = null,
  ownTable = null,
  ownTableLevel = null,
  name = null,
  // a layer that draws a table view, with the view's plural names as its
  // labels (ensureOwnVectorLayers)
  tableViewId = null,
  labels = null,
  maxFeatures = 1000,
  skipOperationQueue = false, // system-managed layers shouldn't sync back to server
}: {
  projectId: string
  type?: string | null
  ownTable?: string | null
  ownTableLevel?: number | null
  name?: string | null
  tableViewId?: string | null
  labels?: {
    label_de?: string | null
    label_en?: string | null
    label_fr?: string | null
    label_it?: string | null
  } | null
  maxFeatures?: number
  skipOperationQueue?: boolean
}) => {
  const db = store.get(pgliteDbAtom)!

  // First check if vector_layer already exists (e.g., from sync).
  // Dedup by name — a NULL name never matches (NULL = NULL is not true), so
  // unnamed wfs/upload layers are always inserted.
  const existing = await db.query<{ vector_layer_id: string }>(
    `select * from vector_layers
     where project_id = $1 and name = $2`,
    [projectId, name],
  )

  if (existing?.rows?.[0]) {
    // Return existing record without queuing operation
    return existing.rows[0].vector_layer_id
  }

  // Create new vector_layer locally
  const vector_layer_id = uuidv7()
  const { label_de, label_en, label_fr, label_it } = labels ?? {}
  const values = [
    vector_layer_id,
    projectId,
    name,
    label_de ?? null,
    label_en ?? null,
    label_fr ?? null,
    label_it ?? null,
    type,
    ownTable,
    ownTableLevel,
    tableViewId,
    maxFeatures,
  ]
  const insert = `insert into vector_layers (vector_layer_id, project_id, name, label_de, label_en, label_fr, label_it, type, own_table, own_table_level, table_view_id, max_features)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       returning *`

  // Only queue operations if this is a user-created layer (not system-managed)
  if (skipOperationQueue) {
    // not synced: the display the insert trigger creates is all it gets
    await db.query(insert, values)
    return vector_layer_id
  }

  // The insert runs with electric.syncing set, so the insert trigger creates
  // no vector_layer_display. Such a row carries no operation: it never reaches
  // the server, where the trigger created the real one for the synced insert
  // — the layer ended up with two displays on the client that created it.
  // The display is created below, as a queued operation. (The server's copy
  // of the trigger creates none for a client's insert either.)
  await db.transaction(async (tx) => {
    await tx.exec(`SET LOCAL electric.syncing = 'true'`)
    await tx.query(insert, values)
  })

  store.set(addOperationAtom, {
    table: 'vector_layers',
    operation: 'insert',
    draft: {
      vector_layer_id,
      project_id: projectId,
      name,
      label_de: label_de ?? null,
      label_en: label_en ?? null,
      label_fr: label_fr ?? null,
      label_it: label_it ?? null,
      type,
      own_table: ownTable,
      own_table_level: ownTableLevel,
      table_view_id: tableViewId,
      max_features: maxFeatures,
    },
  })

  // The layer's display, as a queued operation
  await createVectorLayerDefaultDisplay(vector_layer_id)

  return vector_layer_id
}

// The one display a layer needs to be drawn: without a value, with the
// table's defaults — what the insert trigger used to create. A queued
// operation of its own: createVectorLayer queues the layer as another one.
// (createVectorLayerDisplay below adds a styled one from the display form.)
export const createVectorLayerDefaultDisplay = async (
  vectorLayerId: string,
) => {
  const db = store.get(pgliteDbAtom)!
  const vector_layer_display_id = uuidv7()
  await db.query(
    `insert into vector_layer_displays (vector_layer_display_id, vector_layer_id)
     values ($1, $2)`,
    [vector_layer_display_id, vectorLayerId],
  )
  store.set(addOperationAtom, {
    table: 'vector_layer_displays',
    operation: 'insert',
    draft: {
      vector_layer_display_id,
      vector_layer_id: vectorLayerId,
    },
  })
  return vector_layer_display_id
}

export const createWfsService = async ({
  projectId = null,
  url = null,
  version = null,
  info_formats = null,
  info_format = null,
  default_crs = null,
}: {
  projectId?: string | null
  url?: string | null
  version?: string | null
  info_formats?: string[] | null
  info_format?: string | null
  default_crs?: string | null
}) => {
  const db = store.get(pgliteDbAtom)!
  const wfs_service_id = uuidv7()
  const res = await db.query<WfsServices>(
    `insert into wfs_services (wfs_service_id, project_id, version, url, info_formats, info_format, default_crs) values ($1, $2, $3, $4, $5, $6, $7) returning *`,
    [
      wfs_service_id,
      projectId,
      version,
      url,
      info_formats,
      info_format,
      default_crs,
    ],
  )

  store.set(addOperationAtom, {
    table: 'wfs_services',
    operation: 'insert',
    draft: {
      wfs_service_id,
      project_id: projectId,
      version,
      url,
      info_formats,
      info_format,
      default_crs,
    },
  })

  // Return full row because FetchWfsCapabilities needs the object
  return res?.rows?.[0]
}

export const createWfsServiceLayer = async ({
  wfsServiceId,
  name = null,
  label = null,
}: {
  wfsServiceId: string
  name?: string | null
  label?: string | null
}) => {
  const db = store.get(pgliteDbAtom)!
  const wfs_service_layer_id = uuidv7()
  await db.query(
    `insert into wfs_service_layers (wfs_service_layer_id, wfs_service_id, name, label) values ($1, $2, $3, $4)`,
    [wfs_service_layer_id, wfsServiceId, name, label],
  )

  store.set(addOperationAtom, {
    table: 'wfs_service_layers',
    operation: 'insert',
    draft: {
      wfs_service_layer_id,
      wfs_service_id: wfsServiceId,
      name,
      label,
    },
  })

  return wfs_service_layer_id
}

export const createVectorLayerDisplay = async ({
  vectorLayerId = null,
  displayPropertyValue = null,
}: {
  vectorLayerId?: string | null
  displayPropertyValue?: string | null
}) => {
  const db = store.get(pgliteDbAtom)!
  const vector_layer_display_id = uuidv7()
  await db.query(
    `
    insert into vector_layer_displays 
    (vector_layer_display_id, vector_layer_id, display_property_value, marker_type, circle_marker_radius, marker_size, stroke, color, weight, line_cap, line_join, fill, fill_color, fill_opacity_percent, fill_rule)
    values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
  `,
    [
      vector_layer_display_id,
      vectorLayerId,
      displayPropertyValue,
      'circle',
      8,
      16,
      true,
      '#ff0000',
      3,
      'round',
      'round',
      true,
      '#ff0000',
      20,
      'evenodd',
    ],
  )

  store.set(addOperationAtom, {
    table: 'vector_layer_displays',
    operation: 'insert',
    draft: {
      vector_layer_display_id,
      vector_layer_id: vectorLayerId,
      display_property_value: displayPropertyValue,
      marker_type: 'circle',
      circle_marker_radius: 8,
      marker_size: 16,
      stroke: true,
      color: '#ff0000',
      weight: 3,
      line_cap: 'round',
      line_join: 'round',
      fill: true,
      fill_color: '#ff0000',
      fill_opacity_percent: 20,
      fill_rule: 'evenodd',
    },
  })

  return vector_layer_display_id
}

export const createLayerPresentation = async ({
  vectorLayerId = null,
  wmsLayerId = null,
  tileLayerId = null,
  active = false,
  // matches the schema default (layer_presentations.transparent): WMS tiles
  // without the base map shining through are opaque white rectangles
  transparent = true,
  skipOperationQueue = false, // system-managed table layers shouldn't sync back to server
}: {
  vectorLayerId?: string | null
  wmsLayerId?: string | null
  tileLayerId?: string | null
  active?: boolean
  transparent?: boolean
  skipOperationQueue?: boolean
} = {}) => {
  const db = store.get(pgliteDbAtom)!
  const layer_presentation_id = uuidv7()

  // Resolve project_id from the referenced layer table
  let projectId: string | null = null
  if (vectorLayerId) {
    const res = await db.query<{ project_id: string }>(
      `SELECT project_id FROM vector_layers WHERE vector_layer_id = $1`,
      [vectorLayerId],
    )
    projectId = res?.rows?.[0]?.project_id ?? null
  } else if (wmsLayerId) {
    const res = await db.query<{ project_id: string }>(
      `SELECT project_id FROM wms_layers WHERE wms_layer_id = $1`,
      [wmsLayerId],
    )
    projectId = res?.rows?.[0]?.project_id ?? null
  } else if (tileLayerId) {
    const res = await db.query<{ project_id: string }>(
      `SELECT project_id FROM tile_layers WHERE tile_layer_id = $1`,
      [tileLayerId],
    )
    projectId = res?.rows?.[0]?.project_id ?? null
  }

  await db.query(
    `
    INSERT INTO layer_presentations
    (layer_presentation_id, vector_layer_id, wms_layer_id, tile_layer_id, project_id, active, opacity_percent, grayscale, transparent, max_zoom, min_zoom)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
  `,
    [
      layer_presentation_id,
      vectorLayerId,
      wmsLayerId,
      tileLayerId,
      projectId,
      active,
      100,
      false,
      transparent,
      19,
      0,
    ],
  )

  // Only queue operation if this is not a system-managed layer
  if (!skipOperationQueue) {
    store.set(addOperationAtom, {
      table: 'layer_presentations',
      operation: 'insert',
      draft: {
        layer_presentation_id,
        vector_layer_id: vectorLayerId,
        wms_layer_id: wmsLayerId,
        tile_layer_id: tileLayerId,
        project_id: projectId,
        active,
        opacity_percent: 100,
        grayscale: false,
        transparent,
        max_zoom: 19,
        min_zoom: 0,
      },
    })
  }

  return layer_presentation_id
}

export const createWmsService = async ({
  projectId = null,
  url = null,
  image_formats = null,
  image_format = null,
  version = null,
  info_formats = null,
  info_format = null,
  default_crs = null,
}: {
  projectId?: string | null
  url?: string | null
  image_formats?: string[] | null
  image_format?: string | null
  version?: string | null
  info_formats?: string[] | null
  info_format?: string | null
  default_crs?: string | null
}) => {
  const db = store.get(pgliteDbAtom)!
  const wms_service_id = uuidv7()
  await db.query(
    `INSERT INTO wms_services (wms_service_id, project_id, version, url, image_formats, image_format, info_formats, info_format, default_crs) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      wms_service_id,
      projectId,
      version,
      url,
      image_formats,
      image_format,
      info_formats,
      info_format,
      default_crs,
    ],
  )

  store.set(addOperationAtom, {
    table: 'wms_services',
    operation: 'insert',
    draft: {
      wms_service_id,
      project_id: projectId,
      version,
      url,
      image_formats,
      image_format,
      info_formats,
      info_format,
      default_crs,
    },
  })

  return wms_service_id
}

// not in use - multiple insert used instead
export const createWmsServiceLayer = async ({
  wmsServiceId,
  name = null,
  label = null,
  queryable = null,
  legend_url = null,
  legend_image = null,
}: {
  wmsServiceId: string
  name?: string | null
  label?: string | null
  queryable?: boolean | null
  legend_url?: string | null
  legend_image?: string | null
}) => {
  const db = store.get(pgliteDbAtom)!
  const wms_service_layer_id = uuidv7()
  await db.query(
    `INSERT INTO wms_service_layers (wms_service_layer_id, wms_service_id, name, label, queryable, legend_url, legend_image) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      wms_service_layer_id,
      wmsServiceId,
      name,
      label,
      queryable,
      legend_url,
      legend_image,
    ],
  )

  store.set(addOperationAtom, {
    table: 'wms_service_layers',
    operation: 'insert',
    draft: {
      wms_service_layer_id,
      wms_service_id: wmsServiceId,
      name,
      label,
      queryable,
      legend_url,
      legend_image,
    },
  })

  return wms_service_layer_id
}

export const createChart = async ({
  projectId = null,
  subprojectId = null,
  placeId = null,
  forSubprojects,
}: {
  projectId?: string | null
  subprojectId?: string | null
  placeId?: string | null
  /** explicit for charts created on the project itself; defaults to template */
  forSubprojects?: boolean
}) => {
  const db = store.get(pgliteDbAtom)!
  const chart_id = uuidv7()
  // a chart created directly on the project defaults to being a template
  // offered in every subproject of the project
  const isForSubprojects =
    forSubprojects ?? (!!projectId && !subprojectId && !placeId)
  await db.query(
    `INSERT INTO charts (chart_id, project_id, subproject_id, place_id, for_subprojects) VALUES ($1, $2, $3, $4, $5)`,
    [chart_id, projectId, subprojectId, placeId, isForSubprojects],
  )

  store.set(addOperationAtom, {
    table: 'charts',
    operation: 'insert',
    draft: {
      chart_id,
      project_id: projectId,
      subproject_id: subprojectId,
      place_id: placeId,
      for_subprojects: isForSubprojects,
    },
  })

  return chart_id
}

export const createSubprojectReportDesign = async ({
  projectId,
}: {
  projectId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const subproject_report_design_id = uuidv7()

  // If no subproject_report_design in this project is active yet, set it active
  const existingRes = await db.query(
    `SELECT 1 FROM subproject_report_designs WHERE project_id = $1 AND active = TRUE LIMIT 1`,
    [projectId],
  )
  const active = existingRes.rows.length === 0

  await db.query(
    `INSERT INTO subproject_report_designs (subproject_report_design_id, project_id, active) VALUES ($1, $2, $3)
     ON CONFLICT (subproject_report_design_id) DO NOTHING`,
    [subproject_report_design_id, projectId, active],
  )

  store.set(addOperationAtom, {
    table: 'subproject_report_designs',
    operation: 'insert',
    draft: {
      subproject_report_design_id,
      project_id: projectId,
      active,
    },
  })

  return subproject_report_design_id
}

export const createProjectReportDesign = async ({
  projectId,
}: {
  projectId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const project_report_design_id = uuidv7()

  // If no project_report_design in this project is active yet, set it active
  const existingRes = await db.query(
    `SELECT 1 FROM project_report_designs WHERE project_id = $1 AND active = TRUE LIMIT 1`,
    [projectId],
  )
  const active = existingRes.rows.length === 0

  await db.query(
    `INSERT INTO project_report_designs (project_report_design_id, project_id, active) VALUES ($1, $2, $3)
     ON CONFLICT (project_report_design_id) DO NOTHING`,
    [project_report_design_id, projectId, active],
  )

  store.set(addOperationAtom, {
    table: 'project_report_designs',
    operation: 'insert',
    draft: {
      project_report_design_id,
      project_id: projectId,
      active,
    },
  })

  return project_report_design_id
}

export const createChartSubject = async ({ chartId }: { chartId: string }) => {
  const db = store.get(pgliteDbAtom)!
  const chart_subject_id = uuidv7()

  await db.query(
    `INSERT INTO chart_subjects (chart_subject_id, chart_id, type, stroke, fill, fill_graded, connect_nulls) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [chart_subject_id, chartId, 'monotone', '#FF0000', '#ffffff', true, true],
  )

  store.set(addOperationAtom, {
    table: 'chart_subjects',
    operation: 'insert',
    draft: {
      chart_subject_id,
      chart_id: chartId,
      type: 'monotone',
      stroke: '#FF0000',
      fill: '#ffffff',
      fill_graded: true,
      connect_nulls: true,
    },
  })

  return chart_subject_id
}

export const createObservationImport = async ({
  subprojectId,
}: {
  subprojectId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const observation_import_id = uuidv7()
  const date = new Date()

  await db.query(
    `INSERT INTO observation_imports (observation_import_id, subproject_id, geometry_method, crs, created_time, download_from_gbif) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (observation_import_id) DO NOTHING`,
    [
      observation_import_id,
      subprojectId,
      'coordinates',
      'EPSG:4326',
      date,
      false,
    ],
  )

  store.set(addOperationAtom, {
    table: 'observation_imports',
    operation: 'insert',
    draft: {
      observation_import_id,
      subproject_id: subprojectId,
      geometry_method: 'coordinates',
      crs: 'EPSG:4326',
      created_time: date,
      download_from_gbif: false,
    },
  })

  return observation_import_id
}

// no insert as this data is inserted in bulk
export const createObservation = ({
  observationImportId,
  data = null,
}: {
  observationImportId: string
  data?: Record<string, unknown> | null
}) => ({
  observation_id: uuidv7(),
  observation_import_id: observationImportId,
  data,
})

export const createQc = async () => {
  const db = store.get(pgliteDbAtom)!
  const qcs_id = uuidv7()
  await db.query(`insert into qcs (qcs_id) values ($1)`, [qcs_id])

  store.set(addOperationAtom, {
    table: 'qcs',
    operation: 'insert',
    draft: { qcs_id },
  })

  return qcs_id
}

export const createSubprojectQc = async ({
  subprojectId,
  qcId,
}: {
  subprojectId: string
  qcId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const qc_assignment_id = uuidv7()
  await db.query(
    `insert into qc_assignments (qc_assignment_id, subproject_id, qc_id) values ($1, $2, $3)`,
    [qc_assignment_id, subprojectId, qcId],
  )

  store.set(addOperationAtom, {
    table: 'qc_assignments',
    operation: 'insert',
    draft: { qc_assignment_id, subproject_id: subprojectId, qc_id: qcId },
  })

  return qc_assignment_id
}

export const createRootQcAssignments = async ({ qcId }: { qcId: string }) => {
  const db = store.get(pgliteDbAtom)!
  const qc_assignment_id = uuidv7()
  await db.query(
    `insert into qc_assignments (qc_assignment_id, qc_id) values ($1, $2)`,
    [qc_assignment_id, qcId],
  )

  store.set(addOperationAtom, {
    table: 'qc_assignments',
    operation: 'insert',
    draft: { qc_assignment_id, qc_id: qcId },
  })

  return qc_assignment_id
}

export const createProjectQcAssignments = async ({
  projectId,
  qcId,
}: {
  projectId: string
  qcId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const qc_assignment_id = uuidv7()
  await db.query(
    `insert into qc_assignments (qc_assignment_id, project_id, qc_id) values ($1, $2, $3)`,
    [qc_assignment_id, projectId, qcId],
  )

  store.set(addOperationAtom, {
    table: 'qc_assignments',
    operation: 'insert',
    draft: { qc_assignment_id, project_id: projectId, qc_id: qcId },
  })

  return qc_assignment_id
}

export const createProjectQcAssignmentsForProjectQc = async ({
  projectId,
  subprojectId,
  projectQcId,
}: {
  projectId?: string
  subprojectId?: string
  projectQcId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const project_qc_assignment_id = uuidv7()
  await db.query(
    `insert into project_qc_assignments (project_qc_assignment_id, project_id, subproject_id, project_qc_id) values ($1, $2, $3, $4)`,
    [
      project_qc_assignment_id,
      projectId ?? null,
      subprojectId ?? null,
      projectQcId,
    ],
  )

  store.set(addOperationAtom, {
    table: 'project_qc_assignments',
    operation: 'insert',
    draft: {
      project_qc_assignment_id,
      project_id: projectId ?? null,
      subproject_id: subprojectId ?? null,
      project_qc_id: projectQcId,
    },
  })

  return project_qc_assignment_id
}

export const createRootExportAssignment = async ({
  exportsId,
}: {
  exportsId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const export_assignment_id = uuidv7()
  await db.query(
    `insert into export_assignments (export_assignment_id, exports_id) values ($1, $2)`,
    [export_assignment_id, exportsId],
  )

  store.set(addOperationAtom, {
    table: 'export_assignments',
    operation: 'insert',
    draft: { export_assignment_id, exports_id: exportsId },
  })

  return export_assignment_id
}

export const createProjectExportAssignment = async ({
  projectId,
  exportsId,
}: {
  projectId: string
  exportsId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const export_assignment_id = uuidv7()
  await db.query(
    `insert into export_assignments (export_assignment_id, project_id, exports_id) values ($1, $2, $3)`,
    [export_assignment_id, projectId, exportsId],
  )

  store.set(addOperationAtom, {
    table: 'export_assignments',
    operation: 'insert',
    draft: {
      export_assignment_id,
      project_id: projectId,
      exports_id: exportsId,
    },
  })

  return export_assignment_id
}

export const createSubprojectExportAssignment = async ({
  subprojectId,
  exportsId,
}: {
  subprojectId: string
  exportsId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const export_assignment_id = uuidv7()
  await db.query(
    `insert into export_assignments (export_assignment_id, subproject_id, exports_id) values ($1, $2, $3)`,
    [export_assignment_id, subprojectId, exportsId],
  )

  store.set(addOperationAtom, {
    table: 'export_assignments',
    operation: 'insert',
    draft: {
      export_assignment_id,
      subproject_id: subprojectId,
      exports_id: exportsId,
    },
  })

  return export_assignment_id
}

export const createProjectExportAssignmentForProjectExport = async ({
  projectId,
  subprojectId,
  projectExportsId,
}: {
  projectId?: string
  subprojectId?: string
  projectExportsId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const project_export_assignment_id = uuidv7()
  await db.query(
    `insert into project_export_assignments (project_export_assignment_id, project_id, subproject_id, project_exports_id) values ($1, $2, $3, $4)`,
    [
      project_export_assignment_id,
      projectId ?? null,
      subprojectId ?? null,
      projectExportsId,
    ],
  )

  store.set(addOperationAtom, {
    table: 'project_export_assignments',
    operation: 'insert',
    draft: {
      project_export_assignment_id,
      project_id: projectId ?? null,
      subproject_id: subprojectId ?? null,
      project_exports_id: projectExportsId,
    },
  })

  return project_export_assignment_id
}

export const createExport = async () => {
  const db = store.get(pgliteDbAtom)!
  const exports_id = uuidv7()
  await db.query(`insert into exports (exports_id) values ($1)`, [exports_id])

  store.set(addOperationAtom, {
    table: 'exports',
    operation: 'insert',
    draft: { exports_id },
  })

  return exports_id
}

export const createProjectExport = async ({
  projectId,
}: {
  projectId: string
}) => {
  const db = store.get(pgliteDbAtom)!
  const project_exports_id = uuidv7()
  await db.query(
    `insert into project_exports (project_exports_id, project_id) values ($1, $2)`,
    [project_exports_id, projectId],
  )

  store.set(addOperationAtom, {
    table: 'project_exports',
    operation: 'insert',
    draft: { project_exports_id, project_id: projectId },
  })

  return project_exports_id
}
