/**
 * "Validated records only" for outputs — exports, charts, report designs
 * (row-validation proposal, phase 3). A record is left out while its
 * validation is pending (`to_validate`, `returned`); a record outside
 * validation (state NULL) counts like a validated one. Every record counts by
 * its own state, never by its parent's: a validated check on a place still to
 * validate counts. Parts without a state of their own — quantities, taxa,
 * files — follow the record they belong to.
 */

/** the tables whose rows carry a validation state */
export const VALIDATABLE_TABLES = [
  'places',
  'checks',
  'actions',
  'check_reports',
  'action_reports',
  'observations',
  'goals',
  'goal_reports',
  'subproject_reports',
] as const

/** parts that follow their record; the column is also the record's key */
const PART_RECORDS: Record<string, { record: string; column: string }> = {
  check_quantities: { record: 'checks', column: 'check_id' },
  check_taxa: { record: 'checks', column: 'check_id' },
  action_quantities: { record: 'actions', column: 'action_id' },
  action_taxa: { record: 'actions', column: 'action_id' },
  check_report_quantities: {
    record: 'check_reports',
    column: 'place_check_report_id',
  },
  action_report_quantities: {
    record: 'action_reports',
    column: 'place_action_report_id',
  },
}

/** a file follows its most specific record: check, else action, else place */
const FILE_RECORDS = [
  { record: 'checks', column: 'check_id' },
  { record: 'actions', column: 'action_id' },
  { record: 'places', column: 'place_id' },
] as const

const prefixed = (alias: string | undefined, column: string) =>
  alias ? `${alias}.${column}` : column

/** SQL: the row (of a validatable table) is not pending */
export const validatedCondition = (alias?: string) =>
  `coalesce(${prefixed(alias, 'validation_state')}, 'validated') = 'validated'`

/** `AND <condition>` when validated records only are asked for, else '' */
export const andValidated = (
  validatedOnly: boolean | null | undefined,
  alias?: string,
) => (validatedOnly ? ` AND ${validatedCondition(alias)}` : '')

/** SQL: the row's validation is pending — false outside validation */
export const pendingCondition = (alias?: string) =>
  `coalesce(${prefixed(alias, 'validation_state')} IN ('to_validate', 'returned'), FALSE)`

/** a report design's own "validated records only": its Puck root setting */
export const designValidatedOnly = (design: unknown): boolean =>
  (design as { root?: { props?: { validatedOnly?: unknown } } } | null)?.root
    ?.props?.validatedOnly === true

const recordNotPending = (record: string, column: string, alias: string) =>
  `NOT EXISTS (SELECT 1 FROM public.${record} AS pending_record WHERE pending_record.${column} = ${alias}.${column} AND pending_record.validation_state IN ('to_validate', 'returned'))`

/**
 * SQL keeping a row of the table when validated records only are asked for,
 * or null for a table validation does not reach. A part whose record is not
 * in the local database is kept: only a pending record leaves its parts out.
 */
export const keepCondition = (table: string, alias: string): string | null => {
  if ((VALIDATABLE_TABLES as readonly string[]).includes(table)) {
    return validatedCondition(alias)
  }
  const part = PART_RECORDS[table]
  if (part) return recordNotPending(part.record, part.column, alias)
  if (table === 'files') {
    // each level decides only when no more specific record is set
    return FILE_RECORDS.map(({ record, column }, index) => {
      const moreSpecific = FILE_RECORDS.slice(0, index).map(
        (specific) => `${alias}.${specific.column} IS NOT NULL OR `,
      )
      return `(${moreSpecific.join('')}${recordNotPending(record, column, alias)})`
    }).join(' AND ')
  }
  return null
}

const SHADOWED_TABLES = [
  ...VALIDATABLE_TABLES,
  ...Object.keys(PART_RECORDS),
  'files',
]

/** whether the SQL names a table "validated records only" would narrow */
export const namesValidatedRecords = (sql: string | null | undefined) =>
  !!sql &&
  SHADOWED_TABLES.some((table) => new RegExp(`\\b${table}\\b`, 'i').test(sql))

/**
 * SQL: the project (row alias) validates anything — its own settings or a
 * place level's. Where nothing is validated the option would change nothing,
 * and the outputs do not offer it.
 */
export const projectValidatesCondition = (alias: string) =>
  `(${alias}.validate_goals OR ${alias}.validate_goal_reports
    OR ${alias}.validate_subproject_reports OR ${alias}.validate_observations
    OR EXISTS (
      SELECT 1 FROM place_levels validating_level
      WHERE validating_level.project_id = ${alias}.project_id
        AND (validating_level.validate_places OR validating_level.validate_actions
          OR validating_level.validate_checks OR validating_level.validate_check_reports
          OR validating_level.validate_action_reports
          OR EXISTS (
            SELECT 1 FROM jsonb_each(validating_level.validate_table_views) view_setting
            WHERE view_setting.value = 'true'::jsonb
          ))
    ))`

const startsWithWith = (sql: string) =>
  /^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*with\b/i.test(sql)

const withoutTrailingSemicolon = (sql: string) =>
  sql.replace(/;(?:\s|--[^\n]*(?:\n|$))*$/, '')

/**
 * The SQL an export runs: tables are shadowed by CTEs of the same name, so
 * that the export's own SQL reads filtered rows without knowing it.
 * - filterString narrows the base table to the app's current filter
 * - validatedOnly leaves out pending records (and the parts that follow them)
 *   of every validatable table the SQL names
 * Only unqualified table names are shadowed: `public.places` reads all rows.
 * SQL that starts with its own WITH is wrapped as a subquery, so that its
 * CTEs may use any name.
 */
export const exportSql = ({
  sql,
  baseTable,
  filterString,
  validatedOnly,
}: {
  sql: string
  baseTable?: string | null
  filterString?: string | null
  validatedOnly?: boolean
}): string => {
  const conditions = new Map<string, string[]>()
  const add = (table: string, condition: string) =>
    conditions.set(table, [...(conditions.get(table) ?? []), condition])

  if (filterString && baseTable) add(baseTable, `(${filterString})`)
  if (validatedOnly) {
    for (const table of SHADOWED_TABLES) {
      if (!new RegExp(`\\b${table}\\b`, 'i').test(sql)) continue
      const condition = keepCondition(table, 'shadowed')
      if (condition) add(table, condition)
    }
  }
  if (!conditions.size) return sql

  const ctes = [...conditions]
    .map(
      ([table, tableConditions]) =>
        `"${table}" AS (\n  SELECT * FROM public."${table}" AS shadowed\n  WHERE ${tableConditions.join('\n    AND ')}\n)`,
    )
    .join(',\n')

  if (startsWithWith(sql)) {
    return `WITH ${ctes}\nSELECT * FROM (\n${withoutTrailingSemicolon(sql)}\n) AS export_rows`
  }
  return `WITH ${ctes}\n${sql}`
}
