-- Installable on existing databases. Do not silently backfill historical grants.
CREATE OR REPLACE FUNCTION places_insert_inherit_role_trigger()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.level = 1 THEN
    INSERT INTO place_roles(place_id, project_user_id, role)
    SELECT NEW.place_id, project_user_id, role FROM subproject_roles
    WHERE subproject_id = NEW.subproject_id AND role NOT IN ('read-specific', 'write-specific')
    ON CONFLICT (project_user_id, place_id) DO NOTHING;
  ELSIF NEW.level = 2 THEN
    INSERT INTO place_roles(place_id, project_user_id, role)
    SELECT NEW.place_id, r.project_user_id, r.role
    FROM place_roles r JOIN places p USING (place_id)
    WHERE p.place_id = NEW.parent_id AND p.level = 1 AND p.subproject_id = NEW.subproject_id
      AND r.role NOT IN ('read-specific', 'write-specific')
    ON CONFLICT (project_user_id, place_id) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER places_insert_inherit_role_trigger
AFTER INSERT ON places FOR EACH ROW
WHEN (pg_trigger_depth() = 0 AND COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean IS FALSE)
EXECUTE FUNCTION places_insert_inherit_role_trigger();

CREATE OR REPLACE FUNCTION place_roles_cascade_trigger()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Removing or reassigning a population grant must not leave the old member's
  -- subpopulation grants behind. Project/subproject cascades handle both levels themselves.
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND
      (OLD.place_id, OLD.project_user_id) IS DISTINCT FROM (NEW.place_id, NEW.project_user_id)) THEN
    DELETE FROM place_roles r USING places p JOIN places c
      ON c.parent_id = p.place_id AND c.subproject_id = p.subproject_id
    WHERE r.project_user_id = OLD.project_user_id AND r.place_id = c.place_id
      AND p.place_id = OLD.place_id AND p.level = 1 AND c.level = 2;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN NULL; END IF;

  IF NEW.role IN ('read-specific', 'write-specific') THEN
    DELETE FROM place_roles r USING places p JOIN places c
      ON c.parent_id = p.place_id AND c.subproject_id = p.subproject_id
    WHERE r.project_user_id = NEW.project_user_id AND r.place_id = c.place_id
      AND p.place_id = NEW.place_id AND p.level = 1 AND c.level = 2;
  ELSE
    INSERT INTO place_roles (place_id, project_user_id, role)
    SELECT c.place_id, NEW.project_user_id, NEW.role
    FROM places p JOIN places c ON c.parent_id = p.place_id AND c.subproject_id = p.subproject_id
    WHERE p.place_id = NEW.place_id AND p.level = 1 AND c.level = 2
    ON CONFLICT (project_user_id, place_id) DO UPDATE SET role = EXCLUDED.role;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS place_roles_specific_trigger ON place_roles;
DROP FUNCTION IF EXISTS place_roles_specific_trigger();
CREATE OR REPLACE TRIGGER place_roles_cascade_trigger
AFTER INSERT OR UPDATE OF role, project_user_id, place_id OR DELETE ON place_roles
FOR EACH ROW
WHEN (pg_trigger_depth() = 0 AND COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean IS FALSE)
EXECUTE FUNCTION place_roles_cascade_trigger();
