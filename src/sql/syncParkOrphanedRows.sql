-- CLIENT ONLY (pglite): not mirrored from backend/db/init.
--
-- Electric keeps a shape's log for as long as the shape lives — on a volume,
-- across container restarts — and a new client reads all of it. A row that
-- was inserted and later deleted is in it as an insert, its delete further
-- along. The staged sync replays a parent's log before its children's stage
-- starts: the parent is inserted and gone again. The child's stage then
-- replays the child's old insert, which fails the deferred foreign key at
-- commit — and the sync stops, for good: a reload replays the same log.
-- (Deleting a vector layer on the server left such a pair. Its display's old
-- insert kept every new client of that user from syncing.)
--
-- So while electric.syncing is set, a row is not inserted while the row one
-- of its single-column foreign keys points to is missing. It is parked in
-- _ps_sync_parked instead, as JSON — a round trip every column type of this
-- schema survives, geometry with its SRID included. What has its parent by
-- commit is inserted then: the same transaction applied the parent after it,
-- shape by shape. What gets it in a later transaction is inserted with that
-- one. What waited a while and never got it is dropped: a replayed row,
-- whose delete has already passed.
--
-- A row is written as it was parked. What reached this client for it in the
-- meantime — an update, a delete — found no row and is not applied. That
-- takes a change to a row in the moment its parent takes to arrive, which
-- is one commit; the usual case, a parent created with it, is written in the
-- same commit as the row.
--
-- Not parked: a row whose missing parent belongs to a reference cycle the
-- row's own table is part of. Projects, units and lists refer to each other
-- (a project's default unit, a unit's list and project, a list's project),
-- so a stage applies them in one transaction (syncStages.ts). Parked for
-- each other, each waited for the other for good: a project that named one
-- of its units as a default was never written, nor its units and lists, nor
-- anything below it — every fresh client of the user saw none of it, while
-- the sync reported done. Such a row is written at once; the deferred
-- foreign key checks it at commit. A self-reference is not a cycle here: a
-- place's parent place arrives with the same statement or commit, and a
-- deleted one must still be parked.
--
-- Each table gets a trigger function of its own, with the check as plain
-- SQL: one that builds the statement per row costs four times as much on a
-- bulk apply. _ps_sync_parked is local bookkeeping, like _ps_local_meta: in
-- no shape, and left out of the user data export by its name.

CREATE TABLE IF NOT EXISTS _ps_sync_parked(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name text NOT NULL,
  -- the row's primary key, as text: a row is parked once
  row_key text NOT NULL,
  data jsonb NOT NULL,
  parked_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(table_name, row_key)
);

-- Runs at the commit of every transaction that inserted into a table other
-- tables refer to — once per transaction, whatever the row count. It must
-- not fail: it runs in the commit of a transaction that has nothing to do
-- with the parked rows. A row that cannot be written is dropped, with a
-- warning.
CREATE OR REPLACE FUNCTION sync_insert_parked_rows()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  parked record;
  waiting record;
  due boolean;
  -- rows written by a pass: a written row can be the parent of another parked one
  written integer;
  child regclass;
  columns text;
  row_values text;
  parents text;
BEGIN
  IF current_setting('ps.sync_parked_rows_inserted', true) =
     pg_current_xact_id()::text THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('ps.sync_parked_rows_inserted', pg_current_xact_id()::text, true);

  LOOP
    written := 0;
    FOR parked IN SELECT DISTINCT table_name FROM _ps_sync_parked LOOP
      child := to_regclass(parked.table_name);
      IF child IS NULL THEN
        -- the table is gone
        DELETE FROM _ps_sync_parked WHERE table_name = parked.table_name;
        CONTINUE;
      END IF;

      -- what can be written (generated columns are computed), and for each
      -- single-column foreign key the parent the row needs
      SELECT
        (SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum)
         FROM pg_attribute a
         WHERE a.attrelid = child AND a.attnum > 0 AND NOT a.attisdropped
           AND a.attgenerated = ''),
        (SELECT string_agg('r.' || quote_ident(a.attname), ', ' ORDER BY a.attnum)
         FROM pg_attribute a
         WHERE a.attrelid = child AND a.attnum > 0 AND NOT a.attisdropped
           AND a.attgenerated = ''),
        (SELECT coalesce(
           string_agg(
             format('(r.%I IS NULL OR EXISTS (SELECT 1 FROM %s p WHERE p.%I = r.%I))',
                    child_column.attname,
                    quote_ident(parent_namespace.nspname) || '.' || quote_ident(parent.relname),
                    parent_column.attname, child_column.attname),
             ' AND '),
           'true')
         FROM pg_constraint k
         JOIN pg_class parent ON parent.oid = k.confrelid
         JOIN pg_namespace parent_namespace ON parent_namespace.oid = parent.relnamespace
         JOIN pg_attribute parent_column
           ON parent_column.attrelid = parent.oid AND parent_column.attnum = k.confkey[1]
         JOIN pg_attribute child_column
           ON child_column.attrelid = child AND child_column.attnum = k.conkey[1]
         WHERE k.conrelid = child AND k.contype = 'f' AND array_length(k.conkey, 1) = 1)
      INTO columns, row_values, parents;

      -- one row at a time: a row that cannot even be read must not stop the others
      FOR waiting IN
        SELECT id, data FROM _ps_sync_parked
         WHERE table_name = parked.table_name ORDER BY id
      LOOP
        BEGIN
          EXECUTE format(
            'SELECT %s FROM jsonb_populate_record(NULL::%s, $1) r',
            parents, child)
            INTO due USING waiting.data;
          IF due THEN
            -- a row that is there already (its key taken) is not written twice
            EXECUTE format(
              'INSERT INTO %s (%s)
               SELECT %s FROM jsonb_populate_record(NULL::%s, $1) r
               ON CONFLICT DO NOTHING',
              child, columns, row_values, child)
              USING waiting.data;
            DELETE FROM _ps_sync_parked WHERE id = waiting.id;
            written := written + 1;
          END IF;
        EXCEPTION WHEN OTHERS THEN
          RAISE WARNING 'sync: a parked % row could not be written: %',
            parked.table_name, SQLERRM;
          DELETE FROM _ps_sync_parked WHERE id = waiting.id;
        END;
      END LOOP;

    END LOOP;
    EXIT WHEN written = 0;
  END LOOP;

  -- what has waited this long will not get its parent
  DELETE FROM _ps_sync_parked
   WHERE parked_at < now() - interval '5 seconds';
  RETURN NULL;
END;
$$;

-- every table other tables refer to: the commit of a transaction that
-- inserted into it is when a row waiting for one of its rows can be written
DO $install$
DECLARE
  table_name text;
BEGIN
  FOR table_name IN
    SELECT DISTINCT parent.relname
    FROM pg_constraint k
    JOIN pg_class child ON child.oid = k.conrelid
    JOIN pg_class parent ON parent.oid = k.confrelid
    JOIN pg_namespace n ON n.oid = parent.relnamespace
    WHERE n.nspname = 'public' AND k.contype = 'f'
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_class'::regclass AND d.objid = parent.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I',
                   table_name || '_sync_insert_parked_trigger', table_name);
    EXECUTE format(
      'CREATE CONSTRAINT TRIGGER %I AFTER INSERT ON public.%I
       DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
       EXECUTE FUNCTION sync_insert_parked_rows()',
      table_name || '_sync_insert_parked_trigger', table_name);
  END LOOP;
END
$install$;

-- every table with a single-column foreign key: while syncing, a row whose
-- parent is missing is parked, not inserted
DO $install$
DECLARE
  table_name text;
  fk record;
  row_key text;
  body text;
BEGIN
  FOR table_name IN
    SELECT DISTINCT child.relname
    FROM pg_constraint k
    JOIN pg_class child ON child.oid = k.conrelid
    JOIN pg_namespace n ON n.oid = child.relnamespace
    WHERE n.nspname = 'public' AND k.contype = 'f'
      AND array_length(k.conkey, 1) = 1
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_class'::regclass AND d.objid = child.oid AND d.deptype = 'e')
  LOOP
    SELECT quote_ident(a.attname)
      INTO row_key
      FROM pg_constraint k
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
     WHERE k.conrelid = format('public.%I', table_name)::regclass
       AND k.contype = 'p' AND array_length(k.conkey, 1) = 1;
    row_key := coalesce('NEW.' || row_key || '::text', 'md5(to_jsonb(NEW)::text)');

    body := $guard$
      IF NOT COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean THEN
        RETURN NEW;
      END IF;$guard$;
    FOR fk IN
      SELECT child_column.attname AS child_column,
             parent.relname AS parent,
             parent_column.attname AS parent_column,
             -- the parent's table leads back to this one, along the same
             -- foreign keys these guards are built from
             (WITH RECURSIVE
                edge(child_table, parent_table) AS (
                  SELECT e.conrelid, e.confrelid FROM pg_constraint e
                  JOIN pg_class edge_child ON edge_child.oid = e.conrelid
                  JOIN pg_namespace edge_schema ON edge_schema.oid = edge_child.relnamespace
                  WHERE e.contype = 'f' AND array_length(e.conkey, 1) = 1
                    AND edge_schema.nspname = 'public'
                    AND e.conrelid <> e.confrelid),
                leads_back(node) AS (
                  SELECT edge.parent_table FROM edge
                  WHERE edge.child_table = k.confrelid
                  UNION
                  SELECT edge.parent_table FROM edge
                  JOIN leads_back b ON edge.child_table = b.node)
              SELECT EXISTS (
                SELECT 1 FROM leads_back WHERE node = k.conrelid)) AS in_cycle
      FROM pg_constraint k
      JOIN pg_class parent ON parent.oid = k.confrelid
      JOIN pg_attribute parent_column
        ON parent_column.attrelid = parent.oid AND parent_column.attnum = k.confkey[1]
      JOIN pg_attribute child_column
        ON child_column.attrelid = k.conrelid AND child_column.attnum = k.conkey[1]
      WHERE k.conrelid = format('public.%I', table_name)::regclass
        AND k.contype = 'f' AND array_length(k.conkey, 1) = 1
      ORDER BY child_column.attname
    LOOP
      IF fk.in_cycle THEN CONTINUE; END IF;
      body := body || format($guard$
      IF NEW.%I IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.%I p WHERE p.%I = NEW.%I) THEN
        INSERT INTO _ps_sync_parked (table_name, row_key, data)
        VALUES (%L, %s, to_jsonb(NEW)) ON CONFLICT DO NOTHING;
        RETURN NULL;
      END IF;$guard$,
        fk.child_column, fk.parent, fk.parent_column, fk.child_column,
        table_name, row_key);
    END LOOP;
    body := body || $guard$
      RETURN NEW;
    END;$guard$;

    EXECUTE format(
      'CREATE OR REPLACE FUNCTION %I() RETURNS trigger
       LANGUAGE plpgsql SET search_path = public, pg_temp AS $body$BEGIN%s$body$',
      'sync_park_orphaned_' || table_name, body);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I',
                   table_name || '_sync_park_orphaned_trigger', table_name);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE INSERT ON public.%I FOR EACH ROW
       EXECUTE FUNCTION %I()',
      table_name || '_sync_park_orphaned_trigger', table_name,
      'sync_park_orphaned_' || table_name);
  END LOOP;
END
$install$;
