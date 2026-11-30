-- 04_ownVectorLayers.sql
--
-- Own vector layers (vector_layers.type = 'own') follow the place levels'
-- configuration: a table's layer exists for exactly the place levels the
-- table is configured for. That is one rule for the server's triggers
-- (29_ownVectorLayerTriggers.sql) and for the client, which completes the
-- set after its sync (src/modules/ensureOwnVectorLayers.ts) — both read it
-- from own_vector_layers_needed below, so it is stated once.
--
-- What the rule asks for, per project:
-- - the base: places_1. Level 1 is there before any level is configured —
--   places are created all the same, and place/Header.tsx gives them their
--   layer when it creates one
-- - for each place level: actions_<level>, checks_<level>,
--   observations_assigned_<level> and observations_assigned_lines_<level>
--   where the level's flag is on. A second level has its places layer too,
--   places_2. The observation layers are created once the project has
--   observations to draw (ready below), and kept.
-- - table views: a view on places, actions or checks (a table with
--   geometries) that the level enables in place_levels.table_views gets a
--   layer of its own, view_<level>_<table_view_id>, one per level. It draws
--   the view's rows among the places of that level.
-- - the level-less observations_to_assess and observations_not_to_assign
--   exist where some level has observations.
--
-- A layer that is no longer configured is deleted, with its displays and
-- presentations: the standard-named layers of the tables — places_2 with
-- its place level, actions, checks and observations with the level's flag —
-- and the layers of views (a deleted view takes its layers with it, by the
-- foreign key). A place level removed takes all of its layers, places
-- included: its places stay in the database, off the map. Only the base,
-- places_1, is asked for by no level and so never removed; nor are layers
-- with a name of their own (fixtures name them freely), nor the project
-- area.
--
-- Numbered 04 so that 05 creates vector_layers_history with the new column;
-- the IF EXISTS lines serve databases that already have the history table.

ALTER TABLE vector_layers
  ADD COLUMN IF NOT EXISTS table_view_id uuid DEFAULT NULL
    REFERENCES table_views(table_view_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE IF EXISTS vector_layers_history
  ADD COLUMN IF NOT EXISTS table_view_id uuid;

ALTER TABLE IF EXISTS partman.template_public_vector_layers_history
  ADD COLUMN IF NOT EXISTS table_view_id uuid;

CREATE INDEX IF NOT EXISTS vector_layers_table_view_id_idx
  ON vector_layers USING btree(table_view_id);

COMMENT ON COLUMN vector_layers.table_view_id IS
  'The table view an own layer draws: one layer per view and place level the view is enabled for. NULL for the layers of whole tables. Deleting the view deletes its layers.';

-- The triggers that used to create places_1/actions_1/checks_1 on every new
-- project and the level-2 layers are gone from 07_triggers.sql. On databases
-- that still have them they would keep making layers nothing configured for.
DROP TRIGGER IF EXISTS projects_create_vector_layers_trigger ON projects;
DROP TRIGGER IF EXISTS place_levels_create_vector_layers_trigger ON place_levels;
DROP FUNCTION IF EXISTS projects_create_vector_layers_trigger();
DROP FUNCTION IF EXISTS place_levels_create_vector_layers_trigger();

-- observations of a project: through their import's subproject, or through
-- the place they are assigned to. Inner joins, from the project's side: both
-- stop at the first row, also for a project without any — a left join from
-- observations would scan them all, each time
CREATE OR REPLACE FUNCTION project_has_observations(p_project_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
    FROM subprojects s
    JOIN observation_imports oi ON oi.subproject_id = s.subproject_id
    JOIN observations o ON o.observation_import_id = oi.observation_import_id
    WHERE s.project_id = p_project_id)
  OR EXISTS (
    SELECT 1
    FROM subprojects s
    JOIN places p ON p.subproject_id = s.subproject_id
    JOIN observations o ON o.place_id = p.place_id
    WHERE s.project_id = p_project_id)
$$;

-- The own layers the configuration asks for. p_project_id NULL: every
-- project's. ready: whether the layer can be drawn now — false only for
-- the observation layers of a project without observations.
CREATE OR REPLACE FUNCTION own_vector_layers_needed(p_project_id uuid DEFAULT NULL)
RETURNS TABLE (
  project_id uuid,
  own_table text,
  own_table_level integer,
  table_view_id uuid,
  name text,
  label_de text,
  label_en text,
  label_fr text,
  label_it text,
  ready boolean
)
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  level_row record;
  view_row record;
  obs_project record;
  tables text[];
  ready boolean;
BEGIN
  -- the base
  RETURN QUERY
    SELECT p.project_id, 'places'::text, 1, NULL::uuid, 'places_1'::text,
           NULL::text, NULL::text, NULL::text, NULL::text, TRUE
    FROM projects p
    WHERE p_project_id IS NULL OR p.project_id = p_project_id;

  FOR level_row IN
    SELECT pl.*, coalesce(pl.table_views, '{}'::jsonb) AS enabled_views
    FROM place_levels pl
    WHERE (p_project_id IS NULL OR pl.project_id = p_project_id)
      AND pl.level IN (1, 2)
    ORDER BY pl.project_id, pl.level
  LOOP
    -- the first level's places layer is the base above
    tables := CASE WHEN level_row.level = 2 THEN ARRAY['places'] ELSE '{}'::text[] END;
    IF level_row.actions THEN tables := tables || ARRAY['actions']; END IF;
    IF level_row.checks THEN tables := tables || ARRAY['checks']; END IF;
    ready := FALSE;
    IF level_row.observations THEN
      tables := tables || ARRAY['observations_assigned', 'observations_assigned_lines'];
      ready := project_has_observations(level_row.project_id);
    END IF;

    RETURN QUERY
      SELECT level_row.project_id, t.own_table, level_row.level, NULL::uuid,
             t.own_table || '_' || level_row.level,
             NULL::text, NULL::text, NULL::text, NULL::text,
             t.own_table NOT LIKE 'observations%' OR ready
      FROM unnest(tables) AS t(own_table);

    FOR view_row IN
      SELECT tv.table_view_id, tv.table_name,
             tv.name_plural_de, tv.name_plural_en, tv.name_plural_fr, tv.name_plural_it
      FROM table_views tv
      WHERE tv.project_id = level_row.project_id
        AND tv.table_name IN ('places', 'actions', 'checks')
        AND level_row.enabled_views -> tv.table_view_id::text = 'true'::jsonb
      ORDER BY tv.sort, tv.label
    LOOP
      RETURN QUERY
        SELECT level_row.project_id, view_row.table_name, level_row.level,
               view_row.table_view_id,
               'view_' || level_row.level || '_' || view_row.table_view_id::text,
               view_row.name_plural_de, view_row.name_plural_en,
               view_row.name_plural_fr, view_row.name_plural_it,
               TRUE;
    END LOOP;
  END LOOP;

  FOR obs_project IN
    SELECT DISTINCT pl.project_id
    FROM place_levels pl
    WHERE (p_project_id IS NULL OR pl.project_id = p_project_id)
      AND pl.observations
  LOOP
    ready := project_has_observations(obs_project.project_id);
    RETURN QUERY
      SELECT obs_project.project_id, t.own_table, NULL::integer, NULL::uuid,
             t.own_table,
             NULL::text, NULL::text, NULL::text, NULL::text,
             ready
      FROM unnest(ARRAY['observations_to_assess', 'observations_not_to_assign'])
             AS t(own_table);
  END LOOP;
END;
$$;

-- Brings a project's own layers in line with its configuration: creates what
-- is missing (the vector_layers insert trigger gives each its display),
-- renames the layers of a renamed view, and deletes what is no longer
-- configured. Called by the server's triggers (29) and safe to call again
-- at any time.
CREATE OR REPLACE FUNCTION reconcile_own_vector_layers(p_project_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  needed record;
BEGIN
  -- a project that is gone has nothing to bring in line: its layers go with
  -- it, on delete cascade, whatever is left of them for a moment
  IF NOT EXISTS (SELECT 1 FROM projects WHERE project_id = p_project_id) THEN
    RETURN;
  END IF;

  FOR needed IN
    SELECT * FROM own_vector_layers_needed(p_project_id) WHERE ready
  LOOP
    -- a layer of that table and level counts, whatever its name
    INSERT INTO vector_layers (project_id, type, own_table, own_table_level, table_view_id, name,
                               label_de, label_en, label_fr, label_it)
    SELECT needed.project_id, 'own', needed.own_table::vector_layer_own_tables_enum,
           needed.own_table_level, needed.table_view_id, needed.name,
           needed.label_de, needed.label_en, needed.label_fr, needed.label_it
    WHERE NOT EXISTS (
      SELECT 1 FROM vector_layers vl
      WHERE vl.project_id = needed.project_id
        AND ((needed.table_view_id IS NULL AND vl.table_view_id IS NULL
              AND vl.own_table::text = needed.own_table
              AND vl.own_table_level IS NOT DISTINCT FROM needed.own_table_level)
          OR (needed.table_view_id IS NOT NULL
              AND vl.table_view_id = needed.table_view_id
              AND vl.own_table_level IS NOT DISTINCT FROM needed.own_table_level)))
    ON CONFLICT ON CONSTRAINT vector_layer_names_should_be_unique_in_project DO NOTHING;

    -- its display, what makes a layer drawable. The vector_layers insert
    -- trigger makes it — except under electric.syncing, where the backfill
    -- (30) runs; this makes sure, and finds the trigger's when there is one
    INSERT INTO vector_layer_displays (vector_layer_id)
    SELECT vl.vector_layer_id
    FROM vector_layers vl
    WHERE vl.project_id = needed.project_id AND vl.name = needed.name
      AND NOT EXISTS (
        SELECT 1 FROM vector_layer_displays d
        WHERE d.vector_layer_id = vl.vector_layer_id AND d.display_property_value IS NULL);
  END LOOP;

  UPDATE vector_layers vl
     SET label_de = n.label_de, label_en = n.label_en,
         label_fr = n.label_fr, label_it = n.label_it
    FROM own_vector_layers_needed(p_project_id) n
   WHERE vl.table_view_id IS NOT NULL
     AND n.table_view_id = vl.table_view_id
     AND (vl.label_de, vl.label_en, vl.label_fr, vl.label_it)
         IS DISTINCT FROM (n.label_de, n.label_en, n.label_fr, n.label_it);

  DELETE FROM vector_layers vl
   WHERE vl.project_id = p_project_id
     AND (
       (vl.table_view_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM own_vector_layers_needed(p_project_id) n
          WHERE n.table_view_id = vl.table_view_id
            AND n.own_table_level IS NOT DISTINCT FROM vl.own_table_level))
       OR
       (vl.table_view_id IS NULL AND vl.type = 'own'
        AND vl.own_table::text IN ('places', 'actions', 'checks',
          'observations_assigned', 'observations_assigned_lines',
          'observations_to_assess', 'observations_not_to_assign')
        -- the base, places_1, is asked for by no level: never removed. Nor a
        -- places layer without a level, from before there were levels
        AND (vl.own_table::text <> 'places' OR coalesce(vl.own_table_level, 1) <> 1)
        AND vl.name = CASE WHEN vl.own_table_level IS NULL THEN vl.own_table::text
                           ELSE vl.own_table::text || '_' || vl.own_table_level END
        AND NOT EXISTS (
          SELECT 1 FROM own_vector_layers_needed(p_project_id) n
          WHERE n.table_view_id IS NULL
            AND n.own_table = vl.own_table::text
            AND n.own_table_level IS NOT DISTINCT FROM vl.own_table_level))
     );
END;
$$;
-- PUBLIC only: in the browser database (which runs this file too) the
-- roles web_anon and app_user do not exist
REVOKE ALL ON FUNCTION project_has_observations(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION own_vector_layers_needed(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION reconcile_own_vector_layers(uuid) FROM PUBLIC;
