-- Apply to existing databases as well as fresh ones, including history.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS places_label_recipe jsonb;
ALTER TABLE table_views ADD COLUMN IF NOT EXISTS label_recipe jsonb;
ALTER TABLE place_levels ADD COLUMN IF NOT EXISTS label_recipe jsonb;
ALTER TABLE IF EXISTS projects_history ADD COLUMN IF NOT EXISTS places_label_recipe jsonb;
ALTER TABLE IF EXISTS table_views_history ADD COLUMN IF NOT EXISTS label_recipe jsonb;
ALTER TABLE IF EXISTS place_levels_history ADD COLUMN IF NOT EXISTS label_recipe jsonb;
ALTER TABLE IF EXISTS partman.template_public_projects_history ADD COLUMN IF NOT EXISTS places_label_recipe jsonb;
ALTER TABLE IF EXISTS partman.template_public_table_views_history ADD COLUMN IF NOT EXISTS label_recipe jsonb;
ALTER TABLE IF EXISTS partman.template_public_place_levels_history ADD COLUMN IF NOT EXISTS label_recipe jsonb;

CREATE OR REPLACE FUNCTION ps_label_from_recipe(recipe jsonb, row_values jsonb)
RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  part jsonb;
  part_type text;
  part_value text;
  field_value text;
  fallback text;
  result text := '';
BEGIN
  IF recipe IS NULL THEN RETURN NULL; END IF;
  IF jsonb_typeof(recipe) <> 'array' THEN
    RAISE EXCEPTION 'Label recipe must be an array';
  END IF;
  FOR part IN SELECT value FROM jsonb_array_elements(recipe) LOOP
    part_type := part ->> 'type';
    part_value := part ->> 'value';
    IF part_value IS NULL THEN
      RAISE EXCEPTION 'Label recipe part requires a value';
    ELSIF part_type = 'separator' THEN
      result := result || part_value;
    ELSIF part_type = 'field' AND left(part_value, 5) = 'data:' THEN
      field_value := row_values -> 'data' ->> substr(part_value, 6);
      IF NOT coalesce((part ->> 'allow_empty')::boolean, false) THEN
        field_value := nullif(field_value, '');
      END IF;
      IF field_value IS NULL AND part ? 'fallback_fields' THEN
        FOR fallback IN SELECT jsonb_array_elements_text(part -> 'fallback_fields') LOOP
          IF left(fallback, 5) <> 'data:' THEN
            RAISE EXCEPTION 'Invalid label recipe fallback field: %', fallback;
          END IF;
          field_value := row_values -> 'data' ->> substr(fallback, 6);
          IF NOT coalesce(part -> 'allow_empty_fallback_fields' ? fallback, false) THEN
            field_value := nullif(field_value, '');
          END IF;
          EXIT WHEN field_value IS NOT NULL;
        END LOOP;
      END IF;
      result := result || coalesce(field_value, part ->> 'default', '');
    ELSIF part_type = 'field' AND left(part_value, 7) = 'column:' THEN
      result := result || coalesce(row_values ->> substr(part_value, 8), part ->> 'default', '');
    ELSE
      RAISE EXCEPTION 'Invalid label recipe part: %', part;
    END IF;
  END LOOP;
  RETURN CASE WHEN btrim(result) = '' THEN NULL ELSE result END;
END;
$$;

CREATE OR REPLACE FUNCTION ps_place_label(
  recipe jsonb, label_by text, place_id uuid, level integer, name text,
  since integer, until integer, data jsonb
)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(
    CASE WHEN recipe = '[]'::jsonb THEN place_id::text END,
    ps_label_from_recipe(recipe, jsonb_build_object(
      'place_id', place_id, 'level', level, 'name', name,
      'since', since, 'until', until, 'data', data
    )),
    CASE
      WHEN label_by IS NULL OR label_by = 'id' THEN place_id::text
      WHEN label_by = 'level' THEN level::text
      WHEN label_by = 'name' THEN coalesce(nullif(name, ''), place_id::text)
      WHEN data -> label_by IS NULL THEN place_id::text
      ELSE data ->> label_by
    END
  )
$$;

CREATE OR REPLACE FUNCTION ps_refresh_place_level_labels(target_project uuid, target_level integer)
RETURNS void LANGUAGE sql AS $$
  UPDATE places p
  SET label = ps_place_label(coalesce((SELECT pl.label_recipe FROM place_levels pl WHERE pl.project_id = pr.project_id AND pl.level = p.level ORDER BY pl.place_level_id LIMIT 1), pr.places_label_recipe), pr.places_label_by, p.place_id, p.level, p.name, p.since, p.until, p.data)
  FROM projects pr
  WHERE pr.project_id = target_project AND p.level = target_level
    AND p.subproject_id IN (SELECT subproject_id FROM subprojects WHERE project_id = target_project)
    AND p.label IS DISTINCT FROM ps_place_label(coalesce((SELECT pl.label_recipe FROM place_levels pl WHERE pl.project_id = pr.project_id AND pl.level = p.level ORDER BY pl.place_level_id LIMIT 1), pr.places_label_recipe), pr.places_label_by, p.place_id, p.level, p.name, p.since, p.until, p.data)
$$;

CREATE OR REPLACE FUNCTION place_levels_places_label_trigger()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(nullif(current_setting('electric.syncing', true), ''), 'false')::boolean THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM ps_refresh_place_level_labels(OLD.project_id, OLD.level);
  END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND (OLD.project_id, OLD.level) IS DISTINCT FROM (NEW.project_id, NEW.level)) THEN
    PERFORM ps_refresh_place_level_labels(NEW.project_id, NEW.level);
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS place_levels_places_label_trigger ON place_levels;
CREATE TRIGGER place_levels_places_label_trigger
AFTER INSERT OR DELETE OR UPDATE OF label_recipe, project_id, level ON place_levels
FOR EACH ROW EXECUTE FUNCTION place_levels_places_label_trigger();

CREATE OR REPLACE FUNCTION projects_places_label_trigger()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(nullif(current_setting('electric.syncing', true), ''), 'false')::boolean THEN
    RETURN NEW;
  END IF;

  UPDATE places p SET label = ps_place_label(coalesce((SELECT pl.label_recipe FROM place_levels pl WHERE pl.project_id = NEW.project_id AND pl.level = p.level ORDER BY pl.place_level_id LIMIT 1), NEW.places_label_recipe), NEW.places_label_by, p.place_id, p.level, p.name, p.since, p.until, p.data)
  WHERE p.subproject_id IN (
    SELECT subproject_id FROM subprojects WHERE project_id = NEW.project_id
  )
  AND p.label IS DISTINCT FROM ps_place_label(coalesce((SELECT pl.label_recipe FROM place_levels pl WHERE pl.project_id = NEW.project_id AND pl.level = p.level ORDER BY pl.place_level_id LIMIT 1), NEW.places_label_recipe), NEW.places_label_by, p.place_id, p.level, p.name, p.since, p.until, p.data);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS projects_places_label_trigger ON projects;
CREATE TRIGGER projects_places_label_trigger
AFTER UPDATE OF places_label_by, places_label_recipe ON projects
FOR EACH ROW EXECUTE FUNCTION projects_places_label_trigger();

CREATE OR REPLACE FUNCTION places_label_trigger()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  recipe jsonb;
  label_by text;
BEGIN
  IF coalesce(nullif(current_setting('electric.syncing', true), ''), 'false')::boolean THEN
    RETURN NEW;
  END IF;
  SELECT coalesce((SELECT pl.label_recipe FROM place_levels pl WHERE pl.project_id = p.project_id AND pl.level = NEW.level ORDER BY pl.place_level_id LIMIT 1), p.places_label_recipe), p.places_label_by INTO recipe, label_by
  FROM projects p JOIN subprojects s ON s.project_id = p.project_id
  WHERE s.subproject_id = NEW.subproject_id;

  UPDATE places SET label = ps_place_label(recipe, label_by, NEW.place_id, NEW.level, NEW.name, NEW.since, NEW.until, NEW.data)
  WHERE place_id = NEW.place_id
    AND label IS DISTINCT FROM ps_place_label(recipe, label_by, NEW.place_id, NEW.level, NEW.name, NEW.since, NEW.until, NEW.data);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS places_label_trigger ON places;
CREATE TRIGGER places_label_trigger
AFTER INSERT OR UPDATE OF subproject_id, level, name, since, until, data ON places
FOR EACH ROW EXECUTE FUNCTION places_label_trigger();
