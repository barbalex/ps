// Row filter → SQL, shared by the auth server and the client (list filters,
// table views, exports, OGC API – Features publications).
// Source: backend/auth/rowFilterSql.mjs — mirrored by `npm run sync-sql` to
// backend-dev/auth/ and src/modules/, like shapeDefinitions.mjs. The client
// bundles this file: no Node-only APIs.

/**
 * code of a multiselect list value
 * @typedef {string | number} ListCode
 */

/**
 * how a multiselect filter matches: every code, or any one of them
 * @typedef {'$any' | '$all'} MatchMode
 */

/**
 * one OR-group of a table row filter: column (or `data.<field>`) → condition
 * @typedef {Record<string, unknown>} TableRowFilter
 */

// the pattern of uuid's validate(): the auth server does not depend on uuid,
// and client and server must agree on what a UUID is
const UUID_PATTERN =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i

/** @type {(value: unknown) => value is ListCode[]} */
export const isCodeArray = (value) =>
  Array.isArray(value) &&
  value.every(
    (v) =>
      typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)),
  )

/**
 * A multiselect condition: `{ $all: […] }` or `{ $any: […] }` with at least
 * one code. Undefined for anything else.
 * @param {unknown} value
 * @returns {{ mode: MatchMode, codes: ListCode[] } | undefined}
 */
export function selectionFilter(value) {
  if (!value || typeof value !== 'object') return
  if ('$all' in value && isCodeArray(value.$all) && value.$all.length)
    return { mode: '$all', codes: value.$all }
  if ('$any' in value && isCodeArray(value.$any) && value.$any.length)
    return { mode: '$any', codes: value.$any }
}

// PGlite live queries format bound parameters through PostgreSQL format().
// Keep literal percent signs and $n text out of that formatting pass.
const literal = (text) =>
  `E'${text.replaceAll('\\', '\\\\').replaceAll("'", "''").replaceAll('%', '\\045').replaceAll('$', '\\044')}'`

/**
 * Compiles one OR-group to a SQL condition. Text conditions match with ILIKE,
 * numbers, dates and uuids with =. Values become escaped literals, so the
 * result needs no bound parameters.
 * @param {TableRowFilter} orFilter
 * @param {string} tablePrefix alias to put before every column, or ''
 * @returns {string}
 */
export const orFilterToSql = (orFilter, tablePrefix) => {
  // orFilter is object with keys: column, value
  // need to return a string with the sql where clause
  // loop through the keys and values, creating the where clause
  // text fields are filtered with ilike
  // numbers, dates and uuids with =
  const whereClauses = Object.entries(orFilter).map(([column, value]) => {
    // if column starts with 'data.', remove that
    // data->>'column' = 'true'
    const isData = column.startsWith('data.')
    const columnName = isData ? column.substring(5) : column
    const selection = isData && selectionFilter(value)
    if (selection) {
      const field = `(${tablePrefix ? `${tablePrefix}.` : ''}data -> ${literal(columnName)})`
      const contains = (/** @type {ListCode[]} */ codes) =>
        `${field} @> ${literal(JSON.stringify(codes))}::jsonb`
      return selection.mode === '$all' ?
          contains(selection.codes)
        : `(${selection.codes.map((code) => contains([code])).join(' OR ')})`
    }
    let columnDescriptor =
      isData ?
        `data ->> ${literal(columnName)}`
      : `"${columnName.replaceAll('"', '""')}"`
    if (tablePrefix) {
      columnDescriptor = `${tablePrefix}.${columnDescriptor}`
    }
    // Cast the extracted value, not the JSON key. An older row may contain
    // free text where the field now expects a number, boolean or UUID.
    const typed = (type) => isData ?
      `(CASE WHEN pg_input_is_valid((${columnDescriptor}), '${type}') THEN (${columnDescriptor})::${type} END)`
    : `${columnDescriptor}::${type}`
    // exact match from radio / enum fields
    if (value !== null && typeof value === 'object' && '$eq' in value) {
      const eqVal = /** @type {{ $eq: unknown }} */ (value).$eq
      if (typeof eqVal === 'string') {
        return `${columnDescriptor}::text = ${literal(eqVal)}`
      }
    }
    // negated exact match: includes rows where the column is null
    if (value !== null && typeof value === 'object' && '$ne' in value) {
      const neVal = /** @type {{ $ne: unknown }} */ (value).$ne
      if (typeof neVal === 'string') {
        return `${columnDescriptor}::text IS DISTINCT FROM ${literal(neVal)}`
      }
    }
    if (typeof value === 'string' && UUID_PATTERN.test(value)) {
      return `${typed('uuid')} = '${value}'`
    }
    // cast text and filter with ilike
    if (typeof value === 'string') {
      // return `${columnDescriptor}::text ILIKE '${value}'`
      return `${columnDescriptor}::text ILIKE ${literal(`%${value}%`)}`
    }
    // set nulls the right way
    if (value === null || value === undefined || value === '') {
      return `${columnDescriptor} IS NULL`
    }
    // correctly cast booleans
    if (typeof value === 'boolean') {
      return `${typed('boolean')} IS ${value}`
    }
    // correctly cast numbers
    // isNaN coerces its argument, matching the runtime behavior for unknown values
    if (typeof value === 'number' && Number.isFinite(value)) {
      return `${typed('numeric')} = ${value}`
    }
    // catch all others
    throw new TypeError(`Invalid filter value for ${column}`)
  })
  const sql =
    whereClauses.length > 1 ?
      `(${whereClauses.join(' AND ')})`
    : whereClauses.join(' AND ')

  return sql
}

/**
 * Compiles a table row filter (OR-groups of AND-conditions) to a SQL
 * condition. An empty filter compiles to ''.
 * @param {TableRowFilter[]} filter
 * @param {string} [tablePrefix]
 * @returns {string}
 */
export const filterStringFromFilter = (filter, tablePrefix = '') =>
  filter.map((f) => orFilterToSql(f, tablePrefix)).join(' OR ')
