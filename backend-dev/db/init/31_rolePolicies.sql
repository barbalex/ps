-- Row-level security: the database enforces the roles for everything that
-- reaches it as app_user, the role PostgREST assumes for every signed-in
-- user. Until now roles were enforced by the sync shapes
-- (backend/auth/shapeDefinitions.mjs) and the write-permission triggers
-- (12_writePermissionTriggers.sql) only: any signed-in user could read every
-- table through the API, and child tables such as check_taxa had no write
-- check at all.
--
-- What a policy says (docs/docsMd/user-roles_en.md):
-- - SELECT: the same rows the sync shape delivers, nesting included: a
--   subproject counts only in a project the caller holds a role on, a place
--   only in a subproject the caller holds a role on ("rights all the way up")
-- - INSERT, and the new row of an UPDATE: inside the caller's write scope
-- - UPDATE: the row is in read scope, so the write-permission triggers
--   still see it and refuse it with their clear 42501
-- - DELETE: the same, except on a table without a write-permission trigger
--   (users, accounts, messages and the child tables but goal_reports).
--   Nothing else would refuse a reader the row there, and a deleted user
--   takes the login and every project under their accounts along: there the
--   write scope deletes (22 December 2026)
-- The triggers keep the precise rules (designers create subprojects, only
-- the account owner creates a project, only triggers set 'own'). The
-- policies are the second gate, and the only one on reads and on tables
-- without a trigger.
--
-- Speed. Every policy calls probes only; none selects from a table itself:
-- - a probe is SECURITY DEFINER and answers by a few index lookups outward
--   from the row. One row costs about 25 microseconds, whatever the caller
--   can see. A policy written as "column IN (SELECT ...)" made PostgreSQL
--   materialize the caller's whole visible set for a one-row UPDATE (561 ms
--   for 1410 places on the dev stack); apf2 had the same with its write
--   policies (its sql/migration/0066-rls-write-policy-performance.sql)
-- - SECURITY DEFINER also keeps the policies of the role tables from nesting
--   into every check: with plain subqueries each of their rows for another
--   user cost three probes
-- - a bulk read pays per row then: a species' 9216 places_history rows take
--   about 0.22 s as app_user. Acceptable for the reports, the only bulk
--   reads through PostgREST; Electric syncs by replication and sees no policy
-- PostgreSQL applies the SELECT policy to every UPDATE and DELETE with a
-- WHERE, so the read probes sit on the write path too.
--
-- Writes that triggers make as the caller must pass too; they have no role
-- check of their own:
-- - projects_insert_owner_trigger writes the creator's directory and 'own'
--   rows, with INSERT ... RETURNING, before any role exists: the account
--   owner may always read and write the member rows of their own projects
-- - the role cascade, inherit and specific-role triggers write rows for
--   other members: designers and writers may write role rows of the scope
--   they manage or write
-- - versioning() historizes every write as the caller: history tables accept
--   rows in the caller's write or read scope. A partition queried directly
--   does not get its parent's policies (PostgreSQL 18.7), so the API role
--   loses its direct grants on history partitions; through the parent a
--   partition needs no grant of its own.
--
-- Electric, the auth server, seeds and import scripts connect as the
-- superuser and bypass policies; FORCE ROW LEVEL SECURITY is not used.
--
-- better-auth's tables (auth_*, made by 04_createTables.sql) and pg_jobmon's
-- get no API access at all.
--
-- Undo: for every table with these policies DROP POLICY select_in_scope,
-- insert_in_scope, update_in_scope, delete_in_scope ON <table> (and the
-- oapif_reader policy where this file created it), then
-- ALTER TABLE <table> DISABLE ROW LEVEL SECURITY; DROP EVENT TRIGGER
-- role_policies_partition_created. Applying this file again is idempotent,
-- and brings the delete policies of an existing database to this state;
-- deploy-backend.sh refuses one where it has not.

-- ─── Probes (SECURITY DEFINER: a policy runs as app_user) ────────────────────

-- app admins: the auth server sets the claim from APP_ADMIN_EMAILS
CREATE OR REPLACE FUNCTION is_app_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT COALESCE(
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'admin')::boolean,
    false)
$$;

-- the caller's directory rows: the ones they claimed, and the invites nobody
-- has claimed that carry their e-mail — the same rule as the shapes.
-- No parameter, unlike user_project_user_ids: the API role may call it
CREATE OR REPLACE FUNCTION jwt_project_user_ids()
RETURNS TABLE (project_user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT project_user_id FROM user_project_user_ids(get_jwt_user_id())
$$;

-- Does the caller hold the role rows that make the object visible, all the
-- way up? The directory rows are fetched once per call; everything else is
-- an index lookup
CREATE OR REPLACE FUNCTION user_reads_project(p_project_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM project_roles pr
    WHERE pr.project_id = p_project_id
      AND pr.project_user_id IN (SELECT project_user_id FROM jwt_project_user_ids()))
$$;

CREATE OR REPLACE FUNCTION user_reads_subproject(p_subproject_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_project_id uuid;
  v_users uuid[];
BEGIN
  SELECT project_id INTO v_project_id FROM subprojects WHERE subproject_id = p_subproject_id;
  IF v_project_id IS NULL THEN
    RETURN false;
  END IF;
  SELECT array_agg(project_user_id) INTO v_users FROM jwt_project_user_ids();
  RETURN COALESCE(
    EXISTS (SELECT 1 FROM project_roles pr
      WHERE pr.project_id = v_project_id AND pr.project_user_id = ANY (v_users))
    AND EXISTS (SELECT 1 FROM subproject_roles sr
      WHERE sr.subproject_id = p_subproject_id AND sr.project_user_id = ANY (v_users)),
    false);
END
$$;

CREATE OR REPLACE FUNCTION user_reads_place(p_place_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_subproject_id uuid;
  v_project_id uuid;
  v_users uuid[];
BEGIN
  SELECT subproject_id INTO v_subproject_id FROM places WHERE place_id = p_place_id;
  IF v_subproject_id IS NULL THEN
    RETURN false;
  END IF;
  SELECT project_id INTO v_project_id FROM subprojects WHERE subproject_id = v_subproject_id;
  SELECT array_agg(project_user_id) INTO v_users FROM jwt_project_user_ids();
  RETURN COALESCE(
    EXISTS (SELECT 1 FROM place_roles plr
      WHERE plr.place_id = p_place_id AND plr.project_user_id = ANY (v_users))
    AND EXISTS (SELECT 1 FROM subproject_roles sr
      WHERE sr.subproject_id = v_subproject_id AND sr.project_user_id = ANY (v_users))
    AND EXISTS (SELECT 1 FROM project_roles pr
      WHERE pr.project_id = v_project_id AND pr.project_user_id = ANY (v_users)),
    false);
END
$$;

-- a row that names its level itself: the most specific level that is set
CREATE OR REPLACE FUNCTION user_reads_scoped(
  p_project_id uuid, p_subproject_id uuid, p_place_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN p_place_id IS NOT NULL THEN user_reads_place(p_place_id)
    WHEN p_subproject_id IS NOT NULL THEN user_reads_subproject(p_subproject_id)
    WHEN p_project_id IS NOT NULL THEN user_reads_project(p_project_id)
    ELSE false
  END
$$;

-- a row that hangs off one parent row: scoped like the parent
CREATE OR REPLACE FUNCTION user_reads_parent(p_table text, p_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT CASE p_table
    WHEN 'checks' THEN user_reads_place((SELECT place_id FROM checks WHERE check_id = p_id))
    WHEN 'actions' THEN user_reads_place((SELECT place_id FROM actions WHERE action_id = p_id))
    WHEN 'check_reports' THEN user_reads_place((
      SELECT place_id FROM check_reports WHERE place_check_report_id = p_id))
    WHEN 'action_reports' THEN user_reads_place((
      SELECT place_id FROM action_reports WHERE place_action_report_id = p_id))
    WHEN 'goals' THEN user_reads_subproject((SELECT subproject_id FROM goals WHERE goal_id = p_id))
    WHEN 'lists' THEN user_reads_project((SELECT project_id FROM lists WHERE list_id = p_id))
    WHEN 'wms_services' THEN user_reads_project((
      SELECT project_id FROM wms_services WHERE wms_service_id = p_id))
    WHEN 'wfs_services' THEN user_reads_project((
      SELECT project_id FROM wfs_services WHERE wfs_service_id = p_id))
    WHEN 'taxonomies' THEN user_reads_project((
      SELECT project_id FROM taxonomies WHERE taxonomy_id = p_id))
    WHEN 'charts' THEN user_reads_scoped(
      (SELECT project_id FROM charts WHERE chart_id = p_id),
      (SELECT subproject_id FROM charts WHERE chart_id = p_id),
      (SELECT place_id FROM charts WHERE chart_id = p_id))
  END
$$;

-- the shapes reach a taxonomy by its project and through the taxa that
-- subprojects list
CREATE OR REPLACE FUNCTION user_reads_taxonomy(p_taxonomy_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM taxonomies tm
    WHERE tm.taxonomy_id = p_taxonomy_id AND user_reads_project(tm.project_id))
  OR EXISTS (
    SELECT 1 FROM subproject_taxa st
    JOIN taxa t ON t.taxon_id = st.taxon_id
    WHERE t.taxonomy_id = p_taxonomy_id AND user_reads_subproject(st.subproject_id))
$$;

CREATE OR REPLACE FUNCTION user_reads_taxon(p_taxon_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM taxa t
    WHERE t.taxon_id = p_taxon_id AND user_reads_taxonomy(t.taxonomy_id))
$$;

-- a layer: of a project the caller reads, and not on a WFS service of a
-- project the caller cannot see
CREATE OR REPLACE FUNCTION user_reads_vector_layer(p_layer_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM vector_layers vl
    WHERE vl.vector_layer_id = p_layer_id
      AND user_reads_project(vl.project_id)
      AND (vl.wfs_service_id IS NULL OR EXISTS (
        SELECT 1 FROM wfs_services q
        WHERE q.wfs_service_id = vl.wfs_service_id AND user_reads_project(q.project_id))))
$$;

CREATE OR REPLACE FUNCTION user_reads_observation_import(p_observation_import_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT user_reads_subproject((
    SELECT subproject_id FROM observation_imports
    WHERE observation_import_id = p_observation_import_id))
$$;

-- a user: the caller's own row, any row for an app admin, and the people
-- behind the projects the caller reads (their accounts, their directory rows)
CREATE OR REPLACE FUNCTION user_reads_user(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT p_user_id = get_jwt_user_id() OR is_app_admin()
    OR p_user_id IN (
      SELECT a.user_id FROM accounts a
      JOIN projects p ON p.account_id = a.account_id
      JOIN project_roles pr ON pr.project_id = p.project_id
      WHERE pr.project_user_id IN (SELECT project_user_id FROM jwt_project_user_ids()))
    OR p_user_id IN (
      SELECT pu.auth_user_id FROM project_users pu
      JOIN project_roles pr ON pr.project_id = pu.project_id
      WHERE pr.project_user_id IN (SELECT project_user_id FROM jwt_project_user_ids()))
$$;

CREATE OR REPLACE FUNCTION user_reads_account(p_account_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM accounts a
    WHERE a.account_id = p_account_id
      AND (a.user_id = get_jwt_user_id() OR is_app_admin() OR EXISTS (
        SELECT 1 FROM projects p
        JOIN project_roles pr ON pr.project_id = p.project_id
        WHERE p.account_id = a.account_id
          AND pr.project_user_id IN (SELECT project_user_id FROM jwt_project_user_ids()))))
$$;

CREATE OR REPLACE FUNCTION user_owns_account(p_account_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM accounts a
    WHERE a.account_id = p_account_id AND a.user_id = get_jwt_user_id())
$$;

-- the project's account, or the account a project row names as it is created
CREATE OR REPLACE FUNCTION user_owns_project_account(
  p_project_id uuid DEFAULT NULL, p_account_id uuid DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT user_owns_account(p_account_id)
    OR user_owns_account((SELECT p.account_id FROM projects p WHERE p.project_id = p_project_id))
$$;

-- the write scope of a row at project, subproject or place level, decided by
-- the most specific level that is set, like enforce_multilevel_write
CREATE OR REPLACE FUNCTION user_can_write_scoped(
  p_project_id uuid, p_subproject_id uuid, p_place_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN p_place_id IS NOT NULL THEN user_can_write_place(p_place_id, get_jwt_user_id())
    WHEN p_subproject_id IS NOT NULL THEN user_can_write_subproject(p_subproject_id, get_jwt_user_id())
    WHEN p_project_id IS NOT NULL THEN
      user_can_write_project(p_project_id, get_jwt_user_id())
      OR user_owns_project_account(p_project_id)
    ELSE false
  END
$$;

-- a row that hangs off one parent row: writable with the parent
CREATE OR REPLACE FUNCTION user_can_write_parent(p_table text, p_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT CASE p_table
    WHEN 'checks' THEN user_can_write_place((
      SELECT place_id FROM checks WHERE check_id = p_id), get_jwt_user_id())
    WHEN 'actions' THEN user_can_write_place((
      SELECT place_id FROM actions WHERE action_id = p_id), get_jwt_user_id())
    WHEN 'check_reports' THEN user_can_write_place((
      SELECT place_id FROM check_reports WHERE place_check_report_id = p_id), get_jwt_user_id())
    WHEN 'action_reports' THEN user_can_write_place((
      SELECT place_id FROM action_reports WHERE place_action_report_id = p_id), get_jwt_user_id())
    WHEN 'goals' THEN user_can_write_subproject((
      SELECT subproject_id FROM goals WHERE goal_id = p_id), get_jwt_user_id())
    WHEN 'lists' THEN user_can_write_scoped((
      SELECT project_id FROM lists WHERE list_id = p_id), NULL, NULL)
    WHEN 'wms_services' THEN user_can_write_scoped((
      SELECT project_id FROM wms_services WHERE wms_service_id = p_id), NULL, NULL)
    WHEN 'wfs_services' THEN user_can_write_scoped((
      SELECT project_id FROM wfs_services WHERE wfs_service_id = p_id), NULL, NULL)
    WHEN 'taxonomies' THEN user_can_write_scoped((
      SELECT project_id FROM taxonomies WHERE taxonomy_id = p_id), NULL, NULL)
    WHEN 'charts' THEN user_can_write_scoped(
      (SELECT project_id FROM charts WHERE chart_id = p_id),
      (SELECT subproject_id FROM charts WHERE chart_id = p_id),
      (SELECT place_id FROM charts WHERE chart_id = p_id))
  END
$$;

-- a place row: a level 2 place may name its subproject through its parent
-- only, like enforce_places_write
CREATE OR REPLACE FUNCTION user_can_write_place_row(
  p_subproject_id uuid, p_parent_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT user_can_write_subproject(COALESCE(
      p_subproject_id,
      (SELECT subproject_id FROM places WHERE place_id = p_parent_id)),
    get_jwt_user_id())
$$;

-- an observation: with its import's subproject and, once assigned, its place
CREATE OR REPLACE FUNCTION user_can_write_observation(
  p_observation_import_id uuid, p_place_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT user_can_write_subproject((
      SELECT subproject_id FROM observation_imports
      WHERE observation_import_id = p_observation_import_id),
    get_jwt_user_id())
    AND (p_place_id IS NULL
      OR user_can_write_place(p_place_id, get_jwt_user_id()))
$$;

CREATE OR REPLACE FUNCTION user_reads_validation_record(p_table text, p_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT coalesce(CASE
    WHEN p_table = 'places' THEN user_reads_place(p_id)
    WHEN p_table IN ('checks', 'actions', 'check_reports', 'action_reports', 'goals')
      THEN user_reads_parent(p_table, p_id)
    WHEN p_table = 'goal_reports' THEN user_reads_parent('goals', (
      SELECT goal_id FROM goal_reports WHERE goal_report_id = p_id))
    WHEN p_table = 'subproject_reports' THEN user_reads_subproject((
      SELECT subproject_id FROM subproject_reports WHERE subproject_report_id = p_id))
    WHEN p_table = 'observations' THEN (
      SELECT user_reads_observation_import(observation_import_id)
        AND (place_id IS NULL OR user_reads_place(place_id))
      FROM observations WHERE observation_id = p_id)
    ELSE false END, false)
$$;

-- the probes the policies call
REVOKE EXECUTE ON FUNCTION
  user_reads_validation_record(text, uuid),
  user_can_configure_validation(uuid),
  user_can_validate_place(uuid),
  user_can_validate_subproject(uuid),
  user_can_validate_goal(uuid),
  user_can_validate_observation(uuid),
  is_app_admin(),
  jwt_project_user_ids(),
  user_reads_project(uuid),
  user_reads_subproject(uuid),
  user_reads_place(uuid),
  user_reads_scoped(uuid, uuid, uuid),
  user_reads_parent(text, uuid),
  user_reads_taxonomy(uuid),
  user_reads_taxon(uuid),
  user_reads_vector_layer(uuid),
  user_reads_observation_import(uuid),
  user_reads_user(uuid),
  user_reads_account(uuid),
  user_owns_account(uuid),
  user_owns_project_account(uuid, uuid),
  user_can_write_scoped(uuid, uuid, uuid),
  user_can_write_parent(text, uuid),
  user_can_write_place_row(uuid, uuid),
  user_can_write_observation(uuid, uuid),
  user_can_write_project(uuid, uuid),
  user_can_write_subproject(uuid, uuid),
  user_can_write_place(uuid, uuid),
  user_can_manage_project_roles(uuid, uuid),
  user_can_manage_subproject_roles(uuid, uuid),
  user_can_manage_place_roles(uuid, uuid)
FROM PUBLIC, web_anon;
GRANT EXECUTE ON FUNCTION
  user_reads_validation_record(text, uuid),
  user_can_configure_validation(uuid),
  user_can_validate_place(uuid),
  user_can_validate_subproject(uuid),
  user_can_validate_goal(uuid),
  user_can_validate_observation(uuid),
  is_app_admin(),
  jwt_project_user_ids(),
  user_reads_project(uuid),
  user_reads_subproject(uuid),
  user_reads_place(uuid),
  user_reads_scoped(uuid, uuid, uuid),
  user_reads_parent(text, uuid),
  user_reads_taxonomy(uuid),
  user_reads_taxon(uuid),
  user_reads_vector_layer(uuid),
  user_reads_observation_import(uuid),
  user_reads_user(uuid),
  user_reads_account(uuid),
  user_owns_account(uuid),
  user_owns_project_account(uuid, uuid),
  user_can_write_scoped(uuid, uuid, uuid),
  user_can_write_parent(text, uuid),
  user_can_write_place_row(uuid, uuid),
  user_can_write_observation(uuid, uuid),
  user_can_write_project(uuid, uuid),
  user_can_write_subproject(uuid, uuid),
  user_can_write_place(uuid, uuid),
  user_can_manage_project_roles(uuid, uuid),
  user_can_manage_subproject_roles(uuid, uuid),
  user_can_manage_place_roles(uuid, uuid)
TO app_user;

-- ─── Policies ────────────────────────────────────────────────────────────────

DO $role_policies$
DECLARE
  own constant text := 'user_id = get_jwt_user_id()';
  own_or_admin constant text := '(' || own || ' OR is_app_admin())';
  account_owner constant text := 'user_owns_project_account(project_id)';
  write constant text := 'user_can_write_scoped(project_id, NULL, NULL)';
  s record;
  write_history text;
BEGIN
  -- DROP POLICY IF EXISTS reports every policy a first application skips
  SET LOCAL client_min_messages = warning;

  -- what to protect: table, read scope, write scope. delete_expr is NULL
  -- where the read scope deletes (the default), the write scope elsewhere
  CREATE TEMP TABLE role_policy_spec ON COMMIT DROP AS
  SELECT NULL::text AS table_name, NULL::text AS read_expr, NULL::text AS write_expr,
    false AS history_only, NULL::text AS delete_expr
  WHERE false;

  -- tables that carry one scope column
  FOR s IN SELECT * FROM (VALUES
    ('place_levels', 'project'), ('table_views', 'project'),
    ('field_groups', 'project'), ('form_designs', 'project'),
    ('field_sorts', 'project'), ('lists', 'project'), ('units', 'project'),
    ('subproject_report_designs', 'project'), ('project_reports', 'project'),
    ('project_report_designs', 'project'),
    ('project_report_subdesigns', 'project'),
    ('wms_services', 'project'), ('wms_layers', 'project'),
    ('tile_layers', 'project'), ('wfs_services', 'project'),
    ('project_crs', 'project'), ('project_qcs', 'project'),
    ('project_exports', 'project'),
    -- these carry subproject_id too: set, the subproject is the scope
    ('qc_assignments', 'project_sub'), ('project_qc_assignments', 'project_sub'),
    ('export_assignments', 'project_sub'), ('project_export_assignments', 'project_sub'),
    ('goals', 'subproject'), ('subproject_reports', 'subproject'),
    ('subproject_taxa', 'subproject'), ('observation_imports', 'subproject'),
    ('actions', 'place'), ('action_reports', 'place'), ('checks', 'place'),
    ('check_reports', 'place'),
    ('files', 'multilevel'), ('charts', 'multilevel')
  ) AS spec (table_name, level) LOOP
    INSERT INTO role_policy_spec (table_name, read_expr, write_expr, history_only)
    VALUES (
      s.table_name,
      CASE s.level
        WHEN 'project' THEN 'user_reads_project(project_id)'
        WHEN 'project_sub' THEN 'user_reads_scoped(project_id, subproject_id, NULL)'
        WHEN 'subproject' THEN 'user_reads_subproject(subproject_id)'
        WHEN 'place' THEN 'user_reads_place(place_id)'
        WHEN 'multilevel' THEN 'user_reads_scoped(project_id, subproject_id, place_id)'
      END,
      CASE s.level
        WHEN 'project' THEN write
        WHEN 'project_sub' THEN 'user_can_write_scoped(project_id, subproject_id, NULL)'
        WHEN 'subproject' THEN 'user_can_write_scoped(NULL, subproject_id, NULL)'
        WHEN 'place' THEN 'user_can_write_scoped(NULL, NULL, place_id)'
        WHEN 'multilevel' THEN 'user_can_write_scoped(project_id, subproject_id, place_id)'
      END,
      false);
  END LOOP;

  -- tables that hang off one parent row
  FOR s IN SELECT * FROM (VALUES
    ('list_values', 'list_id', 'lists'),
    ('wms_service_layers', 'wms_service_id', 'wms_services'),
    ('wfs_service_layers', 'wfs_service_id', 'wfs_services'),
    ('goal_reports', 'goal_id', 'goals'),
    ('action_quantities', 'action_id', 'actions'),
    ('action_taxa', 'action_id', 'actions'),
    ('check_quantities', 'check_id', 'checks'),
    ('check_taxa', 'check_id', 'checks'),
    ('check_report_quantities', 'place_check_report_id', 'check_reports'),
    ('action_report_quantities', 'place_action_report_id', 'action_reports'),
    ('chart_subjects', 'chart_id', 'charts')
  ) AS spec (table_name, fk, parent) LOOP
    INSERT INTO role_policy_spec (table_name, read_expr, write_expr, history_only)
    VALUES (
      s.table_name,
      format('user_reads_parent(%L, %I)', s.parent, s.fk),
      format('user_can_write_parent(%L, %I)', s.parent, s.fk),
      false);
  END LOOP;

  -- tables with a scope of their own
  INSERT INTO role_policy_spec (table_name, read_expr, write_expr, history_only)
    VALUES
    ('projects',
      format('(user_reads_project(project_id) OR %s)', account_owner),
      '(user_owns_account(account_id) OR ' || write || ')', false),
    ('subprojects',
      'user_reads_subproject(subproject_id)', write, false),
    ('places',
      'user_reads_place(place_id)',
      'user_can_write_place_row(subproject_id, parent_id)', false),
    ('observations',
      '(user_reads_observation_import(observation_import_id)
        AND (place_id IS NULL OR user_reads_place(place_id)))',
      'user_can_write_observation(observation_import_id, place_id)', false),
    ('taxonomies',
      -- a history row may outlive its taxonomy: its own project counts
      '(user_reads_project(project_id) OR user_reads_taxonomy(taxonomy_id))', write, false),
    ('taxa', 'user_reads_taxon(taxon_id)',
      'user_can_write_parent(''taxonomies'', taxonomy_id)', false),
    ('fields',
      '(user_reads_project(project_id) OR user_owns_account(account_id))',
      format('(%s OR user_owns_account(account_id))', write), false),
    -- like the shape, from the row's own columns: a history row may outlive
    -- its layer; the WFS service is looked up, as the shape does
    ('vector_layers',
      '(user_reads_project(project_id)
        AND (wfs_service_id IS NULL OR user_reads_parent(''wfs_services'', wfs_service_id)))',
      write, false),
    ('layer_presentations',
      '(user_reads_project(project_id)
        AND (vector_layer_id IS NULL OR user_reads_vector_layer(vector_layer_id)))',
      write, false),
    -- member rows: read by everyone who reads the scope. The role cascade,
    -- inherit and label triggers write them for other members as the caller,
    -- so a scope's designers read and write its role rows; writers do for
    -- places, whose inherit trigger gives every member a row.
    -- The account owner reads the member rows of a project as it is being
    -- created, before any role exists: projects_insert_owner_trigger returns
    -- the directory row it writes, and its owner row goes in through
    -- ON CONFLICT, which under row-level security also has to pass the read
    -- scope for the row it proposes (a plain INSERT does not)
    ('project_users',
      format('(user_reads_project(project_id) OR %s)', account_owner),
      format('(user_can_manage_project_roles(project_id, get_jwt_user_id()) OR %s)', account_owner),
      false),
    ('project_roles',
      format('(user_reads_project(project_id) OR %s)', account_owner),
      format('(user_can_manage_project_roles(project_id, get_jwt_user_id()) OR %s)', account_owner),
      false),
    ('subproject_roles',
      '(user_reads_subproject(subproject_id)
        OR user_can_manage_subproject_roles(subproject_id, get_jwt_user_id()))',
      'user_can_manage_subproject_roles(subproject_id, get_jwt_user_id())', false),
    ('place_roles',
      '(user_reads_place(place_id)
        OR user_can_manage_place_roles(place_id, get_jwt_user_id())
        OR user_can_write_place(place_id, get_jwt_user_id()))',
      '(user_can_manage_place_roles(place_id, get_jwt_user_id())
        OR user_can_write_place(place_id, get_jwt_user_id()))', false),
    -- users, accounts and messages belong to no project
    ('users', 'user_reads_user(user_id)', own_or_admin, false),
    -- a history row may outlive its account: its own owner counts
    ('accounts', format('(%s OR user_reads_account(account_id))', own_or_admin), own_or_admin, false),
    ('user_messages', own, own, false),
    -- messages are read by everyone and written by app admins
    ('messages', 'true', 'is_app_admin()', false),
    -- history tables of tables whose live policy another file owns
    ('vector_layer_displays', 'user_reads_vector_layer(vector_layer_id)',
      'user_reads_vector_layer(vector_layer_id)', true),
    ('vector_layer_publications', 'user_reads_vector_layer(vector_layer_id)',
      'user_reads_vector_layer(vector_layer_id)', true);

  -- which tables delete within the write scope (see the header): those
  -- without a write-permission trigger. goal_reports has one and stays
  UPDATE role_policy_spec SET delete_expr = write_expr
  WHERE table_name IN (
    'users', 'accounts', 'messages',
    'check_taxa', 'check_quantities', 'action_taxa', 'action_quantities',
    'check_report_quantities', 'action_report_quantities', 'list_values',
    'wms_service_layers', 'wfs_service_layers', 'chart_subjects');

  FOR s IN SELECT * FROM role_policy_spec LOOP
    -- a fresh database has every table; an older one may lack a new one
    IF NOT s.history_only AND NOT EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = s.table_name AND c.relkind = 'r') THEN
      RAISE NOTICE 'role policies: no table %, skipped', s.table_name;
      CONTINUE;
    END IF;

    IF NOT s.history_only THEN
      EXECUTE format('DROP POLICY IF EXISTS select_in_scope ON public.%I', s.table_name);
      EXECUTE format('DROP POLICY IF EXISTS insert_in_scope ON public.%I', s.table_name);
      EXECUTE format('DROP POLICY IF EXISTS update_in_scope ON public.%I', s.table_name);
      EXECUTE format('DROP POLICY IF EXISTS delete_in_scope ON public.%I', s.table_name);
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', s.table_name);
      EXECUTE format(
        'CREATE POLICY select_in_scope ON public.%I FOR SELECT TO app_user USING (%s)',
        s.table_name, s.read_expr);
      EXECUTE format(
        'CREATE POLICY insert_in_scope ON public.%I FOR INSERT TO app_user WITH CHECK (%s)',
        s.table_name, s.write_expr);
      EXECUTE format(
        'CREATE POLICY update_in_scope ON public.%I FOR UPDATE TO app_user
           USING (%s) WITH CHECK (%s)',
        s.table_name, s.read_expr, s.write_expr ||
          -- The write triggers allow only the review fields to change through
          -- this exception. No additional SELECT, INSERT or DELETE scope.
          CASE WHEN s.table_name IN ('places', 'checks', 'actions', 'check_reports', 'action_reports')
               THEN ' OR (user_reads_place(place_id) AND user_can_validate_place(place_id))'
               WHEN s.table_name IN ('goals', 'subproject_reports')
               THEN ' OR (user_reads_subproject(subproject_id) AND user_can_validate_subproject(subproject_id))'
               WHEN s.table_name = 'goal_reports'
               THEN ' OR (user_reads_parent(''goals'', goal_id) AND user_can_validate_goal(goal_id))'
               WHEN s.table_name IN ('projects', 'place_levels') THEN ' OR user_can_configure_validation(project_id)'
               WHEN s.table_name = 'observations' THEN format(' OR (%s AND user_can_validate_observation(observation_import_id))', s.read_expr)
               ELSE '' END);
      -- without a WHERE the SELECT policy is not applied (verified): the
      -- read scope has to stand here too — unless the table deletes within
      -- its write scope (see the header)
      EXECUTE format(
        'CREATE POLICY delete_in_scope ON public.%I FOR DELETE TO app_user USING (%s)',
        s.table_name, coalesce(s.delete_expr, s.read_expr));
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = s.table_name || '_history'
        AND c.relkind = 'p') THEN
      CONTINUE;
    END IF;
    -- versioning() writes a row's history as the user who wrote the row
    write_history := '(' || s.write_expr || ') OR (' || s.read_expr || ')';
    EXECUTE format('ALTER TABLE public.%I_history ENABLE ROW LEVEL SECURITY', s.table_name);
    EXECUTE format('DROP POLICY IF EXISTS select_in_scope ON public.%I_history', s.table_name);
    EXECUTE format('DROP POLICY IF EXISTS insert_in_scope ON public.%I_history', s.table_name);
    EXECUTE format('DROP POLICY IF EXISTS update_in_scope ON public.%I_history', s.table_name);
    EXECUTE format('DROP POLICY IF EXISTS delete_in_scope ON public.%I_history', s.table_name);
    EXECUTE format(
      'CREATE POLICY select_in_scope ON public.%I_history FOR SELECT TO app_user USING (%s)',
      s.table_name, s.read_expr);
    EXECUTE format(
      'CREATE POLICY insert_in_scope ON public.%I_history FOR INSERT TO app_user WITH CHECK (%s)',
      s.table_name, write_history);
    EXECUTE format(
      'CREATE POLICY update_in_scope ON public.%I_history FOR UPDATE TO app_user
         USING (%s) WITH CHECK (%s)',
      s.table_name, write_history, write_history);
    EXECUTE format(
      'CREATE POLICY delete_in_scope ON public.%I_history FOR DELETE TO app_user USING (%s)',
      s.table_name, write_history);
  END LOOP;
END;
$role_policies$;

-- ─── OGC API – Features ──────────────────────────────────────────────────────
-- Enabling row-level security hides a table's rows from every role no policy
-- names (see 27_oapif.sql). The service's reader role selects these tables;
-- which collection serves which rows stays the service's decision
DO $$
DECLARE t text;
BEGIN
  SET LOCAL client_min_messages = warning;
  FOREACH t IN ARRAY ARRAY['projects', 'subprojects', 'places', 'actions', 'checks', 'list_values'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS oapif_reader ON public.%I', t);
    EXECUTE format('CREATE POLICY oapif_reader ON public.%I TO oapif_reader USING (true)', t);
  END LOOP;
END $$;

-- ─── No API access ───────────────────────────────────────────────────────────

-- history partitions (see the header), better-auth's tables, pg_jobmon's
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.relname
    FROM pg_inherits i
    JOIN pg_class c ON c.oid = i.inhrelid
    JOIN pg_class p ON p.oid = i.inhparent
    JOIN pg_namespace n ON n.oid = p.relnamespace
    WHERE n.nspname = 'public' AND p.relname LIKE '%\_history'
    UNION
    SELECT c.relname
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
      AND (c.relname LIKE 'auth\_%' OR c.relname LIKE 'job\_%'
        OR c.relname = 'dblink_mapping_jobmon')
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM app_user', r.relname);
  END LOOP;
END $$;

-- the partitions made from now on (pg_partman's, a seed's, an import's):
-- 00_roles.sql's default grant hands the API role its privileges on every
-- table the superuser makes, and a partition read directly would bypass its
-- parent's policies. An event trigger, rather than withdrawing the default
-- grant, leaves tables that later init scripts create as they are
CREATE OR REPLACE FUNCTION role_policies_partition_created()
RETURNS event_trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.relname
    FROM pg_event_trigger_ddl_commands() cmd
    JOIN pg_class c ON c.oid = cmd.objid
    JOIN pg_inherits i ON i.inhrelid = c.oid
    JOIN pg_class p ON p.oid = i.inhparent
    WHERE cmd.object_type = 'table' AND p.relrowsecurity
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM app_user', r.relname);
  END LOOP;
END $$;
DROP EVENT TRIGGER IF EXISTS role_policies_partition_created;
CREATE EVENT TRIGGER role_policies_partition_created
  ON ddl_command_end
  WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'ALTER TABLE')
  EXECUTE FUNCTION role_policies_partition_created();

-- PostgREST caches the exposed schema
NOTIFY pgrst, 'reload schema';
