// Property names and values of OGC API – Features collections, shared by the
// auth server (which serves them) and the client (whose publication form
// lists them for the designer).
// Source: backend/auth/oapifProperties.mjs — mirrored by `npm run sync-sql`
// to backend-dev/auth/ and src/modules/, like shapeDefinitions.mjs. The
// client bundles this file: no Node-only APIs.

/** the own tables a layer of can be published. Observations are imported
 * data, like WFS layers: not ours to hand out */
export const PUBLISHABLE_OWN_TABLES = [
  'places',
  'actions',
  'checks',
  'current_project_area',
]

/** columns of an own table that are bookkeeping, or served as the geometry */
const NOT_PUBLISHED_COLUMNS = [
  'geometry',
  'data',
  'bbox',
  'sys_period',
  'search_text',
  'validation_discussion',
]

/** what a list's values are stored in; a field with another type gets no labels */
const LIST_VALUE_TYPES = ['integer', 'numeric', 'text', 'date', 'datetime']

/** names an upload's keys do not get: GIS clients flatten properties into fields */
const RESERVED_UPLOAD_NAMES = new Set(['id', 'fid', 'geometry', 'geom', 'wkt'])

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const quoteIdent = (name) => `"${name.replaceAll('"', '""')}"`
export const quoteLiteral = (text) => `'${text.replaceAll("'", "''")}'`

/**
 * Makes names unique ignoring case, with _2, _3 … — the rule of the geometry
 * export (src/modules/exportOwnGeometries.ts). Earlier candidates keep
 * their name.
 * @param {string[]} candidates in their order of precedence
 * @param {Set<string>} [reserved] names no candidate may take
 * @returns {string[]}
 */
export const allocateNames = (candidates, reserved = new Set()) => {
  const taken = new Set([...reserved].map((name) => name.toLowerCase()))
  return candidates.map((name) => {
    let allocated = name
    for (let n = 2; taken.has(allocated.toLowerCase()); n += 1)
      allocated = `${name}_${n}`
    taken.add(allocated.toLowerCase())
    return allocated
  })
}

/**
 * A property as a collection publishes it: `name` is what consumers see,
 * the rest says where the value of a row comes from.
 * @typedef {object} Property
 * @property {string} name
 * @property {'column'|'data'|'relation_label'|'list_label'|'upload'} kind
 * @property {string} [column] a column of the row's table, or the relationship a label belongs to
 * @property {string} [field] name of the data field
 * @property {string} [key] key in the properties of an uploaded feature
 * @property {string} [list_id]
 * @property {string} [list_value_type]
 */

/** the relationships a row names by id, with the table and column its label comes from */
const RELATIONSHIPS = {
  places: [
    { column: 'subproject_id', table: 'subprojects', id: 'subproject_id' },
    { column: 'parent_id', table: 'places', id: 'place_id' },
  ],
  actions: [{ column: 'place_id', table: 'places', id: 'place_id' }],
  checks: [{ column: 'place_id', table: 'places', id: 'place_id' }],
}

/**
 * The properties of an own layer: the table's columns, the project's fields
 * of that table and level, and the labels of what the row refers to.
 * @param {{ table: string, baseColumns: string[], fields: Array<{ name: string, list_id: string | null, list_value_type: string | null }> }} input
 * @returns {Property[]}
 */
export const ownProperties = ({ table, baseColumns, fields }) => {
  const candidates = [
    ...baseColumns.map((column) => ({
      name: column,
      kind: 'column',
      column,
    })),
    ...fields.map((field) => ({
      name: `data_${field.name.trim()}`,
      kind: 'data',
      field: field.name,
    })),
    ...(RELATIONSHIPS[table] ?? []).map((relationship) => ({
      name: `${relationship.column}_label`,
      kind: 'relation_label',
      column: relationship.column,
      table: relationship.table,
      id: relationship.id,
    })),
    ...fields
      .filter(
        (field) =>
          field.list_id &&
          UUID_PATTERN.test(field.list_id) &&
          LIST_VALUE_TYPES.includes(field.list_value_type),
      )
      .map((field) => ({
        name: `data_${field.name.trim()}_label`,
        kind: 'list_label',
        field: field.name,
        list_id: field.list_id,
        list_value_type: field.list_value_type,
      })),
  ]
  return allocateNames(candidates.map((candidate) => candidate.name)).map(
    (name, index) => ({ ...candidates[index], name }),
  )
}

/**
 * The properties of an upload layer: one per key the imported features have
 * (vector_layers.properties lists them).
 * @param {string[]} keys
 * @returns {Property[]}
 */
export const uploadProperties = (keys) => {
  const sorted = [...new Set(keys)].sort()
  return allocateNames(sorted, RESERVED_UPLOAD_NAMES).map((name, index) => ({
    name,
    kind: 'upload',
    key: sorted[index],
  }))
}

/** the columns an own table publishes, in the table's order */
export const OWN_BASE_COLUMNS_SQL = `
  SELECT column_name
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = $1
    AND column_name NOT IN (${NOT_PUBLISHED_COLUMNS.map(quoteLiteral).join(', ')})
  ORDER BY ordinal_position`

/** the project's fields of a table and level, with the list a field draws its labels from */
export const OWN_FIELDS_SQL = `
  SELECT f.name, f.list_id, l.value_type AS list_value_type
  FROM fields f
  LEFT JOIN lists l ON l.list_id = f.list_id
  WHERE f.table_name = $1
    AND f.level = $2
    AND f.project_id = $3
    AND nullif(trim(f.name), '') IS NOT NULL
  ORDER BY lower(f.name), f.name`

/** the project area: the project's row, reduced to what the area's consumer needs */
export const PROJECT_AREA_COLUMNS = [
  'project_id',
  'name',
  'label',
  'type',
  'created_at',
  'updated_at',
  'updated_by',
]

/**
 * Reads what an own layer's properties are built from, and names them.
 * `query` is a pg or PGlite query: (text, params) → { rows }.
 * @param {(text: string, params?: unknown[]) => Promise<{ rows: any[] }>} query
 * @param {{ table: string, level: number | null, projectId: string }} layer
 * @returns {Promise<Property[]>}
 */
export const ownPropertiesOf = async (query, { table, level, projectId }) => {
  if (table === 'current_project_area')
    return ownProperties({
      table,
      baseColumns: PROJECT_AREA_COLUMNS,
      fields: [],
    })
  const baseColumns = (await query(OWN_BASE_COLUMNS_SQL, [table])).rows.map(
    (row) => row.column_name,
  )
  const fields = (await query(OWN_FIELDS_SQL, [table, level ?? 1, projectId]))
    .rows
  return ownProperties({ table, baseColumns, fields })
}

/** a jsonb value as a GeoJSON property: objects and arrays become JSON text
 * (a JSON string holding that text), everything else stays what it is */
const asJsonValue = (expression) =>
  `CASE WHEN jsonb_typeof(${expression}) IN ('object', 'array') THEN to_jsonb((${expression})::text) ELSE ${expression} END`

/** a list value whose code, in the list's type, equals the given jsonb */
const listValueWithCode = (listId, valueType, code) =>
  `SELECT list_values.label FROM list_values
   WHERE list_values.list_id = ${quoteLiteral(listId)}::uuid
     AND to_jsonb(list_values)->(${quoteLiteral(`value_${valueType}`)}) = ${code}
   ORDER BY list_value_id LIMIT 1`

/**
 * The SQL that yields a property of the row aliased `t`.
 * @param {Property} property
 * @returns {string | null} null for a property the layer no longer has
 */
export const propertySql = (property) => {
  switch (property?.kind) {
    case 'column':
      return `to_jsonb(t.${quoteIdent(property.column)})`
    case 'upload':
      return asJsonValue(`t.properties -> ${quoteLiteral(property.key)}`)
    case 'data':
      return asJsonValue(`t.data -> ${quoteLiteral(property.field)}`)
    case 'relation_label':
      return `to_jsonb((SELECT x.label FROM ${quoteIdent(property.table)} x WHERE x.${quoteIdent(property.id)} = t.${quoteIdent(property.column)}))`
    case 'list_label': {
      const value = `t.data -> ${quoteLiteral(property.field)}`
      const single = `to_jsonb((${listValueWithCode(property.list_id, property.list_value_type, value)}))`
      // several codes: the labels in the codes' order, as JSON text like any array
      const every = `to_jsonb((SELECT coalesce(jsonb_agg((${listValueWithCode(property.list_id, property.list_value_type, 'choice.code')}) ORDER BY choice.ord), '[]'::jsonb)
         FROM jsonb_array_elements(${value}) WITH ORDINALITY AS choice(code, ord))::text)`
      return `CASE WHEN jsonb_typeof(${value}) = 'array' THEN ${every} ELSE ${single} END`
    }
    default:
      return null
  }
}

/**
 * The properties a collection serves, in the order the designer chose: the
 * publication's names, each with what it draws its value from. A name the
 * layer no longer has stays in the list as a property without a value, so
 * consumers' field lists do not change under them.
 * @param {Property[]} available
 * @param {string[] | null | undefined} selected names. Only a publication
 *   that never got a list publishes everything; an empty list publishes none
 * @returns {Array<{ property: Property | null, name: string }>}
 */
export const selectedProperties = (available, selected) => {
  if (selected == null)
    return available.map((property) => ({ property, name: property.name }))
  const byName = new Map(available.map((property) => [property.name, property]))
  return selected.map((name) => ({ property: byName.get(name) ?? null, name }))
}

/** the names of the available properties a publication leaves out
 * @param {Property[]} available
 * @param {string[] | null | undefined} selected
 * @returns {string[]} */
export const unpublishedProperties = (available, selected) => {
  if (selected == null) return []
  const chosen = new Set(selected)
  return available
    .map((property) => property.name)
    .filter((name) => !chosen.has(name))
}
