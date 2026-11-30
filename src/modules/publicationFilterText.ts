import type { TableRowFilter } from '../store.ts'

/**
 * One condition of a row filter, as the publication form shows it. The SQL
 * the service makes of it is rowFilterSql.mjs's; this only names it.
 */
export type ConditionPart =
  | { kind: 'empty'; name: string }
  | {
      kind: 'equals' | 'not' | 'like' | 'all' | 'any'
      name: string
      value: string
    }

/** `data.typ` → `typ`: the designer knows the field, not where it is stored */
const fieldName = (column: string) =>
  column.startsWith('data.') ? column.slice(5) : column

const textOf = (value: unknown): string =>
  Array.isArray(value) ?
    (value as unknown[]).map(String).join(', ')
  : String(value)

export const conditionPart = (
  column: string,
  value: unknown,
): ConditionPart => {
  const name = fieldName(column)
  // a blank cell of the filter form means "is empty" (the SQL says IS NULL)
  if (value === null || value === undefined || value === '')
    return { kind: 'empty', name }
  if (typeof value === 'object' && !Array.isArray(value)) {
    const [operator, operand] =
      Object.entries(value as Record<string, unknown>)[0] ?? []
    const text = textOf(operand)
    if (operator === '$eq') return { kind: 'equals', name, value: text }
    if (operator === '$ne') return { kind: 'not', name, value: text }
    if (operator === '$all' || operator === '$any')
      return { kind: operator.slice(1) as 'all' | 'any', name, value: text }
  }
  // text is matched with "contains"; a number or a flag exactly
  return typeof value === 'string' ?
      { kind: 'like', name, value }
    : { kind: 'equals', name, value: textOf(value) }
}

/** a row filter as its parts: one array per OR-group, its conditions joined by AND */
export const filterParts = (filter: unknown): ConditionPart[][] =>
  Array.isArray(filter) ?
    (filter as TableRowFilter[]).map((group) =>
      Object.entries(group ?? {}).map(([column, value]) =>
        conditionPart(column, value),
      ),
    )
  : []
