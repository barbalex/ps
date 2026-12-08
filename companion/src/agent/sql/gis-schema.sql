-- What a GIS connects to: local-postgis-sync-proposal.md, §5 and §9.
--
-- The parts that do not depend on the data. Applied anew on every start, so
-- nothing here may rename or drop: a GIS project saved against these names
-- keeps working. The synced tables in public stay as the browser's SQL sets
-- them up; this file adds one index and makes them read-only.
--
-- The typed views a GIS edits — one per project, subproject, place level and
-- geometry type, with one column per configurable field of the app — depend
-- on what the sync delivered: the fields, the projects, their subprojects and
-- their levels. They are generated: src/agent/fieldViews.ts, which keeps the
-- names of this file's functions below — and writes down, after each round
-- that changed anything, what it brought the views in line with
-- (ps_gis.field_views_state): where that is still so, the next has nothing to
-- do.

CREATE SCHEMA IF NOT EXISTS gis;
CREATE SCHEMA IF NOT EXISTS ps_gis;

-- The project area: the browser schema has no spatial index on it
CREATE INDEX IF NOT EXISTS projects_geometry_idx ON public.projects
  USING gist (geometry);

-- An edit of one row's geometry. Upserted per (table_name, row_id): a second
-- edit of the same row replaces the first while it is pending. created_at
-- tells the agent's two steps apart, so the outcome of a send reaches the
-- edit that was sent and not a newer one.
CREATE TABLE IF NOT EXISTS ps_gis.geometry_edits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_name text NOT NULL
    CHECK (table_name IN ('projects', 'places', 'actions', 'checks')),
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

-- ── the name of a layer: its project, its subproject, then its place level ──
-- A layer's name is the project's name, then the subproject's, then the
-- level's, as plain identifiers: apflora_migrated_abies_alba_mill_populations.
-- The level's name is taken in English first, then German, French, Italian —
-- the plural for places, the singular for actions and checks, and the other
-- where one is missing; a level without a name yet is "level N". The rule
-- lives here, once: fieldViews.ts names the views by what these say, and
-- adds nothing but a number where two read alike.

-- a name as a plain identifier: lower case and ASCII — umlauts as ae, oe, ue;
-- ß as ss; æ, ø, å and their kin as they are written in ASCII; other accents
-- dropped, their letter kept; anything else "_"
CREATE OR REPLACE FUNCTION ps_gis.identifier(name text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT trim(both '_' from regexp_replace(
    regexp_replace(
      normalize(
        replace(replace(replace(replace(replace(replace(
          translate(lower(name), 'øåđł', 'oadl'),
          'ä', 'ae'), 'ö', 'oe'), 'ü', 'ue'), 'ß', 'ss'), 'æ', 'ae'), 'œ', 'oe'),
        NFD),
      '[\u0300-\u036f]+', '', 'g'),
    '[^a-z0-9]+', '_', 'g'))
$$;

-- a level's name as a project configured it: the plural or the singular as
-- asked, English first; "level N" where none is given
CREATE OR REPLACE FUNCTION ps_gis.level_name(project uuid, lvl integer, plural boolean)
RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (SELECT CASE WHEN plural THEN
        COALESCE(nullif(btrim(pl.name_plural_en), ''), nullif(btrim(pl.name_plural_de), ''),
                 nullif(btrim(pl.name_plural_fr), ''), nullif(btrim(pl.name_plural_it), ''),
                 nullif(btrim(pl.name_singular_en), ''), nullif(btrim(pl.name_singular_de), ''),
                 nullif(btrim(pl.name_singular_fr), ''), nullif(btrim(pl.name_singular_it), ''))
       ELSE
        COALESCE(nullif(btrim(pl.name_singular_en), ''), nullif(btrim(pl.name_singular_de), ''),
                 nullif(btrim(pl.name_singular_fr), ''), nullif(btrim(pl.name_singular_it), ''),
                 nullif(btrim(pl.name_plural_en), ''), nullif(btrim(pl.name_plural_de), ''),
                 nullif(btrim(pl.name_plural_fr), ''), nullif(btrim(pl.name_plural_it), ''))
       END
     FROM public.place_levels pl
     WHERE pl.project_id = project AND pl.level IS NOT DISTINCT FROM lvl
     ORDER BY pl.place_level_id
     LIMIT 1),
    'level ' || coalesce(lvl::text, ''))
$$;

-- a name cut to fit: at its last word's end where that leaves 12 characters,
-- else in the middle of a word
CREATE OR REPLACE FUNCTION ps_gis.cut(name text, fit integer) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN char_length(name) <= fit THEN name
    -- the first "_" from the end of what fits, and what would be left of it
    WHEN position('_' in reverse(left(name, fit))) > 0
      AND fit - position('_' in reverse(left(name, fit))) >= 12
      THEN left(name, fit - position('_' in reverse(left(name, fit))))
    ELSE left(name, fit)
  END
$$;

-- The rule is three functions, that a query may keep the cost down: a layer's
-- name is cut to what a view's name has room for beside its own ending and a
-- number, for PostgreSQL takes 63. `fit` is how long the layer's name may be
-- for the view it names (fieldViews.ts says it): 53 beside "_points" of the
-- places, 44 beside "_checks_polygons". The project's part and the level's
-- are cut at 24; the subproject's takes what is left, 8 characters at the
-- least — for less than that the level's gives way. The subproject's share is
-- counted against the level's longer name, the plural's or the singular's, so
-- that it is the same wherever a view's ending leaves the same room. The
-- project's part is cut the same way for every layer of a project, whatever
-- the subproject and the level: in a list sorted by name, a project's layers
-- stay together.
-- Before 7 December 2026 a layer was a project's level over all its
-- subprojects, and took three arguments: that one goes.
DROP FUNCTION IF EXISTS ps_gis.layer(uuid, integer, boolean);

-- the parts of a layer's name, from the names it is made of: a function of
-- the names alone, so that a query makes them once for a layer and names it
-- for each of its views (layer_named) — a query that called a function with
-- lookups for every view of every layer spent most of its time in the calls
CREATE OR REPLACE FUNCTION ps_gis.layer_parts(project_name text, subproject_name text, level_plural text, level_singular text, lvl integer, plural boolean)
RETURNS TABLE (project text, subproject text, level text, level_room integer)
LANGUAGE sql IMMUTABLE ROWS 1 AS $$
  SELECT
    ps_gis.cut(coalesce(nullif(ps_gis.identifier(coalesce(project_name, '')), ''),
      'project'), 24),
    coalesce(nullif(ps_gis.identifier(coalesce(subproject_name, '')), ''),
      'subproject'),
    -- the level's name as asked; "level N" where none is given
    coalesce(
      nullif(ps_gis.cut(ps_gis.identifier(coalesce(
        nullif(btrim(CASE WHEN plural THEN level_plural ELSE level_singular END), ''), '')), 24), ''),
      ps_gis.identifier('level ' || coalesce(lvl::text, ''))),
    -- the level's names as long as they come: the plural's or the singular's
    greatest(
      char_length(coalesce(
        nullif(ps_gis.cut(ps_gis.identifier(coalesce(nullif(btrim(level_plural), ''), '')), 24), ''),
        ps_gis.identifier('level ' || coalesce(lvl::text, '')))),
      char_length(coalesce(
        nullif(ps_gis.cut(ps_gis.identifier(coalesce(nullif(btrim(level_singular), ''), '')), 24), ''),
        ps_gis.identifier('level ' || coalesce(lvl::text, '')))))
$$;

-- a layer's name for a view its parts have so much room for
CREATE OR REPLACE FUNCTION ps_gis.layer_named(project text, subproject text, level text, level_room integer, fit integer)
RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT
    rtrim(project, '_')
    || '_' || rtrim(ps_gis.cut(subproject,
        greatest(8, fit - 2 - char_length(project) - level_room)), '_')
    || '_' || rtrim(ps_gis.cut(level,
        least(level_room, fit - 2 - char_length(project)
          - least(char_length(subproject),
            greatest(8, fit - 2 - char_length(project) - level_room)))), '_')
$$;

-- a layer's name: the project's, the subproject's and the level's names
-- looked up, and made
CREATE OR REPLACE FUNCTION ps_gis.layer(project uuid, subproject uuid, lvl integer, plural boolean, fit integer)
RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT ps_gis.layer_named(parts.project, parts.subproject, parts.level, parts.level_room, fit)
  FROM ps_gis.layer_parts(
    (SELECT pr.name FROM public.projects pr WHERE pr.project_id = project),
    (SELECT s.name FROM public.subprojects s WHERE s.subproject_id = subproject),
    ps_gis.level_name(project, lvl, true), ps_gis.level_name(project, lvl, false),
    lvl, plural) AS parts
$$;

-- What the typed views were last brought in line with (fieldViews.ts): a word
-- for the names the layers' are made from, and one for everything else they
-- depend on — the rows that carry layers, the fields, the registry and the
-- views. A round finds both as they were written and has nothing to do: with
-- a layer per subproject there are many views, and the agent asks on every
-- round.
CREATE TABLE IF NOT EXISTS ps_gis.field_views_state (
  one boolean PRIMARY KEY DEFAULT true CHECK (one),
  names text NOT NULL,
  rest text NOT NULL
);

-- The layers that exist, as fieldViews.ts made them. A view is known by what
-- it holds — its table, its project, its subproject and level, its shape —
-- and not by its name, which follows the project's, the subproject's and the
-- level's. The name it has is written down all the same: it stays where the
-- app no longer configures the level and rows still carry it. A row with a
-- project and no subproject is an earlier companion's: a layer was a
-- project's level over all its subprojects, until 7 December 2026.
CREATE TABLE IF NOT EXISTS ps_gis.gis_layers (
  view_name text PRIMARY KEY,
  table_name text NOT NULL CHECK (table_name IN ('places', 'actions', 'checks')),
  project_id uuid,
  subproject_id uuid,
  level integer,
  shape text NOT NULL CHECK (shape IN ('points', 'lines', 'polygons')),
  layer text
);
-- for a database that had the table before it had the columns
ALTER TABLE ps_gis.gis_layers ADD COLUMN IF NOT EXISTS layer text;
ALTER TABLE ps_gis.gis_layers ADD COLUMN IF NOT EXISTS subproject_id uuid;

-- ── the working set: the subprojects the GIS is offered ────────────────────
-- The typed views are one per subproject — in apflora a species —, and a
-- project with hundreds of them makes more views than a GIS is glad to list:
-- the 586 species of apflora make more than a thousand. So the user chooses
-- which subprojects the GIS offers (the companion's window;
-- src/agent/workingSet.ts). A project is in reduced_projects while it is
-- reduced, and chosen_subprojects names the subprojects it offers; a project
-- that is not reduced offers all of them. Nothing is downloaded less for it:
-- the rows stay, the views are fewer, and choosing more is one round
-- (fieldViews.ts, which asks in_working_set on every round). A layer no
-- subproject carries — the project areas — is nobody's to choose, and stays.
CREATE TABLE IF NOT EXISTS ps_gis.reduced_projects (
  project_id uuid PRIMARY KEY
);

CREATE TABLE IF NOT EXISTS ps_gis.chosen_subprojects (
  project_id uuid NOT NULL,
  subproject_id uuid NOT NULL,
  PRIMARY KEY (project_id, subproject_id)
);

-- whether a layer's subproject is in the working set: its project is not
-- reduced, or the subproject is chosen; and one no subproject carries always is
CREATE OR REPLACE FUNCTION ps_gis.in_working_set(project uuid, subproject uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT subproject IS NULL
    OR project IS NULL
    OR NOT EXISTS (SELECT 1 FROM ps_gis.reduced_projects r WHERE r.project_id = project)
    OR EXISTS (SELECT 1 FROM ps_gis.chosen_subprojects c WHERE c.subproject_id = subproject)
$$;

-- ── a synced row next to its edit: what the typed views read ──────────────
-- The geometry is the edit's while the edit is pending or sent. A refused
-- edit shows the row again and its state, for inspection. The project, the
-- subproject and the place's level come last: the typed views are one per
-- project, subproject and level, and filter on these — a plain comparison
-- for every row, where the name of the layer is made once per view
-- (ps_gis.layer).
-- These three are made through ps_gis.replace_view, and a new column goes
-- last. They are not what a GIS project is saved against, and their columns
-- changed once — the subproject came, on 7 December 2026. CREATE OR REPLACE
-- VIEW adds a column at the end and refuses any other change; companion
-- 0.1.2 put the column in the middle of two of them, and did not start on a
-- database that 0.1.1 had made.

-- Makes a view, or replaces it — except where its columns would change: then
-- it goes, with what depends on it, the typed views that read it, and is
-- made anew. Those are made again by the round after the start, under their
-- names (fieldViews.ts).
CREATE OR REPLACE FUNCTION ps_gis.replace_view(view_name text, definition text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('CREATE OR REPLACE VIEW %s AS %s', view_name, definition);
EXCEPTION
  -- cannot change name of view column; cannot change data type of view column
  WHEN invalid_table_definition THEN
    EXECUTE format('DROP VIEW %s CASCADE', view_name);
    EXECUTE format('CREATE VIEW %s AS %s', view_name, definition);
  END
$$;

SELECT ps_gis.replace_view('ps_gis.places_current', $query$
SELECT
  p.place_id,
  p.name,
  p.label,
  p.level,
  p.data,
  p.updated_at,
  e.state AS edit_state,
  CASE
    WHEN e.state IS NULL OR e.state = 'rejected' THEN p.geometry
    ELSE e.geometry
  END AS geometry,
  pr.name AS project,
  s.name AS subproject,
  parent.name AS parent,
  pr.project_id,
  s.subproject_id
FROM public.places p
-- a place of the second level has a parent and no subproject of its own
LEFT JOIN public.places parent ON parent.place_id = p.parent_id
LEFT JOIN public.subprojects s
  ON s.subproject_id = COALESCE(p.subproject_id, parent.subproject_id)
LEFT JOIN public.projects pr ON pr.project_id = s.project_id
LEFT JOIN ps_gis.geometry_edits e
  ON e.table_name = 'places' AND e.row_id = p.place_id
$query$);

SELECT ps_gis.replace_view('ps_gis.actions_current', $query$
SELECT
  a.action_id,
  a.date,
  a.label,
  a.data,
  a.updated_at,
  e.state AS edit_state,
  CASE
    WHEN e.state IS NULL OR e.state = 'rejected' THEN a.geometry
    ELSE e.geometry
  END AS geometry,
  p.name AS place,
  pr.name AS project,
  s.name AS subproject,
  pr.project_id,
  p.level,
  s.subproject_id
FROM public.actions a
LEFT JOIN public.places p ON p.place_id = a.place_id
LEFT JOIN public.places parent ON parent.place_id = p.parent_id
LEFT JOIN public.subprojects s
  ON s.subproject_id = COALESCE(p.subproject_id, parent.subproject_id)
LEFT JOIN public.projects pr ON pr.project_id = s.project_id
LEFT JOIN ps_gis.geometry_edits e
  ON e.table_name = 'actions' AND e.row_id = a.action_id
$query$);

SELECT ps_gis.replace_view('ps_gis.checks_current', $query$
SELECT
  c.check_id,
  c.date,
  c.label,
  c.data,
  c.updated_at,
  e.state AS edit_state,
  CASE
    WHEN e.state IS NULL OR e.state = 'rejected' THEN c.geometry
    ELSE e.geometry
  END AS geometry,
  p.name AS place,
  pr.name AS project,
  s.name AS subproject,
  pr.project_id,
  p.level,
  s.subproject_id
FROM public.checks c
LEFT JOIN public.places p ON p.place_id = c.place_id
LEFT JOIN public.places parent ON parent.place_id = p.parent_id
LEFT JOIN public.subprojects s
  ON s.subproject_id = COALESCE(p.subproject_id, parent.subproject_id)
LEFT JOIN public.projects pr ON pr.project_id = s.project_id
LEFT JOIN ps_gis.geometry_edits e
  ON e.table_name = 'checks' AND e.row_id = c.check_id
$query$);

-- The project area is polygons only: import_own_geometries refuses another type
CREATE OR REPLACE VIEW gis.projects AS
SELECT
  project_id,
  name,
  label,
  updated_at,
  edit_state,
  geometry::geometry(MultiPolygon, 4326) AS geometry
FROM (
  SELECT
    p.project_id,
    p.name,
    p.label,
    p.updated_at,
    e.state AS edit_state,
    CASE
      WHEN e.state IS NULL OR e.state = 'rejected' THEN p.geometry
      ELSE e.geometry
    END AS geometry
  FROM public.projects p
  LEFT JOIN ps_gis.geometry_edits e
    ON e.table_name = 'projects' AND e.row_id = p.project_id
) c
WHERE geometry IS NOT NULL AND NOT ST_IsEmpty(geometry);

-- ── configurable fields ────────────────────────────────────────────────────
-- The app keeps a row's configurable fields in data (jsonb), keyed by the
-- field's name. This reads one of them as text, in the form its kind takes,
-- or NULL when it is absent, empty or of another kind: a view must not fail
-- on one odd value. The typed views cast the result (fieldViews.ts).
--   text                                              the text
--   boolean, integer, decimal, date, date-time, time  the value, when it is of that kind
--   multi                                             the values of a multi-select, joined with ', '
CREATE OR REPLACE FUNCTION ps_gis.field_multi_text(value jsonb)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT string_agg(element #>> '{}', ', ' ORDER BY ordinality)
  FROM jsonb_array_elements(
    CASE WHEN jsonb_typeof(value) = 'array' THEN value ELSE '[]'::jsonb END
  ) WITH ORDINALITY AS selected(element, ordinality)
$$;

-- STABLE, and written without a column of its own to read: both let the
-- planner inline this into the view's query, folded down to the one branch a
-- column's kind takes. pg_input_is_valid is stable — whether a date parses
-- depends on the session's settings — so the function is not IMMUTABLE; and
-- while it read its value through a FROM alias the expression was not
-- inlined either: a call per field per row. Reading 1,455 places with 43
-- fields through the socket took 700 ms that way, and 31 ms inlined.
CREATE OR REPLACE FUNCTION ps_gis.field_text(data jsonb, name text, kind text)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN jsonb_typeof(data -> name) = 'null' THEN NULL
    WHEN kind = 'text' THEN (data -> name) #>> '{}'
    WHEN kind = 'multi' THEN ps_gis.field_multi_text(data -> name)
    WHEN kind = 'boolean' AND jsonb_typeof(data -> name) = 'boolean' THEN (data -> name) #>> '{}'
    WHEN kind = 'integer'
      AND jsonb_typeof(data -> name) IN ('number', 'string')
      AND ((data -> name) #>> '{}') ~ '^-?[0-9]+$' THEN (data -> name) #>> '{}'
    WHEN kind = 'decimal'
      AND jsonb_typeof(data -> name) IN ('number', 'string')
      AND ((data -> name) #>> '{}') ~ '^-?[0-9]*\.?[0-9]+([eE][-+]?[0-9]+)?$' THEN (data -> name) #>> '{}'
    WHEN kind IN ('date', 'time')
      AND jsonb_typeof(data -> name) = 'string'
      AND pg_input_is_valid((data -> name) #>> '{}', kind) THEN (data -> name) #>> '{}'
    WHEN kind = 'date-time'
      AND jsonb_typeof(data -> name) = 'string'
      AND pg_input_is_valid((data -> name) #>> '{}', 'timestamptz') THEN (data -> name) #>> '{}'
    ELSE NULL
  END
$$;

-- ── editing ────────────────────────────────────────────────────────────────
-- A view cannot tell QGIS that only the geometry column is editable, so the
-- trigger is the guard: a change to another column, an insert or a delete is
-- refused, and the message says where it is done instead. TG_ARGV is the
-- synced table and its key column. An edit is written to the outbox at once
-- — QGIS shows it, no server is involved yet.

CREATE OR REPLACE FUNCTION ps_gis.geometry_edit()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  changed text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION '% are not created from a GIS: create them in promote-species.app.',
      initcap(TG_ARGV[0])
      USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% are not deleted from a GIS: delete them in promote-species.app.',
      initcap(TG_ARGV[0])
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT string_agg(n.key, ', ' ORDER BY n.key)
    INTO changed
  FROM jsonb_each(to_jsonb(NEW)) n
  JOIN jsonb_each(to_jsonb(OLD)) o ON o.key = n.key
  WHERE n.key <> 'geometry' AND n.value IS DISTINCT FROM o.value;
  IF changed IS NOT NULL THEN
    RAISE EXCEPTION
      'From a GIS only the geometry is edited: change other attributes in promote-species.app. Changed here: %',
      changed
      USING ERRCODE = 'check_violation';
  END IF;
  IF to_jsonb(NEW)->'geometry' IS NOT DISTINCT FROM to_jsonb(OLD)->'geometry' THEN
    RETURN NEW;
  END IF;

  INSERT INTO ps_gis.geometry_edits (table_name, row_id, geometry, base_updated_at)
    VALUES (
      TG_ARGV[0],
      (to_jsonb(NEW)->>TG_ARGV[1])::uuid,
      NEW.geometry,
      OLD.updated_at
    )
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

CREATE OR REPLACE TRIGGER projects_edit_update
  INSTEAD OF UPDATE ON gis.projects
  FOR EACH ROW EXECUTE FUNCTION ps_gis.geometry_edit('projects', 'project_id');
CREATE OR REPLACE TRIGGER projects_refuse_insert
  INSTEAD OF INSERT ON gis.projects
  FOR EACH ROW EXECUTE FUNCTION ps_gis.geometry_edit('projects', 'project_id');
CREATE OR REPLACE TRIGGER projects_refuse_delete
  INSTEAD OF DELETE ON gis.projects
  FOR EACH ROW EXECUTE FUNCTION ps_gis.geometry_edit('projects', 'project_id');

-- ── the synced tables are read-only ────────────────────────────────────────
-- public is a copy the sync maintains: a GIS writing there would be undone
-- by the next change, or break the sync's own apply. The sync announces
-- itself with electric.syncing, as the browser's triggers know it; nothing
-- else passes. The triggers are created on every synced table by
-- src/agent/gis.ts.

CREATE OR REPLACE FUNCTION ps_gis.refuse_direct_write()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean THEN
    -- NULL would skip the statement
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION
    '% is a synced copy that only the sync writes. Edit geometries through the gis views; change anything else in promote-species.app.',
    TG_TABLE_NAME
    USING ERRCODE = 'check_violation';
END;
$$;
