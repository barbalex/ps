import { removeOperation } from './removeOperation.ts'
import { store, pgliteDbAtom } from '../store.ts'
import type { QueuedOperation } from '../store.ts'
import { inferPkColumn } from './inferPkColumn.ts'

// reverts an optimistic operation (change in PGlite) after writing to the server fails
export const revertOperation = async (o: QueuedOperation) => {
  if (!o) return
  if (o.operation === 'validationReply') return

  // draft is only an array for *Many operations, which never reach the revert
  // paths below; both branches work with the object shape (see revertOperationInPlace)
  const { table, rowIdName, rowId, operation, draft, prev } =
    o as QueuedOperation & {
      draft: Record<string, unknown>
      prev: Record<string, unknown>
    }

  // reverting only happens after the app has initialized the db
  const pgliteDb = store.get(pgliteDbAtom)!

  // syncing re-introduces the deleted row
  if (operation === 'delete') return

  if (operation === 'insert') {
    // rowIdName/rowId may not be set on insert operations from createRows.ts;
    // infer the PK column from the table name following the codebase convention.
    const pkColumn = rowIdName ?? inferPkColumn(table, draft)
    const pkValue = rowId ?? (pkColumn ? draft?.[pkColumn] : undefined)
    if (!pkColumn || pkValue == null) {
      return console.error(
        `revertOperation: cannot determine PK for insert revert on ${table}`,
      )
    }
    try {
      await pgliteDb.query(`DELETE FROM ${table} WHERE ${pkColumn} = $1`, [
        pkValue,
      ])
    } catch (error) {
      // TODO: surface
      return console.error(
        `revertOperation: error deleting row ${pkValue} from ${table}:`,
        error,
      )
    }
    return
  }

  try {
    let valuesSql = ``
    Object.keys(draft).forEach((key, index) => {
      valuesSql += `${key} = $${index + 1},`
    })
    const draftKeysLength = Object.keys(draft).length
    const isUsersTable = table === 'users'
    // base param index after SET columns (draft + updated_at + optional updated_by)
    const baseParamCount = draftKeysLength + 1 + (isUsersTable ? 0 : 1)

    let whereSql: string
    let whereArgs: unknown[]
    if (o.filters?.length) {
      whereSql = o.filters
        .map((f, i) => `${f.column} = $${baseParamCount + i + 1}`)
        .join(' AND ')
      whereArgs = o.filters.map((f) => f.value)
    } else {
      whereSql = `${rowIdName} = $${baseParamCount + 1}`
      whereArgs = [rowId]
    }

    const args = [
      ...Object.keys(draft).map((key) => prev[key]),
      prev.updated_at,
      ...(isUsersTable ? [] : [prev.updated_by]),
      ...whereArgs,
    ]
    // prev can be partial (UI rows often select only some columns); null
    // must not overwrite the audit columns — coalesce keeps the stored value
    await pgliteDb.query(
      `UPDATE ${table}
      SET
        ${valuesSql}
        updated_at = COALESCE($${draftKeysLength + 1}, updated_at)
        ${isUsersTable ? '' : `, updated_by = COALESCE($${draftKeysLength + 2}, updated_by)`}
      WHERE ${whereSql}`,
      args,
    )
  } catch (error) {
    // TODO: surface
    return console.error(
      `revertOperation: error reverting row ${rowId} in ${table}:`,
      error,
    )
  }

  // pre-existing behavior: passes the operation kind (a string), on which
  // removeOperation's id filter no-ops; kept as-is to avoid a runtime change
  return removeOperation(operation as unknown as QueuedOperation)
}
