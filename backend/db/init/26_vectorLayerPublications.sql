-- 26_vectorLayerPublications.sql
--
-- Server-side rules for vector_layer_publications, the collections of the
-- OGC API – Features service (backend/auth/oapif.mjs). The table itself is in
-- 04_createTables.sql: the client syncs it, so designers can publish offline
-- like any other edit; these checks run when the write reaches the server.
--
-- Publishing hands a layer's rows to people without an app role, so it is
-- designer work: writers edit vector_layers and its displays, but not these.

-- Reads: the members of the layer's project, like vector_layer_displays.
-- Electric reads as the replication user; this restricts PostgREST reads.
ALTER TABLE vector_layer_publications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vector_layer_member ON vector_layer_publications;
CREATE POLICY vector_layer_member ON vector_layer_publications TO app_user
  USING (can_read_vector_layer(vector_layer_id)) WITH CHECK (true);

-- INSERT and DELETE need the layer's project on one side; an UPDATE that
-- moves the publication to another layer needs it on both.
CREATE OR REPLACE FUNCTION enforce_vector_layer_publication_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  v_user_id uuid := get_jwt_user_id();
  v_layer_id uuid;
  v_project_id uuid;
  v_type vector_layer_types_enum;
  v_own_table vector_layer_own_tables_enum;
  v_table_view_id uuid;
BEGIN
  IF is_electric_sync() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  FOR v_layer_id IN
    SELECT DISTINCT id FROM unnest(CASE
      WHEN TG_OP = 'INSERT' THEN ARRAY[NEW.vector_layer_id]
      WHEN TG_OP = 'DELETE' THEN ARRAY[OLD.vector_layer_id]
      ELSE ARRAY[OLD.vector_layer_id, NEW.vector_layer_id]
    END) id
  LOOP
    SELECT project_id, type, own_table, table_view_id
      INTO v_project_id, v_type, v_own_table, v_table_view_id
    FROM vector_layers WHERE vector_layer_id = v_layer_id;
    IF v_project_id IS NULL THEN
      RAISE EXCEPTION 'A synced vector layer is required' USING ERRCODE = '42501';
    END IF;
    IF NOT user_can_design_project(v_project_id, v_user_id) THEN
      RAISE EXCEPTION 'A project designer or owner is required to publish a vector layer' USING ERRCODE = '42501';
    END IF;
    -- observations are imported data, like wfs layers: not ours to hand out.
    -- Nor is a table view's layer: it draws a selection of a table's rows,
    -- and a publication serves the table
    IF (TG_OP = 'INSERT' OR v_layer_id = NEW.vector_layer_id) AND NOT (
      v_type = 'upload'
      OR (v_type = 'own' AND v_table_view_id IS NULL
          AND v_own_table IN ('places', 'actions', 'checks', 'current_project_area'))
    ) THEN
      RAISE EXCEPTION 'Only upload layers and own layers of places, actions, checks and the project area can be published' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
REVOKE ALL ON FUNCTION enforce_vector_layer_publication_write() FROM PUBLIC, web_anon, app_user;

CREATE OR REPLACE TRIGGER enforce_vector_layer_publication_write_trigger
BEFORE INSERT OR UPDATE OR DELETE ON vector_layer_publications
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION enforce_vector_layer_publication_write();

-- A collection is defined by its layer's kind: change that under a
-- publication and it would serve something else than what was published.
CREATE OR REPLACE FUNCTION refuse_vector_layer_change_while_published()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT is_electric_sync()
    AND (NEW.type, NEW.own_table, NEW.own_table_level, NEW.table_view_id, NEW.project_id)
      IS DISTINCT FROM (OLD.type, OLD.own_table, OLD.own_table_level, OLD.table_view_id, OLD.project_id)
    AND EXISTS (SELECT 1 FROM vector_layer_publications WHERE vector_layer_id = OLD.vector_layer_id) THEN
    RAISE EXCEPTION 'Unpublish the layer before changing its type, table, level or project' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION refuse_vector_layer_change_while_published() FROM PUBLIC, web_anon, app_user;

CREATE OR REPLACE TRIGGER refuse_vector_layer_change_while_published_trigger
BEFORE UPDATE ON vector_layers
FOR EACH ROW WHEN (pg_trigger_depth() < 1)
EXECUTE FUNCTION refuse_vector_layer_change_while_published();

-- refresh PostgREST's schema cache so the new table appears in its registry
-- (it is created by 04 on fresh databases, where this runs later anyway)
NOTIFY pgrst, 'reload schema';
