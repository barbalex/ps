import type { Sql } from './gis.ts'

/**
 * The typed views a GIS edits: for places, actions and checks one per
 * project, subproject and place level — points, lines, polygons. Each shows a
 * row under its UUID, with its labels, `updated_at` and `edit_state`, next to
 * one column per configurable field of the app (local-postgis-sync-proposal,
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
 * The layers are one per project, subproject and level, so that a user
 * recognises their data in the GIS — in apflora a subproject is a species:
 * apflora_migrated_abies_alba_mill_populations_points,
 * apflora_migrated_abies_alba_mill_population_actions_points. Their names are
 * made by the database (ps_gis.layer, sql/gis-schema.sql) from the project's
 * name, the subproject's and the level's as configured, cut to what a view's
 * name has room for beside its own ending (layerFit); nothing is added here
 * but a number where two read alike. A layer is made when the first row of
 * that shape arrives, and stays while its level is still configured and its
 * subproject is still there, or carried by any row — a subproject the sync
 * takes away takes its layers with it. What the database has is written down
 * in ps_gis.gis_layers: a view is known by what it holds, not by its name,
 * which follows the project's, the subproject's and the level's — any of the
 * three renamed in the app renames its layers.
 *
 * Which of them the GIS is offered is the user's choice, the working set
 * (ps_gis.reduced_projects and ps_gis.chosen_subprojects, sql/gis-schema.sql;
 * src/agent/workingSet.ts): a project that is reduced offers its chosen
 * subprojects alone. Their views go with the round after the choice, and come
 * again where one is chosen — the rows stayed all the while, so nothing is
 * waited for. A layer no subproject carries is nobody's to choose.
 *
 * A round is quick where there is nothing to do. The agent asks on every
 * round, and with a layer per subproject there are many views: the 586
 * species of apflora make more than a thousand, and a round that looked at
 * each took seconds of the gate's time, every two seconds (7 December 2026).
 * So a round first reads two words — the names the layers' names are made
 * from, and the rest of what the views depend on (fingerprintSql) — and where
 * both are as the last round wrote them down (ps_gis.field_views_state), it
 * stops there.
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

/** where a round writes what it brought the views in line with */
const stateTable = 'ps_gis.field_views_state'

/** what a layer is known by: a subproject's level in its project */
type Layer = {
  projectId: string | null
  subprojectId: string | null
  level: number | null
}

/** a layer as the rows of a table tell of it */
type Carried = Layer & {
  /**
   * the layer's names, as the database makes them — one a shape, for each
   * view's ending leaves its own room
   */
  names: Record<Shape, string>
} & Record<Shape, boolean>

/** a carried layer as its query gives it */
type CarriedRow = Omit<RowOf<Carried>, 'names'> &
  Record<`name_${Shape}`, string>

/** a view the database has, and what it holds */
type Registered = Layer & {
  view: string
  table: FieldTable
  shape: Shape
  /** the layer's name as it was given — null only for a row written before there was one */
  layer: string | null
  /** the app still names the layer's level: it is configured, and the subproject is still there */
  still: boolean
  /** the layer's subproject is in the working set (ps_gis.in_working_set) */
  inSet: boolean
  /**
   * the name the app gives the layer now — where it still names it, and the
   * names changed since the round before; null otherwise
   */
  appName: string | null
}

/** a view the database is to have */
type Planned = Layer & {
  view: string
  table: FieldTable
  shape: Shape
  layer: string
}

/** the same as a query gives them: the columns' names */
type RowOf<T extends Layer> = T & {
  project_id: string | null
  subproject_id: string | null
}

/** a layer under one word, as the maps here key them: its three parts */
const keyOf = ({ projectId, subprojectId, level }: Layer) =>
  [projectId, subprojectId, level].map((part) => part ?? '').join('/')

/** a query's row, with its project, subproject and level as this file names them */
const came = <T extends RowOf<Layer>>(
  row: T,
): Omit<T, 'project_id' | 'subproject_id'> & Layer => {
  const { project_id, subproject_id, ...rest } = row
  return {
    ...rest,
    projectId: project_id ?? null,
    subprojectId: subproject_id ?? null,
    level: rest.level ?? null,
  }
}

/** the same, as this file names it */
const carriedOf = ({
  name_points,
  name_lines,
  name_polygons,
  ...row
}: CarriedRow): Carried => ({
  ...came(row),
  names: { points: name_points, lines: name_lines, polygons: name_polygons },
})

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

/** what the catalog calls a type, as a view's columns are read here (catalogSql) */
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
  column_name: string
  data_type: string
}

/** a view as the catalog has it: its columns, each "name type", in order */
type CatalogRow = {
  view: string
  columns: string | null
}

export type FieldViewsChange = {
  /** views that did not exist */
  created: string[]
  /** views that gained columns */
  extended: string[]
  /** views rebuilt: a column had to go, or changed its type */
  recreated: string[]
  /**
   * views that went: nothing carries their layer and the app no longer names
   * it — its level is not configured, or its subproject is gone; or their
   * subproject is not in the working set; or the view was renamed — as the
   * layers of an earlier companion are, a project's level over all its
   * subprojects, for a layer is a subproject's now
   */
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

/** what PostgreSQL takes for a name */
const NAME_MAX = 63

/** what is kept free at the end of a view's name: a number where two layers read alike */
const NUMBER_ROOM = 3

/**
 * How long the three parts of a layer's name may be for a view — the layer's
 * name as ps_gis.layer_named makes it: what PostgreSQL takes, less the view's
 * own ending (the table's word, the shape) and the number's room. A view
 * ending in "_points" has 53; one in "_checks_polygons" 44, and its parts are
 * cut harder: there was no saying whether the project's, the subproject's or
 * the level's name matters more to a user, so no view is cut further than its
 * own ending forces.
 */
const layerFit = (table: FieldTable, shape: Shape) =>
  NAME_MAX - NUMBER_ROOM - (coreOf(table).middle.length + 1 + shape.length)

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
  return `${base.length + tail.length > NAME_MAX ? base.slice(0, NAME_MAX - tail.length) : base}${tail}`
}

/** a number as it is added to a name: 2 or more — of more than one digit too */
const NUMBER = '(?:[2-9]|[1-9][0-9]+)'

/**
 * Whether a name is the base's, with or without a number. A number of two
 * digits beginning with a 1 was not seen as one until 7 December 2026: from
 * the tenth of layers that read alike, every round took the view for another's
 * and made it anew.
 */
const isNumberOf = (base: string, name: string) =>
  name === base || new RegExp(`^${base}_${NUMBER}$`).test(name)

/**
 * The project, the subproject and the level a view filters on: a plain
 * comparison, for every row — an equality the planner can use, where
 * `IS NOT DISTINCT FROM` would make every read of a layer a scan of the whole
 * table.
 */
const layerWhere = ({ projectId, subprojectId, level }: Layer) => {
  if (projectId !== null && !uuid.test(projectId)) {
    throw new Error(`not a project's id: "${projectId}"`)
  }
  if (subprojectId !== null && !uuid.test(subprojectId)) {
    throw new Error(`not a subproject's id: "${subprojectId}"`)
  }
  return [
    projectId === null ?
      'c.project_id IS NULL'
    : `c.project_id = '${projectId}'::uuid`,
    subprojectId === null ?
      'c.subproject_id IS NULL'
    : `c.subproject_id = '${subprojectId}'::uuid`,
    level === null ? 'c.level IS NULL' : `c.level = ${level}::integer`,
  ].join('\n    AND ')
}

const viewSql = (
  table: FieldTable,
  geometry: (typeof geometryTypes)[number],
  columns: FieldColumn[],
  replace: boolean,
  view: string,
  layer: Layer,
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
  WHERE ${layerWhere(layer)}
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

/**
 * Each configured level with the names ps_gis.level_name chooses for it —
 * made once for a query. A layer's parts are made of names (ps_gis.layer_parts),
 * and looked up per layer only by ps_gis.layer, for one layer at a time: a
 * query that did the lookups for every layer spent most of its time in them.
 * The first row of a level is the one level_name takes.
 */
const levelsSql = `
  levels AS MATERIALIZED (
    SELECT DISTINCT ON (project_id, level) project_id, level,
      ps_gis.level_name(project_id, level, true) AS plural,
      ps_gis.level_name(project_id, level, false) AS singular
    FROM public.place_levels
    ORDER BY project_id, level, place_level_id
  )`

/**
 * What the rows of a table say of the layers: which shapes have rows, and the
 * layer's names — of the layers in the working set alone. Asked once per
 * layer, after the rows are grouped, and not once per row.
 */
const carriedSql = (table: FieldTable, plural: boolean) => `
  WITH ${levelsSql},
  carried AS MATERIALIZED (
    SELECT project_id, subproject_id, level,
      bool_or(NOT ST_IsEmpty(ST_CollectionExtract(geometry, 1))) AS points,
      bool_or(NOT ST_IsEmpty(ST_CollectionExtract(geometry, 2))) AS lines,
      bool_or(NOT ST_IsEmpty(ST_CollectionExtract(geometry, 3))) AS polygons
    FROM ps_gis.${table}_current
    GROUP BY project_id, subproject_id, level
  )
  SELECT c.project_id::text AS project_id, c.subproject_id::text AS subproject_id,
    c.level, c.points, c.lines, c.polygons,
    ${geometryTypes
      .map(
        ({ suffix }) =>
          `ps_gis.layer_named(parts.project, parts.subproject, parts.level, parts.level_room, ${layerFit(table, suffix)})::text AS name_${suffix}`,
      )
      .join(',\n    ')}
  FROM carried c
  LEFT JOIN public.projects pr ON pr.project_id = c.project_id
  LEFT JOIN public.subprojects s ON s.subproject_id = c.subproject_id
  LEFT JOIN levels l ON l.project_id = c.project_id AND l.level IS NOT DISTINCT FROM c.level
  CROSS JOIN LATERAL ps_gis.layer_parts(pr.name, s.name, l.plural, l.singular, c.level, ${plural}) AS parts
  WHERE ps_gis.in_working_set(c.project_id, c.subproject_id)
`

/** every view the database has, as the registry says */
const registeredSql = `
  SELECT view_name AS view, table_name AS table,
    project_id::text AS project_id, subproject_id::text AS subproject_id,
    level, shape, layer
  FROM ${registry}
`

/**
 * The views the database has of a table — and whether the app still names
 * each one's layer: it configures the level, and the subproject is still
 * there. Where it does, and the names changed since the round before, the
 * name it gives now — cut as there is room beside that view's ending — by
 * that a rename is seen. Where the names are as they were, no layer was
 * renamed: the views keep the names they have, and making them anew is what
 * is left out. And whether each one's layer is in the working set: one that
 * is not goes, though the app still names its layer.
 */
const namedSql = (table: FieldTable, plural: boolean, named: boolean) => `
  WITH ${levelsSql}
  SELECT r.view_name AS view, r.table_name AS table,
    r.project_id::text AS project_id, r.subproject_id::text AS subproject_id,
    r.level, r.shape, r.layer,
    (l.project_id IS NOT NULL AND s.subproject_id IS NOT NULL) AS still,
    ps_gis.in_working_set(r.project_id, r.subproject_id) AS "inSet",
    ${
      named ?
        `CASE WHEN l.project_id IS NOT NULL AND s.subproject_id IS NOT NULL
        THEN ps_gis.layer_named(parts.project, parts.subproject, parts.level, parts.level_room,
          ${NAME_MAX - NUMBER_ROOM} - ${coreOf(table).middle.length} - 1 - char_length(r.shape))::text
        END`
      : 'NULL::text'
    } AS "appName"
  FROM ${registry} r
  LEFT JOIN public.projects pr ON pr.project_id = r.project_id
  LEFT JOIN public.subprojects s ON s.subproject_id = r.subproject_id
  LEFT JOIN levels l ON l.project_id = r.project_id AND l.level IS NOT DISTINCT FROM r.level
  ${
    named ?
      `CROSS JOIN LATERAL ps_gis.layer_parts(pr.name, s.name, l.plural, l.singular, r.level, ${plural}) AS parts`
    : ''
  }
  WHERE r.table_name = '${table}'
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

/** this file's part of naming a view: changed when that changes, so that every layer is named anew */
const RULE = '2026-12-07'

/** the functions that make a layer's name: their text is compared, and a changed rule names every layer anew */
const naming = [
  'identifier',
  'level_name',
  'cut',
  'layer_parts',
  'layer_named',
  'layer',
]

type Fingerprint = Record<string, string>

/** a table's word, under its name: its rows, and the last transaction that wrote one — an insert, a delete or an update changes one of the two */
const wordOf = (table: string) =>
  `(SELECT count(*)::text || ':' || coalesce(max(xmin::text::bigint)::text, '')
     FROM ${table}) AS "${table.slice(table.indexOf('.') + 1)}"`

/**
 * What the views depend on, a word for each: the tables the names are made
 * from, the rule that makes them; the tables that carry layers, the fields',
 * the edits (a pending one is what a view shows), the registry and the views
 * themselves — so that a view dropped by hand is made again —, and the working
 * set: a round never depends on who wrote the choice.
 */
const fingerprintSql = `
  SELECT
    ${['public.projects', 'public.subprojects', 'public.place_levels'].map(wordOf).join(',\n    ')},
    (SELECT md5(string_agg(p.prosrc, '|' ORDER BY p.proname)) FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'ps_gis' AND p.proname = ANY($1)) AS rule,
    ${[
      'public.places',
      'public.actions',
      'public.checks',
      'public.fields',
      'public.field_types',
      'public.widget_types',
      'public.lists',
      'ps_gis.geometry_edits',
      registry,
      'ps_gis.reduced_projects',
      'ps_gis.chosen_subprojects',
    ]
      .map(wordOf)
      .join(',\n    ')},
    (SELECT count(*)::text || ':' || coalesce(max(c.oid)::text, '') FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'gis' AND c.relkind = 'v') AS views
`

/** the word for the names, and the word for the rest */
const namesOf = (fingerprint: Fingerprint) =>
  [
    fingerprint.projects,
    fingerprint.subprojects,
    fingerprint.place_levels,
    fingerprint.rule,
    RULE,
  ].join(' ')
const restOf = (fingerprint: Fingerprint) =>
  [
    fingerprint.places,
    fingerprint.actions,
    fingerprint.checks,
    fingerprint.fields,
    fingerprint.field_types,
    fingerprint.widget_types,
    fingerprint.lists,
    fingerprint.geometry_edits,
    fingerprint.gis_layers,
    fingerprint.views,
    fingerprint.reduced_projects,
    fingerprint.chosen_subprojects,
  ].join(' ')

type State = {
  names: string
  rest: string
}

/**
 * The columns of the views named, as the catalog has them: one row a view,
 * its columns each "name type" in their order. information_schema says it
 * too, a row a column — with a thousand views a third of a round went into
 * reading it.
 */
const catalogSql = `
  SELECT c.relname AS view,
    (SELECT string_agg(a.attname || ' ' ||
        CASE WHEN t.typname = 'geometry' THEN 'USER-DEFINED'
          ELSE format_type(a.atttypid, a.atttypmod) END, ',' ORDER BY a.attnum)
      FROM pg_attribute a
      JOIN pg_type t ON t.oid = a.atttypid
      WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS columns
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'gis' AND c.relkind = 'v' AND c.relname = ANY($1)
`

const columnsOfCatalog = (row: CatalogRow): CatalogColumn[] =>
  (row.columns ?? '')
    .split(',')
    .filter((column) => column !== '')
    .map((column) => {
      const at = column.indexOf(' ')
      return {
        column_name: column.slice(0, at),
        data_type: column.slice(at + 1),
      }
    })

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
 * the projects, their subprojects and levels, the rows' shapes — and the
 * fields. Nothing done, and quick, where nothing they depend on changed since
 * the round before. Runs inside one of the agent's gated transactions: it
 * changes what every client reads.
 */
export const syncFieldViews = async (db: Sql): Promise<FieldViewsChange> => {
  // nothing to do where both words are as the last round wrote them
  const {
    rows: [now],
  } = await db.query<Fingerprint>(fingerprintSql, [naming])
  if (now === undefined) throw new Error('no fingerprint of the local data')
  const names = namesOf(now)
  const { rows: state } = await db.query<State>(
    `SELECT names, rest FROM ${stateTable}`,
  )
  if (state[0]?.names === names && state[0].rest === restOf(now)) {
    return { created: [], extended: [], recreated: [], dropped: [] }
  }
  // the names as they were: no layer was renamed since the round before
  const named = state[0]?.names !== names

  const { rows: definitions } =
    await db.query<FieldDefinition>(fieldDefinitionsSql)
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
  const byView = new Map(registered.map((row) => [row.view, row]))
  const { rows: ours } = await db.query<{ view: string }>(oursSql)

  // what goes before anything is made
  const dropped = new Set<string>()

  // what the database is to have, by name — over every table, for two layers
  // may read alike — and what goes before it is made
  const planned: Planned[] = []
  const taken = new Set<string>()
  const registeredNames = new Set(registered.map((row) => row.view))

  for (const { table, plural } of fieldTables) {
    const { rows: carriedDb } = await db.query<CarriedRow>(
      carriedSql(table, plural),
    )
    const { rows: mineDb } = await db.query<RowOf<Registered>>(
      namedSql(table, plural, named),
    )
    const carriedRows = carriedDb.map(carriedOf)
    const mine = mineDb.map(came)
    const carried = new Map(carriedRows.map((row) => [keyOf(row), row]))

    // what is written down of a view's layer: the name it was given, the one
    // the app gives now where it still names it — and its view
    const written = new Map<
      string,
      { given: string | null; appName: string | null; view: string }
    >()
    for (const row of mine) {
      written.set(`${keyOf(row)}/${row.shape}`, {
        given: row.layer,
        appName: row.appName,
        view: row.view,
      })
    }
    // the app's naming where it still names the view's layer, else the one
    // the view has, else what the database makes of what the rows carry
    const nameOf = (layer: Layer, shape: Shape) => {
      const said = written.get(`${keyOf(layer)}/${shape}`)
      return (
        said?.appName ??
        said?.given ??
        carried.get(keyOf(layer))?.names[shape] ??
        null
      )
    }

    // the layers a view is wanted for, and for which shapes: those with rows
    // of the shape — and those the database has, where the app still names
    // their layer or a row carries it, and where the layer is in the working
    // set (the carried ones are, every one). The rest goes.
    const wanted = new Map<string, { layer: Layer; shapes: Set<Shape> }>()
    const want = (layer: Layer, shape: Shape) => {
      const key = keyOf(layer)
      const entry = wanted.get(key) ?? { layer, shapes: new Set() }
      entry.shapes.add(shape)
      wanted.set(key, entry)
    }
    for (const row of carriedRows) {
      for (const { suffix } of geometryTypes) if (row[suffix]) want(row, suffix)
    }
    for (const row of mine) {
      const key = keyOf(row)
      if (carried.has(key) || (row.still && row.inSet)) want(row, row.shape)
    }

    // the layers in a fixed order: their names, shape by shape, then their
    // three parts. A view that is there keeps a name that is still its own —
    // its layer's and shape's, with or without a number; the others take the
    // first of theirs that is free.
    const said = (layer: Layer) =>
      `${geometryTypes.map(({ suffix }) => nameOf(layer, suffix) ?? '').join('')}${layer.projectId ?? ''}${layer.subprojectId ?? ''}${layer.level ?? ''}`
    const order = [...wanted.values()].sort((a, b) =>
      said(a.layer) < said(b.layer) ? -1 : 1,
    )
    const keep = new Set<string>()
    const kept = new Set<string>()
    for (const { layer, shapes } of order) {
      for (const shape of geometryTypes.map((it) => it.suffix)) {
        if (!shapes.has(shape)) continue
        const key = keyOf(layer)
        const name = nameOf(layer, shape)!
        const base = viewName(table, name, shape)
        const own = written.get(`${key}/${shape}`)
        if (own === undefined || !isNumberOf(base, own.view)) continue
        planned.push({ ...layer, view: own.view, table, shape, layer: name })
        keep.add(own.view)
        kept.add(`${key}/${shape}`)
        taken.add(own.view)
      }
    }
    for (const { layer, shapes } of order) {
      for (const shape of geometryTypes.map((it) => it.suffix)) {
        if (!shapes.has(shape)) continue
        const key = keyOf(layer)
        if (kept.has(`${key}/${shape}`)) continue
        const name = nameOf(layer, shape)!
        const base = viewName(table, name, shape)
        let view = base
        for (let n = 2; taken.has(view); n++) view = numbered(base, n)
        planned.push({ ...layer, view, table, shape, layer: name })
        taken.add(view)
      }
    }
    // what is there and not planned: nothing carries its layer and the app no
    // longer names it — its subproject went —, or its subproject is not in the
    // working set, or it was renamed
    for (const row of mine) if (!keep.has(row.view)) dropped.add(row.view)
  }

  // views of ours the registry does not know — as an earlier companion made
  // them, before it wrote any down — go
  for (const { view } of ours) if (!registeredNames.has(view)) dropped.add(view)

  const change: FieldViewsChange = {
    created: [],
    extended: [],
    recreated: [],
    dropped: [...dropped].sort(),
  }
  // IF EXISTS: the start may have taken a view already — with the view it
  // reads, where that had to be made anew for its columns
  // (ps_gis.replace_view, sql/gis-schema.sql). What is written down of it
  // stays till here.
  for (const view of change.dropped) {
    await db.exec(`DROP VIEW IF EXISTS gis.${view}`)
    await db.exec(`DELETE FROM ${registry} WHERE view_name = '${quote(view)}'`)
  }

  const { rows: catalogDb } = await db.query<CatalogRow>(catalogSql, [
    [lookupView, ...planned.map(({ view }) => view)],
  ])
  const catalog = new Map(
    catalogDb.map((row) => [row.view, columnsOfCatalog(row)]),
  )

  const catalogTypeOf = (column: FieldColumn) => catalogType[column.type]

  // the column list is made of the views planned: a view that went is out of
  // it — a round that only dropped some rebuilds it too, for until 8 December
  // 2026 it kept their rows
  let lookupStale = change.dropped.length > 0 || !catalog.has(lookupView)

  for (const { view, table, shape, layer: name, ...key } of planned) {
    const wanted = columns.get(table)!
    const geometry = geometryTypes.find((it) => it.suffix === shape)!
    const existing = catalog.get(view) ?? []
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
        viewSql(table, geometry, final, action === 'extended', view, key),
      )
      await db.exec(triggersSql(table, view))
      change[action].push(view)
      lookupStale = true
    }
    // the database has it: written down by what it holds — and written anew
    // only where that is not what is written down already
    const known = byView.get(view)
    const writtenSo =
      known !== undefined &&
      known.table === table &&
      keyOf(known) === keyOf(key) &&
      known.shape === shape &&
      known.layer === name
    if (!writtenSo) {
      await db.query(
        `INSERT INTO ${registry} (view_name, table_name, project_id, subproject_id, level, shape, layer)
         VALUES ($1, $2, $3::uuid, $4::uuid, $5, $6, $7)
         ON CONFLICT (view_name) DO UPDATE SET
           table_name = EXCLUDED.table_name, project_id = EXCLUDED.project_id,
           subproject_id = EXCLUDED.subproject_id, level = EXCLUDED.level,
           shape = EXCLUDED.shape, layer = EXCLUDED.layer`,
        [view, table, key.projectId, key.subprojectId, key.level, shape, name],
      )
    }
  }

  if (lookupStale) await db.exec(lookupSql(planned, columns))

  // written down as it is now, after the round: the next finds it so, where
  // nothing changed since
  const {
    rows: [after],
  } = await db.query<Fingerprint>(fingerprintSql, [naming])
  if (after === undefined) throw new Error('no fingerprint of the local data')
  await db.query(
    `INSERT INTO ${stateTable} (one, names, rest) VALUES (true, $1, $2)
     ON CONFLICT (one) DO UPDATE SET names = EXCLUDED.names, rest = EXCLUDED.rest`,
    [namesOf(after), restOf(after)],
  )
  return change
}
