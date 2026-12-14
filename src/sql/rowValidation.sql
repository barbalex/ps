-- Validation for field records. New rows are enrolled by the
-- server according to the project and place-level configuration; clients cannot choose
-- the initial state or forge who made a validation decision.

ALTER TABLE project_users ADD COLUMN IF NOT EXISTS is_validator boolean NOT NULL DEFAULT false;
ALTER TABLE IF EXISTS project_users_history ADD COLUMN IF NOT EXISTS is_validator boolean NOT NULL DEFAULT false;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS validate_observations boolean NOT NULL DEFAULT false;
ALTER TABLE IF EXISTS projects_history ADD COLUMN IF NOT EXISTS validate_observations boolean NOT NULL DEFAULT false;

DO $$
DECLARE
  t text;
  relation regclass;
BEGIN
  FOREACH t IN ARRAY ARRAY['projects', 'projects_history', 'partman.template_public_projects_history'] LOOP
    relation := to_regclass(t);
    IF relation IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %s
        ADD COLUMN IF NOT EXISTS validate_goals boolean NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS validate_goal_reports boolean NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS validate_subproject_reports boolean NOT NULL DEFAULT false', relation);
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['goals', 'goal_reports', 'subproject_reports'] LOOP
    FOREACH relation IN ARRAY ARRAY[to_regclass(t), to_regclass(t || '_history'),
      to_regclass('partman.template_public_' || t || '_history')] LOOP
      IF relation IS NOT NULL THEN
        EXECUTE format('ALTER TABLE %s
          ADD COLUMN IF NOT EXISTS validation_state text,
          ADD COLUMN IF NOT EXISTS validation_comment text,
          ADD COLUMN IF NOT EXISTS validation_by text,
          ADD COLUMN IF NOT EXISTS validation_at timestamptz', relation);
      END IF;
    END LOOP;
  END LOOP;
END
$$;

DO $$
DECLARE
  t text;
  relation_name text;
  relation regclass;
BEGIN
  FOREACH t IN ARRAY ARRAY['places', 'checks', 'actions', 'check_reports',
    'action_reports', 'observations', 'goals', 'goal_reports', 'subproject_reports'] LOOP
    FOREACH relation_name IN ARRAY ARRAY[t, t || '_history',
      'partman.template_public_' || t || '_history'] LOOP
      relation := to_regclass(relation_name);
      IF relation IS NOT NULL THEN
        EXECUTE format('ALTER TABLE %s
          ADD COLUMN IF NOT EXISTS validation_discussion jsonb NOT NULL DEFAULT ''[]''::jsonb
          CHECK (jsonb_typeof(validation_discussion) = ''array'')', relation);
      END IF;
    END LOOP;
  END LOOP;
END
$$;

-- Outputs that can leave out records waiting for a decision (phase 3): a
-- chart and a published collection carry the choice. History tables and their
-- partman templates are created LIKE the live tables and need the column too,
-- or the versioning trigger breaks on the next update
DO $$
DECLARE
  t text;
  relation regclass;
BEGIN
  FOREACH t IN ARRAY ARRAY['charts', 'vector_layer_publications'] LOOP
    FOREACH relation IN ARRAY ARRAY[to_regclass(t), to_regclass(t || '_history'),
      to_regclass('partman.template_public_' || t || '_history')] LOOP
      IF relation IS NOT NULL THEN
        EXECUTE format('ALTER TABLE %s
          ADD COLUMN IF NOT EXISTS validated_only boolean NOT NULL DEFAULT false', relation);
      END IF;
    END LOOP;
  END LOOP;
END
$$;

ALTER TABLE place_levels
  ADD COLUMN IF NOT EXISTS validate_table_views jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS validate_places boolean NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS validate_checks boolean NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS validate_actions boolean NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS validate_check_reports boolean NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS validate_action_reports boolean NOT NULL DEFAULT FALSE;

ALTER TABLE places
  ADD COLUMN IF NOT EXISTS validation_state text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_comment text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_by text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_at timestamptz DEFAULT NULL;

ALTER TABLE checks
  ADD COLUMN IF NOT EXISTS validation_state text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_comment text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_by text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_at timestamptz DEFAULT NULL;

ALTER TABLE actions
  ADD COLUMN IF NOT EXISTS validation_state text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_comment text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_by text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_at timestamptz DEFAULT NULL;

ALTER TABLE check_reports
  ADD COLUMN IF NOT EXISTS validation_state text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_comment text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_by text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_at timestamptz DEFAULT NULL;

ALTER TABLE action_reports
  ADD COLUMN IF NOT EXISTS validation_state text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_comment text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_by text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_at timestamptz DEFAULT NULL;

ALTER TABLE IF EXISTS place_levels_history
  ADD COLUMN IF NOT EXISTS validate_table_views jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS validate_places boolean NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS validate_checks boolean NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS validate_actions boolean NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS validate_check_reports boolean NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS validate_action_reports boolean NOT NULL DEFAULT FALSE;
ALTER TABLE IF EXISTS places_history
  ADD COLUMN IF NOT EXISTS validation_state text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_comment text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_by text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_at timestamptz DEFAULT NULL;
ALTER TABLE IF EXISTS checks_history
  ADD COLUMN IF NOT EXISTS validation_state text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_comment text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_by text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_at timestamptz DEFAULT NULL;
ALTER TABLE IF EXISTS actions_history
  ADD COLUMN IF NOT EXISTS validation_state text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_comment text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_by text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_at timestamptz DEFAULT NULL;
ALTER TABLE IF EXISTS check_reports_history
  ADD COLUMN IF NOT EXISTS validation_state text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_comment text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_by text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_at timestamptz DEFAULT NULL;
ALTER TABLE IF EXISTS action_reports_history
  ADD COLUMN IF NOT EXISTS validation_state text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_comment text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_by text DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS validation_at timestamptz DEFAULT NULL;

ALTER TABLE observations
  ADD COLUMN IF NOT EXISTS validation_state text,
  ADD COLUMN IF NOT EXISTS validation_comment text,
  ADD COLUMN IF NOT EXISTS validation_by text,
  ADD COLUMN IF NOT EXISTS validation_at timestamptz;
ALTER TABLE IF EXISTS observations_history
  ADD COLUMN IF NOT EXISTS validation_state text,
  ADD COLUMN IF NOT EXISTS validation_comment text,
  ADD COLUMN IF NOT EXISTS validation_by text,
  ADD COLUMN IF NOT EXISTS validation_at timestamptz;

DO $$
DECLARE
  v_table text;
  v_columns text;
BEGIN
  IF to_regnamespace('partman') IS NULL THEN
    RETURN;
  END IF;

  FOR v_table, v_columns IN
    SELECT * FROM (VALUES
      ('template_public_project_users_history', 'is_validator boolean NOT NULL DEFAULT false'),
      ('template_public_projects_history', 'validate_observations boolean NOT NULL DEFAULT false'),
      ('template_public_place_levels_history', 'validate_places boolean NOT NULL DEFAULT FALSE, ADD COLUMN IF NOT EXISTS validate_checks boolean NOT NULL DEFAULT FALSE, ADD COLUMN IF NOT EXISTS validate_actions boolean NOT NULL DEFAULT FALSE, ADD COLUMN IF NOT EXISTS validate_table_views jsonb NOT NULL DEFAULT ''{}'', ADD COLUMN IF NOT EXISTS validate_check_reports boolean NOT NULL DEFAULT FALSE, ADD COLUMN IF NOT EXISTS validate_action_reports boolean NOT NULL DEFAULT FALSE'),
      ('template_public_observations_history', 'validation_state text, ADD COLUMN IF NOT EXISTS validation_comment text, ADD COLUMN IF NOT EXISTS validation_by text, ADD COLUMN IF NOT EXISTS validation_at timestamptz'),
      ('template_public_places_history', 'validation_state text DEFAULT NULL, ADD COLUMN IF NOT EXISTS validation_comment text DEFAULT NULL, ADD COLUMN IF NOT EXISTS validation_by text DEFAULT NULL, ADD COLUMN IF NOT EXISTS validation_at timestamptz DEFAULT NULL'),
      ('template_public_checks_history', 'validation_state text DEFAULT NULL, ADD COLUMN IF NOT EXISTS validation_comment text DEFAULT NULL, ADD COLUMN IF NOT EXISTS validation_by text DEFAULT NULL, ADD COLUMN IF NOT EXISTS validation_at timestamptz DEFAULT NULL'),
      ('template_public_actions_history', 'validation_state text DEFAULT NULL, ADD COLUMN IF NOT EXISTS validation_comment text DEFAULT NULL, ADD COLUMN IF NOT EXISTS validation_by text DEFAULT NULL, ADD COLUMN IF NOT EXISTS validation_at timestamptz DEFAULT NULL'),
      ('template_public_check_reports_history', 'validation_state text DEFAULT NULL, ADD COLUMN IF NOT EXISTS validation_comment text DEFAULT NULL, ADD COLUMN IF NOT EXISTS validation_by text DEFAULT NULL, ADD COLUMN IF NOT EXISTS validation_at timestamptz DEFAULT NULL'),
      ('template_public_action_reports_history', 'validation_state text DEFAULT NULL, ADD COLUMN IF NOT EXISTS validation_comment text DEFAULT NULL, ADD COLUMN IF NOT EXISTS validation_by text DEFAULT NULL, ADD COLUMN IF NOT EXISTS validation_at timestamptz DEFAULT NULL')
    ) AS templates(table_name, columns_sql)
  LOOP
    IF to_regclass(format('partman.%I', v_table)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE partman.%I ADD COLUMN IF NOT EXISTS %s', v_table, v_columns);
    END IF;
  END LOOP;
END
$$;

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['places', 'checks', 'actions', 'check_reports', 'action_reports', 'observations',
    'goals', 'goal_reports', 'subproject_reports']
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conrelid = format('public.%I', v_table)::regclass
        AND conname = format('%s_validation_state_check', v_table)
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (validation_state IS NULL OR validation_state IN (''to_validate'', ''validated'', ''returned''))',
        v_table,
        format('%s_validation_state_check', v_table)
      );
    END IF;
  END LOOP;
END
$$;

CREATE INDEX IF NOT EXISTS places_to_validate_subproject_idx
  ON places (subproject_id) WHERE validation_state = 'to_validate';
CREATE INDEX IF NOT EXISTS checks_to_validate_place_idx
  ON checks (place_id) WHERE validation_state = 'to_validate';
CREATE INDEX IF NOT EXISTS actions_to_validate_place_idx
  ON actions (place_id) WHERE validation_state = 'to_validate';
CREATE INDEX IF NOT EXISTS check_reports_to_validate_place_idx
  ON check_reports (place_id) WHERE validation_state = 'to_validate';
CREATE INDEX IF NOT EXISTS action_reports_to_validate_place_idx
  ON action_reports (place_id) WHERE validation_state = 'to_validate';
CREATE INDEX IF NOT EXISTS observations_to_validate_import_idx
  ON observations (observation_import_id) WHERE validation_state = 'to_validate';
CREATE INDEX IF NOT EXISTS goals_to_validate_subproject_idx
  ON goals (subproject_id) WHERE validation_state = 'to_validate';
CREATE INDEX IF NOT EXISTS goal_reports_to_validate_goal_idx
  ON goal_reports (goal_id) WHERE validation_state = 'to_validate';
CREATE INDEX IF NOT EXISTS subproject_reports_to_validate_subproject_idx
  ON subproject_reports (subproject_id) WHERE validation_state = 'to_validate';

COMMENT ON COLUMN places.validation_state IS 'NULL when validation is off; otherwise to_validate, validated or returned.';
COMMENT ON COLUMN places.validation_comment IS 'Comment from the most recent validation decision.';
COMMENT ON COLUMN places.validation_by IS 'Email of the user who made the most recent validation decision.';
COMMENT ON COLUMN places.validation_at IS 'Time of the most recent validation decision.';
COMMENT ON COLUMN checks.validation_state IS 'NULL when validation is off; otherwise to_validate, validated or returned.';
COMMENT ON COLUMN checks.validation_comment IS 'Comment from the most recent validation decision.';
COMMENT ON COLUMN checks.validation_by IS 'Email of the user who made the most recent validation decision.';
COMMENT ON COLUMN checks.validation_at IS 'Time of the most recent validation decision.';
COMMENT ON COLUMN actions.validation_state IS 'NULL when validation is off; otherwise to_validate, validated or returned.';
COMMENT ON COLUMN actions.validation_comment IS 'Comment from the most recent validation decision.';
COMMENT ON COLUMN actions.validation_by IS 'Email of the user who made the most recent validation decision.';
COMMENT ON COLUMN actions.validation_at IS 'Time of the most recent validation decision.';
COMMENT ON COLUMN check_reports.validation_state IS 'NULL when validation is off; otherwise to_validate, validated or returned.';
COMMENT ON COLUMN check_reports.validation_comment IS 'Comment from the most recent validation decision.';
COMMENT ON COLUMN check_reports.validation_by IS 'Email of the user who made the most recent validation decision.';
COMMENT ON COLUMN check_reports.validation_at IS 'Time of the most recent validation decision.';
COMMENT ON COLUMN action_reports.validation_state IS 'NULL when validation is off; otherwise to_validate, validated or returned.';
COMMENT ON COLUMN action_reports.validation_comment IS 'Comment from the most recent validation decision.';
COMMENT ON COLUMN action_reports.validation_by IS 'Email of the user who made the most recent validation decision.';
COMMENT ON COLUMN action_reports.validation_at IS 'Time of the most recent validation decision.';

-- A table and a selected view can overlap: membership is EXISTS, never a
-- second marker. The internal view is also read by the offline forms/tree.
CREATE SCHEMA IF NOT EXISTS ps_validation;
CREATE OR REPLACE VIEW ps_validation.scopes WITH (security_invoker = true) AS
  SELECT pl.project_id, pl.level, k.table_name, NULL::uuid AS view_id, NULL::jsonb AS filter
  FROM place_levels pl CROSS JOIN LATERAL (VALUES
    ('places', pl.validate_places), ('checks', pl.validate_checks), ('actions', pl.validate_actions),
    ('check_reports', pl.validate_check_reports), ('action_reports', pl.validate_action_reports)
  ) k(table_name, enabled) WHERE k.enabled
  UNION ALL
  SELECT pl.project_id, pl.level, tv.table_name, tv.table_view_id, tv.filter
  FROM place_levels pl JOIN table_views tv USING (project_id)
  WHERE pl.table_views -> tv.table_view_id::text = 'true'::jsonb
    AND pl.validate_table_views -> tv.table_view_id::text = 'true'::jsonb
    AND tv.table_name IN ('places', 'checks', 'actions')
  UNION ALL
  SELECT pr.project_id, 0, k.table_name, NULL::uuid, NULL::jsonb
  FROM projects pr CROSS JOIN LATERAL (VALUES
    ('goals', pr.validate_goals), ('goal_reports', pr.validate_goal_reports),
    ('subproject_reports', pr.validate_subproject_reports)
  ) k(table_name, enabled) WHERE k.enabled;

-- Interpret the existing table-view filter as data, never as executable SQL.
-- tests/rowValidation.test.ts checks parity with rowFilterSql.mjs. Only
-- tables with a geometry get a filter: reports have no views.
CREATE OR REPLACE FUNCTION ps_validation.matches_row(p_row anyelement, p_filter jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE
  r record := p_row;
  doc jsonb;
  grp jsonb;
  k text;
  cond jsonb;
  val jsonb;
  txt text;
  matches boolean;
BEGIN
  IF p_filter IS NULL OR p_filter = '[]'::jsonb THEN RETURN true; END IF;
  r.geometry := NULL; -- never serialize a nested GeometryCollection
  doc := to_jsonb(r);
  FOR grp IN SELECT value FROM jsonb_array_elements(p_filter) LOOP
    matches := true;
    FOR k, cond IN SELECT key, value FROM jsonb_each(grp) LOOP
      val := CASE WHEN starts_with(k, 'data.') THEN doc->'data'->substr(k, 6) ELSE doc->k END;
      txt := val #>> '{}';
      matches := CASE
        WHEN cond ? '$eq' THEN txt = (cond->>'$eq')
        WHEN cond ? '$ne' THEN txt IS DISTINCT FROM (cond->>'$ne')
        WHEN cond ? '$all' THEN val @> (cond->'$all')
        WHEN cond ? '$any' THEN EXISTS (SELECT FROM jsonb_array_elements(cond->'$any') c WHERE val @> jsonb_build_array(c.value))
        WHEN cond = 'null'::jsonb THEN txt IS NULL
        WHEN jsonb_typeof(cond) = 'boolean' THEN CASE WHEN pg_input_is_valid(txt, 'boolean') THEN txt::boolean = cond::boolean ELSE false END
        WHEN jsonb_typeof(cond) = 'number' THEN CASE WHEN pg_input_is_valid(txt, 'numeric') THEN txt::numeric = cond::numeric ELSE false END
        WHEN jsonb_typeof(cond) = 'string' THEN
          CASE WHEN (cond #>> '{}') ~* '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$'
            THEN CASE WHEN pg_input_is_valid(txt, 'uuid') THEN txt::uuid = (cond #>> '{}')::uuid ELSE false END
            ELSE txt ILIKE '%' || (cond #>> '{}') || '%' END
        ELSE false END;
      EXIT WHEN matches IS NOT TRUE;
    END LOOP;
    IF matches THEN RETURN true; END IF;
  END LOOP;
  RETURN false;
END
$$;

CREATE OR REPLACE VIEW ps_validation.records WITH (security_invoker = true) AS
  SELECT 'places' AS table_name, p.place_id AS row_id, p.place_id, p.subproject_id, p.validation_state
  FROM places p JOIN subprojects s USING (subproject_id)
  WHERE EXISTS (SELECT FROM ps_validation.scopes sc WHERE sc.project_id = s.project_id
    AND sc.level = p.level AND sc.table_name = 'places' AND ps_validation.matches_row(p, sc.filter))
  UNION ALL
  SELECT 'checks', c.check_id, p.place_id, p.subproject_id, c.validation_state
  FROM checks c JOIN places p USING (place_id) JOIN subprojects s USING (subproject_id)
  WHERE EXISTS (SELECT FROM ps_validation.scopes sc WHERE sc.project_id = s.project_id
    AND sc.level = p.level AND sc.table_name = 'checks' AND ps_validation.matches_row(c, sc.filter))
  UNION ALL
  SELECT 'actions', a.action_id, p.place_id, p.subproject_id, a.validation_state
  FROM actions a JOIN places p USING (place_id) JOIN subprojects s USING (subproject_id)
  WHERE EXISTS (SELECT FROM ps_validation.scopes sc WHERE sc.project_id = s.project_id
    AND sc.level = p.level AND sc.table_name = 'actions' AND ps_validation.matches_row(a, sc.filter))
  UNION ALL
  SELECT 'check_reports', r.place_check_report_id, p.place_id, p.subproject_id, r.validation_state
  FROM check_reports r JOIN places p USING (place_id) JOIN subprojects s USING (subproject_id)
  WHERE EXISTS (SELECT FROM ps_validation.scopes sc WHERE sc.project_id = s.project_id
    AND sc.level = p.level AND sc.table_name = 'check_reports')
  UNION ALL
  SELECT 'action_reports', r.place_action_report_id, p.place_id, p.subproject_id, r.validation_state
  FROM action_reports r JOIN places p USING (place_id) JOIN subprojects s USING (subproject_id)
  WHERE EXISTS (SELECT FROM ps_validation.scopes sc WHERE sc.project_id = s.project_id
    AND sc.level = p.level AND sc.table_name = 'action_reports')
  UNION ALL
  SELECT 'observations', o.observation_id, o.place_id, oi.subproject_id, o.validation_state
  FROM observations o JOIN observation_imports oi USING (observation_import_id)
  JOIN subprojects s USING (subproject_id) JOIN projects pr USING (project_id)
  WHERE pr.validate_observations
  UNION ALL
  SELECT 'goals', g.goal_id, NULL::uuid, g.subproject_id, g.validation_state
  FROM goals g JOIN subprojects s USING (subproject_id) JOIN projects pr USING (project_id)
  WHERE pr.validate_goals
  UNION ALL
  SELECT 'goal_reports', r.goal_report_id, NULL::uuid, g.subproject_id, r.validation_state
  FROM goal_reports r JOIN goals g USING (goal_id)
  JOIN subprojects s USING (subproject_id) JOIN projects pr USING (project_id)
  WHERE pr.validate_goal_reports
  UNION ALL
  SELECT 'subproject_reports', r.subproject_report_id, NULL::uuid, r.subproject_id, r.validation_state
  FROM subproject_reports r JOIN subprojects s USING (subproject_id) JOIN projects pr USING (project_id)
  WHERE pr.validate_subproject_reports;

-- What a validator reviews: the record and the parts its form shows (taxa,
-- quantities, files; a place's own files only, as filesScopeWhere.ts reads
-- them). The browser records each row's updated_at with a decision, and the
-- server refuses the decision when one of them changed since
-- (apply_row_validation, changed_since).
CREATE OR REPLACE FUNCTION ps_validation.record_versions(p_table text, p_id uuid)
RETURNS TABLE(row_id uuid, updated_at timestamptz, updated_by text,
  decided_by text, decided_at timestamptz)
LANGUAGE sql STABLE AS $$
  SELECT c.check_id, c.updated_at, c.updated_by, c.validation_by, c.validation_at
  FROM checks c WHERE p_table = 'checks' AND c.check_id = p_id
  UNION ALL
  SELECT q.check_quantity_id, q.updated_at, q.updated_by, NULL, NULL
  FROM check_quantities q WHERE p_table = 'checks' AND q.check_id = p_id
  UNION ALL
  SELECT t.check_taxon_id, t.updated_at, t.updated_by, NULL, NULL
  FROM check_taxa t WHERE p_table = 'checks' AND t.check_id = p_id
  UNION ALL
  SELECT f.file_id, f.updated_at, f.updated_by, NULL, NULL
  FROM files f WHERE p_table = 'checks' AND f.check_id = p_id
  UNION ALL
  SELECT a.action_id, a.updated_at, a.updated_by, a.validation_by, a.validation_at
  FROM actions a WHERE p_table = 'actions' AND a.action_id = p_id
  UNION ALL
  SELECT q.action_quantity_id, q.updated_at, q.updated_by, NULL, NULL
  FROM action_quantities q WHERE p_table = 'actions' AND q.action_id = p_id
  UNION ALL
  SELECT t.action_taxon_id, t.updated_at, t.updated_by, NULL, NULL
  FROM action_taxa t WHERE p_table = 'actions' AND t.action_id = p_id
  UNION ALL
  SELECT f.file_id, f.updated_at, f.updated_by, NULL, NULL
  FROM files f WHERE p_table = 'actions' AND f.action_id = p_id
  UNION ALL
  SELECT r.place_check_report_id, r.updated_at, r.updated_by, r.validation_by, r.validation_at
  FROM check_reports r WHERE p_table = 'check_reports' AND r.place_check_report_id = p_id
  UNION ALL
  SELECT q.place_check_report_quantity_id, q.updated_at, q.updated_by, NULL, NULL
  FROM check_report_quantities q WHERE p_table = 'check_reports' AND q.place_check_report_id = p_id
  UNION ALL
  SELECT r.place_action_report_id, r.updated_at, r.updated_by, r.validation_by, r.validation_at
  FROM action_reports r WHERE p_table = 'action_reports' AND r.place_action_report_id = p_id
  UNION ALL
  SELECT q.place_action_report_quantity_id, q.updated_at, q.updated_by, NULL, NULL
  FROM action_report_quantities q WHERE p_table = 'action_reports' AND q.place_action_report_id = p_id
  UNION ALL
  SELECT p.place_id, p.updated_at, p.updated_by, p.validation_by, p.validation_at
  FROM places p WHERE p_table = 'places' AND p.place_id = p_id
  UNION ALL
  SELECT f.file_id, f.updated_at, f.updated_by, NULL, NULL
  FROM files f WHERE p_table = 'places' AND f.place_id = p_id
    AND f.action_id IS NULL AND f.check_id IS NULL
  UNION ALL
  SELECT o.observation_id, o.updated_at, o.updated_by, o.validation_by, o.validation_at
  FROM observations o WHERE p_table = 'observations' AND o.observation_id = p_id
  UNION ALL
  SELECT g.goal_id, g.updated_at, g.updated_by, g.validation_by, g.validation_at
  FROM goals g WHERE p_table = 'goals' AND g.goal_id = p_id
  UNION ALL
  SELECT r.goal_report_id, r.updated_at, r.updated_by, r.validation_by, r.validation_at
  FROM goal_reports r WHERE p_table = 'goal_reports' AND r.goal_report_id = p_id
  UNION ALL
  SELECT r.subproject_report_id, r.updated_at, r.updated_by, r.validation_by, r.validation_at
  FROM subproject_reports r WHERE p_table = 'subproject_reports' AND r.subproject_report_id = p_id
  UNION ALL
  SELECT (d.message->>'validation_message_id')::uuid, (d.message->>'created_at')::timestamptz,
    d.message->>'author', NULL::text, NULL::timestamptz
  FROM checks c CROSS JOIN LATERAL
    jsonb_array_elements(c.validation_discussion) AS d(message)
  WHERE p_table = 'checks' AND c.check_id = p_id
  UNION ALL
  SELECT (d.message->>'validation_message_id')::uuid, (d.message->>'created_at')::timestamptz,
    d.message->>'author', NULL::text, NULL::timestamptz
  FROM actions a CROSS JOIN LATERAL
    jsonb_array_elements(a.validation_discussion) AS d(message)
  WHERE p_table = 'actions' AND a.action_id = p_id
  UNION ALL
  SELECT (d.message->>'validation_message_id')::uuid, (d.message->>'created_at')::timestamptz,
    d.message->>'author', NULL::text, NULL::timestamptz
  FROM check_reports r CROSS JOIN LATERAL
    jsonb_array_elements(r.validation_discussion) AS d(message)
  WHERE p_table = 'check_reports' AND r.place_check_report_id = p_id
  UNION ALL
  SELECT (d.message->>'validation_message_id')::uuid, (d.message->>'created_at')::timestamptz,
    d.message->>'author', NULL::text, NULL::timestamptz
  FROM action_reports r CROSS JOIN LATERAL
    jsonb_array_elements(r.validation_discussion) AS d(message)
  WHERE p_table = 'action_reports' AND r.place_action_report_id = p_id
  UNION ALL
  SELECT (d.message->>'validation_message_id')::uuid, (d.message->>'created_at')::timestamptz,
    d.message->>'author', NULL::text, NULL::timestamptz
  FROM places p CROSS JOIN LATERAL
    jsonb_array_elements(p.validation_discussion) AS d(message)
  WHERE p_table = 'places' AND p.place_id = p_id
  UNION ALL
  SELECT (d.message->>'validation_message_id')::uuid, (d.message->>'created_at')::timestamptz,
    d.message->>'author', NULL::text, NULL::timestamptz
  FROM observations o CROSS JOIN LATERAL
    jsonb_array_elements(o.validation_discussion) AS d(message)
  WHERE p_table = 'observations' AND o.observation_id = p_id
  UNION ALL
  SELECT (d.message->>'validation_message_id')::uuid, (d.message->>'created_at')::timestamptz,
    d.message->>'author', NULL::text, NULL::timestamptz
  FROM goals g CROSS JOIN LATERAL
    jsonb_array_elements(g.validation_discussion) AS d(message)
  WHERE p_table = 'goals' AND g.goal_id = p_id
  UNION ALL
  SELECT (d.message->>'validation_message_id')::uuid, (d.message->>'created_at')::timestamptz,
    d.message->>'author', NULL::text, NULL::timestamptz
  FROM goal_reports r CROSS JOIN LATERAL
    jsonb_array_elements(r.validation_discussion) AS d(message)
  WHERE p_table = 'goal_reports' AND r.goal_report_id = p_id
  UNION ALL
  SELECT (d.message->>'validation_message_id')::uuid, (d.message->>'created_at')::timestamptz,
    d.message->>'author', NULL::text, NULL::timestamptz
  FROM subproject_reports r CROSS JOIN LATERAL
    jsonb_array_elements(r.validation_discussion) AS d(message)
  WHERE p_table = 'subproject_reports' AND r.subproject_report_id = p_id
$$;

-- p_base maps row ids to the updated_at the validator saw. Changed means
-- someone else wrote a row since, added one or deleted one. The validator's
-- own writes do not count, nor their own decisions: a reader's decision
-- keeps the record's updated_by and sets validation_at to its updated_at.
--
-- The current rows alone miss a write the validator never saw when they
-- wrote the same row after it: the row is theirs then. So the versions in
-- between count too, where the server keeps them (05_createHistoryTables.sql):
-- a version of a current row that someone else wrote after the one the
-- validator saw. For a row the validator changed and has not had back, the
-- browser sends the version before its own change
-- (validationUnsyncedVersions.sql). PGlite has no history tables.
CREATE OR REPLACE FUNCTION ps_validation.changed_since(
  p_table text, p_id uuid, p_base jsonb, p_email text)
RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_ids uuid[];
  v_changed boolean;
  v_source record;
BEGIN
  SELECT coalesce(array_agg(v.row_id), '{}'), coalesce(bool_or(
      date_trunc('milliseconds', CASE
          WHEN pg_input_is_valid(p_base->>v.row_id::text, 'timestamptz')
          THEN (p_base->>v.row_id::text)::timestamptz END)
        IS DISTINCT FROM date_trunc('milliseconds', v.updated_at)
      AND v.updated_by IS DISTINCT FROM p_email
      AND NOT coalesce(v.decided_by = p_email AND v.decided_at = v.updated_at, false)),
    false)
  INTO v_ids, v_changed
  FROM ps_validation.record_versions(p_table, p_id) v;

  IF v_changed OR EXISTS (
    SELECT FROM jsonb_object_keys(p_base) k WHERE NOT k = ANY (v_ids::text[])
  ) THEN
    RETURN true;
  END IF;

  -- the tables of record_versions; decidable rows carry validation_by
  FOR v_source IN
    SELECT s.history, s.key, s.decidable
    FROM (VALUES
      ('checks', 'checks_history', 'check_id', true),
      ('checks', 'check_quantities_history', 'check_quantity_id', false),
      ('checks', 'check_taxa_history', 'check_taxon_id', false),
      ('checks', 'files_history', 'file_id', false),
      ('actions', 'actions_history', 'action_id', true),
      ('actions', 'action_quantities_history', 'action_quantity_id', false),
      ('actions', 'action_taxa_history', 'action_taxon_id', false),
      ('actions', 'files_history', 'file_id', false),
      ('check_reports', 'check_reports_history', 'place_check_report_id', true),
      ('check_reports', 'check_report_quantities_history',
        'place_check_report_quantity_id', false),
      ('action_reports', 'action_reports_history', 'place_action_report_id', true),
      ('action_reports', 'action_report_quantities_history',
        'place_action_report_quantity_id', false),
      ('places', 'places_history', 'place_id', true),
      ('places', 'files_history', 'file_id', false),
      ('observations', 'observations_history', 'observation_id', true),
      ('goals', 'goals_history', 'goal_id', true),
      ('goal_reports', 'goal_reports_history', 'goal_report_id', true),
      ('subproject_reports', 'subproject_reports_history', 'subproject_report_id', true)
    ) AS s(record_table, history, key, decidable)
    WHERE s.record_table = p_table
      AND to_regclass(format('public.%I', s.history)) IS NOT NULL
  LOOP
    -- a row the validator had no version of: any version by someone else
    EXECUTE format(
      'SELECT EXISTS (SELECT FROM public.%1$I h
         WHERE h.%2$I = ANY ($1)
           AND h.updated_by IS DISTINCT FROM $3
           %3$s
           AND CASE WHEN pg_input_is_valid($2->>h.%2$I::text, ''timestamptz'')
             THEN date_trunc(''milliseconds'', h.updated_at)
               > date_trunc(''milliseconds'', ($2->>h.%2$I::text)::timestamptz)
             ELSE true END)',
      v_source.history, v_source.key,
      CASE WHEN v_source.decidable THEN
        'AND NOT coalesce(h.validation_by = $3 AND h.validation_at = h.updated_at, false)'
        ELSE '' END)
    INTO v_changed USING v_ids, p_base, p_email;
    IF v_changed THEN
      RETURN true;
    END IF;
  END LOOP;
  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION apply_row_validation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_row jsonb;
  v_old jsonb;
  v_new_without_geometry record;
  v_old_without_geometry record;
  v_place_id uuid;
  v_subproject_id uuid;
  v_project_id uuid;
  v_level integer;
  v_enabled boolean := false;
  v_user_id uuid;
  v_can_validate boolean := false;
  v_validation_changed boolean := false;
  v_content_changed boolean := false;
  v_is_resubmission boolean := false;
  v_restore_allowed boolean := false;
  v_message_id uuid;
  v_message jsonb;
  v_geometry_changed boolean := false;
  v_email text;
  v_base jsonb;
  v_key text := CASE TG_TABLE_NAME WHEN 'checks' THEN 'check_id'
    WHEN 'actions' THEN 'action_id' WHEN 'observations' THEN 'observation_id'
    WHEN 'check_reports' THEN 'place_check_report_id'
    WHEN 'action_reports' THEN 'place_action_report_id'
    WHEN 'goals' THEN 'goal_id' WHEN 'goal_reports' THEN 'goal_report_id'
    WHEN 'subproject_reports' THEN 'subproject_report_id'
    ELSE 'place_id' END;
BEGIN
  IF COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' AND NEW.validation_discussion <> '[]'::jsonb THEN
    IF to_regclass(format('public.%I_history', TG_TABLE_NAME)) IS NOT NULL THEN
      EXECUTE format('SELECT EXISTS (SELECT FROM public.%I_history
        WHERE %I = $1 AND validation_discussion = $2)',
        TG_TABLE_NAME, v_key)
        INTO v_restore_allowed
        USING to_jsonb(NEW)->>v_key, NEW.validation_discussion;
    END IF;
    IF NOT v_restore_allowed THEN
      RAISE EXCEPTION 'A validation discussion can only be restored from record history'
        USING ERRCODE = '42501';
    END IF;
  ELSIF TG_OP = 'UPDATE'
    AND NEW.validation_discussion IS DISTINCT FROM OLD.validation_discussion THEN
    IF jsonb_typeof(NEW.validation_discussion) IS DISTINCT FROM 'array'
      OR jsonb_array_length(NEW.validation_discussion)
        <> jsonb_array_length(OLD.validation_discussion) + 1
      OR (NEW.validation_discussion - (jsonb_array_length(NEW.validation_discussion) - 1))
        IS DISTINCT FROM OLD.validation_discussion
      OR current_setting('ps.validation_message_id', true)
        IS DISTINCT FROM (NEW.validation_discussion->-1->>'validation_message_id') THEN
      RAISE EXCEPTION 'Validation discussions can only be appended by the reply operation'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'observations' THEN
    SELECT pr.validate_observations INTO v_enabled FROM observation_imports oi
    JOIN subprojects s USING (subproject_id) JOIN projects pr USING (project_id)
    WHERE oi.observation_import_id = NEW.observation_import_id;
  ELSIF TG_TABLE_NAME IN ('goals', 'goal_reports', 'subproject_reports') THEN
    IF TG_TABLE_NAME = 'goal_reports' THEN
      SELECT subproject_id INTO v_subproject_id FROM goals WHERE goal_id = NEW.goal_id;
    ELSE
      v_subproject_id := NEW.subproject_id;
    END IF;
    SELECT project_id INTO v_project_id FROM subprojects WHERE subproject_id = v_subproject_id;
    v_level := 0;
  ELSIF TG_TABLE_NAME = 'places' THEN
    v_place_id := NEW.place_id;
    SELECT s.project_id, NEW.level
    INTO v_project_id, v_level
    FROM subprojects s
    WHERE s.subproject_id = NEW.subproject_id;
  ELSE
    v_place_id := NEW.place_id;
    SELECT s.project_id, p.level
    INTO v_project_id, v_level
    FROM places p
    JOIN subprojects s ON s.subproject_id = p.subproject_id
    WHERE p.place_id = v_place_id;
  END IF;

  IF v_project_id IS NOT NULL THEN
    SELECT EXISTS (SELECT FROM ps_validation.scopes sc
      WHERE sc.project_id = v_project_id AND sc.level = v_level AND sc.table_name = TG_TABLE_NAME
        AND ps_validation.matches_row(NEW, sc.filter)) INTO v_enabled;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.validation_state := CASE WHEN COALESCE(v_enabled, false) THEN 'to_validate' ELSE NULL END;
    NEW.validation_comment := NULL;
    NEW.validation_by := NULL;
    NEW.validation_at := NULL;
    RETURN NEW;
  END IF;

  IF to_regprocedure('public.get_jwt_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT get_jwt_user_id()' INTO v_user_id;
  END IF;
  IF v_user_id IS NOT NULL THEN
    IF TG_TABLE_NAME = 'observations' THEN
      v_can_validate := user_can_validate_observation(NEW.observation_import_id);
    ELSIF TG_TABLE_NAME IN ('goals', 'goal_reports', 'subproject_reports') THEN
      v_can_validate := user_can_validate_subproject(v_subproject_id);
    ELSE
      v_can_validate := user_can_validate_place(v_place_id);
    END IF;
  END IF;

  -- Goals and reports have no geometry. The other tables leave it out of the JSON:
  -- converting a large polygon is costly, and it is compared directly.
  IF TG_TABLE_NAME IN ('check_reports', 'action_reports', 'goals', 'goal_reports', 'subproject_reports') THEN
    v_row := to_jsonb(NEW);
    v_old := to_jsonb(OLD);
  ELSE
    v_new_without_geometry := NEW;
    v_old_without_geometry := OLD;
    v_new_without_geometry.geometry := NULL;
    v_old_without_geometry.geometry := NULL;
    v_row := to_jsonb(v_new_without_geometry);
    v_old := to_jsonb(v_old_without_geometry);
    v_geometry_changed := NEW.geometry IS DISTINCT FROM OLD.geometry;
  END IF;

  v_base := NULLIF(current_setting('ps.validation_base', true), '')::jsonb;
  IF v_can_validate AND v_base->>'enrollment' = 'true'
    AND v_base->>'table' = TG_TABLE_NAME
    AND v_base->>'id' = v_old->>v_key
    AND OLD.validation_state IS NOT NULL THEN
    RAISE EXCEPTION 'This record already has a validation state'
      USING ERRCODE = 'PSV01',
            DETAIL = jsonb_build_object(
              'validation_state', OLD.validation_state,
              'validation_comment', OLD.validation_comment,
              'validation_by', OLD.validation_by,
              'validation_at', OLD.validation_at)::text,
            HINT = 'Existing validation decisions are not replaced by enrollment';
  END IF;

  v_validation_changed :=
    NEW.validation_state IS DISTINCT FROM OLD.validation_state
    OR NEW.validation_comment IS DISTINCT FROM OLD.validation_comment
    OR NEW.validation_by IS DISTINCT FROM OLD.validation_by
    OR NEW.validation_at IS DISTINCT FROM OLD.validation_at;

  v_content_changed :=
    (v_row - ARRAY[
      'validation_state', 'validation_comment', 'validation_by', 'validation_at',
      'validation_discussion',
      'created_at', 'updated_at', 'updated_by', 'sys_period', 'label', 'bbox',
      'search_text'
    ]) IS DISTINCT FROM
    (v_old - ARRAY[
      'validation_state', 'validation_comment', 'validation_by', 'validation_at',
      'validation_discussion',
      'created_at', 'updated_at', 'updated_by', 'sys_period', 'label', 'bbox',
      'search_text'
    ])
    OR v_geometry_changed
    OR (TG_TABLE_NAME = 'goal_reports' AND v_row->'label' IS DISTINCT FROM v_old->'label');

  v_is_resubmission :=
    v_user_id IS NOT NULL
    AND NOT v_can_validate
    AND OLD.validation_state = 'returned'
    AND NEW.validation_state = 'to_validate'
    AND NEW.validation_comment IS NOT DISTINCT FROM OLD.validation_comment
    AND NEW.validation_by IS NOT DISTINCT FROM OLD.validation_by
    AND NEW.validation_at IS NOT DISTINCT FROM OLD.validation_at
    AND NOT v_content_changed;

  IF v_validation_changed AND v_user_id IS NOT NULL
    AND NOT v_can_validate AND NOT v_is_resubmission THEN
    RAISE EXCEPTION 'Insufficient permissions: validator, designer or owner required to validate this row'
      USING ERRCODE = '42501',
            HINT = 'Ask a project designer to appoint a validator';
  END IF;

  IF v_validation_changed AND v_user_id IS NOT NULL AND NOT coalesce(v_enabled, false) THEN
    RAISE EXCEPTION 'Validation is disabled for this record type and place level'
      USING ERRCODE = '42501';
  END IF;
  IF v_validation_changed AND v_can_validate THEN
    IF NEW.validation_state IS NULL THEN
      RAISE EXCEPTION 'Choose a validation state' USING ERRCODE = '23514';
    END IF;
    IF NEW.validation_state = 'returned'
      AND NULLIF(btrim(NEW.validation_comment), '') IS NULL THEN
      RAISE EXCEPTION 'A comment is required when returning a row'
        USING ERRCODE = '23514',
              HINT = 'Add a comment explaining what needs to change';
    END IF;
    SELECT email INTO v_email FROM users WHERE user_id = v_user_id;
    -- apply_operations hands on what the validator saw (ps.validation_base).
    -- Without it the decision is taken as before: older clients, and the
    -- one-by-one fallback path.
    IF v_base IS NOT NULL
      AND v_base->>'table' = TG_TABLE_NAME
      AND v_base->>'id' = v_old->>v_key
      AND ps_validation.changed_since(TG_TABLE_NAME, (v_base->>'id')::uuid,
        CASE WHEN jsonb_typeof(v_base->'rows') = 'object' THEN v_base->'rows'
          ELSE '{}'::jsonb END, v_email) THEN
      RAISE EXCEPTION 'This record was changed after you reviewed it'
        USING ERRCODE = 'PSV01',
              DETAIL = jsonb_build_object(
                'validation_state', OLD.validation_state,
                'validation_comment', OLD.validation_comment,
                'validation_by', OLD.validation_by,
                'validation_at', OLD.validation_at)::text,
              HINT = 'Review it again';
    END IF;
    NEW.validation_by := v_email;
    NEW.validation_at := now();
    IF NEW.validation_state = 'returned'
      AND NULLIF(btrim(NEW.validation_comment), '') IS NOT NULL THEN
      v_message_id := md5(jsonb_build_array(TG_TABLE_NAME, to_jsonb(NEW)->>v_key,
        NEW.validation_comment, NEW.validation_by, NEW.validation_at)::text)::uuid;
      IF NOT NEW.validation_discussion @> jsonb_build_array(
        jsonb_build_object('validation_message_id', v_message_id)) THEN
        v_message := jsonb_build_object(
          'validation_message_id', v_message_id,
          'body', NEW.validation_comment,
          'kind', 'comment',
          'author', NEW.validation_by,
          'created_at', NEW.validation_at);
        NEW.validation_discussion := coalesce(OLD.validation_discussion, '[]'::jsonb)
          || jsonb_build_array(v_message);
        PERFORM set_config('ps.validation_message_id', v_message_id::text, true);
      END IF;
    END IF;
  ELSIF v_is_resubmission THEN
    NULL;
  ELSIF v_content_changed AND v_enabled AND OLD.validation_state IS NULL AND v_project_id IS NOT NULL THEN
    -- Entering a selected view by editing a row is different from merely
    -- enabling validation for a view its existing rows already match.
    IF NOT EXISTS (SELECT FROM ps_validation.records vr WHERE vr.table_name = TG_TABLE_NAME
        AND vr.row_id = (v_old->>v_key)::uuid) THEN
      NEW.validation_state := 'to_validate';
    END IF;
  ELSIF v_content_changed
    AND NEW.validation_state IN ('validated', 'returned')
    AND NOT v_can_validate THEN
    NEW.validation_state := 'to_validate';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION reset_validation_record(p_table text, p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_place_id uuid;
BEGIN
  IF to_regprocedure('public.get_jwt_user_id()') IS NOT NULL THEN
    v_place_id := CASE p_table WHEN 'places' THEN p_id
      WHEN 'checks' THEN (SELECT place_id FROM checks WHERE check_id = p_id)
      WHEN 'actions' THEN (SELECT place_id FROM actions WHERE action_id = p_id)
      WHEN 'check_reports' THEN (SELECT place_id FROM check_reports WHERE place_check_report_id = p_id)
      WHEN 'action_reports' THEN (SELECT place_id FROM action_reports WHERE place_action_report_id = p_id) END;
    IF user_can_validate_place(v_place_id) THEN RETURN; END IF;
  END IF;
  CASE p_table
    WHEN 'checks' THEN
      UPDATE checks SET validation_state = 'to_validate'
      WHERE check_id = p_id AND validation_state IN ('validated', 'returned');
    WHEN 'actions' THEN
      UPDATE actions SET validation_state = 'to_validate'
      WHERE action_id = p_id AND validation_state IN ('validated', 'returned');
    WHEN 'check_reports' THEN
      UPDATE check_reports SET validation_state = 'to_validate'
      WHERE place_check_report_id = p_id AND validation_state IN ('validated', 'returned');
    WHEN 'action_reports' THEN
      UPDATE action_reports SET validation_state = 'to_validate'
      WHERE place_action_report_id = p_id AND validation_state IN ('validated', 'returned');
    WHEN 'places' THEN
      UPDATE places SET validation_state = 'to_validate'
      WHERE place_id = p_id AND validation_state IN ('validated', 'returned');
    ELSE
      RAISE EXCEPTION 'Unsupported validation parent table: %', p_table;
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION reset_parent_validation_after_child_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_new jsonb;
  v_old jsonb;
  v_parent_table text;
  v_parent_key text;
  v_parent_id uuid;
BEGIN
  IF COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_OP <> 'INSERT' THEN
    v_old := to_jsonb(OLD);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    v_new := to_jsonb(NEW);
  END IF;

  IF TG_OP = 'UPDATE' AND
    (v_new - ARRAY['created_at', 'updated_at', 'updated_by', 'sys_period', 'label']) IS NOT DISTINCT FROM
    (v_old - ARRAY['created_at', 'updated_at', 'updated_by', 'sys_period', 'label']) THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'files' THEN
    FOREACH v_parent_key IN ARRAY ARRAY['check_id', 'action_id', 'place_id']
    LOOP
      v_parent_table := CASE v_parent_key
        WHEN 'check_id' THEN 'checks'
        WHEN 'action_id' THEN 'actions'
        ELSE 'places'
      END;
      IF TG_OP <> 'INSERT' AND v_old->>v_parent_key IS NOT NULL THEN
        PERFORM reset_validation_record(v_parent_table, (v_old->>v_parent_key)::uuid);
      END IF;
      IF TG_OP <> 'DELETE' AND v_new->>v_parent_key IS NOT NULL
        AND (TG_OP <> 'UPDATE' OR v_new->>v_parent_key IS DISTINCT FROM v_old->>v_parent_key) THEN
        PERFORM reset_validation_record(v_parent_table, (v_new->>v_parent_key)::uuid);
      END IF;
    END LOOP;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_TABLE_NAME = 'check_quantities' OR TG_TABLE_NAME = 'check_taxa' THEN
    v_parent_table := 'checks';
    v_parent_key := 'check_id';
  ELSIF TG_TABLE_NAME = 'action_quantities' OR TG_TABLE_NAME = 'action_taxa' THEN
    v_parent_table := 'actions';
    v_parent_key := 'action_id';
  ELSIF TG_TABLE_NAME = 'check_report_quantities' THEN
    v_parent_table := 'check_reports';
    v_parent_key := 'place_check_report_id';
  ELSIF TG_TABLE_NAME = 'action_report_quantities' THEN
    v_parent_table := 'action_reports';
    v_parent_key := 'place_action_report_id';
  ELSE
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_OP <> 'INSERT' THEN
    v_parent_id := (v_old->>v_parent_key)::uuid;
    IF v_parent_id IS NOT NULL THEN
      PERFORM reset_validation_record(v_parent_table, v_parent_id);
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    v_parent_id := (v_new->>v_parent_key)::uuid;
    IF v_parent_id IS NOT NULL AND
      (TG_OP <> 'UPDATE' OR v_parent_id IS DISTINCT FROM (v_old->>v_parent_key)::uuid) THEN
      PERFORM reset_validation_record(v_parent_table, v_parent_id);
    END IF;
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE OR REPLACE TRIGGER apply_row_validation_trigger
BEFORE INSERT OR UPDATE ON places
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION apply_row_validation();

CREATE OR REPLACE TRIGGER apply_row_validation_trigger
BEFORE INSERT OR UPDATE ON checks
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION apply_row_validation();

CREATE OR REPLACE TRIGGER apply_row_validation_trigger
BEFORE INSERT OR UPDATE ON actions
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION apply_row_validation();

CREATE OR REPLACE TRIGGER apply_row_validation_trigger
BEFORE INSERT OR UPDATE ON observations
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION apply_row_validation();

CREATE OR REPLACE TRIGGER apply_row_validation_trigger
BEFORE INSERT OR UPDATE ON check_reports
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION apply_row_validation();

CREATE OR REPLACE TRIGGER apply_row_validation_trigger
BEFORE INSERT OR UPDATE ON action_reports
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION apply_row_validation();

CREATE OR REPLACE TRIGGER apply_row_validation_trigger
BEFORE INSERT OR UPDATE ON goals
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION apply_row_validation();

CREATE OR REPLACE TRIGGER apply_row_validation_trigger
BEFORE INSERT OR UPDATE ON goal_reports
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION apply_row_validation();

CREATE OR REPLACE TRIGGER apply_row_validation_trigger
BEFORE INSERT OR UPDATE ON subproject_reports
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION apply_row_validation();

CREATE OR REPLACE TRIGGER reset_check_report_validation_after_child_trigger
AFTER INSERT OR UPDATE OR DELETE ON check_report_quantities
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION reset_parent_validation_after_child_change();

CREATE OR REPLACE TRIGGER reset_action_report_validation_after_child_trigger
AFTER INSERT OR UPDATE OR DELETE ON action_report_quantities
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION reset_parent_validation_after_child_change();

CREATE OR REPLACE TRIGGER reset_check_validation_after_child_trigger
AFTER INSERT OR UPDATE OR DELETE ON check_quantities
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION reset_parent_validation_after_child_change();

CREATE OR REPLACE TRIGGER reset_check_validation_after_child_trigger
AFTER INSERT OR UPDATE OR DELETE ON check_taxa
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION reset_parent_validation_after_child_change();

CREATE OR REPLACE TRIGGER reset_action_validation_after_child_trigger
AFTER INSERT OR UPDATE OR DELETE ON action_quantities
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION reset_parent_validation_after_child_change();

CREATE OR REPLACE TRIGGER reset_action_validation_after_child_trigger
AFTER INSERT OR UPDATE OR DELETE ON action_taxa
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION reset_parent_validation_after_child_change();

CREATE OR REPLACE TRIGGER reset_validation_after_file_change_trigger
AFTER INSERT OR UPDATE OR DELETE ON files
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION reset_parent_validation_after_child_change();

-- The browser and companion run this file too; they have no API roles.
REVOKE EXECUTE ON FUNCTION apply_row_validation() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION reset_validation_record(text, uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION reset_parent_validation_after_child_change() FROM PUBLIC;

ALTER FUNCTION apply_row_validation() SET search_path = public, pg_temp;
ALTER FUNCTION reset_validation_record(text, uuid) SET search_path = public, pg_temp;
ALTER FUNCTION reset_parent_validation_after_child_change() SET search_path = public, pg_temp;
