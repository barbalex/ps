import { atom } from 'jotai'

import {
  store,
  addOperationAtom,
  removeOperationAtom,
  pgliteDbAtom,
} from '../store.ts'
import { shapeDefinitions } from './shapeDefinitions.mjs'
import { inferPkColumn } from './inferPkColumn.ts'
import type { QueryableDb } from './geoQueries.ts'
import type { CascadeLevel } from './cascadeDelete.ts'

export type UndoDeleteContext = {
  table: string
  rowIdName: string
  // the deleted rows themselves: one for a swipe or bin delete, several
  // for a list's bulk delete
  rowIds: string[]
  // ids of the queued delete operations, so they can be dropped when they
  // have not synced yet
  opIds: string[]
  // the cascade captured before the delete: level 0 holds the rows
  // themselves, the following levels the cascade-deleted child rows (role
  // tables first — see ROLE_TABLES in cascadeDelete.ts)
  closure: CascadeLevel[]
  // the deleted row's name, or a count ("3 Einträge") for a bulk delete
  label: string
  // changes on every delete so the bar can re-arm its timer/animation
  time: number
}

// the most recent delete from a list row or form header, shown as an undo
// bar (components/UndoDeleteBar.tsx)
export const undoDeleteAtom = atom<UndoDeleteContext | null>(null)

// only the columns the sync shape knows are restorable: they exclude
// generated columns (label etc., rejected on insert) and anything the
// local row would carry but the sync does not
export const columnsForRestore = (
  table: string,
  row: Record<string, unknown>,
): string[] => {
  const shapeColumns = shapeDefinitions[table]?.columns
  if (!shapeColumns?.length) return []
  return shapeColumns.filter((c) => c in row)
}

// shapes without an explicit column list sync every column — fall back to
// the table's actual non-generated columns (the same guard the server
// applier applies to insert drafts)
const restorableColumnsCache = new WeakMap<object, Promise<Map<string, string[]>>>()
const restorableColumns = async (db: QueryableDb, table: string): Promise<string[]> => {
  const shapeColumns = shapeDefinitions[table]?.columns
  if (shapeColumns?.length) return shapeColumns
  let cache = restorableColumnsCache.get(db as object)
  if (!cache) {
    cache = (async () => {
      const res = await db.query(
        `SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND is_generated = 'NEVER'`,
      )
      const map = new Map<string, string[]>()
      for (const r of res.rows as { table_name: string; column_name: string }[]) {
        const cols = map.get(r.table_name) ?? []
        cols.push(r.column_name)
        map.set(r.table_name, cols)
      }
      return map
    })()
    restorableColumnsCache.set(db as object, cache)
  }
  return (await cache).get(table) ?? []
}

// undoes a delete (single row or a whole bulk selection): drops the queued
// delete operations (when they have not synced yet — otherwise the
// compensating inserts below restore the rows server-side), re-inserts the
// captured cascade locally level by level (idempotent) and queues the
// inserts for sync.
//
// the compensating inserts skip the client-side permission check: the
// delete operation that removed these rows was already permission-checked,
// and after a synced cascade the role rows they would be checked against
// are themselves deleted (they are restored first for exactly that
// reason). the server applies its own enforcement and reports duplicates
// instead of failing, so restoring over rows the delete never touched is
// harmless. rows a trigger re-created (general place roles) are left to
// the trigger on each side, see below.
export const undoDeleteRow = async (ctx: UndoDeleteContext): Promise<void> => {
  const db = store.get(pgliteDbAtom)
  if (!db) return
  const { opIds, closure } = ctx

  for (const opId of opIds) store.set(removeOperationAtom, opId)
  store.set(undoDeleteAtom, null)

  for (const level of closure) {
    const shape = shapeDefinitions[level.table]
    const pk = shape?.primaryKey?.[0] ?? inferPkColumn(level.table, level.rows[0])
    if (!pk) continue
    const tableColumns = await restorableColumns(db, level.table)
    if (!tableColumns.length) continue

    const rows: Record<string, unknown>[] = []
    for (const row of level.rows) {
      const columns = tableColumns.filter((c) => c in row)
      if (!columns.length) continue
      try {
        // no conflict target: a row the cascade took can be back already
        // under another id — the places insert trigger re-creates a place's
        // general role rows the moment the place is back
        await db.query(
          `INSERT INTO ${level.table} (${columns.join(', ')})
          VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})
          ON CONFLICT DO NOTHING`,
          columns.map((c) => row[c]),
        )
        // queue only what is back under its own id (the server may lack
        // it). a row a trigger re-created under a new id stays unqueued: the
        // server's copy of the trigger creates it there too — inserting it
        // would collide, or be refused (only triggers may set the owner role)
        const isBack = await db.query(
          `SELECT 1 FROM ${level.table} WHERE ${pk} = $1`,
          [row[pk]],
        )
        if (isBack.rows.length) rows.push(row)
      } catch (error) {
        console.error(
          `undoDeleteRow: could not restore ${level.table} row:`,
          error,
        )
      }
    }
    if (!rows.length) continue

    const draft = rows.map((row) =>
      Object.fromEntries(
        tableColumns.filter((c) => c in row).map((c) => [c, row[c]]),
      ),
    )
    store.set(addOperationAtom, {
      table: level.table,
      operation: rows.length > 1 ? 'insertMany' : 'insert',
      ...(level.table === ctx.table &&
      rows.length === 1 &&
      ctx.rowIds.length === 1
        ? { rowIdName: ctx.rowIdName, rowId: ctx.rowIds[0] }
        : {}),
      draft: rows.length > 1 ? draft : draft[0],
      skipPermissionCheck: true,
    })
  }
}
