/**
 * The renames the schema has lived through: a table's old name and its new
 * one, a column's per table under its new name. They mirror the guarded
 * renames of the heal that brings an existing local database to the new name
 * (src/sql/healFilteredViewsRename.sql, mirrored from backend/db/init).
 *
 * Read wherever a name may be older than the database it meets:
 * - a dump written before the rename (projectDump/parseProjectDump.ts);
 * - an operation queued before the app update that brought the rename, and
 *   sent after it (rebuildQueuedOperations.ts).
 *
 * A rename goes into the heal and in here, in the same change. It imports
 * nothing: the dump parser runs without the app.
 */

/** table: old name → new name */
export const RENAMED_TABLES: Readonly<Record<string, string>> = {
  filtered_views: 'table_views',
}

/** column: old name → new name, per table under its new name */
export const RENAMED_COLUMNS: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  table_views: { filtered_view_id: 'table_view_id' },
  place_levels: { filtered_views: 'table_views' },
}
