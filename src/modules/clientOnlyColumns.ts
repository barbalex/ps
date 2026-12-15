/**
 * Columns that exist in the browser's database only. The server has no
 * search_text (src/sql/searchText.sql creates it for the global search) and
 * rejects a payload that names it, so nothing may send one upstream.
 *
 * No operation builds such a payload: operations name the fields they wrote,
 * and the dumps (exportProjectDump.ts) leave these columns out, so that a file
 * restores on the server too. `withoutClientOnlyColumns` guards the day
 * someone spreads a row read from PGlite into a draft.
 */
export const clientOnlyColumns: ReadonlySet<string> = new Set(['search_text'])

/** a copy without the browser-only columns, nested arrays included */
export const withoutClientOnlyColumns = <T>(value: T): T => {
  if (Array.isArray(value)) {
    return value.map(withoutClientOnlyColumns) as T
  }
  if (typeof value !== 'object' || value === null) return value
  const copy = { ...(value as Record<string, unknown>) }
  for (const column of clientOnlyColumns) delete copy[column]
  return copy as T
}
