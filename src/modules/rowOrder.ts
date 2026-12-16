export type OrderTable =
  | 'places'
  | 'checks'
  | 'actions'
  | 'goals'
  | 'goal_reports'
  | 'check_reports'
  | 'action_reports'
  | 'subproject_reports'
  | 'project_reports'
  | 'observations'

/** The tables whose rows are dated: the newest on top unless designed otherwise */
export type DatedTable = Exclude<OrderTable, 'places'>
/** The dated tables, in the order the project configuration shows them */
export const datedTables = [
  'checks',
  'actions',
  'goals',
  'goal_reports',
  'check_reports',
  'action_reports',
  'subproject_reports',
  'project_reports',
  'observations',
] as const satisfies readonly DatedTable[]
export type OrderField = { field: string; descending: boolean }

const columns: Record<OrderTable, readonly string[]> = {
  places: ['place_id', 'level', 'name', 'since', 'until'],
  checks: ['date', 'year', 'source_year', 'source_date'],
  actions: ['date', 'year'],
  goals: ['year', 'name'],
  goal_reports: ['year'],
  check_reports: ['year'],
  action_reports: ['year'],
  subproject_reports: ['year'],
  project_reports: ['year'],
  // an observation has no date column: the date is what the label the import
  // gives it starts with — so the label is what a designer orders it by
  observations: ['label'],
}
const yearColumns = new Set<OrderTable>([
  'goals',
  'goal_reports',
  'check_reports',
  'action_reports',
  'subproject_reports',
  'project_reports',
])
const ids: Record<OrderTable, string> = {
  places: 'place_id',
  checks: 'check_id',
  actions: 'action_id',
  goals: 'goal_id',
  goal_reports: 'goal_report_id',
  check_reports: 'place_check_report_id',
  action_reports: 'place_action_report_id',
  subproject_reports: 'subproject_report_id',
  project_reports: 'project_report_id',
  observations: 'observation_id',
}
/** The column a table's rows are known by — what the previous and next arrows select */
export const rowOrderId = (table: OrderTable) => ids[table]

const newestFirst = (column: 'date' | 'year', table: DatedTable) => ({
  terms: [`${column} DESC NULLS LAST`, 'label', ids[table]],
  columns: [column, ids[table]],
})

// Without a design a dated table shows its newest row on top. DESC puts nulls
// first in PostgreSQL, and the rows a list's filter leaves out are null in
// every column (spatialListQuery): so NULLS LAST, and label and id decide
// between rows of one date. Observations have no date column: their date is
// what the label the import gives them starts with
const defaultOrder: Record<OrderTable, { terms: string[]; columns: string[] }> =
  {
    places: { terms: ['label'], columns: [] },
    checks: newestFirst('date', 'checks'),
    actions: newestFirst('date', 'actions'),
    goals: newestFirst('year', 'goals'),
    goal_reports: newestFirst('year', 'goal_reports'),
    check_reports: newestFirst('year', 'check_reports'),
    action_reports: newestFirst('year', 'action_reports'),
    subproject_reports: newestFirst('year', 'subproject_reports'),
    project_reports: newestFirst('year', 'project_reports'),
    observations: {
      terms: ['label DESC NULLS LAST', ids.observations],
      columns: [ids.observations],
    },
  }

export const parseRowOrder = (raw: unknown): OrderField[] => {
  const entries =
    Array.isArray(raw) ? raw
    : typeof raw === 'string' ?
      (raw
        .match(/(?:^|,)\s*(?:"(?:[^"]|"")*"[^,]*|[^,]*)/g)
        ?.map((part) => part.replace(/^,/, '')) ?? [])
    : []
  return entries.flatMap((entry) => {
    if (typeof entry !== 'string') return []
    const match = /^(?:"((?:[^"]|"")*)"|(.+?))(?:\s+(asc|desc))?$/i.exec(
      entry.trim(),
    )
    if (!match) return []
    const field = match[1]?.replaceAll('""', '"') ?? match[2].trim()
    return [
      {
        field: /^(data|column):/.test(field) ? field : `data:${field}`,
        descending: match[3]?.toLowerCase() === 'desc',
      },
    ]
  })
}

export const serializeRowOrder = (fields: OrderField[]) =>
  fields
    .map(({ field, descending }) => {
      const token =
        /[",]|\s(?:asc|desc)$|\s$/i.test(field) ?
          `"${field.replaceAll('"', '""')}"`
        : field
      return `${token}${descending ? ' DESC' : ''}`
    })
    .join(',') || null

export const hasRowOrder = (raw: unknown) => parseRowOrder(raw).length > 0

// Only constants/allowlisted columns become SQL; every JSON key is a bound value.
export const compileRowOrder = (
  table: OrderTable,
  raw: unknown,
  firstParam = 1,
) => {
  const params: string[] = []
  const sourceColumns = new Set<string>()
  const terms: string[] = []
  for (const { field, descending } of parseRowOrder(raw)) {
    const direction = descending ? 'DESC NULLS LAST' : 'ASC NULLS LAST'
    if (field.startsWith('column:')) {
      const name = field.slice(7)
      if (!columns[table].includes(name)) continue
      // apflora keeps the reporting year separate from the visit date. An
      // explicit source null remains null; older imports have neither key.
      if (name === 'source_year' || name === 'source_date') {
        sourceColumns.add('date')
        sourceColumns.add('data')
        const expression =
          name === 'source_date' ?
            `CASE WHEN data ? 'apflora_datum' THEN data->>'apflora_datum' ELSE date::text END`
          : `CASE WHEN NOT coalesce(data ? 'apflora_jahr', false) THEN extract(year from date)
                 WHEN data->>'apflora_jahr' ~ '^-?[0-9]{1,9}$' THEN (data->>'apflora_jahr')::int END`
        terms.push(`${expression} ${direction}`)
        continue
      }
      // a check's and an action's year is that of their date; the other
      // dated tables keep their year in a column
      if (name === 'year' && !yearColumns.has(table)) {
        sourceColumns.add('date')
        terms.push(`extract(year from date) ${direction}`)
      } else {
        // every list selects the label anyway: a second one would collide
        if (name !== 'label') sourceColumns.add(name)
        terms.push(`${name} ${direction}`)
      }
    } else {
      sourceColumns.add('data')
      const value = `(data ->> $${firstParam + params.length}::text)`
      params.push(field.slice(5))
      terms.push(
        `(CASE WHEN length(${value}) <= 1000 AND ${value} ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN ${value}::numeric END) ${direction}`,
        `${value} ${direction}`,
      )
    }
  }
  const configured = terms.length > 0
  if (configured) {
    terms.push('label', ids[table])
    sourceColumns.add(ids[table])
  } else {
    terms.push(...defaultOrder[table].terms)
    for (const column of defaultOrder[table].columns) {
      sourceColumns.add(column)
    }
  }
  return {
    sql: terms.join(', '),
    params,
    sourceColumns: [...sourceColumns],
    configured,
  }
}

export const placeRowOrder = (
  level: string | null | undefined,
  legacy: unknown,
  firstParam = 1,
) => {
  const legacyNames =
    Array.isArray(legacy) ? legacy
    : typeof legacy === 'string' ? legacy.replace(/^\{|\}$/g, '').split(',')
    : []
  return compileRowOrder(
    'places',
    level?.trim() ||
      serializeRowOrder(
        legacyNames
          .filter(
            (name): name is string => typeof name === 'string' && !!name.trim(),
          )
          .map((name) => ({ field: `data:${name.trim()}`, descending: false })),
      ),
    firstParam,
  )
}

/** The column of `projects` that carries a dated table's designed order */
export const projectOrderColumn = (table: DatedTable) =>
  `${table}_order_by` as const
export type ProjectOrderColumn = ReturnType<typeof projectOrderColumn>
/** A row of `projects`, as far as it carries designed orders */
export type ProjectOrderRow = Partial<Record<ProjectOrderColumn, string | null>>

/**
 * A dated table in the order its project designs it — the one order of the
 * tree, the list, the previous and next arrows and the validation queue.
 * A view of checks or actions has its own (tableViewRowOrder).
 */
export const projectRowOrder = (
  table: DatedTable,
  project: ProjectOrderRow | undefined,
  firstParam = 1,
) => compileRowOrder(table, project?.[projectOrderColumn(table)], firstParam)

/** A dated table's ids in the order its list shows them: what the arrows walk */
export const siblingQuery = (
  table: DatedTable,
  project: ProjectOrderRow | undefined,
  where: string,
  whereParams: readonly unknown[] = [],
) => {
  const order = projectRowOrder(table, project, whereParams.length + 1)
  return {
    sql: `SELECT ${ids[table]} FROM ${table} WHERE ${where} ORDER BY ${order.sql}`,
    params: [...whereParams, ...order.params],
  }
}
