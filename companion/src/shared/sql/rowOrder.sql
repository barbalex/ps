-- Existing databases, including local clients. History mirrors the current
-- tables; pg_partman also needs the columns on its partition templates.
ALTER TABLE place_levels ADD COLUMN IF NOT EXISTS order_by text;
ALTER TABLE table_views ADD COLUMN IF NOT EXISTS order_by text;
ALTER TABLE IF EXISTS place_levels_history ADD COLUMN IF NOT EXISTS order_by text;
ALTER TABLE IF EXISTS table_views_history ADD COLUMN IF NOT EXISTS order_by text;
ALTER TABLE IF EXISTS partman.template_public_place_levels_history ADD COLUMN IF NOT EXISTS order_by text;
ALTER TABLE IF EXISTS partman.template_public_table_views_history ADD COLUMN IF NOT EXISTS order_by text;

-- The order of a project's dated collections, designed on the project
-- (04_createTables.sql): the newest row on top where a column is null
ALTER TABLE projects ADD COLUMN IF NOT EXISTS checks_order_by text DEFAULT NULL;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS actions_order_by text DEFAULT NULL;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS goals_order_by text DEFAULT NULL;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS goal_reports_order_by text DEFAULT NULL;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS check_reports_order_by text DEFAULT NULL;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS action_reports_order_by text DEFAULT NULL;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS subproject_reports_order_by text DEFAULT NULL;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS project_reports_order_by text DEFAULT NULL;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS observations_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS projects_history ADD COLUMN IF NOT EXISTS checks_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS projects_history ADD COLUMN IF NOT EXISTS actions_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS projects_history ADD COLUMN IF NOT EXISTS goals_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS projects_history ADD COLUMN IF NOT EXISTS goal_reports_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS projects_history ADD COLUMN IF NOT EXISTS check_reports_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS projects_history ADD COLUMN IF NOT EXISTS action_reports_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS projects_history ADD COLUMN IF NOT EXISTS subproject_reports_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS projects_history ADD COLUMN IF NOT EXISTS project_reports_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS projects_history ADD COLUMN IF NOT EXISTS observations_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS partman.template_public_projects_history ADD COLUMN IF NOT EXISTS checks_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS partman.template_public_projects_history ADD COLUMN IF NOT EXISTS actions_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS partman.template_public_projects_history ADD COLUMN IF NOT EXISTS goals_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS partman.template_public_projects_history ADD COLUMN IF NOT EXISTS goal_reports_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS partman.template_public_projects_history ADD COLUMN IF NOT EXISTS check_reports_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS partman.template_public_projects_history ADD COLUMN IF NOT EXISTS action_reports_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS partman.template_public_projects_history ADD COLUMN IF NOT EXISTS subproject_reports_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS partman.template_public_projects_history ADD COLUMN IF NOT EXISTS project_reports_order_by text DEFAULT NULL;
ALTER TABLE IF EXISTS partman.template_public_projects_history ADD COLUMN IF NOT EXISTS observations_order_by text DEFAULT NULL;
