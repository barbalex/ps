type ViewLabelConfig = {
  label_by?: unknown
  label_recipe?: unknown
}

const sqlText = (value: string) =>
  `E'${value.replaceAll('\\', '\\\\').replaceAll("'", "''").replaceAll('%', '\\045').replaceAll('$', '\\044')}'`

export const legacyTableViewRecipe = (labelBy: unknown) => {
  const fields = Array.isArray(labelBy) ? labelBy : []
  return [
    { type: 'field' as const, value: 'column:year', default: '(kein Jahr)' },
    ...fields.flatMap((field: unknown) => {
      if (typeof field !== 'string') {
        throw new Error('Invalid table view label field')
      }
      return [
        { type: 'separator' as const, value: ': ' },
        {
          type: 'field' as const,
          value: `data:${field}`,
          default: `(kein ${field.charAt(0).toUpperCase()}${field.slice(1)})`,
          allow_empty: true,
        },
      ]
    }),
  ]
}

export const tableViewLabel = (
  table: 'checks' | 'actions',
  view: ViewLabelConfig | undefined,
  firstParam = 1,
) => {
  const fields = Array.isArray(view?.label_by) ? view.label_by : []
  const year = `coalesce(lpad(extract(year from ${table}.date)::text, 4, '0'), '(kein Jahr)')`
  const sql = `${year}${fields
    .map((field: unknown) => {
      if (typeof field !== 'string') {
        throw new Error('Invalid table view label field')
      }
      const missing = `(kein ${field.charAt(0).toUpperCase()}${field.slice(1)})`
      return ` || ': ' || coalesce(${table}.data->>${sqlText(field)}, ${sqlText(missing)})`
    })
    .join('')}`
  if (view?.label_recipe != null) {
    return {
      sql: `coalesce(ps_label_from_recipe($${firstParam}::jsonb, jsonb_build_object(
        'date', ${table}.date::text,
        'year', lpad(extract(year from ${table}.date)::text, 4, '0'),
        'data', ${table}.data
      )), ${year})`,
      params: [JSON.stringify(view.label_recipe)],
    }
  }

  return { sql, params: [] }
}
