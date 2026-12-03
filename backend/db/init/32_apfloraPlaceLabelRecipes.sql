-- Existing imported labels must agree before the recipe is installed.
DO $$
DECLARE
  item record;
  mismatch_count bigint;
BEGIN
  PERFORM set_config('electric.syncing', 'true', true);
  FOR item IN
    SELECT * FROM (VALUES
      ('0195a101-0000-7000-8000-000000000001'::uuid, 1, '[{"type":"field","value":"data:nr","default":"(keine Nr)"},{"type":"separator","value":": "},{"type":"field","value":"data:name","default":"(kein Name)","allow_empty":true}]'::jsonb),
      ('0195a101-0000-7000-8000-000000000001'::uuid, 2, '[{"type":"field","value":"data:nr","default":"(keine Nr)"},{"type":"separator","value":": "},{"type":"field","value":"data:flurname","fallback_fields":["data:gemeinde"],"allow_empty_fallback_fields":["data:gemeinde"],"default":"(kein Flurname)"}]'::jsonb),
      ('0195a101-0000-7000-8000-000000000101'::uuid, 1, '[{"type":"field","value":"data:nr","default":"(keine Nr)"},{"type":"separator","value":": "},{"type":"field","value":"data:name","default":"(kein Name)","allow_empty":true}]'::jsonb),
      ('0195a101-0000-7000-8000-000000000101'::uuid, 2, '[{"type":"field","value":"data:nr","default":"(keine Nr)"},{"type":"separator","value":": "},{"type":"field","value":"data:flurname","fallback_fields":["data:gemeinde"],"allow_empty_fallback_fields":["data:gemeinde"],"default":"(kein Flurname)"}]'::jsonb)
    ) AS recipes(project_id, level, recipe)
  LOOP
    IF EXISTS (
      SELECT 1 FROM place_levels pl JOIN projects pr USING (project_id)
      WHERE pl.project_id = item.project_id AND pl.level = item.level
        AND pl.label_recipe IS NULL AND pr.places_label_by = 'name'
        AND pr.places_label_recipe IS NULL
    ) THEN
      SELECT count(*) INTO mismatch_count FROM places p
      JOIN subprojects s ON s.subproject_id = p.subproject_id
      WHERE s.project_id = item.project_id AND p.level = item.level
        AND p.label IS DISTINCT FROM ps_place_label(item.recipe, 'name', p.place_id, p.level, p.name, p.since, p.until, p.data);
      IF mismatch_count > 0 THEN
        RAISE EXCEPTION 'Cannot install apflora place label recipe for project % level %: % existing labels differ; review them first', item.project_id, item.level, mismatch_count;
      END IF;
      UPDATE place_levels SET label_recipe = item.recipe
      WHERE project_id = item.project_id AND level = item.level AND label_recipe IS NULL;
    END IF;
  END LOOP;
END $$;
