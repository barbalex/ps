import type { Transaction } from '@electric-sql/pglite'

/**
 * Empties a synced table for the snapshot the sync reads anew.
 *
 * The sync service answers a changed shape — another column list, a log that
 * no longer reaches back — with must-refetch, and pglite-sync then clears the
 * table and applies the new snapshot in one transaction. Its clear is a plain
 * DELETE, and the browser database's foreign keys are deferred: at the
 * transaction's commit they act on every row that was deleted, whether or not
 * the snapshot put it back. A cascading key took the children along (a re-read
 * of checks emptied its taxa and quantities; of wms_services, its layers), a
 * set-null key blanked the references (units, the default units of the
 * projects) — in every browser that met the changed shape, and nothing brought
 * the rows back: only their own shapes deliver them, and those had not
 * changed. dev-documentation.md, "A shape's column list".
 *
 * So the delete runs with the referential triggers suspended
 * (session_replication_role = replica, for this one statement): the table's
 * rows go, the snapshot puts them back, and what refers to them stays. The
 * app's own triggers do nothing while a sync applies (electric.syncing), so
 * none is missed. A child of a row the server has deleted meanwhile stays
 * until its own shape catches up — that deletion is in the child's own log,
 * or that log is gone too and its table is read anew as well.
 *
 * A failed statement aborts the transaction, and with it the setting; the
 * setting is only reset on the way through.
 */
export const clearForRefetch = async (
  tx: Transaction,
  table: string,
  schema = 'public',
): Promise<void> => {
  await tx.exec('SET LOCAL session_replication_role = replica')
  await tx.query(`DELETE FROM "${schema}"."${table}"`)
  await tx.exec('SET LOCAL session_replication_role = origin')
}
