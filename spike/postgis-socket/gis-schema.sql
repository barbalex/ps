-- What QGIS connects to: step 0 of local-postgis-sync-proposal.md.
-- One typed, editable view over a synced table, and the outbox a geometry
-- edit waits in until the agent has sent it through import_own_geometries.
-- Proposed names, not existing interfaces.

CREATE SCHEMA IF NOT EXISTS gis;
CREATE SCHEMA IF NOT EXISTS ps_gis;

CREATE TABLE IF NOT EXISTS ps_gis.geometry_edits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_name text NOT NULL,
  row_id uuid NOT NULL,
  geometry geometry(Geometry, 4326) NOT NULL,
  -- the synced row's updated_at when the edit was made
  base_updated_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'sent', 'rejected')),
  message text
);
CREATE UNIQUE INDEX IF NOT EXISTS geometry_edits_row
  ON ps_gis.geometry_edits (table_name, row_id);

CREATE INDEX IF NOT EXISTS places_geometry_gix
  ON public.places USING gist (geometry);

-- a place's polygons; a pending or sent edit wins over the synced row
CREATE OR REPLACE VIEW gis.places_polygons AS
SELECT
  p.place_id,
  p.name,
  pr.name AS project,
  s.name AS subproject,
  p.level,
  p.updated_at,
  e.state AS edit_state,
  COALESCE(
    e.geometry,
    ST_Multi(ST_CollectionExtract(p.geometry, 3))
  )::geometry(MultiPolygon, 4326) AS geometry
FROM public.places p
LEFT JOIN public.subprojects s
  ON s.subproject_id = COALESCE(
    p.subproject_id,
    (SELECT parent.subproject_id FROM public.places parent
      WHERE parent.place_id = p.parent_id)
  )
LEFT JOIN public.projects pr ON pr.project_id = s.project_id
LEFT JOIN ps_gis.geometry_edits e
  ON e.table_name = 'places' AND e.row_id = p.place_id AND e.state <> 'rejected'
WHERE ST_IsEmpty(ST_CollectionExtract(p.geometry, 3)) IS FALSE;

-- most places are points: the same, typed
CREATE OR REPLACE VIEW gis.places_points AS
SELECT
  p.place_id,
  p.name,
  pr.name AS project,
  s.name AS subproject,
  p.level,
  p.updated_at,
  e.state AS edit_state,
  ST_Multi(
    ST_CollectionExtract(COALESCE(e.geometry, p.geometry), 1)
  )::geometry(MultiPoint, 4326) AS geometry
FROM public.places p
LEFT JOIN public.subprojects s
  ON s.subproject_id = COALESCE(
    p.subproject_id,
    (SELECT parent.subproject_id FROM public.places parent
      WHERE parent.place_id = p.parent_id)
  )
LEFT JOIN public.projects pr ON pr.project_id = s.project_id
LEFT JOIN ps_gis.geometry_edits e
  ON e.table_name = 'places' AND e.row_id = p.place_id AND e.state <> 'rejected'
WHERE ST_IsEmpty(ST_CollectionExtract(COALESCE(e.geometry, p.geometry), 1)) IS FALSE;

-- QGIS cannot be told that only the geometry column is editable, so the
-- trigger is the guard: any other change, an insert or a delete is refused
CREATE OR REPLACE FUNCTION ps_gis.places_geometry_edit()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  changed text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'Places are not created from a GIS.'
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Places are not deleted from a GIS.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT string_agg(n.key, ', ' ORDER BY n.key)
    INTO changed
  FROM jsonb_each(to_jsonb(NEW)) n
  JOIN jsonb_each(to_jsonb(OLD)) o ON o.key = n.key
  WHERE n.key <> 'geometry' AND n.value IS DISTINCT FROM o.value;
  IF changed IS NOT NULL THEN
    RAISE EXCEPTION 'Only the geometry is edited from a GIS. Changed: %', changed
      USING ERRCODE = 'check_violation';
  END IF;

  IF to_jsonb(NEW)->'geometry' IS NOT DISTINCT FROM to_jsonb(OLD)->'geometry' THEN
    RETURN NEW;
  END IF;

  INSERT INTO ps_gis.geometry_edits (table_name, row_id, geometry, base_updated_at)
    VALUES ('places', NEW.place_id, NEW.geometry, OLD.updated_at)
  ON CONFLICT (table_name, row_id) DO UPDATE
    SET geometry = EXCLUDED.geometry,
        base_updated_at = EXCLUDED.base_updated_at,
        created_at = now(),
        sent_at = NULL,
        state = 'pending',
        message = NULL;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER places_polygons_edit_update
  INSTEAD OF UPDATE ON gis.places_polygons
  FOR EACH ROW EXECUTE FUNCTION ps_gis.places_geometry_edit();
CREATE OR REPLACE TRIGGER places_polygons_refuse_insert
  INSTEAD OF INSERT ON gis.places_polygons
  FOR EACH ROW EXECUTE FUNCTION ps_gis.places_geometry_edit();
CREATE OR REPLACE TRIGGER places_polygons_refuse_delete
  INSTEAD OF DELETE ON gis.places_polygons
  FOR EACH ROW EXECUTE FUNCTION ps_gis.places_geometry_edit();

CREATE OR REPLACE TRIGGER places_points_edit_update
  INSTEAD OF UPDATE ON gis.places_points
  FOR EACH ROW EXECUTE FUNCTION ps_gis.places_geometry_edit();
CREATE OR REPLACE TRIGGER places_points_refuse_insert
  INSTEAD OF INSERT ON gis.places_points
  FOR EACH ROW EXECUTE FUNCTION ps_gis.places_geometry_edit();
CREATE OR REPLACE TRIGGER places_points_refuse_delete
  INSTEAD OF DELETE ON gis.places_points
  FOR EACH ROW EXECUTE FUNCTION ps_gis.places_geometry_edit();
