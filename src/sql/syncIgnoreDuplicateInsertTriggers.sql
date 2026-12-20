-- Ignore duplicate inserts during Electric sync replay for tables that can be
-- legitimately re-delivered with the same primary key.
-- Prevents errors like: duplicate key value violates unique constraint "..._pkey".

CREATE OR REPLACE FUNCTION sync_ignore_duplicate_insert_single_pk_trigger()
RETURNS TRIGGER AS $$
DECLARE
  is_syncing BOOLEAN;
  pk_column TEXT;
  duplicate_exists BOOLEAN;
BEGIN
  SELECT COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean INTO is_syncing;

  IF NOT is_syncing THEN
    RETURN NEW;
  END IF;

  pk_column := TG_ARGV[0];

  -- compare in the column's own type so the primary-key index is used; a
  -- ::text cast on the column forced a sequential scan per inserted row,
  -- turning a bulk sync apply of n rows into O(n²)
  EXECUTE format(
    'SELECT ($1).%I IS NOT NULL AND EXISTS (SELECT 1 FROM %I.%I WHERE %I = ($1).%I)',
    pk_column,
    TG_TABLE_SCHEMA,
    TG_TABLE_NAME,
    pk_column,
    pk_column
  )
  INTO duplicate_exists
  USING NEW;

  IF duplicate_exists THEN
    RETURN NULL;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- The guard sits on every table a sync can deliver a row to: one of public
-- with a single-column primary key, the history tables apart. Not on the five
-- such tables no sync delivers, where it could never act: the login tables the
-- auth server alone writes (auth_passkeys, auth_two_factors,
-- auth_verifications, auth_desktop_devices) and error_report, which the
-- browsers send through the api. auth_sessions and auth_accounts are delivered
-- and keep it. Until 17 December 2026 the loop below asked only for the key,
-- so a table had the guard or not by the history of a database: a fresh build
-- made it unless the table came in a later file (error_report), and a table
-- applied by hand to an existing one never got it (auth_desktop_devices on
-- production). A run now takes every guard of this kind off first and puts it
-- back exactly where it belongs, so databases converge. The list is held
-- against the shapes in tests/syncIgnoreDuplicateInsertTriggers.test.ts.
DO $$
DECLARE
  guard RECORD;
  single_pk_table RECORD;
BEGIN
  FOR guard IN
    SELECT
      n.nspname AS schema_name,
      c.relname AS table_name,
      t.tgname AS trigger_name
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND NOT t.tgisinternal
      AND t.tgname = c.relname || '_sync_ignore_duplicate_insert_trigger'
  LOOP
    EXECUTE format(
      'DROP TRIGGER %I ON %I.%I',
      guard.trigger_name,
      guard.schema_name,
      guard.table_name
    );
  END LOOP;

  FOR single_pk_table IN
    SELECT
      n.nspname AS schema_name,
      c.relname AS table_name,
      a.attname AS pk_column
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_constraint con ON con.conrelid = c.oid AND con.contype = 'p'
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = con.conkey[1]
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND array_length(con.conkey, 1) = 1
      AND c.relname NOT LIKE '%_history'
      -- the tables no sync delivers
      AND c.relname NOT IN (
        'auth_passkeys',
        'auth_two_factors',
        'auth_verifications',
        'auth_desktop_devices',
        'error_report'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM pg_depend d
        WHERE d.classid = 'pg_class'::regclass
          AND d.objid = c.oid
          AND d.deptype = 'e'
      )
  LOOP
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE INSERT ON %I.%I FOR EACH ROW EXECUTE PROCEDURE sync_ignore_duplicate_insert_single_pk_trigger(%L)',
      single_pk_table.table_name || '_sync_ignore_duplicate_insert_trigger',
      single_pk_table.schema_name,
      single_pk_table.table_name,
      single_pk_table.pk_column
    );
  END LOOP;
END;
$$;
