-- 12_writePermissionTriggers.sql
--
-- Server-side write permission enforcement for PostgREST API operations.
--
-- Every INSERT, UPDATE, or DELETE on project-scoped tables via PostgREST is
-- checked against the user's role in project_roles / subproject_roles / place_roles
-- (resolved through the project_users directory).
--
-- SELECT operations and ElectricSQL sync (electric.syncing = true) are unaffected.
--
-- All triggers use WHEN (pg_trigger_depth() < 1) so that cascade writes coming
-- from other triggers (e.g. owner-setting and role-propagation triggers) bypass
-- this check.
--
-- Role requirement:
--   Data tables ..............  write-all, design, or own
--   project_users/*_roles .. design or own (only triggers set 'own')
--   projects INSERT ..........  only the owner of the target account
--   subprojects INSERT .......  design or own on the parent project
--   qcs, exports .............  an account's row is its owner's; the
--                                installation's (no account) is everybody's
-- ─────────────────────────────────────────────────────────────────────────────

-- ─── Helper: extract user_id from PostgREST JWT ──────────────────────────────
-- PostgREST v9+ sets request.jwt.claims as the full JSON payload.
-- Individual claim GUCs (request.jwt.claim.<name>) are not guaranteed for
-- custom claim names, so we parse the JSON blob directly.

CREATE OR REPLACE FUNCTION get_jwt_user_id()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_claims text;
BEGIN
  v_claims := current_setting('request.jwt.claims', true);
  IF v_claims IS NULL OR v_claims = '' THEN
    RETURN NULL;
  END IF;
  RETURN NULLIF(v_claims::jsonb->>'user_id', '')::uuid;
END;
$$;

-- ─── Role-management helpers (design or higher required) ────────────────────

-- Returns TRUE when the user has design+ on the given project directly.
CREATE OR REPLACE FUNCTION user_can_design_project(p_project_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM project_roles pr
    WHERE pr.project_id = p_project_id
      AND pr.project_user_id IN (SELECT project_user_id FROM user_project_user_ids(p_user_id))
      AND pr.role >= 'design'::user_roles_enum
  )
$$;

CREATE OR REPLACE FUNCTION user_can_manage_project_roles(p_project_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT user_can_design_project(p_project_id, p_user_id)
$$;

CREATE OR REPLACE FUNCTION user_can_manage_subproject_roles(p_subproject_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT user_can_manage_project_roles(
    (SELECT project_id FROM subprojects WHERE subproject_id = p_subproject_id),
    p_user_id
  )
  OR EXISTS (
    SELECT 1 FROM subproject_roles sr
    WHERE sr.subproject_id = p_subproject_id
      AND sr.project_user_id IN (SELECT project_user_id FROM user_project_user_ids(p_user_id))
      AND sr.role >= 'design'::user_roles_enum
  )
$$;

CREATE OR REPLACE FUNCTION user_can_manage_place_roles(p_place_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT user_can_manage_subproject_roles(
    (SELECT subproject_id FROM places WHERE place_id = p_place_id),
    p_user_id
  )
  OR EXISTS (
    SELECT 1 FROM place_roles plr
    WHERE plr.place_id = p_place_id
      AND plr.project_user_id IN (SELECT project_user_id FROM user_project_user_ids(p_user_id))
      AND plr.role >= 'design'::user_roles_enum
  )
$$;

-- These probes also serve the UPDATE policies. They only answer for the
-- signed-in user. An appointment never supplies a missing read role.
CREATE OR REPLACE FUNCTION user_can_configure_validation(p_project_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM project_users pu JOIN project_roles pr USING (project_id, project_user_id)
    WHERE pu.project_id = p_project_id AND (pu.is_validator OR pr.role >= 'design')
      AND pu.project_user_id IN (SELECT project_user_id FROM user_project_user_ids(get_jwt_user_id()))
  )
$$;

CREATE OR REPLACE FUNCTION user_can_validate_subproject(p_subproject_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT user_can_manage_subproject_roles(p_subproject_id, get_jwt_user_id()) OR EXISTS (
    SELECT FROM subprojects s JOIN project_users pu USING (project_id)
    JOIN project_roles pr USING (project_id, project_user_id)
    JOIN subproject_roles sr USING (subproject_id, project_user_id)
    WHERE s.subproject_id = p_subproject_id AND pu.is_validator
      AND pu.project_user_id IN (SELECT project_user_id FROM user_project_user_ids(get_jwt_user_id()))
  )
$$;

CREATE OR REPLACE FUNCTION user_can_validate_goal(p_goal_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT user_can_validate_subproject((SELECT subproject_id FROM goals WHERE goal_id = p_goal_id))
$$;

CREATE OR REPLACE FUNCTION user_can_validate_place(p_place_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT user_can_manage_place_roles(p_place_id, get_jwt_user_id()) OR EXISTS (
    SELECT FROM places p JOIN subprojects s USING (subproject_id)
    JOIN project_users pu USING (project_id)
    JOIN project_roles pr USING (project_id, project_user_id)
    JOIN subproject_roles sr USING (subproject_id, project_user_id)
    JOIN place_roles plr USING (place_id, project_user_id)
    WHERE p.place_id = p_place_id AND pu.is_validator
      AND pu.project_user_id IN (SELECT project_user_id FROM user_project_user_ids(get_jwt_user_id()))
  )
$$;

CREATE OR REPLACE FUNCTION user_can_validate_observation(p_import_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM observation_imports oi JOIN subprojects s USING (subproject_id)
    JOIN project_users pu USING (project_id)
    JOIN project_roles pr USING (project_id, project_user_id)
    JOIN subproject_roles sr USING (subproject_id, project_user_id)
    WHERE oi.observation_import_id = p_import_id
      AND (pu.is_validator OR sr.role >= 'write-all' OR pr.role >= 'write-all')
      AND pu.project_user_id IN (SELECT project_user_id FROM user_project_user_ids(get_jwt_user_id()))
  )
$$;

-- Compare typed records, not JSON: a nested PostGIS geometry need not be
-- serialized. A new column is protected without having to list it here.
CREATE OR REPLACE FUNCTION validation_only_update(p_old anyelement, p_new anyelement, p_table text)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  expected record := p_old;
BEGIN
  IF p_table = 'projects' THEN
    expected.validate_observations := p_new.validate_observations;
    expected.validate_goals := p_new.validate_goals;
    expected.validate_goal_reports := p_new.validate_goal_reports;
    expected.validate_subproject_reports := p_new.validate_subproject_reports;
  ELSIF p_table = 'place_levels' THEN
    expected.validate_places := p_new.validate_places;
    expected.validate_checks := p_new.validate_checks;
    expected.validate_actions := p_new.validate_actions;
    expected.validate_check_reports := p_new.validate_check_reports;
    expected.validate_action_reports := p_new.validate_action_reports;
    expected.validate_table_views := p_new.validate_table_views;
  ELSE
    expected.validation_state := p_new.validation_state;
    expected.validation_comment := p_new.validation_comment;
    expected.validation_by := p_new.validation_by;
    expected.validation_at := p_new.validation_at;
    expected.validation_discussion := p_new.validation_discussion;
  END IF;
  -- The generated label is not available yet in a BEFORE trigger. On
  -- places the label is not generated and must be compared like other data.
  IF p_table IN ('place_levels', 'checks', 'actions', 'check_reports', 'action_reports', 'goals', 'subproject_reports') THEN expected.label := p_new.label; END IF;
  expected.updated_at := p_new.updated_at;
  expected.updated_by := p_new.updated_by;
  RETURN expected IS NOT DISTINCT FROM p_new;
END
$$;

CREATE OR REPLACE FUNCTION is_electric_sync()
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean
$$;

-- ─── Trigger functions ────────────────────────────────────────────────────────

-- For the projects table itself.
-- INSERT: only the owner of the account (accounts.user_id) may create a
-- project in it; the insert-owner trigger then makes them owner.
-- UPDATE/DELETE: write-all+ on the project required.
-- Changing the project area requires design+; ordinary project edits do not.
CREATE OR REPLACE FUNCTION enforce_projects_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id uuid;
BEGIN
  IF is_electric_sync() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  v_user_id := get_jwt_user_id();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501',
            HINT = 'A valid session is required to modify data';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT 1 FROM accounts
      WHERE account_id = NEW.account_id
        AND user_id = v_user_id
    ) THEN
      RAISE EXCEPTION 'Insufficient permissions: only the account owner can create projects in this account'
        USING ERRCODE = '42501',
              DETAIL  = format('table=projects operation=INSERT account_id=%s', NEW.account_id),
              HINT    = 'Projects can only be created in an account you own';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT user_can_write_project(OLD.project_id, v_user_id) THEN
    IF TG_OP = 'UPDATE' THEN
      IF user_can_configure_validation(OLD.project_id) AND validation_only_update(OLD, NEW, TG_TABLE_NAME) THEN
        NEW.updated_by := OLD.updated_by;
        NEW.updated_at := OLD.updated_at;
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'Insufficient permissions: writer or higher role required on this project'
      USING ERRCODE = '42501',
            DETAIL  = format('table=projects operation=%s project_id=%s', TG_OP, OLD.project_id),
            HINT    = 'Contact the project owner to gain write access';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.geometry IS DISTINCT FROM OLD.geometry
    AND NOT user_can_design_project(OLD.project_id, v_user_id) THEN
    RAISE EXCEPTION 'Insufficient permissions: designer or owner role required to change the project area'
      USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND
     (NEW.validate_observations, NEW.validate_goals, NEW.validate_goal_reports, NEW.validate_subproject_reports)
       IS DISTINCT FROM
     (OLD.validate_observations, OLD.validate_goals, OLD.validate_goal_reports, OLD.validate_subproject_reports)
     AND NOT user_can_configure_validation(OLD.project_id) THEN
    RAISE EXCEPTION 'Insufficient permissions to configure validation' USING ERRCODE = '42501';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- For the subprojects table itself.
-- INSERT: design or own on the parent project required — structuring a
-- project is designer work; writers may only edit existing subprojects.
-- UPDATE/DELETE: write-all+ on the parent project required.
CREATE OR REPLACE FUNCTION enforce_subprojects_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id    uuid;
  v_project_id uuid;
BEGIN
  IF is_electric_sync() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  v_user_id := get_jwt_user_id();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501',
            HINT = 'A valid session is required to modify data';
  END IF;

  v_project_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.project_id ELSE NEW.project_id END;

  IF TG_OP = 'INSERT' THEN
    IF v_project_id IS NULL OR NOT user_can_design_project(v_project_id, v_user_id) THEN
      RAISE EXCEPTION 'Insufficient permissions: designer or owner role required to create subprojects'
        USING ERRCODE = '42501',
              DETAIL  = format('table=subprojects operation=INSERT project_id=%s', v_project_id),
              HINT    = 'Contact the project owner to gain designer access';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT user_can_write_project(OLD.project_id, v_user_id) THEN
    RAISE EXCEPTION 'Insufficient permissions: writer or higher role required on this project'
      USING ERRCODE = '42501',
            DETAIL  = format('table=subprojects operation=%s project_id=%s', TG_OP, OLD.project_id),
            HINT    = 'Contact the project owner to gain write access';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- For tables with a direct project_id FK (excludes projects itself).
CREATE OR REPLACE FUNCTION enforce_project_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id  uuid;
  v_project_id uuid;
BEGIN
  IF is_electric_sync() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  v_user_id := get_jwt_user_id();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501',
            HINT = 'A valid session is required to modify data';
  END IF;

  v_project_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.project_id ELSE NEW.project_id END;

  -- Moving a row (e.g. a vector layer with all its imported geometries)
  -- requires access to the project it leaves as well as the one it enters.
  IF TG_OP = 'UPDATE' AND NEW.project_id IS DISTINCT FROM OLD.project_id
     AND OLD.project_id IS NOT NULL AND NOT user_can_write_project(OLD.project_id, v_user_id) THEN
    RAISE EXCEPTION 'Insufficient permissions on source project' USING ERRCODE = '42501';
  END IF;

  IF v_project_id IS NOT NULL AND NOT user_can_write_project(v_project_id, v_user_id) THEN
    IF TG_TABLE_NAME = 'place_levels' AND TG_OP = 'UPDATE' THEN
      IF user_can_configure_validation(OLD.project_id) AND validation_only_update(OLD, NEW, TG_TABLE_NAME) THEN
        NEW.updated_by := OLD.updated_by;
        NEW.updated_at := OLD.updated_at;
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'Insufficient permissions: writer or higher role required on this project'
      USING ERRCODE = '42501',
            DETAIL  = format('table=%s operation=%s project_id=%s', TG_TABLE_NAME, TG_OP, v_project_id),
            HINT    = 'Contact the project owner to gain write access';
  END IF;

  IF TG_TABLE_NAME = 'place_levels' THEN
    IF ((TG_OP = 'INSERT' AND (NEW.validate_places OR NEW.validate_checks OR NEW.validate_actions
           OR NEW.validate_check_reports OR NEW.validate_action_reports OR NEW.validate_table_views <> '{}'))
        OR (TG_OP = 'UPDATE' AND (NEW.validate_places, NEW.validate_checks, NEW.validate_actions,
              NEW.validate_check_reports, NEW.validate_action_reports, NEW.validate_table_views)
            IS DISTINCT FROM (OLD.validate_places, OLD.validate_checks, OLD.validate_actions,
              OLD.validate_check_reports, OLD.validate_action_reports, OLD.validate_table_views)))
       AND NOT user_can_configure_validation(v_project_id) THEN
      RAISE EXCEPTION 'Insufficient permissions: validator, designer or owner required to configure validation'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- For tables with a direct subproject_id FK (checks subproject AND project).
CREATE OR REPLACE FUNCTION enforce_subproject_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id       uuid;
  v_subproject_id uuid;
  v_old_subproject_id uuid;
BEGIN
  IF is_electric_sync() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  v_user_id := get_jwt_user_id();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501',
            HINT = 'A valid session is required to modify data';
  END IF;

  IF TG_TABLE_NAME = 'goal_reports' THEN
    SELECT subproject_id INTO v_subproject_id FROM goals
    WHERE goal_id = CASE WHEN TG_OP = 'DELETE' THEN OLD.goal_id ELSE NEW.goal_id END;
  ELSE
    v_subproject_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.subproject_id ELSE NEW.subproject_id END;
  END IF;

  IF TG_OP <> 'INSERT' AND TG_TABLE_NAME IN ('goals', 'goal_reports', 'subproject_reports') THEN
    IF TG_TABLE_NAME = 'goal_reports' THEN
      SELECT subproject_id INTO v_old_subproject_id FROM goals WHERE goal_id = OLD.goal_id;
    ELSE
      v_old_subproject_id := OLD.subproject_id;
    END IF;
    IF NOT user_can_write_subproject(v_old_subproject_id, v_user_id) THEN
      IF TG_OP = 'UPDATE' AND user_can_validate_subproject(v_old_subproject_id) THEN
        IF validation_only_update(OLD, NEW, TG_TABLE_NAME) THEN
          NEW.updated_by := OLD.updated_by;
          NEW.updated_at := OLD.updated_at;
          RETURN NEW;
        END IF;
      END IF;
      RAISE EXCEPTION 'Insufficient permissions: writer or higher role required on the source subproject'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_subproject_id IS NOT NULL AND NOT user_can_write_subproject(v_subproject_id, v_user_id) THEN
    RAISE EXCEPTION 'Insufficient permissions: writer or higher role required on this subproject'
      USING ERRCODE = '42501',
            DETAIL  = format('table=%s operation=%s subproject_id=%s', TG_TABLE_NAME, TG_OP, v_subproject_id),
            HINT    = 'Contact the project owner to gain write access';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- For tables with a direct place_id FK.
CREATE OR REPLACE FUNCTION enforce_place_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id uuid;
  v_place_id uuid;
BEGIN
  IF is_electric_sync() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  v_user_id := get_jwt_user_id();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501',
            HINT = 'A valid session is required to modify data';
  END IF;

  v_place_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.place_id ELSE NEW.place_id END;

  IF TG_TABLE_NAME = 'observations' THEN
    -- Unassigned observations have no place. Their import always supplies
    -- the subproject; a review-only update cannot reassign the observation.
    IF TG_OP <> 'INSERT' THEN
      IF NOT user_can_write_subproject((SELECT subproject_id FROM observation_imports
           WHERE observation_import_id = OLD.observation_import_id), v_user_id)
         OR (OLD.place_id IS NOT NULL AND NOT user_can_write_place(OLD.place_id, v_user_id)) THEN
        IF TG_OP = 'UPDATE' AND user_can_validate_observation(OLD.observation_import_id) THEN
          IF validation_only_update(OLD, NEW, TG_TABLE_NAME) THEN
            NEW.updated_by := OLD.updated_by;
            NEW.updated_at := OLD.updated_at;
            RETURN NEW;
          END IF;
        END IF;
        RAISE EXCEPTION 'Insufficient permissions to edit this observation' USING ERRCODE = '42501';
      END IF;
    END IF;
    IF TG_OP <> 'DELETE' AND NOT user_can_write_subproject((SELECT subproject_id FROM observation_imports
         WHERE observation_import_id = NEW.observation_import_id), v_user_id) THEN
      RAISE EXCEPTION 'Insufficient permissions on the observation import' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME IN ('actions', 'checks')
     AND NEW.place_id IS DISTINCT FROM OLD.place_id AND NOT user_can_write_place(OLD.place_id, v_user_id) THEN
    RAISE EXCEPTION 'Insufficient permissions on source place' USING ERRCODE = '42501';
  END IF;
  IF v_place_id IS NOT NULL AND NOT user_can_write_place(v_place_id, v_user_id) THEN
    IF TG_OP = 'UPDATE' AND TG_TABLE_NAME IN ('actions', 'checks', 'action_reports', 'check_reports') THEN
      IF user_can_validate_place(OLD.place_id) AND validation_only_update(OLD, NEW, TG_TABLE_NAME) THEN
        NEW.updated_by := OLD.updated_by;
        NEW.updated_at := OLD.updated_at;
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'Insufficient permissions: writer or higher role required on this place'
      USING ERRCODE = '42501',
            DETAIL  = format('table=%s operation=%s place_id=%s', TG_TABLE_NAME, TG_OP, v_place_id),
            HINT    = 'Contact the project owner to gain write access';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- For the places table itself.  Places reference their parent via subproject_id
-- (level 1) or parent_id (level 2, where subproject_id may be inherited).
CREATE OR REPLACE FUNCTION enforce_places_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id       uuid;
  v_subproject_id uuid;
BEGIN
  IF is_electric_sync() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  v_user_id := get_jwt_user_id();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501',
            HINT = 'A valid session is required to modify data';
  END IF;

  v_subproject_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.subproject_id ELSE NEW.subproject_id END;

  -- Level 2 places have parent_id set; navigate up to find the subproject.
  IF v_subproject_id IS NULL THEN
    SELECT p.subproject_id INTO v_subproject_id
    FROM places p
    WHERE p.place_id = CASE WHEN TG_OP = 'DELETE' THEN OLD.parent_id ELSE NEW.parent_id END;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.subproject_id IS DISTINCT FROM OLD.subproject_id
     AND NOT user_can_write_subproject(OLD.subproject_id, v_user_id) THEN
    RAISE EXCEPTION 'Insufficient permissions on source subproject' USING ERRCODE = '42501';
  END IF;
  IF v_subproject_id IS NOT NULL AND NOT user_can_write_subproject(v_subproject_id, v_user_id) THEN
    IF TG_OP = 'UPDATE' THEN
      IF user_can_validate_place(OLD.place_id) AND validation_only_update(OLD, NEW, TG_TABLE_NAME) THEN
        NEW.updated_by := OLD.updated_by;
        NEW.updated_at := OLD.updated_at;
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'Insufficient permissions: writer or higher role required on this subproject'
      USING ERRCODE = '42501',
            DETAIL  = format('table=places operation=%s subproject_id=%s', TG_OP, v_subproject_id),
            HINT    = 'Contact the project owner to gain write access';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- For the project_users directory: designer+ on the project required.
CREATE OR REPLACE FUNCTION enforce_project_users_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id    uuid;
  v_project_id uuid;
BEGIN
  IF is_electric_sync() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  v_user_id := get_jwt_user_id();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501',
            HINT = 'A valid session is required to modify data';
  END IF;

  v_project_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.project_id ELSE NEW.project_id END;

  IF TG_OP = 'UPDATE' AND NEW.project_id IS DISTINCT FROM OLD.project_id
     AND NOT user_can_manage_project_roles(OLD.project_id, v_user_id) THEN
    RAISE EXCEPTION 'Insufficient permissions on source project' USING ERRCODE = '42501';
  END IF;
  IF v_project_id IS NOT NULL AND NOT user_can_manage_project_roles(v_project_id, v_user_id) THEN
    RAISE EXCEPTION 'Insufficient permissions: designer or owner role required to manage project members'
      USING ERRCODE = '42501',
            DETAIL  = format('table=project_users operation=%s project_id=%s', TG_OP, v_project_id),
            HINT    = 'Contact the project owner to gain designer access';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- For subproject_roles: design+ on subproject or parent project required.
CREATE OR REPLACE FUNCTION enforce_subproject_roles_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id       uuid;
  v_subproject_id uuid;
BEGIN
  IF is_electric_sync() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  v_user_id := get_jwt_user_id();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501',
            HINT = 'A valid session is required to modify data';
  END IF;

  v_subproject_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.subproject_id ELSE NEW.subproject_id END;

  IF TG_OP <> 'DELETE' AND NEW.role = 'own'::user_roles_enum THEN
    RAISE EXCEPTION 'Only triggers may set the owner role'
      USING ERRCODE = '42501',
            HINT = 'The owner role is assigned automatically to the user who created a project';
  END IF;

  IF v_subproject_id IS NOT NULL
     AND NOT user_can_manage_subproject_roles(v_subproject_id, v_user_id)
  THEN
    RAISE EXCEPTION 'Insufficient permissions: designer or owner role required to manage subproject members'
      USING ERRCODE = '42501',
            DETAIL  = format('table=subproject_roles operation=%s subproject_id=%s', TG_OP, v_subproject_id),
            HINT    = 'Contact the project owner to gain designer access';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- For place_roles: design+ on place, subproject, or parent project required.
CREATE OR REPLACE FUNCTION enforce_place_roles_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id  uuid;
  v_place_id uuid;
BEGIN
  IF is_electric_sync() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  v_user_id := get_jwt_user_id();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501',
            HINT = 'A valid session is required to modify data';
  END IF;

  v_place_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.place_id ELSE NEW.place_id END;

  IF TG_OP <> 'DELETE' AND NEW.role = 'own'::user_roles_enum THEN
    RAISE EXCEPTION 'Only triggers may set the owner role'
      USING ERRCODE = '42501',
            HINT = 'The owner role is assigned automatically to the user who created a project';
  END IF;

  IF v_place_id IS NOT NULL AND NOT user_can_manage_place_roles(v_place_id, v_user_id) THEN
    RAISE EXCEPTION 'Insufficient permissions: designer or owner role required to manage place members'
      USING ERRCODE = '42501',
            DETAIL  = format('table=place_roles operation=%s place_id=%s', TG_OP, v_place_id),
            HINT    = 'Contact the project owner to gain designer access';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- For tables with multiple nullable level FKs (charts, files, qc_assignments).
-- Uses the most specific non-null ID: place > subproject > project.
CREATE OR REPLACE FUNCTION enforce_multilevel_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id       uuid;
  v_row           jsonb;
  v_project_id    uuid;
  v_subproject_id uuid;
  v_place_id      uuid;
BEGIN
  IF is_electric_sync() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  v_user_id := get_jwt_user_id();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501',
            HINT = 'A valid session is required to modify data';
  END IF;

  v_row           := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
  v_place_id      := (v_row->>'place_id')::uuid;
  v_subproject_id := (v_row->>'subproject_id')::uuid;
  v_project_id    := (v_row->>'project_id')::uuid;

  IF v_place_id IS NOT NULL THEN
    IF NOT user_can_write_place(v_place_id, v_user_id) THEN
      RAISE EXCEPTION 'Insufficient permissions: writer or higher role required'
        USING ERRCODE = '42501',
              DETAIL  = format('table=%s operation=%s place_id=%s', TG_TABLE_NAME, TG_OP, v_place_id),
              HINT    = 'Contact the project owner to gain write access';
    END IF;
  ELSIF v_subproject_id IS NOT NULL THEN
    IF NOT user_can_write_subproject(v_subproject_id, v_user_id) THEN
      RAISE EXCEPTION 'Insufficient permissions: writer or higher role required'
        USING ERRCODE = '42501',
              DETAIL  = format('table=%s operation=%s subproject_id=%s', TG_TABLE_NAME, TG_OP, v_subproject_id),
              HINT    = 'Contact the project owner to gain write access';
    END IF;
  ELSIF v_project_id IS NOT NULL THEN
    IF NOT user_can_write_project(v_project_id, v_user_id) THEN
      RAISE EXCEPTION 'Insufficient permissions: writer or higher role required'
        USING ERRCODE = '42501',
              DETAIL  = format('table=%s operation=%s project_id=%s', TG_TABLE_NAME, TG_OP, v_project_id),
              HINT    = 'Contact the project owner to gain write access';
    END IF;
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- ─── Attach triggers ──────────────────────────────────────────────────────────
-- All triggers use WHEN (pg_trigger_depth() < 1) to avoid firing during
-- cascaded writes from other triggers (owner-setting, role-propagation, etc.).

-- projects
CREATE OR REPLACE TRIGGER enforce_projects_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON projects
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_projects_write();

-- project-level tables (direct project_id FK)
CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON place_levels
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE TRIGGER enforce_subprojects_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON subprojects
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_subprojects_write();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON taxonomies
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON lists
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON units
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON fields
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON table_views
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON field_groups
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON form_designs
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON field_sorts
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON wms_services
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON wms_layers
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON tile_layers
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON wfs_services
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON vector_layers
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE FUNCTION enforce_layer_cluster_default()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT is_electric_sync() AND NOT user_can_design_project(
    (SELECT project_id FROM vector_layers WHERE vector_layer_id = NEW.vector_layer_id),
    get_jwt_user_id()
  ) THEN
    RAISE EXCEPTION 'A project designer or owner is required to change the clustering default'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION enforce_layer_cluster_default() FROM PUBLIC, web_anon;

CREATE OR REPLACE TRIGGER enforce_layer_cluster_insert
BEFORE INSERT ON layer_presentations
FOR EACH ROW WHEN (NOT NEW.cluster_markers)
EXECUTE FUNCTION enforce_layer_cluster_default();

CREATE OR REPLACE TRIGGER enforce_layer_cluster_update
BEFORE UPDATE ON layer_presentations
FOR EACH ROW WHEN (NEW.cluster_markers IS DISTINCT FROM OLD.cluster_markers)
EXECUTE FUNCTION enforce_layer_cluster_default();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON project_reports
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON project_report_designs
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON project_report_subdesigns
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON subproject_report_designs
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

CREATE OR REPLACE TRIGGER enforce_project_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON project_crs
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_write();

-- project_roles (designer+ required; only triggers set 'own')
CREATE OR REPLACE FUNCTION enforce_project_roles_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id    uuid;
  v_project_id uuid;
BEGIN
  IF is_electric_sync() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  v_user_id := get_jwt_user_id();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501',
            HINT = 'A valid session is required to modify data';
  END IF;

  v_project_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.project_id ELSE NEW.project_id END;

  IF TG_OP <> 'DELETE' AND NEW.role = 'own'::user_roles_enum THEN
    RAISE EXCEPTION 'Only triggers may set the owner role'
      USING ERRCODE = '42501',
            HINT = 'The owner role is assigned automatically to the user who created a project';
  END IF;

  IF v_project_id IS NOT NULL AND NOT user_can_manage_project_roles(v_project_id, v_user_id) THEN
    RAISE EXCEPTION 'Insufficient permissions: designer or owner role required to manage project members'
      USING ERRCODE = '42501',
            DETAIL  = format('table=project_roles operation=%s project_id=%s', TG_OP, v_project_id),
            HINT    = 'Contact the project owner to gain designer access';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- ─── users.email: changed by the auth server alone ───────────────────────────
-- The e-mail a user signs in with is the login identity. It changes in two
-- verified steps on the auth server — a code to the current address, then one
-- to the new one (backend/auth/auth.mjs, emailOtpOptions.changeEmail). A
-- request of the app may write the other columns of a user's row, not this
-- one: an address nobody verified must not become the login identity. The
-- auth server and the seeds connect without a session's claims.

CREATE OR REPLACE FUNCTION enforce_users_email_auth_only()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email AND get_jwt_user_id() IS NOT NULL THEN
    RAISE EXCEPTION 'The e-mail address of a user is changed by the auth server, in two verified steps'
      USING ERRCODE = '42501',
            DETAIL = format('table=users operation=%s user_id=%s', TG_OP, NEW.user_id),
            HINT   = 'Change it on the settings page, with the codes sent to the current and to the new address';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER enforce_users_email_auth_only_trigger
BEFORE UPDATE OF email ON users
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_users_email_auth_only();

-- project_users directory (designer+ required)
CREATE OR REPLACE TRIGGER enforce_project_users_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON project_users
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_users_write();

CREATE OR REPLACE TRIGGER enforce_project_roles_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON project_roles
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_project_roles_write();

-- subproject-level tables (goal reports reach the subproject through their goal)
CREATE OR REPLACE TRIGGER enforce_subproject_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON goal_reports
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_subproject_write();

CREATE OR REPLACE TRIGGER enforce_subproject_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON goals
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_subproject_write();

CREATE OR REPLACE TRIGGER enforce_subproject_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON observation_imports
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_subproject_write();

CREATE OR REPLACE TRIGGER enforce_subproject_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON subproject_reports
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_subproject_write();

CREATE OR REPLACE TRIGGER enforce_subproject_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON subproject_taxa
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_subproject_write();

-- subproject_roles (designer+ required)
CREATE OR REPLACE TRIGGER enforce_subproject_roles_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON subproject_roles
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_subproject_roles_write();

-- places table (uses subproject_id; navigates parent_id for level 2)
CREATE OR REPLACE TRIGGER enforce_places_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON places
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_places_write();

-- place-level tables (direct place_id FK)
CREATE OR REPLACE TRIGGER enforce_place_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON actions
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_place_write();

CREATE OR REPLACE TRIGGER enforce_place_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON action_reports
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_place_write();

CREATE OR REPLACE TRIGGER enforce_place_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON checks
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_place_write();

CREATE OR REPLACE TRIGGER enforce_place_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON check_reports
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_place_write();

CREATE OR REPLACE TRIGGER enforce_place_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON observations
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_place_write();

-- place_roles (designer+ required)
CREATE OR REPLACE TRIGGER enforce_place_roles_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON place_roles
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_place_roles_write();

-- multi-level tables: charts, files, qc_assignments
-- (have project_id, subproject_id, place_id all nullable;
--  check the most specific non-null one)
CREATE OR REPLACE TRIGGER enforce_multilevel_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON charts
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_multilevel_write();

CREATE OR REPLACE TRIGGER enforce_multilevel_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON files
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_multilevel_write();

CREATE OR REPLACE TRIGGER enforce_multilevel_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON qc_assignments
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_multilevel_write();

CREATE OR REPLACE TRIGGER enforce_multilevel_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON export_assignments
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_multilevel_write();

-- ─── Root quality controls and exports: whose they are ────────────────────────

-- qcs and exports carry no policy (reference data stays open,
-- 31_rolePolicies.sql): every signed-in user reads them all and assigns them
-- to projects, as before. The account_id adds the owner: a row made through
-- the API belongs to an account, so that it is exported with it
-- (src/modules/userDump/ownedData.ts) and goes when the account goes (the
-- foreign key cascades). A row without an account is the installation's, as
-- the seeds are — which run under electric.syncing.
-- INSERT: a row that names no account gets the caller's first one, the account
--         createProject picks too. One that names an account needs its owner
-- UPDATE, DELETE: an account's row is its owner's to change; the
--         installation's is everybody's, as before. A row keeps its account
-- For tables with an account_id column and no project: qcs, exports.
CREATE OR REPLACE FUNCTION enforce_account_owned_definition()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id uuid;
  v_account_id uuid;
BEGIN
  IF is_electric_sync() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  v_user_id := get_jwt_user_id();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501',
      HINT = 'A valid session is required to modify data';
  END IF;

  v_account_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.account_id ELSE NEW.account_id END;

  IF TG_OP = 'INSERT' AND v_account_id IS NULL THEN
    -- the installation's row when the caller has no account, as before
    SELECT account_id INTO v_account_id
    FROM accounts
    WHERE user_id = v_user_id
    LIMIT 1;
    NEW.account_id := v_account_id;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    RAISE EXCEPTION 'Insufficient permissions: a root quality control or export keeps its account'
      USING ERRCODE = '42501',
            DETAIL  = format('table=%s operation=UPDATE account_id=%s -> %s', TG_TABLE_NAME, OLD.account_id, NEW.account_id),
            HINT    = 'Only the owner of its account changes a root quality control or export; the installation''s own, without an account, may be changed by everyone';
  END IF;

  IF v_account_id IS NULL THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM accounts
    WHERE account_id = v_account_id
      AND user_id = v_user_id
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions: a root quality control or export is its account''s to change'
      USING ERRCODE = '42501',
            DETAIL  = format('table=%s operation=%s account_id=%s', TG_TABLE_NAME, TG_OP, v_account_id),
            HINT    = 'Only the owner of its account changes a root quality control or export; the installation''s own, without an account, may be changed by everyone';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE OR REPLACE TRIGGER enforce_account_owned_definition_trigger
BEFORE INSERT OR UPDATE OR DELETE ON qcs
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_account_owned_definition();

CREATE OR REPLACE TRIGGER enforce_account_owned_definition_trigger
BEFORE INSERT OR UPDATE OR DELETE ON exports
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_account_owned_definition();
