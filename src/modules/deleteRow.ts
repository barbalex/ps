import { useNavigate } from '@tanstack/react-router'
import { usePGlite } from '@electric-sql/pglite-react'
import { atom, useSetAtom } from 'jotai'
import { useIntl } from 'react-intl'

import type { QueryableDb } from './geoQueries.ts'
import {
  captureCascadeClosure,
  type CascadeLevel,
} from './cascadeDelete.ts'
import { undoDeleteAtom } from './undoDelete.ts'
import {
  addOperationAtom,
  operationsQueueAtom,
  store,
} from '../store.ts'

export type DeleteRowArgs = {
  table: string
  rowIdName: string
  rowId: string
}

// a bulk delete: several rows of one table (a list's selection)
export type DeleteRowsArgs = {
  table: string
  rowIdName: string
  rowIds: string[]
}

export type RowDeleteResult = 'deleted' | 'canceled'

// addOperationAtom's write signature for delete operations
type AddDeleteOperation = (op: {
  table: string
  rowIdName: string
  rowId: string
  operation: 'delete'
  prev: Record<string, unknown>
}) => Promise<void>

// a delete whose cascade would take child rows with it asks the user
// first (components/DeleteCascadeDialog.tsx consumes this)
export type PendingRowDelete = {
  label: string
  childCount: number
  time: number
  // a sentence on what else the delete means, when the count alone does not
  // say it: deleting a published layer takes its collections from their users
  note?: string
  resolve: (confirmed: boolean) => void
}
export const pendingRowDeleteAtom = atom<PendingRowDelete | null>(null)

const askRowDeleteConfirm = (info: {
  label: string
  childCount: number
  note?: string
}): Promise<boolean> =>
  new Promise((resolve) => {
    store.set(pendingRowDeleteAtom, { ...info, time: Date.now(), resolve })
  })

// Deletes rows from the local PGlite and queues one delete operation per
// row for sync — the same flow the form headers use for their delete
// button, shared so list rows (swipe, bin, bulk selection) and form headers
// can offer it. addOperationAtom checks write permission and shows an error
// notification when the role is insufficient. On success the delete is
// published to the undo bar (see modules/undoDelete.ts).
//
// closure: the pre-captured cascade of the rows (levels parent-first, level
// 0 holding the rows themselves). When not given it is captured here —
// callers that already asked the user about the cascade pass theirs so the
// rows are fetched only once.
export const deleteRowsFromDb = async (
  db: QueryableDb,
  addOperation: AddDeleteOperation,
  { table, rowIdName, rowIds }: DeleteRowsArgs,
  options?: { closure?: CascadeLevel[]; label?: string },
): Promise<'deleted' | 'failed'> => {
  try {
    const closure =
      options?.closure ??
      (await captureCascadeClosure(db, { table, rowIdName, rowId: rowIds }))
    const roots = closure[0]?.rows ?? []
    const opIds: string[] = []
    const deleted: Record<string, unknown>[] = []
    for (const rowId of rowIds) {
      const prev = roots.find((row) => row[rowIdName] === rowId) ?? {}
      await db.query(`DELETE FROM ${table} WHERE ${rowIdName} = $1`, [rowId])
      await addOperation({
        table,
        rowIdName,
        rowId,
        operation: 'delete',
        prev,
      })

      // the queued delete op only exists on success (addOperationAtom
      // shows its notification on permission failure); it is prepended to
      // the queue, so the find is exact. stop at the first failure: the
      // rows before it stay deleted, the rest is untouched
      const deleteOpId = store
        .get(operationsQueueAtom)
        .find(
          (o) =>
            o.table === table && o.operation === 'delete' && o.rowId === rowId,
        )?.id
      if (!deleteOpId) break
      opIds.push(deleteOpId)
      if (Object.keys(prev).length) deleted.push(prev)
    }
    if (!opIds.length) return 'failed'
    // undoDeleteRow restores via the sync shape's columns, falling back to
    // the table's non-generated columns for shapes without an explicit list
    if (!deleted.length) return 'deleted'
    store.set(undoDeleteAtom, {
      table,
      rowIdName,
      rowIds: deleted.map((row) => String(row[rowIdName])),
      opIds,
      closure,
      // a bulk delete's count label needs i18n, so the hook passes it
      label:
        options?.label ??
        (deleted.length === 1
          ? String(deleted[0].label ?? deleted[0].name ?? deleted[0][rowIdName])
          : String(deleted.length)),
      time: Date.now(),
    })
    return 'deleted'
  } catch (error) {
    console.error(error)
    return 'failed'
  }
}

// The full delete flow, shared by list rows (swipe, bin, bulk selection)
// and form headers: capture the cascade, ask the user when child rows would
// go with it, then delete and publish the undo. Resolves 'canceled' when the
// user backs out (or the rows are already gone) — list rows slide back open.
export const useRequestRowDelete = () => {
  const db = usePGlite()
  const addOperation = useSetAtom(addOperationAtom)
  const navigate = useNavigate()
  const { formatMessage } = useIntl()

  return async (
    args: (DeleteRowArgs | DeleteRowsArgs) & {
      navigateTo?: string
      // run after a successful delete (e.g. side effects the row's delete
      // always performed) and before the navigation
      afterDelete?: () => void | Promise<void>
      // shown in the confirmation, under the count of the children
      confirmNote?: string
    },
  ): Promise<RowDeleteResult> => {
    if (!db) return 'canceled'
    const { navigateTo, afterDelete, confirmNote, table, rowIdName, ...ids } =
      args
    const rowIds = 'rowId' in ids ? [ids.rowId] : ids.rowIds
    if (!rowIds.length) return 'canceled'

    const closure = await captureCascadeClosure(db, {
      table,
      rowIdName,
      rowId: rowIds,
    })
    const roots = closure[0]?.rows ?? []
    if (!roots.length) return 'canceled'
    // a single row is named, several are counted ("3 Einträge")
    const label =
      roots.length === 1
        ? String(roots[0].label ?? roots[0].name ?? rowIds[0])
        : formatMessage(
            {
              id: 'deleteRowsCount',
              defaultMessage: '{count, plural, one {# Eintrag} other {# Einträge}}',
            },
            { count: roots.length },
          )
    const childCount = closure
      .slice(1)
      .reduce((sum, level) => sum + level.rows.length, 0)

    if (childCount > 0) {
      const confirmed = await askRowDeleteConfirm({
        label,
        childCount,
        note: confirmNote,
      })
      if (!confirmed) return 'canceled'
    }

    const result = await deleteRowsFromDb(
      db,
      addOperation,
      { table, rowIdName, rowIds },
      { closure, label },
    )
    if (result !== 'deleted') return 'canceled'
    await afterDelete?.()
    if (navigateTo) navigate({ to: navigateTo })
    return 'deleted'
  }
}
