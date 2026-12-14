import type { PGlite, Transaction } from '@electric-sql/pglite'

type DbWithExec = Pick<PGlite, 'exec'> | { exec: (sql: string) => unknown }

/**
 * Replaces the live extension's per-table notify functions with a
 * syncing-aware body: statement triggers notify for user writes only.
 * Sync applies instead notify once per changed table in onApplied, in the
 * committing transaction, including small live updates.
 *
 * Why: pglite's live extension (<= 0.5.11) creates statement-level notify
 * triggers without an electric.syncing gate. Every apply statement of a
 * large sync or a 409 re-snapshot therefore re-runs every mounted live
 * query — through the same single serialized queue the applies run in,
 * which multiplies sync time and memory. Gating the statement triggers
 * leaves notification of a completed batch to startSyncing.
 *
 * The extension creates these functions lazily when a table gets its first
 * live query, so this needs to run repeatedly (Syncer calls it on an
 * interval); functions already carrying the current body are left alone.
 * The generic body derives the channel name from TG_RELID, matching the
 * original `table_change__<schema_oid>__<table_oid>` convention.
 */
export const gateLiveNotifyTriggers = (db: DbWithExec): Promise<unknown> =>
  Promise.resolve(
    db.exec(`
    DO $$
    DECLARE
      r record;
      gated_body text := $body$
             BEGIN
               IF COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean THEN
                 RETURN NULL;
               END IF;
               PERFORM pg_notify(
                 'table_change__' ||
                 (SELECT relnamespace::text FROM pg_class WHERE oid = TG_RELID) ||
                 '__' || TG_RELID::text,
                 ''
               );
               RETURN NULL;
             END;
           $body$;
    BEGIN
      FOR r IN
        SELECT n.nspname AS schema_name, p.proname AS fn_name
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE left(p.proname, 8) = '_notify_'
          AND p.prosrc IS DISTINCT FROM gated_body
      LOOP
        EXECUTE format(
          'CREATE OR REPLACE FUNCTION %I.%I() RETURNS trigger AS %L LANGUAGE plpgsql',
          r.schema_name,
          r.fn_name,
          gated_body
        );
      END LOOP;
    END
    $$;
  `),
  )

/** Called inside the apply transaction: delivery follows commit, never rollback. */
export const notifyLiveTables = async (
  tx: Pick<Transaction, 'query'>,
  tables: string[],
) => {
  if (!tables.length) return
  await tx.query(
    `SELECT pg_notify('table_change__' || relnamespace::text || '__' || oid::text, '')
     FROM pg_class
     WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1::text[])`,
    [tables],
  )
}

/**
 * Fires one pg_notify on every live-notify channel, re-running all mounted
 * live queries once. A catch-up sweep when a sustained sync settles, also
 * used after scope reconciliation outside the sync's apply transactions.
 */
export const notifyAllLiveTables = (db: DbWithExec): Promise<unknown> =>
  Promise.resolve(
    db.exec(`
    DO $$
    DECLARE
      r record;
    BEGIN
      FOR r IN
        SELECT split_part(p.proname, '_', 3) AS schema_oid,
          split_part(p.proname, '_', 4) AS table_oid
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE left(p.proname, 8) = '_notify_'
      LOOP
        PERFORM pg_notify('table_change__' || r.schema_oid || '__' || r.table_oid, '');
      END LOOP;
    END
    $$;
  `),
  )
