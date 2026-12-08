export type OrderTable = 'places' | 'checks' | 'actions'
export type OrderField = { field: string; descending: boolean }

const columns = {
  places: ['place_id', 'level', 'name', 'since', 'until'],
  checks: ['date', 'year', 'source_year', 'source_date'],
  actions: ['date', 'year'],
}
const ids = { places: 'place_id', checks: 'check_id', actions: 'action_id' }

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
      sourceColumns.add(name === 'year' ? 'date' : name)
      terms.push(
        `${name === 'year' ? 'extract(year from date)' : name} ${direction}`,
      )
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
  terms.push('label')
  if (configured) {
    terms.push(ids[table])
    sourceColumns.add(ids[table])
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
