-- 29_ownVectorLayerTriggers.sql
--
-- Server only, not mirrored to the client: keeps a project's own vector
-- layers in line with its place levels. The rule is own_vector_layers_needed
-- in 04_ownVectorLayers.sql; the client applies the same one after its sync,
-- as queued operations (src/modules/ensureOwnVectorLayers.ts).
--
-- place_levels: a level added, moved or deleted, a table switched on or off,
-- a view enabled or disabled for the level.
-- table_views: a view added, renamed, moved to another project or deleted (a
-- deleted view takes its layers with it, by the foreign key).
-- projects: a new project gets its base, places_1.
--
-- Seeds and imports write under electric.syncing, where this stands back:
-- 30_backfillOwnVectorLayers.sql reconciles once after them.
--
-- The triggers that used to create places_1/actions_1/checks_1 on every new
-- project and the level-2 layers are gone from 07_triggers.sql, and dropped
-- by 04_ownVectorLayers.sql where they still exist.

CREATE OR REPLACE FUNCTION own_vector_layers_follow_configuration()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
BEGIN
  IF COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean THEN
    RETURN NULL;
  END IF;
  PERFORM reconcile_own_vector_layers(
    CASE WHEN TG_OP = 'DELETE' THEN OLD.project_id ELSE NEW.project_id END);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION own_vector_layers_follow_configuration() FROM PUBLIC, web_anon, app_user;

DROP TRIGGER IF EXISTS projects_follow_configuration_trigger ON projects;
CREATE TRIGGER projects_follow_configuration_trigger
AFTER INSERT ON projects
FOR EACH ROW
EXECUTE FUNCTION own_vector_layers_follow_configuration();

DROP TRIGGER IF EXISTS place_levels_follow_configuration_trigger ON place_levels;
CREATE TRIGGER place_levels_follow_configuration_trigger
AFTER INSERT OR UPDATE OF project_id, level, actions, checks, observations, table_views
  OR DELETE ON place_levels
FOR EACH ROW
EXECUTE FUNCTION own_vector_layers_follow_configuration();

DROP TRIGGER IF EXISTS table_views_follow_configuration_trigger ON table_views;
CREATE TRIGGER table_views_follow_configuration_trigger
AFTER INSERT OR UPDATE OF project_id, table_name, name_plural_de, name_plural_en, name_plural_fr, name_plural_it
  OR DELETE ON table_views
FOR EACH ROW
EXECUTE FUNCTION own_vector_layers_follow_configuration();

-- refresh PostgREST's schema cache: 04_ownVectorLayers.sql adds a column
NOTIFY pgrst, 'reload schema';
