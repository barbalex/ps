import type { PGlite } from '@electric-sql/pglite'
import type { QueuedOperation } from '../store.ts'
import { RENAMED_COLUMNS, RENAMED_TABLES } from './schemaRenames.ts'

/**
 * Brings queued operations to the schema of the app version that sends them.
 *
 * The queue outlives an app update: an operation queued by the previous
 * version names the schema of that version, and SqlInitializer brings the
 * local database to the new one before anything is sent. Sent as written, an
 * operation on a renamed table is refused as unknown, one on a renamed column
 * is applied without it — the edit is lost and the result says success — and
 * one with nothing the server knows is refused on every retry.
 *
 * So, before the queue's first send of a session, the names are rebuilt
 * (schemaRenames.ts) and what the local schema does not have is taken out.
 * The values stay as the user made them: an operation is not made anew from
 * the local row, which would send fields nobody touched.
 *
 * Pure in the queue it is given: observeOperations writes the result back,
 * once per session. No app imports, so it runs in a test as it is.
 */

export type RebuildReport = {
  /** removed from the queue: nothing of them can be applied */
  removed: { table: string; operation: string }[]
  /** goes up without at least one field: the schema no longer has it */
  reduced: { table: string; operation: string; fields: string[] }[]
}

export type Rebuilt = {
  operations: QueuedOperation[]
  /** false when every operation came back as it was */
  changed: boolean
  report: RebuildReport
}

/**
 * table → column → whether a client writes it: false for a generated one,
 * which the server leaves out by design
 */
type Catalog = Map<string, Map<string, boolean>>

const emptyReport = (): RebuildReport => ({ removed: [], reduced: [] })

const readCatalog = async (db: Pick<PGlite, 'query'>): Promise<Catalog> => {
  const { rows } = await db.query<{
    table_name: string
    column_name: string
    is_generated: 'NEVER' | 'ALWAYS' | 'BY DEFAULT'
  }>(
    `SELECT table_name, column_name, is_generated
     FROM information_schema.columns
     WHERE table_schema = 'public'`,
  )
  const catalog: Catalog = new Map()
  for (const row of rows) {
    let columns = catalog.get(row.table_name)
    if (!columns) catalog.set(row.table_name, (columns = new Map()))
    // the server's own filter: payload ∩ columns with is_generated = 'NEVER'
    columns.set(row.column_name, row.is_generated === 'NEVER')
  }
  return catalog
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * The object's entries under their new names, without the keys the table
 * does not have (returned as lost). Generated columns go without being
 * counted: the server leaves them out by design.
 */
const fitEntries = (
  object: Record<string, unknown>,
  rename: (name: string) => string,
  columns: Map<string, boolean>,
) => {
  const fitted: Record<string, unknown> = {}
  const lost: string[] = []
  for (const [written, value] of Object.entries(object)) {
    const name = rename(written)
    const writtenByClient = columns.get(name)
    if (writtenByClient === undefined) lost.push(written)
    else if (writtenByClient) fitted[name] = value
  }
  return { fitted, lost }
}

export const rebuildOperations = async (
  db: Pick<PGlite, 'query'>,
  operations: QueuedOperation[],
): Promise<Rebuilt> => {
  const report = emptyReport()
  if (!operations.length) return { operations, changed: false, report }

  const catalog = await readCatalog(db)
  // a rename counts only where the database agrees: the old name is gone,
  // the new one is there
  const tableOf = (written: string) => {
    const renamed = RENAMED_TABLES[written]
    return renamed && !catalog.has(written) && catalog.has(renamed) ?
        renamed
      : written
  }

  const rebuilt: QueuedOperation[] = []
  let changed = false
  for (const operation of operations) {
    // a reply goes its own way: its draft is the message, not a row
    if (operation.operation === 'validationReply') {
      rebuilt.push(operation)
      continue
    }

    const table = tableOf(operation.table)
    const columns = catalog.get(table)
    const remove = () => {
      changed = true
      report.removed.push({
        table: operation.table,
        operation: operation.operation,
      })
    }
    if (!columns) {
      remove()
      continue
    }
    const renamed = RENAMED_COLUMNS[table]
    const rename = (written: string) => {
      const name = renamed?.[written]
      return name && !columns.has(written) && columns.has(name) ? name : written
    }
    // the address of a row: its key, or the column a filter compares
    const addressOf = (written: string) => {
      const name = rename(written)
      return { name, known: columns.has(name) }
    }

    const rowId =
      operation.rowIdName == null ? null : addressOf(operation.rowIdName)
    const filter = operation.filter ? addressOf(operation.filter.column) : null
    const filters = (operation.filters ?? []).map((condition) =>
      addressOf(condition.column),
    )
    // a key or filter column that is gone leaves no row to address
    if (
      [rowId, filter, ...filters].some((address) => address && !address.known)
    ) {
      remove()
      continue
    }

    // an operation that fits is returned as it is: only what changed gets a new object
    const next: QueuedOperation = { ...operation, table }
    if (rowId && rowId.name !== operation.rowIdName) next.rowIdName = rowId.name
    if (operation.filter && filter && filter.name !== operation.filter.column) {
      next.filter = { ...operation.filter, column: filter.name }
    }
    operation.filters?.forEach((condition, index) => {
      const name = filters[index]!.name
      if (name !== condition.column) {
        next.filters ??= [...operation.filters!]
        next.filters[index] = { ...condition, column: name }
      }
    })
    // the field an update names by column is one more entry of the draft
    // below; gone, it is not sent by the one-by-one path either
    if (operation.column != null) {
      const column = addressOf(operation.column)
      if (!column.known) {
        delete next.column
        delete next.newValue
      } else if (column.name !== operation.column) next.column = column.name
    }

    const draft =
      operation.column != null && !Array.isArray(operation.draft) ?
        { ...operation.draft, [operation.column]: operation.newValue }
      : operation.draft
    const lost: string[] = []
    if (Array.isArray(draft)) {
      // one row per entry: those left without a field go
      const rows: Record<string, unknown>[] = []
      for (const element of draft) {
        const fitted = fitEntries(element, rename, columns)
        lost.push(...fitted.lost)
        if (Object.keys(fitted.fitted).length) rows.push(fitted.fitted)
      }
      if (!rows.length) {
        remove()
        continue
      }
      if (!same(rows, draft)) next.draft = rows
    } else if (draft) {
      const { fitted, lost: gone } = fitEntries(draft, rename, columns)
      lost.push(...gone)
      if (!Object.keys(fitted).length) {
        remove()
        continue
      }
      if (!same(fitted, draft)) next.draft = fitted
    }
    if (lost.length) {
      report.reduced.push({
        table,
        operation: operation.operation,
        fields: lost,
      })
    }
    // not sent — named here only so that a revert addresses real columns
    if (operation.prev) {
      const prev = Object.fromEntries(
        Object.entries(operation.prev).map(([written, value]) => [
          rename(written),
          value,
        ]),
      )
      if (!same(prev, operation.prev)) next.prev = prev
    }

    if (
      (Object.keys(next) as (keyof QueuedOperation)[]).some(
        (key) => next[key] !== operation[key],
      )
    ) {
      changed = true
      rebuilt.push(next)
    } else {
      rebuilt.push(operation)
    }
  }

  return { operations: rebuilt, changed, report }
}
