import {
  datedTables,
  projectOrderColumn,
  type ProjectOrderRow,
} from './rowOrder.ts'

export type ValidationScope = {
  id: string
  table_name:
    | 'places'
    | 'checks'
    | 'actions'
    | 'check_reports'
    | 'action_reports'
    | 'observations'
    | 'goals'
    | 'goal_reports'
    | 'subproject_reports'
  view_id: string | null
  filter: unknown
  level: 0 | 1 | 2
  name: string | null
  project_type: string | null
}

export const withValidationScopeNavs = <
  Nav extends { id: string },
  ScopeNav extends Pick<ValidationScope, 'table_name' | 'view_id'>,
>(
  navs: Nav[],
  scopes: ScopeNav[],
): (Nav | ScopeNav)[] => {
  const follows = (scope: ScopeNav) => {
    // Place scopes list children, not the current place's single-row views.
    if (scope.table_name === 'places') return 'places'
    if (scope.view_id) return `table-views/${scope.view_id}/${scope.table_name}`
    if (scope.table_name === 'observations') return 'observations-not-to-assign'
    if (
      scope.table_name === 'goal_reports' ||
      scope.table_name === 'subproject_reports'
    )
      return 'reports'
    return scope.table_name.replace('_', '-')
  }
  return [
    ...navs.flatMap<Nav | ScopeNav>((nav) => [
      nav,
      ...scopes.filter((scope) => follows(scope) === nav.id),
    ]),
  ]
}

// SQL placeholders, not URL values. Parent is a place or goal; null at subproject level.
export const validationScopeCtes = (
  subproject: string,
  parent: string,
  language: string,
) => `
  context AS (
    SELECT s.project_id, pr.type AS project_type, pr.validate_observations, pr.occurrences,
      pr.validate_goals, pr.validate_goal_reports, pr.validate_subproject_reports,
      pr.goals, pr.subproject_reports, g.goal_id,
      coalesce(p.level, 0) AS level
    FROM subprojects s JOIN projects pr USING (project_id)
    LEFT JOIN places p ON p.place_id = ${parent}::uuid AND p.subproject_id = s.subproject_id
    LEFT JOIN goals g ON g.goal_id = ${parent}::uuid AND g.subproject_id = s.subproject_id
    WHERE s.subproject_id = ${subproject}
      AND (${parent}::uuid IS NULL OR p.place_id IS NOT NULL OR g.goal_id IS NOT NULL)
  ),
  tables AS (
    SELECT pl.*, context.project_type, k.table_name, k.enabled, k.active
    FROM context JOIN place_levels pl ON pl.project_id = context.project_id
    CROSS JOIN LATERAL (VALUES
      ('places', pl.validate_places, true),
      ('checks', pl.validate_checks, pl.checks),
      ('actions', pl.validate_actions, pl.actions),
      ('check_reports', pl.validate_check_reports, pl.check_reports),
      ('action_reports', pl.validate_action_reports, pl.action_reports)
    ) k(table_name, enabled, active)
    WHERE context.goal_id IS NULL AND pl.level = context.level + CASE WHEN k.table_name = 'places' THEN 1 ELSE 0 END
  ),
  validation_scopes AS (
    SELECT t.table_name AS id, t.table_name, NULL::uuid AS view_id, NULL::jsonb AS filter,
      t.level, t.project_type,
      CASE WHEN t.table_name = 'places'
        THEN coalesce(to_jsonb(t)->>('name_plural_' || ${language}::text), t.name_plural_de) END AS name,
      0 AS sort
    FROM tables t WHERE t.enabled AND t.active
    UNION ALL
    SELECT tv.table_view_id::text, t.table_name, tv.table_view_id, tv.filter, t.level, t.project_type,
      coalesce(to_jsonb(tv)->>('name_plural_' || ${language}::text), tv.name_plural_de,
        to_jsonb(tv)->>('name_singular_' || ${language}::text), tv.name_singular_de, tv.label),
      coalesce(tv.sort, 0) + 1
    FROM tables t JOIN table_views tv ON tv.project_id = t.project_id AND tv.table_name = t.table_name
    WHERE t.table_views->tv.table_view_id::text = 'true'::jsonb
      AND (t.enabled OR t.validate_table_views->tv.table_view_id::text = 'true'::jsonb)
      AND NOT EXISTS (
        SELECT FROM jsonb_array_elements(coalesce(tv.filter, '[]'::jsonb)) g,
          jsonb_object_keys(g) k WHERE starts_with(k, 'validation_')
      )
    UNION ALL
    SELECT 'observations', 'observations', NULL::uuid, NULL::jsonb, 1, project_type, NULL::text, 0
    FROM context WHERE level = 0 AND goal_id IS NULL AND validate_observations AND occurrences IS DISTINCT FROM false
    UNION ALL
    SELECT k.table_name, k.table_name, NULL::uuid, NULL::jsonb, 0, project_type, NULL::text, 0
    FROM context CROSS JOIN LATERAL (VALUES
      ('goals', validate_goals AND goals IS DISTINCT FROM false AND goal_id IS NULL),
      ('subproject_reports', validate_subproject_reports AND subproject_reports IS DISTINCT FROM false AND goal_id IS NULL),
      ('goal_reports', validate_goal_reports AND goals IS DISTINCT FROM false AND goal_id IS NOT NULL)
    ) k(table_name, enabled) WHERE level = 0 AND k.enabled
  )`

// Callers join rows as p/c/a/cr/ar/gr and their scope records as vr.
export const validationScopeMatchesSql = (parent: string) => `
  scope.table_name = vr.table_name AND (vr.table_name IN ('observations','goals','subproject_reports')
  OR (vr.table_name = 'goal_reports' AND gr.goal_id = ${parent}::uuid)
  OR (scope.level = p.level
  AND CASE WHEN vr.table_name = 'places'
    THEN p.parent_id IS NOT DISTINCT FROM ${parent}::uuid
    ELSE p.place_id = ${parent}::uuid END
  AND CASE vr.table_name
    WHEN 'places' THEN ps_validation.matches_row(p, scope.filter)
    WHEN 'checks' THEN ps_validation.matches_row(c, scope.filter)
    WHEN 'actions' THEN ps_validation.matches_row(a, scope.filter)
    WHEN 'check_reports' THEN ps_validation.matches_row(cr, scope.filter)
    WHEN 'action_reports' THEN ps_validation.matches_row(ar, scope.filter)
    ELSE false END))`

// $1 subproject, $2 containing place or goal (null at subproject level), $3 language.
export const validationScopeNavSql = `
  WITH ${validationScopeCtes('$1', '$2', '$3')}
  SELECT scope.*, (
    SELECT count(*)::int FROM ps_validation.records vr
    LEFT JOIN places p ON p.place_id = vr.place_id
    LEFT JOIN checks c ON vr.table_name = 'checks' AND c.check_id = vr.row_id
    LEFT JOIN actions a ON vr.table_name = 'actions' AND a.action_id = vr.row_id
    LEFT JOIN check_reports cr ON vr.table_name = 'check_reports'
      AND cr.place_check_report_id = vr.row_id
    LEFT JOIN action_reports ar ON vr.table_name = 'action_reports'
      AND ar.place_action_report_id = vr.row_id
    LEFT JOIN goal_reports gr ON vr.table_name = 'goal_reports' AND gr.goal_report_id = vr.row_id
    WHERE vr.subproject_id = $1 AND vr.validation_state IN ('to_validate', 'returned')
      AND ${validationScopeMatchesSql('$2')}
  ) AS count FROM validation_scopes scope
  ORDER BY level, table_name, sort, name, id`

export type ValidationScopeOrder = Pick<
  ValidationScope,
  'table_name' | 'view_id'
> & {
  place_order_by: string | null
  places_order_by: unknown
  order_by: unknown
  label_recipe: unknown
  label_by: unknown
} & ProjectOrderRow

// The nav's three parameters, then $4 scope id.
export const validationScopeOrderSql = `
  WITH ${validationScopeCtes('$1', '$2', '$3')}
  SELECT scope.table_name, scope.view_id, pl.order_by AS place_order_by,
    pr.places_order_by, tv.order_by, tv.label_recipe, tv.label_by,
    ${datedTables.map((table) => `pr.${projectOrderColumn(table)}`).join(', ')}
  FROM validation_scopes scope
  CROSS JOIN context
  JOIN projects pr ON pr.project_id = context.project_id
  LEFT JOIN place_levels pl ON pl.project_id = pr.project_id AND pl.level = scope.level
  LEFT JOIN table_views tv ON tv.table_view_id = scope.view_id
  WHERE scope.id = $4`
