import type { Sql } from './gis.ts'

/**
 * The typed views a GIS edits: for places, actions and checks one per
 * geometry type — points, lines, polygons. Each shows a row under its UUID,
 * with its labels, `updated_at` and `edit_state`, next to one column per
 * configurable field of the app (local-postgis-sync-proposal.md, §5).
 *
 * The app keeps a row's fields in `data` (jsonb), by the field's name, and
 * defines them per project — which type, which list. So these views are made
 * from the fields the sync delivered, and made anew when they change: the
 * agent calls this on every round. A column is `f_` and the field's name (a
 * field `name` exists, and would collide with the view's), typed by the
 * field's type. A list's value is shown as the app shows it; PS makes a list
 * value's label from its value, so there is no second column for it. A
 * multi-select is its values joined with ', '. Obsolete fields are left out;
 * `data` itself stays readable in the synced table. gis.field_columns says
 * which column of which view is which field.
 *
 * Where fields of one name differ — another project, another place level —
 * the column is text. A field gained is a column appended, so a GIS project
 * saved against the view keeps working; a field lost, or one that changed its
 * type, rebuilds the view.
 */

const fieldTables = [
  {
    table: 'places',
    key: 'place_id',
    columns: ['name', 'label', 'level', 'project', 'subproject', 'parent'],
  },
  {
    table: 'actions',
    key: 'action_id',
    columns: ['date', 'label', 'place', 'project', 'subproject'],
  },
  {
    table: 'checks',
    key: 'check_id',
    columns: ['date', 'label', 'place', 'project', 'subproject'],
  },
] as const

type FieldTable = (typeof fieldTables)[number]['table']

const geometryTypes = [
  { suffix: 'points', part: 1, type: 'MultiPoint' },
  { suffix: 'lines', part: 2, type: 'MultiLineString' },
  { suffix: 'polygons', part: 3, type: 'MultiPolygon' },
] as const

/** which column of which view is which field */
const lookupView = 'field_columns'

/** the SQL type a kind of field takes */
const sqlTypeOf: Record<string, string> = {
  text: 'text',
  multi: 'text',
  boolean: 'boolean',
  integer: 'integer',
  decimal: 'numeric',
  date: 'date',
  'date-time': 'timestamptz',
  time: 'time',
}

/** what the catalog calls a type (information_schema.columns.data_type) */
const catalogType: Record<string, string> = {
  text: 'text',
  boolean: 'boolean',
  integer: 'integer',
  numeric: 'numeric',
  date: 'date',
  timestamptz: 'timestamp with time zone',
  time: 'time without time zone',
  uuid: 'uuid',
  geometry: 'USER-DEFINED',
}

type FieldColumn = {
  /** the view's column */
  name: string
  /** the field's name in data */
  field: string
  label: string
  kind: string
  /** SQL type */
  type: string
}

/** one definition of a field, as the app holds it */
type FieldDefinition = {
  table_name: string
  name: string
  kind: string
  label: string | null
}

type CatalogColumn = {
  table_name: string
  column_name: string
  data_type: string
}

export type FieldViewsChange = {
  /** views that did not exist */
  created: string[]
  /** views that gained columns */
  extended: string[]
  /** views rebuilt: a column had to go, or changed its type */
  recreated: string[]
}

/** the fields as the app defines them, one row per definition; exported for tests/companionParity.test.ts */
export const fieldDefinitionsSql = `
  SELECT f.table_name,
         f.name,
         CASE
           WHEN wt.name LIKE 'multiselect%' THEN 'multi'
           -- a choice from a list: the list's own value
           WHEN f.list_id IS NOT NULL THEN
             CASE l.value_type
               WHEN 'integer' THEN 'integer'
               WHEN 'numeric' THEN 'decimal'
               WHEN 'date' THEN 'date'
               WHEN 'datetime' THEN 'date-time'
               ELSE 'text'
             END
           ELSE coalesce(ft.name, '')
         END AS kind,
         nullif(f.field_label, '') AS label
  FROM public.fields f
  LEFT JOIN public.field_types ft ON ft.field_type_id = f.field_type_id
  LEFT JOIN public.widget_types wt ON wt.widget_type_id = f.widget_type_id
  LEFT JOIN public.lists l ON l.list_id = f.list_id
  WHERE f.table_name IN ('places', 'actions', 'checks')
    AND coalesce(f.obsolete, false) IS FALSE
    AND nullif(f.name, '') IS NOT NULL
`

const quote = (text: string) => text.replace(/'/g, "''")

/** a column name for a field: f_ and its name as a plain identifier */
const columnName = (field: string, used: Set<string>) => {
  const clean = field
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  const base = `f_${clean === '' || /^[0-9]/.test(clean) ? `field_${clean}` : clean}`
  let name = base
  for (let n = 2; used.has(name); n++) name = `${base}_${n}`
  used.add(name)
  return name
}

/** the field columns of a table, from its field definitions, by field name */
const columnsOf = (definitions: FieldDefinition[]): FieldColumn[] => {
  const byField = new Map<string, { kinds: Set<string>; labels: string[] }>()
  for (const { name, kind, label } of definitions) {
    const entry = byField.get(name) ?? { kinds: new Set(), labels: [] }
    // a field of a kind this does not know casts no vote
    if (kind !== '') entry.kinds.add(kind)
    if (label) entry.labels.push(label)
    byField.set(name, entry)
  }
  const used = new Set<string>()
  return [...byField.keys()]
    .sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1))
    .map((field) => {
      const { kinds, labels } = byField.get(field)!
      // fields of one name that differ in kind are text
      const kind = kinds.size === 1 ? [...kinds][0]! : 'text'
      return {
        name: columnName(field, used),
        field,
        label: labels[0] ?? field,
        kind,
        type: sqlTypeOf[kind] ?? 'text',
      }
    })
}

const coreOf = (table: FieldTable) =>
  fieldTables.find((it) => it.table === table)!

/** the fixed columns of a view, with the catalog's name for each type */
const coreOfView = (table: FieldTable): [string, string][] => {
  const typeOf = (column: string): [string, string] =>
    column === 'level' ? [column, 'integer']
    : column === 'date' ? [column, 'date']
    : [column, 'text']
  return [
    [coreOf(table).key, 'uuid'],
    ...coreOf(table).columns.map(typeOf),
    ['updated_at', 'timestamp with time zone'],
    ['edit_state', 'text'],
    ['geometry', 'USER-DEFINED'],
  ]
}

const viewSql = (
  table: FieldTable,
  geometry: (typeof geometryTypes)[number],
  columns: FieldColumn[],
  replace: boolean,
) => `
  CREATE ${replace ? 'OR REPLACE ' : ''}VIEW gis.${table}_${geometry.suffix} AS
  SELECT
    c.${coreOf(table).key},
    ${coreOf(table)
      .columns.map((column) => `c.${column}`)
      .join(',\n    ')},
    c.updated_at,
    c.edit_state,
    ST_Multi(ST_CollectionExtract(c.geometry, ${geometry.part}))::geometry(${geometry.type}, 4326) AS geometry${columns
      .map(
        (column) => `,
    ps_gis.field_text(c.data, '${quote(column.field)}', '${column.kind}')::${column.type} AS ${column.name}`,
      )
      .join('')}
  FROM ps_gis.${table}_current c
  WHERE NOT ST_IsEmpty(ST_CollectionExtract(c.geometry, ${geometry.part}))
`

const triggersSql = (table: FieldTable, suffix: string) => {
  const key = coreOf(table).key
  const trigger = (name: string, on: string) => `
    CREATE OR REPLACE TRIGGER ${table}_${suffix}_${name}
      INSTEAD OF ${on} ON gis.${table}_${suffix}
      FOR EACH ROW EXECUTE FUNCTION ps_gis.geometry_edit('${table}', '${key}');`
  return (
    trigger('edit_update', 'UPDATE') +
    trigger('refuse_insert', 'INSERT') +
    trigger('refuse_delete', 'DELETE')
  )
}

const lookupSql = (columns: Map<FieldTable, FieldColumn[]>) => {
  const rows: string[] = []
  for (const [table, tableColumns] of columns) {
    for (const { suffix } of geometryTypes) {
      for (const column of tableColumns) {
        rows.push(
          `('gis.${table}_${suffix}'::text, '${column.name}'::text, '${quote(column.field)}'::text, '${quote(column.label)}'::text, '${column.kind}'::text, '${column.type}'::text)`,
        )
      }
    }
  }
  // names that are not reserved words: a GIS lists them as they are
  const names = `view_name, column_name, field, label, kind, data_type`
  return rows.length === 0 ?
      `CREATE OR REPLACE VIEW gis.${lookupView} AS
       SELECT NULL::text AS view_name, NULL::text AS column_name, NULL::text AS field,
         NULL::text AS label, NULL::text AS kind, NULL::text AS data_type
       WHERE false`
    : `CREATE OR REPLACE VIEW gis.${lookupView} AS
       SELECT * FROM (VALUES
         ${rows.join(',\n         ')}
       ) AS t(${names})`
}

/**
 * Brings the typed views in line with the fields the sync delivered. A
 * no-op, and quick, when they are. Runs inside one of the agent's gated
 * transactions: it changes what every client reads.
 */
export const syncFieldViews = async (db: Sql): Promise<FieldViewsChange> => {
  const { rows: definitions } = await db.query<FieldDefinition>(fieldDefinitionsSql)
  const columns = new Map<FieldTable, FieldColumn[]>()
  for (const { table } of fieldTables) {
    columns.set(
      table,
      columnsOf(definitions.filter((row) => row.table_name === table)),
    )
  }

  const viewNames = fieldTables.flatMap(({ table }) =>
    geometryTypes.map((geometry) => `${table}_${geometry.suffix}`),
  )
  const { rows: catalog } = await db.query<CatalogColumn>(
    `SELECT table_name, column_name, data_type
     FROM information_schema.columns
     WHERE table_schema = 'gis' AND table_name = ANY($1)
     ORDER BY table_name, ordinal_position`,
    [[lookupView, ...viewNames]],
  )
  const catalogTypeOf = (column: FieldColumn) => catalogType[column.type]

  const change: FieldViewsChange = { created: [], extended: [], recreated: [] }
  let lookupStale = !catalog.some((column) => column.table_name === lookupView)

  for (const { table } of fieldTables) {
    const wanted = columns.get(table)!
    for (const geometry of geometryTypes) {
      const view = `${table}_${geometry.suffix}`
      const existing = catalog.filter((column) => column.table_name === view)
      const core = coreOfView(table)

      // what to do, and the columns in the order the view gets them
      let action: 'created' | 'extended' | 'recreated' | null = 'created'
      let final = wanted
      if (existing.length > 0) {
        const existingCore = existing.slice(0, core.length)
        const existingFields = existing.slice(core.length)
        const coreMatches =
          existingCore.length === core.length &&
          existingCore.every(
            (column, index) =>
              column.column_name === core[index]![0] &&
              column.data_type === core[index]![1],
          )
        const wantedByName = new Map(
          wanted.map((column) => [column.name, column]),
        )
        const fieldsKeepable = existingFields.every((column) => {
          const field = wantedByName.get(column.column_name)
          return (
            field !== undefined && catalogTypeOf(field) === column.data_type
          )
        })
        if (!coreMatches || !fieldsKeepable) action = 'recreated'
        else if (existingFields.length === wanted.length) action = null
        else {
          // appended after the columns there are, so a saved GIS project keeps working
          action = 'extended'
          const kept = existingFields.map((column) =>
            wantedByName.get(column.column_name)!,
          )
          final = [
            ...kept,
            ...wanted.filter(
              (column) =>
                !existingFields.some((it) => it.column_name === column.name),
            ),
          ]
        }
      }

      if (action !== null) {
        if (action === 'recreated') await db.exec(`DROP VIEW gis.${view}`)
        await db.exec(viewSql(table, geometry, final, action === 'extended'))
        await db.exec(triggersSql(table, geometry.suffix))
        change[action].push(view)
        lookupStale = true
      }
    }
  }

  if (lookupStale) await db.exec(lookupSql(columns))
  return change
}
