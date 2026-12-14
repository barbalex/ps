-- Neither table is exposed by PostgREST or synced as collaborator data.
CREATE SCHEMA IF NOT EXISTS map_preferences;
CREATE TABLE IF NOT EXISTS map_preferences.templates (
  project_id uuid PRIMARY KEY REFERENCES public.projects ON DELETE CASCADE,
  view jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS map_preferences.starting_views (
  project_user_id uuid PRIMARY KEY REFERENCES public.project_users ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects ON DELETE CASCADE,
  view jsonb NOT NULL
);

CREATE OR REPLACE FUNCTION map_preferences.valid_view(p_view jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(p_view IS NOT NULL
    AND jsonb_typeof(p_view) = 'object'
    AND p_view - ARRAY['layers','filter','area','bounds'] = '{}'::jsonb
    AND jsonb_typeof(p_view->'layers') = 'array'
    AND jsonb_typeof(p_view->'filter') = 'array'
    AND p_view->>'area' IN ('all','inside','outside')
    AND jsonb_typeof(p_view->'bounds') = 'array'
    AND jsonb_array_length(p_view->'bounds') = 4
    AND NOT jsonb_path_exists(p_view, '$.bounds[*] ? (@.type() != "number")')
    AND (p_view->'bounds'->>0)::numeric < (p_view->'bounds'->>2)::numeric
    AND (p_view->'bounds'->>1)::numeric < (p_view->'bounds'->>3)::numeric
    AND NOT jsonb_path_exists(p_view, '$.layers[*] ? (@.type() != "string")')
    AND NOT jsonb_path_exists(p_view, '$.layers[*] ? (!(@ like_regex "^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$" flag "i"))')
    AND NOT jsonb_path_exists(p_view, '$.filter[*] ? (@.type() != "object")'), false)
$$;

CREATE OR REPLACE FUNCTION map_preferences.seed_new_member()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO map_preferences.starting_views
    SELECT NEW.project_user_id, project_id, view FROM map_preferences.templates
    WHERE project_id = NEW.project_id;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER seed_project_map_template
AFTER INSERT ON public.project_users FOR EACH ROW
EXECUTE FUNCTION map_preferences.seed_new_member();

CREATE OR REPLACE FUNCTION save_project_map_template(p_project_id uuid, p_view jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT user_can_design_project(p_project_id, get_jwt_user_id()) THEN
    RAISE EXCEPTION 'Project designer or owner required' USING ERRCODE = '42501';
  END IF;
  IF NOT map_preferences.valid_view(p_view) THEN
    RAISE EXCEPTION 'Invalid map template' USING ERRCODE = '22023';
  END IF;
  INSERT INTO map_preferences.templates VALUES (p_project_id, p_view)
  ON CONFLICT (project_id) DO UPDATE SET view = excluded.view;
END;
$$;

CREATE OR REPLACE FUNCTION project_map_template(p_project_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  seed map_preferences.starting_views%ROWTYPE;
BEGIN
  IF NOT user_reads_project(p_project_id) THEN
    RAISE EXCEPTION 'Project membership required' USING ERRCODE = '42501';
  END IF;
  SELECT s.* INTO seed FROM map_preferences.starting_views s
    JOIN project_roles r USING (project_id, project_user_id)
    WHERE s.project_id = p_project_id
      AND s.project_user_id IN (SELECT project_user_id FROM jwt_project_user_ids());
  RETURN jsonb_build_object(
    'current', (SELECT view FROM map_preferences.templates WHERE project_id = p_project_id),
    'initial', seed.view, 'membership', seed.project_user_id);
END;
$$;

CREATE OR REPLACE FUNCTION project_map_preferences_for_export(p_project_ids uuid[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(
    jsonb_object_agg(ids.project_id::text, project_map_template(ids.project_id)),
    '{}'::jsonb
  )
  FROM (SELECT DISTINCT unnest(p_project_ids) AS project_id) ids
$$;

CREATE OR REPLACE FUNCTION restore_project_map_preferences(
  p_project_id uuid,
  p_current jsonb,
  p_initial jsonb
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  membership_id uuid;
BEGIN
  IF NOT user_can_design_project(p_project_id, get_jwt_user_id()) THEN
    RAISE EXCEPTION 'Project designer or owner required' USING ERRCODE = '42501';
  END IF;

  IF p_current IS NULL THEN
    DELETE FROM map_preferences.templates WHERE project_id = p_project_id;
  ELSE
    IF NOT map_preferences.valid_view(p_current) THEN
      RAISE EXCEPTION 'Invalid map template' USING ERRCODE = '22023';
    END IF;
    INSERT INTO map_preferences.templates (project_id, view)
    VALUES (p_project_id, p_current)
    ON CONFLICT (project_id) DO UPDATE SET view = excluded.view;
  END IF;

  SELECT r.project_user_id INTO membership_id
  FROM project_roles r
  WHERE r.project_id = p_project_id
    AND r.project_user_id IN (SELECT project_user_id FROM jwt_project_user_ids())
  LIMIT 1;

  IF p_initial IS NULL THEN
    DELETE FROM map_preferences.starting_views
    WHERE project_id = p_project_id AND project_user_id = membership_id;
  ELSE
    IF NOT map_preferences.valid_view(p_initial) THEN
      RAISE EXCEPTION 'Invalid initial map view' USING ERRCODE = '22023';
    END IF;
    IF membership_id IS NULL THEN
      RAISE EXCEPTION 'Project membership required' USING ERRCODE = '42501';
    END IF;
    INSERT INTO map_preferences.starting_views (project_user_id, project_id, view)
    VALUES (membership_id, p_project_id, p_initial)
    ON CONFLICT (project_user_id) DO UPDATE
      SET project_id = excluded.project_id, view = excluded.view;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION acknowledge_project_map_template(p_project_id uuid, p_membership uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM map_preferences.starting_views s USING project_roles r
    WHERE s.project_user_id = p_membership AND s.project_id = p_project_id
      AND r.project_id = s.project_id AND r.project_user_id = s.project_user_id
      AND s.project_user_id IN (SELECT project_user_id FROM jwt_project_user_ids())
$$;

REVOKE ALL ON FUNCTION save_project_map_template(uuid,jsonb), project_map_template(uuid),
  project_map_preferences_for_export(uuid[]),
  restore_project_map_preferences(uuid,jsonb,jsonb),
  map_preferences.valid_view(jsonb),
  acknowledge_project_map_template(uuid,uuid) FROM PUBLIC, web_anon;
GRANT EXECUTE ON FUNCTION save_project_map_template(uuid,jsonb), project_map_template(uuid),
  project_map_preferences_for_export(uuid[]),
  restore_project_map_preferences(uuid,jsonb,jsonb),
  acknowledge_project_map_template(uuid,uuid) TO app_user;
NOTIFY pgrst, 'reload schema';
