import type { Sql } from './gis.ts'

/**
 * The typed views a GIS edits: for places, actions and checks one per
 * project, place level and geometry type — points, lines, polygons. Each shows
 * a row under its UUID, with its labels, `updated_at` and `edit_state`, next
 * to one column per configurable field of the app (local-postgis-sync-proposal,
 * §5).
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
 *
 * The layers are one per project and level, so that a user recognises their
 * data in the GIS: apflora_populations_points, apflora_population_checks_points.
 * Their names are made by the database (ps_gis.layer, sql/gis-schema.sql) from
 * the project's name and the level's as configured; nothing is added here but
 * a number where two read alike. A layer is made when the first row of that
 * shape arrives, and stays while its level is still configured or carried by
 * any row. What the database has is written down in ps_gis.gis_layers: a view
 * is known by what it holds, not by its name, which follows the project's and
 * the level's — a level renamed in the app renames its layers.
 */

const fieldTables = [
  {
    table: 'places',
    key: 'place_id',
    /** between the layer's name and the shape: nothing for the places themselves */
    middle: '',
    /** places are named by the level's plural, actions and checks by its singular */
    plural: true,
    columns: ['name', 'label', 'level', 'project', 'subproject', 'parent'],
  },
  {
    table: 'actions',
    key: 'action_id',
    middle: '_actions',
    plural: false,
    columns: ['date', 'label', 'place', 'project', 'subproject'],
  },
  {
    table: 'checks',
    key: 'check_id',
    middle: '_checks',
    plural: false,
    columns: ['date', 'label', 'place', 'project', 'subproject'],
  },
] as const

type FieldTable = (typeof fieldTables)[number]['table']

const geometryTypes = [
  { suffix: 'points', part: 1, type: 'MultiPoint' },
  { suffix: 'lines', part: 2, type: 'MultiLineString' },
  { suffix: 'polygons', part: 3, type: 'MultiPolygon' },
] as const

type Shape = (typeof geometryTypes)[number]['suffix']

/** which column of which view is which field */
const lookupView = 'field_columns'

/** where the layers the database has are written down */
const registry = 'ps_gis.gis_layers'

/** what a layer is known by: a project's level */
type Level = {
  projectId: string | null
  level: number | null
}

/** a project's level as the rows of a table tell of it */
type Carried = Level & {
  /** the layer's name, as the database makes it */
  layer: string
} & Record<Shape, boolean>

/** a project's level as its configuration tells of it */
type Configured = Level & { layer: string }

/** a view the database has, and what it holds */
type Registered = Level & {
  view: string
  table: FieldTable
  shape: Shape
  /** the layer's name as it was given — null only for a row written before there was one */
  layer: string | null
}

/** a view the database is to have */
type Planned = Level & {
  view: string
  table: FieldTable
  shape: Shape
  layer: string
}

/** the same as a query gives them: the columns' names */
type RowOf<T extends Level> = T & { project_id: string | null }

const levelOf = ({ projectId, level }: Level): Level => ({
  projectId: projectId ?? null,
  level: level ?? null,
})

/** a query's row, with its project and level as this file names them */
const came = <T extends RowOf<Level>>(
  row: T,
): Omit<T, 'project_id'> & Level => {
  const { project_id, ...rest } = row
  return { ...rest, ...levelOf({ projectId: project_id, level: rest.level }) }
}

const keyOf = ({ projectId, level }: Level) =>
  `${projectId ?? ''}/${level ?? ''}`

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
  /** views that went: their level is neither configured nor carried, was renamed — or they were an earlier companion's */
  dropped: string[]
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

/** a name as the database may use it in these statements: made by ps_gis.identifier, or not used */
const plain = /^[a-z0-9_]+$/
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** the view's name: the layer's, the table's word where it has one, the shape's */
const viewName = (table: FieldTable, layer: string, shape: Shape) => {
  if (!plain.test(layer)) {
    throw new Error(
      `not a layer's name as ps_gis.identifier makes it: "${layer}"`,
    )
  }
  return `${layer}${coreOf(table).middle}_${shape}`
}

/** the same name with a number, as PostgreSQL still takes it: 63 characters */
const numbered = (base: string, n: number) => {
  const tail = `_${n}`
  return `${base.length + tail.length > 63 ? base.slice(0, 63 - tail.length) : base}${tail}`
}

/** whether a name is the base's, with or without a number */
const isNumberOf = (base: string, name: string) =>
  name === base || new RegExp(`^${base}_[2-9][0-9]*$`).test(name)

/**
 * The project and the level a view filters on: a plain comparison, for every
 * row — an equality the planner can use, where `IS NOT DISTINCT FROM` would
 * make every read of a layer a scan of the whole table.
 */
const levelWhere = ({ projectId, level }: Level) => {
  if (projectId !== null && !uuid.test(projectId)) {
    throw new Error(`not a project's id: "${projectId}"`)
  }
  return [
    projectId === null ?
      'c.project_id IS NULL'
    : `c.project_id = '${projectId}'::uuid`,
    level === null ? 'c.level IS NULL' : `c.level = ${level}::integer`,
  ].join('\n    AND ')
}

const viewSql = (
  table: FieldTable,
  geometry: (typeof geometryTypes)[number],
  columns: FieldColumn[],
  replace: boolean,
  view: string,
  level: Level,
) => `
  CREATE ${replace ? 'OR REPLACE ' : ''}VIEW gis.${view} AS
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
  WHERE ${levelWhere(level)}
    AND NOT ST_IsEmpty(ST_CollectionExtract(c.geometry, ${geometry.part}))
`

const triggersSql = (table: FieldTable, view: string) => {
  const key = coreOf(table).key
  const trigger = (name: string, on: string) => `
    CREATE OR REPLACE TRIGGER ${name}
      INSTEAD OF ${on} ON gis.${view}
      FOR EACH ROW EXECUTE FUNCTION ps_gis.geometry_edit('${table}', '${key}');`
  return (
    trigger('edit_update', 'UPDATE') +
    trigger('refuse_insert', 'INSERT') +
    trigger('refuse_delete', 'DELETE')
  )
}

/** what the rows of a table say of the project's levels: which shapes have rows, and the layer's name */
const carriedSql = (table: FieldTable, plural: boolean) => `
  SELECT project_id::text AS project_id, level,
    ps_gis.layer(project_id, level, ${plural})::text AS layer,
    bool_or(NOT ST_IsEmpty(ST_CollectionExtract(geometry, 1))) AS points,
    bool_or(NOT ST_IsEmpty(ST_CollectionExtract(geometry, 2))) AS lines,
    bool_or(NOT ST_IsEmpty(ST_CollectionExtract(geometry, 3))) AS polygons
  FROM ps_gis.${table}_current
  GROUP BY project_id, level
`

/** the project's levels as they are configured — with a project, a number and a row */
const configuredSql = (plural: boolean) => `
  SELECT DISTINCT project_id::text AS project_id, level,
    ps_gis.layer(project_id, level, ${plural})::text AS layer
  FROM public.place_levels
  WHERE project_id IS NOT NULL
`

const registeredSql = `
  SELECT view_name AS view, table_name AS table,
    project_id::text AS project_id, level, shape, layer
  FROM ${registry}
`

/** the views of ours the database has, by their triggers — the registry knows them, or an earlier companion made them */
const oursSql = `
  SELECT DISTINCT c.relname AS view
  FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_proc p ON p.oid = t.tgfoid
  WHERE n.nspname = 'gis' AND p.proname = 'geometry_edit'
    AND c.relname <> 'projects'
`

const lookupSql = (
  views: Planned[],
  columns: Map<FieldTable, FieldColumn[]>,
) => {
  const rows: string[] = []
  for (const { view, table } of views) {
    for (const column of columns.get(table)!) {
      rows.push(
        `('gis.${view}'::text, '${column.name}'::text, '${quote(column.field)}'::text, '${quote(column.label)}'::text, '${column.kind}'::text, '${column.type}'::text)`,
      )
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
 * Brings the typed views in line with what the sync delivered: the layers —
 * the projects, their levels, the rows' shapes — and the fields. A no-op, and
 * quick, when they are. Runs inside one of the agent's gated transactions: it
 * changes what every client reads.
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

  const { rows: registeredRows } =
    await db.query<RowOf<Registered>>(registeredSql)
  const registered = registeredRows.map(came)
  const { rows: ours } = await db.query<{ view: string }>(oursSql)

  // what the database is to have, by name — over every table, for two layers
  // may read alike — and what goes before it is made
  const planned: Planned[] = []
  const taken = new Set<string>()
  const dropped = new Set<string>()
  const registeredNames = new Set(registered.map((row) => row.view))

  for (const { table, plural } of fieldTables) {
    const { rows: carriedDb } = await db.query<RowOf<Carried>>(
      carriedSql(table, plural),
    )
    const { rows: configuredDb } = await db.query<RowOf<Configured>>(
      configuredSql(plural),
    )
    const carriedRows = carriedDb.map(came)
    const configuredRows = configuredDb.map(came)
    const carried = new Map(carriedRows.map((row) => [keyOf(row), row]))
    const configured = new Map(configuredRows.map((row) => [keyOf(row), row]))
    const mine = registered.filter((row) => row.table === table)
    // the name a level's layers were given, as it is written down: it stays
    // theirs where the app no longer configures the level, and rows carry it
    const named = new Map<string, string>()
    for (const row of mine) {
      if (row.layer !== null) named.set(keyOf(row), row.layer)
    }
    // the app's naming where it configures the level, else the one the layers
    // have, else what the database makes of the level's number
    const layerOf = (key: string) =>
      configured.get(key)?.layer ??
      named.get(key) ??
      carried.get(key)?.layer ??
      null

    // the levels a view is wanted for, and for which shapes: those with rows
    // of the shape — and those the database has, where the level is still
    // configured or carried by any row. The rest goes.
    const wanted = new Map<string, { level: Level; shapes: Set<Shape> }>()
    const want = (level: Level, shape: Shape) => {
      const key = keyOf(level)
      const entry = wanted.get(key) ?? { level, shapes: new Set() }
      entry.shapes.add(shape)
      wanted.set(key, entry)
    }
    for (const row of carriedRows) {
      for (const { suffix } of geometryTypes) if (row[suffix]) want(row, suffix)
    }
    for (const row of mine) {
      const key = keyOf(row)
      if (carried.has(key) || configured.has(key)) want(row, row.shape)
    }

    // the names, in a fixed order: the layer's, the project's id, the level's
    // number, the shape's. A view that is there keeps a name that is still its
    // own — its level's and shape's, with or without a number; the others take
    // the first of theirs that is free.
    const order = [...wanted.values()].sort((a, b) =>
      (
        `${layerOf(keyOf(a.level))}${a.level.projectId ?? ''}${a.level.level ?? ''}` <
        `${layerOf(keyOf(b.level))}${b.level.projectId ?? ''}${b.level.level ?? ''}`
      ) ?
        -1
      : 1,
    )
    const keep = new Set<string>()
    const kept = new Set<string>()
    for (const { level, shapes } of order) {
      for (const shape of geometryTypes.map((it) => it.suffix)) {
        if (!shapes.has(shape)) continue
        const key = keyOf(level)
        const base = viewName(table, layerOf(key)!, shape)
        const own = mine.find(
          (row) =>
            keyOf(row) === key &&
            row.shape === shape &&
            isNumberOf(base, row.view),
        )
        if (own === undefined) continue
        planned.push({
          ...level,
          view: own.view,
          table,
          shape,
          layer: layerOf(key)!,
        })
        keep.add(own.view)
        kept.add(`${key}/${shape}`)
        taken.add(own.view)
      }
    }
    for (const { level, shapes } of order) {
      for (const shape of geometryTypes.map((it) => it.suffix)) {
        if (!shapes.has(shape)) continue
        const key = keyOf(level)
        if (kept.has(`${key}/${shape}`)) continue
        const base = viewName(table, layerOf(key)!, shape)
        let view = base
        for (let n = 2; taken.has(view); n++) view = numbered(base, n)
        planned.push({ ...level, view, table, shape, layer: layerOf(key)! })
        taken.add(view)
      }
    }
    // what is there and not planned: its level went, or was renamed
    for (const row of mine) if (!keep.has(row.view)) dropped.add(row.view)
  }

  // the views of an earlier companion — one layer for every project and level
  // together — go, once: nothing knows them
  for (const { view } of ours) if (!registeredNames.has(view)) dropped.add(view)

  const change: FieldViewsChange = {
    created: [],
    extended: [],
    recreated: [],
    dropped: [...dropped].sort(),
  }
  for (const view of change.dropped) {
    await db.exec(`DROP VIEW gis.${view}`)
    await db.exec(`DELETE FROM ${registry} WHERE view_name = '${quote(view)}'`)
  }

  const { rows: catalog } = await db.query<CatalogColumn>(
    `SELECT table_name, column_name, data_type
     FROM information_schema.columns
     WHERE table_schema = 'gis' AND table_name = ANY($1)
     ORDER BY table_name, ordinal_position`,
    [[lookupView, ...planned.map(({ view }) => view)]],
  )
  const catalogTypeOf = (column: FieldColumn) => catalogType[column.type]

  let lookupStale = !catalog.some((column) => column.table_name === lookupView)

  for (const { view, table, shape, layer, ...level } of planned) {
    const wanted = columns.get(table)!
    const geometry = geometryTypes.find((it) => it.suffix === shape)!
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
        return field !== undefined && catalogTypeOf(field) === column.data_type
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
      await db.exec(
        viewSql(table, geometry, final, action === 'extended', view, level),
      )
      await db.exec(triggersSql(table, view))
      change[action].push(view)
      lookupStale = true
    }
    // the database has it: written down by what it holds
    await db.query(
      `INSERT INTO ${registry} (view_name, table_name, project_id, level, shape, layer)
       VALUES ($1, $2, $3::uuid, $4, $5, $6)
       ON CONFLICT (view_name) DO UPDATE SET
         table_name = EXCLUDED.table_name, project_id = EXCLUDED.project_id,
         level = EXCLUDED.level, shape = EXCLUDED.shape, layer = EXCLUDED.layer`,
      [view, table, level.projectId, level.level, shape, layer],
    )
  }

  if (lookupStale) await db.exec(lookupSql(planned, columns))
  return change
}
