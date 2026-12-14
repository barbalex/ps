-- CLIENT ONLY (pglite): not mirrored from backend/db/init.
--
-- The version of a row the server sent last, for the rows this device has
-- changed since. A decision tells the server which version of each row the
-- validator saw (validationBase.ts). The server compares against its own
-- versions and their history (ps_validation.changed_since). A local edit
-- stamps updated_at with the device's clock, a version the server never
-- had: sent as the base, it made an edit by someone else before it look
-- seen. So for an edited row the base is the server's version before the
-- edit, and a row this device inserted is left out of the base.
--
-- A marker holds while the row's local updated_at is the one it recorded.
-- What the sync brings carries the server's updated_at, which never equals
-- the device's: the marker lapses by itself, and the startup removes it
-- (prune_unsynced_versions). Sync applies run under electric.syncing and set
-- none. The table is local bookkeeping in no shape, outside the public
-- schema that the user data export reads.

CREATE SCHEMA IF NOT EXISTS ps_validation;

CREATE TABLE IF NOT EXISTS ps_validation.unsynced_versions(
  row_id uuid PRIMARY KEY,
  -- NULL for a row this device inserted
  server_updated_at timestamptz,
  local_updated_at timestamptz NOT NULL
);

-- the tables of ps_validation.record_versions
CREATE OR REPLACE FUNCTION ps_validation.unsynced_version_tables()
RETURNS TABLE(table_name text, key text) LANGUAGE sql IMMUTABLE AS $$
  VALUES
    ('checks', 'check_id'),
    ('check_quantities', 'check_quantity_id'),
    ('check_taxa', 'check_taxon_id'),
    ('files', 'file_id'),
    ('actions', 'action_id'),
    ('action_quantities', 'action_quantity_id'),
    ('action_taxa', 'action_taxon_id'),
    ('check_reports', 'place_check_report_id'),
    ('check_report_quantities', 'place_check_report_quantity_id'),
    ('action_reports', 'place_action_report_id'),
    ('action_report_quantities', 'place_action_report_quantity_id'),
    ('places', 'place_id'),
    ('observations', 'observation_id'),
    ('goals', 'goal_id'),
    ('goal_reports', 'goal_report_id'),
    ('subproject_reports', 'subproject_report_id')
$$;

-- The key is read branch by branch: PL/pgSQL compiles a trigger function per
-- table and plans a statement when it first runs, so a branch naming a
-- column another table lacks is never planned there. Cheaper than reading
-- the row as JSON, which converts every geometry.
CREATE OR REPLACE FUNCTION ps_validation.mark_unsynced_version()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'checks' THEN v_id := NEW.check_id;
  ELSIF TG_TABLE_NAME = 'check_quantities' THEN v_id := NEW.check_quantity_id;
  ELSIF TG_TABLE_NAME = 'check_taxa' THEN v_id := NEW.check_taxon_id;
  ELSIF TG_TABLE_NAME = 'files' THEN v_id := NEW.file_id;
  ELSIF TG_TABLE_NAME = 'actions' THEN v_id := NEW.action_id;
  ELSIF TG_TABLE_NAME = 'action_quantities' THEN v_id := NEW.action_quantity_id;
  ELSIF TG_TABLE_NAME = 'action_taxa' THEN v_id := NEW.action_taxon_id;
  ELSIF TG_TABLE_NAME = 'check_reports' THEN v_id := NEW.place_check_report_id;
  ELSIF TG_TABLE_NAME = 'check_report_quantities' THEN
    v_id := NEW.place_check_report_quantity_id;
  ELSIF TG_TABLE_NAME = 'action_reports' THEN v_id := NEW.place_action_report_id;
  ELSIF TG_TABLE_NAME = 'action_report_quantities' THEN
    v_id := NEW.place_action_report_quantity_id;
  ELSIF TG_TABLE_NAME = 'places' THEN v_id := NEW.place_id;
  ELSIF TG_TABLE_NAME = 'observations' THEN v_id := NEW.observation_id;
  ELSIF TG_TABLE_NAME = 'goals' THEN v_id := NEW.goal_id;
  ELSIF TG_TABLE_NAME = 'goal_reports' THEN v_id := NEW.goal_report_id;
  ELSIF TG_TABLE_NAME = 'subproject_reports' THEN v_id := NEW.subproject_report_id;
  ELSE
    RETURN NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- a row written from inside a trigger is a parked synced row
    -- (syncParkOrphanedRows.sql), not this device's
    IF pg_trigger_depth() > 1 THEN
      RETURN NULL;
    END IF;
    INSERT INTO ps_validation.unsynced_versions AS m
      (row_id, server_updated_at, local_updated_at)
    VALUES (v_id, NULL, NEW.updated_at)
    ON CONFLICT (row_id) DO UPDATE SET
      server_updated_at = NULL,
      local_updated_at = excluded.local_updated_at;
  ELSE
    -- a marker that still holds keeps the server's version, or the insert,
    -- through every further edit; a lapsed one is replaced by the version the
    -- sync brought
    INSERT INTO ps_validation.unsynced_versions AS m
      (row_id, server_updated_at, local_updated_at)
    VALUES (v_id, OLD.updated_at, NEW.updated_at)
    ON CONFLICT (row_id) DO UPDATE SET
      server_updated_at = CASE WHEN m.local_updated_at = excluded.server_updated_at
        THEN m.server_updated_at ELSE excluded.server_updated_at END,
      local_updated_at = excluded.local_updated_at;
  END IF;
  RETURN NULL;
END;
$$;

-- an update that keeps updated_at (the search text's cascades) leaves the
-- version as it was. CREATE OR REPLACE lets the file run on every upgrade.
DO $install$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT s.table_name FROM ps_validation.unsynced_version_tables() s
    WHERE to_regclass(format('public.%I', s.table_name)) IS NOT NULL
  LOOP
    EXECUTE format(
      'CREATE OR REPLACE TRIGGER %I AFTER INSERT ON public.%I
       FOR EACH ROW
       WHEN (NOT COALESCE(NULLIF(current_setting(''electric.syncing'', true), ''''), ''false'')::boolean)
       EXECUTE FUNCTION ps_validation.mark_unsynced_version()',
      t.table_name || '_validation_unsynced_insert', t.table_name);
    EXECUTE format(
      'CREATE OR REPLACE TRIGGER %I AFTER UPDATE ON public.%I
       FOR EACH ROW
       WHEN (NOT COALESCE(NULLIF(current_setting(''electric.syncing'', true), ''''), ''false'')::boolean
         AND OLD.updated_at IS DISTINCT FROM NEW.updated_at)
       EXECUTE FUNCTION ps_validation.mark_unsynced_version()',
      t.table_name || '_validation_unsynced_update', t.table_name);
  END LOOP;
END $install$;

-- the markers that lapsed: the sync brought the row, or it is gone
CREATE OR REPLACE FUNCTION ps_validation.prune_unsynced_versions()
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  v_held text;
  v_count integer;
BEGIN
  SELECT string_agg(format(
      'EXISTS (SELECT FROM public.%I r WHERE r.%I = m.row_id AND r.updated_at = m.local_updated_at)',
      s.table_name, s.key), ' OR ')
  INTO v_held
  FROM ps_validation.unsynced_version_tables() s
  WHERE to_regclass(format('public.%I', s.table_name)) IS NOT NULL;
  EXECUTE format('DELETE FROM ps_validation.unsynced_versions m WHERE NOT (%s)',
    coalesce(v_held, 'false'));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
