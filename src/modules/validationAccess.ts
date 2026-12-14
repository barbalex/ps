// Keep the tables visible to PGlite live queries: appointing or revoking a
// validator, or changing their ordinary scope, must update an open form.
const member = (userId: string) =>
  `pu.project_user_id IN (SELECT project_user_id FROM user_project_user_ids(${userId}))`

export const configureValidationSql = `
  SELECT EXISTS (
    SELECT FROM project_users pu JOIN project_roles pr USING (project_id, project_user_id)
    WHERE pu.project_id = $1 AND (pu.is_validator OR pr.role >= 'design') AND ${member('$2')}
  ) AS allowed`

export const validatePlaceAllowedSql = (placeId: string, userId: string) => `
  EXISTS (
    SELECT FROM places p JOIN subprojects s USING (subproject_id)
    JOIN project_users pu USING (project_id)
    LEFT JOIN project_roles pr USING (project_id, project_user_id)
    LEFT JOIN subproject_roles sr USING (subproject_id, project_user_id)
    LEFT JOIN place_roles plr USING (place_id, project_user_id)
    WHERE p.place_id = ${placeId} AND ${member(userId)}
      AND (pr.role >= 'design' OR sr.role >= 'design' OR plr.role >= 'design'
        OR (pu.is_validator AND pr.role IS NOT NULL AND sr.role IS NOT NULL AND plr.role IS NOT NULL))
  )`

export const validatePlaceSql = `SELECT ${validatePlaceAllowedSql('$1', '$2')} AS allowed`

export const validateSubprojectAllowedSql = (
  subprojectId: string,
  userId: string,
) => `
  EXISTS (
    SELECT FROM subprojects s JOIN project_users pu USING (project_id)
    LEFT JOIN project_roles pr USING (project_id, project_user_id)
    LEFT JOIN subproject_roles sr USING (subproject_id, project_user_id)
    WHERE s.subproject_id = ${subprojectId} AND ${member(userId)}
      AND (pr.role >= 'design' OR sr.role >= 'design'
        OR (pu.is_validator AND pr.role IS NOT NULL AND sr.role IS NOT NULL))
  )`
export const validateSubprojectSql = `SELECT ${validateSubprojectAllowedSql('$1', '$2')} AS allowed`
export const validateGoalSql = `SELECT ${validateSubprojectAllowedSql('(SELECT subproject_id FROM goals WHERE goal_id = $1)', '$2')} AS allowed`

export const validateObservationAllowedSql = (
  observationId: string,
  userId: string,
) => `
  EXISTS (
    SELECT FROM observations o JOIN observation_imports oi USING (observation_import_id)
    JOIN subprojects s USING (subproject_id) JOIN project_users pu USING (project_id)
    JOIN project_roles pr USING (project_id, project_user_id)
    JOIN subproject_roles sr USING (subproject_id, project_user_id)
    WHERE o.observation_id = ${observationId} AND ${member(userId)}
      AND (pu.is_validator OR sr.role >= 'write-all' OR pr.role >= 'write-all')
      AND (o.place_id IS NULL OR EXISTS (SELECT FROM place_roles plr
        WHERE plr.place_id = o.place_id AND plr.project_user_id = pu.project_user_id))
  )`

export const validateObservationSql = `SELECT ${validateObservationAllowedSql('$1', '$2')} AS allowed`

export const validationSettings = [
  'validate_places',
  'validate_checks',
  'validate_actions',
  'validate_check_reports',
  'validate_action_reports',
  'validate_table_views',
] as const
export type ValidationSetting = (typeof validationSettings)[number]
export const projectValidationSettings = [
  'validate_observations',
  'validate_goals',
  'validate_goal_reports',
  'validate_subproject_reports',
] as const
export type ProjectValidationSetting =
  (typeof projectValidationSettings)[number]

export const offerValidationSetupSql = `
  SELECT (SELECT count(*) FROM project_users WHERE project_id = $1 AND is_validator) = 1
    AND NOT validate_observations
    AND NOT EXISTS (SELECT FROM ps_validation.scopes WHERE project_id = $1) AS offer
  FROM projects WHERE project_id = $1`

export const validationKeys = {
  places: 'place_id',
  checks: 'check_id',
  actions: 'action_id',
  check_reports: 'place_check_report_id',
  action_reports: 'place_action_report_id',
  goals: 'goal_id',
  goal_reports: 'goal_report_id',
  subproject_reports: 'subproject_report_id',
  observations: 'observation_id',
} as const
export type ValidationTable = keyof typeof validationKeys
export const validationStates = [
  'to_validate',
  'validated',
  'returned',
] as const
export type ValidationState = (typeof validationStates)[number]

// The states the navigation tree marks: work waiting for the validator, and
// work handed back to its editors. Validated rows are not marked.
export type ValidationMark = 'to_validate' | 'returned' | null

// Yields the row's state when it is open and the row is (still) in scope.
export const validationMarkSql = (
  table: ValidationTable,
  alias: string = table,
) =>
  `CASE WHEN ${alias}.validation_state IN ('to_validate', 'returned') AND EXISTS (SELECT FROM ps_validation.records vr
     WHERE vr.table_name = '${table}' AND vr.row_id = ${alias}.${validationKeys[table]})
   THEN ${alias}.validation_state END`

export type SubprojectValidationTable =
  'goals' | 'goal_reports' | 'subproject_reports'
export type PlaceChildValidationTable =
  'checks' | 'actions' | 'check_reports' | 'action_reports'

// A place's checks, actions or reports awaiting validation or returned,
// optionally only those of a view. Like a folder's other counts they ignore
// user filters.
export const placeValidationCountsSql = (
  table: PlaceChildValidationTable,
  placeId: string | undefined,
  viewFilter = '',
) =>
  `SELECT count(*) FILTER (WHERE vr.validation_state = 'to_validate')::int AS to_validate,
     count(*) FILTER (WHERE vr.validation_state = 'returned')::int AS returned
   FROM ps_validation.records vr
   WHERE vr.table_name = '${table}' AND vr.place_id = '${placeId}'
     AND vr.validation_state IN ('to_validate', 'returned')${
       viewFilter ?
         ` AND vr.row_id IN (SELECT ${validationKeys[table]} FROM ${table} WHERE place_id = '${placeId}' AND (${viewFilter}))`
       : ''
     }`

// A folder's open validations: rendered as icons with counts.
export type ValidationCounts = { toValidate: number; returned: number }
