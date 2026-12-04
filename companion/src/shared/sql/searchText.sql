-- CLIENT ONLY (pglite): not mirrored from backend/db/init.
--
-- Folded search text for the global search (global-search-proposal.md).
--
-- The server has no search_text. Nothing is shipped for it, and a rename
-- rewrites its descendants nowhere but here, in the browser that holds them.
-- Rows arrive with their ancestors already local (the sync applies parents
-- before children, and the foreign keys insist), so a trigger computes the
-- value as each row is applied.
--
-- That is why these triggers do not return early while electric.syncing is
-- set, unlike every other trigger in this database: there is no synced value
-- to receive.
--
-- places.search_text holds the labels and names of the row's subproject, of
-- its parent place and of the row itself, folded by ps_fold(). The four
-- place-scoped tables copy the value of their place.
--
-- A row's own label is never copied in. On these tables label is a generated
-- column, which is not computed yet when a BEFORE INSERT trigger reads NEW.
-- The search matches it on the label column itself.
--
-- Every statement is idempotent: the file runs on fresh databases and again
-- on existing ones when the schema changes.

-- registered in pglite-worker.ts and in tests/helpers/createTestDb.ts. Created
-- here and not in SqlInitializer because existing databases run no extension
-- statement there.
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- accent folding an index can use. unaccent() itself is only STABLE; naming
-- the dictionary makes this wrapper immutable.
CREATE OR REPLACE FUNCTION ps_fold(text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT lower(unaccent('unaccent', $1))
$$;

ALTER TABLE places ADD COLUMN IF NOT EXISTS search_text text;
ALTER TABLE checks ADD COLUMN IF NOT EXISTS search_text text;
ALTER TABLE actions ADD COLUMN IF NOT EXISTS search_text text;
ALTER TABLE check_reports ADD COLUMN IF NOT EXISTS search_text text;
ALTER TABLE action_reports ADD COLUMN IF NOT EXISTS search_text text;

-- what a place is findable by. Takes the row's own columns so it can run in a
-- BEFORE trigger. Two lookups: the subproject and the parent place.
CREATE OR REPLACE FUNCTION ps_place_search_text(
  p_subproject_id uuid,
  p_parent_id uuid,
  p_name text,
  p_label text
)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT string_agg(DISTINCT x, ' | ') FROM (
    SELECT ps_fold(nullif(sp.label, ''))
    FROM subprojects sp
    WHERE sp.subproject_id = p_subproject_id
    UNION ALL
    SELECT unnest(ARRAY[
      ps_fold(nullif(pp.label, '')),
      ps_fold(nullif(pp.name, ''))
    ])
    FROM places pp
    WHERE pp.place_id = p_parent_id
    UNION ALL
    SELECT unnest(ARRAY[
      ps_fold(nullif(p_name, '')),
      ps_fold(nullif(p_label, ''))
    ])
  ) t(x)
  WHERE x IS NOT NULL
$$;

-- what a row scoped to a place is findable by: the text of its place. One
-- lookup, as the place already carries its ancestors.
CREATE OR REPLACE FUNCTION ps_scoped_search_text(p_place_id uuid)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT p.search_text
  FROM places p
  WHERE p.place_id = p_place_id
$$;

-- places: the row's own value, on every write, synced ones included
CREATE OR REPLACE FUNCTION ps_places_search_text_before()
RETURNS TRIGGER AS $$
BEGIN
  NEW.search_text := ps_place_search_text(
    NEW.subproject_id, NEW.parent_id, NEW.name, NEW.label
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER places_search_text_ins
BEFORE INSERT ON places
FOR EACH ROW
EXECUTE PROCEDURE ps_places_search_text_before();

-- a synced update lists every column, so the WHEN keeps an unchanged place
-- from paying the two lookups
CREATE OR REPLACE TRIGGER places_search_text_upd
BEFORE UPDATE OF name, label, parent_id, subproject_id ON places
FOR EACH ROW
WHEN (
  OLD.name IS DISTINCT FROM NEW.name
  OR OLD.label IS DISTINCT FROM NEW.label
  OR OLD.parent_id IS DISTINCT FROM NEW.parent_id
  OR OLD.subproject_id IS DISTINCT FROM NEW.subproject_id
)
EXECUTE PROCEDURE ps_places_search_text_before();

-- a place renamed or moved: its child places and everything scoped to them.
-- AFTER, because in BEFORE the renamed row is not visible yet.
CREATE OR REPLACE FUNCTION ps_places_search_text_after()
RETURNS TRIGGER AS $$
BEGIN
  BEGIN
    UPDATE places child
      SET search_text = ps_place_search_text(
        child.subproject_id, child.parent_id, child.name, child.label
      )
    WHERE child.parent_id = NEW.place_id
      AND child.search_text IS DISTINCT FROM ps_place_search_text(
        child.subproject_id, child.parent_id, child.name, child.label
      );

    UPDATE checks c
      SET search_text = ps_scoped_search_text(c.place_id)
    FROM places p
    WHERE p.place_id = c.place_id
      AND (p.place_id = NEW.place_id OR p.parent_id = NEW.place_id)
      AND c.search_text IS DISTINCT FROM ps_scoped_search_text(c.place_id);

    UPDATE actions c
      SET search_text = ps_scoped_search_text(c.place_id)
    FROM places p
    WHERE p.place_id = c.place_id
      AND (p.place_id = NEW.place_id OR p.parent_id = NEW.place_id)
      AND c.search_text IS DISTINCT FROM ps_scoped_search_text(c.place_id);

    UPDATE check_reports c
      SET search_text = ps_scoped_search_text(c.place_id)
    FROM places p
    WHERE p.place_id = c.place_id
      AND (p.place_id = NEW.place_id OR p.parent_id = NEW.place_id)
      AND c.search_text IS DISTINCT FROM ps_scoped_search_text(c.place_id);

    UPDATE action_reports c
      SET search_text = ps_scoped_search_text(c.place_id)
    FROM places p
    WHERE p.place_id = c.place_id
      AND (p.place_id = NEW.place_id OR p.parent_id = NEW.place_id)
      AND c.search_text IS DISTINCT FROM ps_scoped_search_text(c.place_id);
  EXCEPTION WHEN OTHERS THEN
    -- this also runs inside the sync's apply transaction, where an error
    -- stops the sync. A stale search value is the lesser evil.
    RAISE WARNING 'search_text not refreshed after a place change: %', SQLERRM;
  END;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER places_search_text_after
AFTER UPDATE OF name, label, parent_id, subproject_id ON places
FOR EACH ROW
WHEN (
  OLD.name IS DISTINCT FROM NEW.name
  OR OLD.label IS DISTINCT FROM NEW.label
  OR OLD.parent_id IS DISTINCT FROM NEW.parent_id
  OR OLD.subproject_id IS DISTINCT FROM NEW.subproject_id
)
EXECUTE PROCEDURE ps_places_search_text_after();

-- the four place-scoped tables: the value of their place
CREATE OR REPLACE FUNCTION ps_scoped_search_text_before()
RETURNS TRIGGER AS $$
BEGIN
  NEW.search_text := ps_scoped_search_text(NEW.place_id);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER checks_search_text_ins
BEFORE INSERT ON checks
FOR EACH ROW
EXECUTE PROCEDURE ps_scoped_search_text_before();

CREATE OR REPLACE TRIGGER checks_search_text_upd
BEFORE UPDATE OF place_id ON checks
FOR EACH ROW
WHEN (OLD.place_id IS DISTINCT FROM NEW.place_id)
EXECUTE PROCEDURE ps_scoped_search_text_before();

CREATE OR REPLACE TRIGGER actions_search_text_ins
BEFORE INSERT ON actions
FOR EACH ROW
EXECUTE PROCEDURE ps_scoped_search_text_before();

CREATE OR REPLACE TRIGGER actions_search_text_upd
BEFORE UPDATE OF place_id ON actions
FOR EACH ROW
WHEN (OLD.place_id IS DISTINCT FROM NEW.place_id)
EXECUTE PROCEDURE ps_scoped_search_text_before();

CREATE OR REPLACE TRIGGER check_reports_search_text_ins
BEFORE INSERT ON check_reports
FOR EACH ROW
EXECUTE PROCEDURE ps_scoped_search_text_before();

CREATE OR REPLACE TRIGGER check_reports_search_text_upd
BEFORE UPDATE OF place_id ON check_reports
FOR EACH ROW
WHEN (OLD.place_id IS DISTINCT FROM NEW.place_id)
EXECUTE PROCEDURE ps_scoped_search_text_before();

CREATE OR REPLACE TRIGGER action_reports_search_text_ins
BEFORE INSERT ON action_reports
FOR EACH ROW
EXECUTE PROCEDURE ps_scoped_search_text_before();

CREATE OR REPLACE TRIGGER action_reports_search_text_upd
BEFORE UPDATE OF place_id ON action_reports
FOR EACH ROW
WHEN (OLD.place_id IS DISTINCT FROM NEW.place_id)
EXECUTE PROCEDURE ps_scoped_search_text_before();

-- a subproject renamed: everything below it, in this subproject
CREATE OR REPLACE FUNCTION ps_subprojects_search_text_after()
RETURNS TRIGGER AS $$
BEGIN
  BEGIN
    UPDATE places p
      SET search_text = ps_place_search_text(
        p.subproject_id, p.parent_id, p.name, p.label
      )
    WHERE p.subproject_id = NEW.subproject_id
      AND p.search_text IS DISTINCT FROM ps_place_search_text(
        p.subproject_id, p.parent_id, p.name, p.label
      );

    UPDATE checks c
      SET search_text = ps_scoped_search_text(c.place_id)
    FROM places p
    WHERE p.place_id = c.place_id
      AND p.subproject_id = NEW.subproject_id
      AND c.search_text IS DISTINCT FROM ps_scoped_search_text(c.place_id);

    UPDATE actions c
      SET search_text = ps_scoped_search_text(c.place_id)
    FROM places p
    WHERE p.place_id = c.place_id
      AND p.subproject_id = NEW.subproject_id
      AND c.search_text IS DISTINCT FROM ps_scoped_search_text(c.place_id);

    UPDATE check_reports c
      SET search_text = ps_scoped_search_text(c.place_id)
    FROM places p
    WHERE p.place_id = c.place_id
      AND p.subproject_id = NEW.subproject_id
      AND c.search_text IS DISTINCT FROM ps_scoped_search_text(c.place_id);

    UPDATE action_reports c
      SET search_text = ps_scoped_search_text(c.place_id)
    FROM places p
    WHERE p.place_id = c.place_id
      AND p.subproject_id = NEW.subproject_id
      AND c.search_text IS DISTINCT FROM ps_scoped_search_text(c.place_id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'search_text not refreshed after a subproject rename: %', SQLERRM;
  END;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER subprojects_search_text_after
AFTER UPDATE OF name ON subprojects
FOR EACH ROW
WHEN (OLD.name IS DISTINCT FROM NEW.name)
EXECUTE PROCEDURE ps_subprojects_search_text_after();

-- a rewrite by these cascades is not an edit. Left alone, it would stamp
-- updated_at on rows nobody touched and make the map layers rebuild.
CREATE OR REPLACE TRIGGER update_checks_updated_at
BEFORE UPDATE ON checks
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE PROCEDURE update_updated_at_column();

CREATE OR REPLACE TRIGGER update_actions_updated_at
BEFORE UPDATE ON actions
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE PROCEDURE update_updated_at_column();

CREATE OR REPLACE TRIGGER update_check_reports_updated_at
BEFORE UPDATE ON check_reports
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE PROCEDURE update_updated_at_column();

CREATE OR REPLACE TRIGGER update_action_reports_updated_at
BEFORE UPDATE ON action_reports
FOR EACH ROW
WHEN (pg_trigger_depth() < 1)
EXECUTE PROCEDURE update_updated_at_column();

-- places is different: its label trigger rewrites labels from inside a
-- trigger whenever places_label_by changes, and the map layer redraws
-- because that bumps updated_at. So compare the row instead of the depth:
-- only a write that changes nothing but the search text is not an edit.
--
-- The columns are compared one by one, not as to_jsonb(OLD): casting a row
-- turns its geometry into GeoJSON, which fails for a geometry ST_AsGeoJSON
-- cannot encode (the nested GeometryCollections older draw controls made)
-- — and would make every update of such a place fail. The list is read
-- from the table, so a column added later is compared the next time this
-- file runs.
DO $$
DECLARE
  old_columns text;
  new_columns text;
BEGIN
  SELECT string_agg(format('OLD.%I', column_name), ', ' ORDER BY ordinal_position),
         string_agg(format('NEW.%I', column_name), ', ' ORDER BY ordinal_position)
    INTO old_columns, new_columns
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'places'
    AND column_name NOT IN (
      'search_text', 'updated_at', 'created_at', 'updated_by', 'sys_period'
    );

  EXECUTE format(
    'CREATE OR REPLACE TRIGGER update_places_updated_at
     BEFORE UPDATE ON places
     FOR EACH ROW
     WHEN ((%s) IS DISTINCT FROM (%s))
     EXECUTE PROCEDURE update_updated_at_column()',
    old_columns, new_columns
  );
END $$;

-- rows that were local before the column existed. Filling them is not an
-- edit either. The WHEN clauses above only recognise a rewrite that comes
-- out of a trigger, and this is a statement of its own, so the updated_at
-- triggers of the four tables sit it out. (places compares the row, so it
-- needs no such leave.) The file runs as one transaction: a failed statement
-- takes the DISABLE with it.
ALTER TABLE checks DISABLE TRIGGER update_checks_updated_at;
ALTER TABLE actions DISABLE TRIGGER update_actions_updated_at;
ALTER TABLE check_reports DISABLE TRIGGER update_check_reports_updated_at;
ALTER TABLE action_reports DISABLE TRIGGER update_action_reports_updated_at;

UPDATE places p
  SET search_text = ps_place_search_text(
    p.subproject_id, p.parent_id, p.name, p.label
  )
  WHERE p.search_text IS NULL;

UPDATE checks c
  SET search_text = ps_scoped_search_text(c.place_id)
  WHERE c.search_text IS NULL;

UPDATE actions c
  SET search_text = ps_scoped_search_text(c.place_id)
  WHERE c.search_text IS NULL;

UPDATE check_reports c
  SET search_text = ps_scoped_search_text(c.place_id)
  WHERE c.search_text IS NULL;

UPDATE action_reports c
  SET search_text = ps_scoped_search_text(c.place_id)
  WHERE c.search_text IS NULL;

ALTER TABLE checks ENABLE TRIGGER update_checks_updated_at;
ALTER TABLE actions ENABLE TRIGGER update_actions_updated_at;
ALTER TABLE check_reports ENABLE TRIGGER update_check_reports_updated_at;
ALTER TABLE action_reports ENABLE TRIGGER update_action_reports_updated_at;

CREATE INDEX IF NOT EXISTS places_search_text_idx
ON places USING gin (search_text gin_trgm_ops);

CREATE INDEX IF NOT EXISTS checks_search_text_idx
ON checks USING gin (search_text gin_trgm_ops);

CREATE INDEX IF NOT EXISTS actions_search_text_idx
ON actions USING gin (search_text gin_trgm_ops);

CREATE INDEX IF NOT EXISTS check_reports_search_text_idx
ON check_reports USING gin (search_text gin_trgm_ops);

CREATE INDEX IF NOT EXISTS action_reports_search_text_idx
ON action_reports USING gin (search_text gin_trgm_ops);

-- so that a bare date or year does not scan either
CREATE INDEX IF NOT EXISTS checks_label_trgm_idx
ON checks USING gin (label gin_trgm_ops);

CREATE INDEX IF NOT EXISTS actions_label_trgm_idx
ON actions USING gin (label gin_trgm_ops);

CREATE INDEX IF NOT EXISTS check_reports_label_trgm_idx
ON check_reports USING gin (label gin_trgm_ops);

CREATE INDEX IF NOT EXISTS action_reports_label_trgm_idx
ON action_reports USING gin (label gin_trgm_ops);
