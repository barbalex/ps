// OGC API – Features, Part 1 core, for vector_layer_publications.
// No Express and no database driver here: the service gets its queries and
// its credential check through functions, so tests run it against PGlite.
// backend/auth/oapif.mjs wires it to Express and the database.

import { filterStringFromFilter } from './rowFilterSql.mjs'
import {
  ownPropertiesOf,
  propertySql,
  quoteIdent,
  quoteLiteral,
  selectedProperties,
  uploadProperties,
} from './oapifProperties.mjs'

const CRS84 = 'http://www.opengis.net/def/crs/OGC/1.3/CRS84'
const SPEC = 'http://www.opengis.net/spec/ogcapi-features-1/1.0/conf'
const CONFORMANCE = [`${SPEC}/core`, `${SPEC}/oas30`, `${SPEC}/geojson`]
const JSON_TYPE = 'application/json'
const GEOJSON_TYPE = 'application/geo+json'
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** what every collection's items understand; any other parameter has to be one of its properties */
const ITEMS_PARAMETERS = new Set([
  'limit',
  'offset',
  'bbox',
  'bbox-crs',
  'datetime',
  'sortby',
  'f',
])
const PRIMARY_KEYS = {
  places: 'place_id',
  actions: 'action_id',
  checks: 'check_id',
  current_project_area: 'project_id',
}
/** nice to have, not worth a long query: how long the extent and the count may take */
const EXTENT_BUDGET_MS = 5000
const COUNT_BUDGET_MS = 3000
const EXTENT_CACHE_MS = 10 * 60_000

/**
 * A collection as the database holds it.
 * @typedef {object} Collection
 * @property {string} id
 * @property {string} projectId
 * @property {string} vectorLayerId
 * @property {'upload'|'own'} layerType
 * @property {string|null} ownTable
 * @property {number|null} ownTableLevel
 * @property {string} label
 * @property {string|null} labelDe
 * @property {string|null} labelEn
 * @property {string|null} labelFr
 * @property {string|null} labelIt
 * @property {string|null} description
 * @property {unknown[]|null} filter
 * @property {string[]|null} properties
 * @property {boolean} [validatedOnly] serve validated rows only: those
 *   pending validation (to_validate, returned) are left out
 * @property {string[]|null} layerProperties the keys of an upload layer's features
 * @property {{ point_count: number|null, line_count: number|null, polygon_count: number|null }|null} layerCounts
 */

/**
 * A query as pg and PGlite run it: rows are what comes back.
 * @callback Query
 * @param {string} text
 * @param {unknown[]} [params]
 * @returns {Promise<{ rows: any[] }>}
 */

/**
 * The service's read-only connection, for the length of one callback.
 * @typedef {object} Reader
 * @property {Query} query
 * @property {<T>(milliseconds: number, fn: () => Promise<T>) => Promise<T>} withBudget
 *   runs fn with a statement timeout of that many milliseconds; a statement
 *   over it throws, with the code 57014
 */

/**
 * @typedef {object} Request
 * @property {string} method
 * @property {string} path below the mount point, starting with '/'
 * @property {URLSearchParams} searchParams
 * @property {{ authorization?: string, accept?: string, acceptLanguage?: string }} headers
 */

/**
 * @typedef {object} Options
 * @property {string} baseUrl the service's address from configuration, without a trailing slash
 * @property {string} [title]
 * @property {string} [description]
 * @property {(projectId: string) => Promise<Collection[]>} collectionsOfProject
 * @property {(id: string) => Promise<Collection|null>} collectionById
 * @property {<T>(fn: (reader: Reader) => Promise<T>) => Promise<T>} withReader
 *   where the service reads features: the connection of its read-only role
 * @property {<T>(fn: (query: Query) => Promise<T>) => Promise<T>} [withConfig]
 *   where the service reads a layer's field definitions, which name its
 *   properties — tables the read-only role does not see. The reader when
 *   not given
 * @property {(username: string, secret: string, request: Request) => Promise<{ projectId: string } | null>} lookupCredential
 *   the project the credential belongs to, or null; the request carries what
 *   the wiring knows about the caller (its address, for throttling guesses)
 * @property {number} [limitDefault]
 * @property {number} [limitMax]
 * @property {(error: unknown, message: string) => void} [log]
 */

// ─── The rows the service reads ────────────────────────────────────────────

/** a collection row of vector_layer_publications, with its layer, as the service names it */
const COLLECTION_COLUMNS = `
  SELECT p.vector_layer_publication_id AS id,
         vl.project_id AS "projectId",
         p.vector_layer_id AS "vectorLayerId",
         CASE WHEN vl.type = 'upload' THEN 'upload' ELSE 'own' END AS "layerType",
         vl.own_table AS "ownTable",
         vl.own_table_level AS "ownTableLevel",
         p.label,
         p.label_de AS "labelDe",
         p.label_en AS "labelEn",
         p.label_fr AS "labelFr",
         p.label_it AS "labelIt",
         p.description,
         p.filter,
         p.properties,
         p.validated_only AS "validatedOnly",
         vl.properties AS "layerProperties",
         CASE WHEN vl.type = 'upload' THEN
           jsonb_build_object('point_count', vl.point_count, 'line_count', vl.line_count,
                              'polygon_count', vl.polygon_count)
         END AS "layerCounts"
  FROM vector_layer_publications p
  JOIN vector_layers vl ON vl.vector_layer_id = p.vector_layer_id`

/** the collections a project publishes; $1 is the project */
export const COLLECTIONS_OF_PROJECT_SQL = `${COLLECTION_COLUMNS}
  WHERE vl.project_id = $1::uuid
  ORDER BY p.label, p.vector_layer_publication_id`

/** one collection by its id; $1 is the collection id */
export const COLLECTION_BY_ID_SQL = `${COLLECTION_COLUMNS}
  WHERE p.vector_layer_publication_id = $1::uuid`

// ─── Responses ─────────────────────────────────────────────────────────────

const problem = (status, title, detail, headers = {}) =>
  new Response(JSON.stringify({ type: 'about:blank', title, status, detail }), {
    status,
    headers: {
      'Content-Type': 'application/problem+json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    },
  })

const badRequest = (detail) => problem(400, 'Bad Request', detail)

const unauthorized = () =>
  problem(
    401,
    'Unauthorized',
    'A service credential of the project is required (HTTP Basic auth).',
    {
      'WWW-Authenticate': 'Basic realm="promote-species", charset="UTF-8"',
    },
  )

const notFound = (detail) => problem(404, 'Not Found', detail)

const notAcceptable = () =>
  problem(
    406,
    'Not Acceptable',
    'This service answers in JSON and GeoJSON only.',
  )

const json = (body, contentType = JSON_TYPE, headers = {}) =>
  new Response(JSON.stringify(body), {
    headers: {
      'Content-Type': `${contentType}; charset=utf-8`,
      'Cache-Control': 'private, max-age=0',
      ...headers,
    },
  })

// ─── Headers ───────────────────────────────────────────────────────────────

/** `Basic dXNlcjpwYXNz` → { username, secret }, or null */
export const parseBasicAuth = (header) => {
  const match = /^Basic ([A-Za-z0-9+/]+={0,2})$/.exec(header ?? '')
  if (!match) return null
  let text
  try {
    text = atob(match[1])
  } catch {
    return null
  }
  const separator = text.indexOf(':')
  if (separator < 0) return null
  return {
    username: text.slice(0, separator),
    secret: text.slice(separator + 1),
  }
}

/** the first language of an Accept-Language header that a label exists in; de is the fallback */
const languageOf = (acceptLanguage) => {
  for (const part of (acceptLanguage ?? '').split(',')) {
    const code = part.trim().split(';')[0]?.split('-')[0]?.toLowerCase()
    if (['de', 'en', 'fr', 'it'].includes(code)) return code
  }
  return 'de'
}

const titleOf = (collection, language) =>
  collection[`label${language[0].toUpperCase()}${language.slice(1)}`] ||
  collection.labelDe ||
  collection.label

/** the client takes JSON: any type at all, `application/json` or `application/geo+json` */
const acceptsJson = (accept) =>
  !accept ||
  accept.split(',').some((part) => {
    const type = part.trim().split(';')[0].toLowerCase()
    return (
      type === '*/*' ||
      type === 'application/*' ||
      type === JSON_TYPE ||
      type === GEOJSON_TYPE
    )
  })

const link = (href, rel, type = JSON_TYPE, title) => ({
  href,
  rel,
  type,
  ...(title ? { title } : {}),
})

// ─── Where a collection's rows come from ───────────────────────────────────

/**
 * The table a collection reads, its id column, and which of its rows belong
 * to the collection: a condition over the row aliased `t`, with $1 the
 * project (own layers) or the layer (uploads).
 * @param {Collection} collection
 */
export const sourceOf = (collection) => {
  if (collection.layerType === 'upload')
    return {
      table: 'vector_layer_geoms',
      id: 'vector_layer_geom_id',
      scope: 't.vector_layer_id = $1',
      parameter: collection.vectorLayerId,
      geometry: 'collection',
    }
  const table = collection.ownTable
  const id = PRIMARY_KEYS[table]
  if (table === 'current_project_area')
    return {
      table: 'projects',
      id,
      scope: 't.project_id = $1',
      parameter: collection.projectId,
      geometry: 'plain',
    }
  // a place belongs to the project through its subproject, its own or its
  // parent's; an action or a check through its place
  const level = collection.ownTableLevel === 2 ? 'IS NOT NULL' : 'IS NULL'
  // each row by its own state: a pending place does not hide its actions
  const validated =
    collection.validatedOnly ?
      ` AND coalesce(t.validation_state, 'validated') = 'validated'`
    : ''
  if (table === 'places')
    return {
      table,
      id,
      scope: `t.${id} IN (
        SELECT x.place_id FROM places x
        LEFT JOIN places parent ON parent.place_id = x.parent_id
        LEFT JOIN subprojects sp ON sp.subproject_id = coalesce(x.subproject_id, parent.subproject_id)
        WHERE sp.project_id = $1 AND x.parent_id ${level})${validated}`,
      parameter: collection.projectId,
      geometry: 'collection',
    }
  return {
    table,
    id,
    scope: `t.${id} IN (
      SELECT x.${id} FROM ${table} x
      JOIN places p ON p.place_id = x.place_id
      LEFT JOIN places parent ON parent.place_id = p.parent_id
      LEFT JOIN subprojects sp ON sp.subproject_id = coalesce(p.subproject_id, parent.subproject_id)
      WHERE sp.project_id = $1 AND p.parent_id ${level})${validated}`,
    parameter: collection.projectId,
    geometry: 'collection',
  }
}

/** the condition that a row has a geometry to serve */
const hasGeometry = (source) =>
  source.geometry === 'plain' ?
    'NOT ST_IsEmpty(t.geometry)'
  : 't.geometry IS NOT NULL AND NOT ST_IsEmpty(t.geometry)'

/** a feature's geometry: the geometry itself when a collection holds one kind, else the collection */
export const geometryOf = (source) => {
  if (source.geometry === 'plain') return 't.geometry'
  const part = (kind) => `ST_CollectionExtract(t.geometry, ${kind})`
  const only = (kind) =>
    [1, 2, 3]
      .filter((other) => other !== kind)
      .map((other) => `ST_IsEmpty(${part(other)})`)
      .concat(`NOT ST_IsEmpty(${part(kind)})`)
      .join(' AND ')
  return `CASE
    WHEN ST_NumGeometries(t.geometry) < 2 THEN ST_GeometryN(t.geometry, 1)
    WHEN ${only(1)} THEN ${part(1)}
    WHEN ${only(2)} THEN ${part(2)}
    WHEN ${only(3)} THEN ${part(3)}
    ELSE t.geometry
  END`
}

/** a property's value as text, for comparing and sorting: a JSON string unquoted */
const propertyText = (expression) =>
  `CASE WHEN jsonb_typeof(${expression}) = 'string' THEN ${expression} #>> '{}' ELSE (${expression})::text END`

// ─── Request parameters ────────────────────────────────────────────────────

/** a whole number within [minimum, maximum], or the fallback when absent */
const integerParameter = (searchParams, name, fallback, minimum, maximum) => {
  const text = searchParams.get(name)
  if (text === null) return { value: fallback }
  if (!/^\d+$/.test(text))
    return { error: `"${name}" has to be a whole number.` }
  const value = Number(text)
  if (value < minimum || value > maximum)
    return {
      error: `"${name}" has to be between ${minimum} and ${maximum}.`,
    }
  return { value }
}

const NUMBER = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?'

/** `bbox` in CRS84: west, south, east, north — the lower and upper corner */
export const parseBbox = (searchParams) => {
  const crs = searchParams.get('bbox-crs')
  if (crs !== null && crs !== CRS84)
    return { error: `"bbox-crs" can only be CRS84 (${CRS84}).` }
  const text = searchParams.get('bbox')
  if (text === null) return {}
  const numbers = text.split(',').map((part) => part.trim())
  const number = new RegExp(`^${NUMBER}$`)
  if (
    (numbers.length !== 4 && numbers.length !== 6) ||
    numbers.some((candidate) => !number.test(candidate))
  )
    return { error: '"bbox" takes four numbers: west, south, east, north.' }
  const [west, south, east, north] = numbers.map(Number)
  if (
    west < -180 ||
    east > 180 ||
    south < -90 ||
    north > 90 ||
    west > east ||
    south > north
  )
    return {
      error:
        '"bbox" takes west, south, east, north in that order, as longitudes and latitudes.',
    }
  return { bbox: [west, south, east, north] }
}

const DATE = '(\\d{4})(?:-(\\d{2}))?(?:-(\\d{2}))?'
const TIMESTAMP = `\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?(?:Z|[+-]\\d{2}:\\d{2})`
const DATE_PATTERN = new RegExp(`^${DATE}$`)
const TIMESTAMP_PATTERN = new RegExp(`^${TIMESTAMP}$`)

/**
 * The moment a date stops including, at its precision: the next day, the
 * next month or the next year. A date is whole days, in UTC.
 */
const endAfter = (date) => {
  const [, year, month, day] = DATE_PATTERN.exec(date)
  if (day !== undefined)
    return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day) + 1))
      .toISOString()
      .slice(0, 10)
  if (month !== undefined)
    return new Date(Date.UTC(Number(year), Number(month), 1))
      .toISOString()
      .slice(0, 7)
  return String(Number(year) + 1)
}

/**
 * `datetime`: an instant, or an interval `start/end` with `..` for an open
 * end. A date as an instant is its whole day, month or year; a timestamp is
 * that moment. A date ending an interval includes all of it, a timestamp
 * ending one includes itself.
 * @returns {{ error?: string } | { from: { text: string, day: boolean } | null, until?: { text: string, day: boolean } | null, untilInclusive?: boolean | null, exact?: true }}
 */
export const parseDatetime = (searchParams) => {
  const text = searchParams.get('datetime')
  if (text === null) return {}
  const instant = (candidate) => {
    const date = DATE_PATTERN.exec(candidate)
    if (!date && !TIMESTAMP_PATTERN.test(candidate)) return null
    // the patterns allow a thirteenth month or February 30th; the calendar does
    // not. JavaScript rolls such dates over instead of refusing them, so the
    // parts are compared one by one
    const probe =
      date ? new Date(`${candidate}-01-01`.slice(0, 10)) : new Date(candidate)
    if (Number.isNaN(probe.getTime())) return null
    if (date) {
      const [, year, month = '01', day = '01'] = date
      const parts = [
        probe.getUTCFullYear(),
        probe.getUTCMonth() + 1,
        probe.getUTCDate(),
      ]
      if (parts.join('-') !== [year, month, day].map(Number).join('-'))
        return null
    }
    return { text: candidate, day: Boolean(date) }
  }
  const invalid = () => ({
    error: `"datetime" takes an ISO 8601 instant or an interval "start/end": "${text}" is neither.`,
  })
  const [start, end, extra] = text.split('/')
  if (extra !== undefined) return invalid()
  if (end === undefined) {
    const moment = instant(start)
    if (!moment) return invalid()
    return moment.day ?
        { from: moment, until: { text: endAfter(moment.text), day: true } }
      : { from: moment, until: moment, exact: true }
  }
  const from = start === '..' ? null : instant(start)
  const until = end === '..' ? null : instant(end)
  if ((start !== '..' && !from) || (end !== '..' && !until)) return invalid()
  // an interval with no end at all says nothing
  if (!from && !until) return invalid()
  return {
    from,
    until: until?.day ? { text: endAfter(until.text), day: true } : until,
    untilInclusive: until ? !until.day : null,
  }
}

/** the SQL of an instant in `datetime` on the row's updated_at; $n is the next parameter */
const updatedAtCondition = (moment, comparison, param) =>
  moment.day ?
    `t.updated_at ${comparison} ((${param(moment.text)}::date)::timestamp AT TIME ZONE 'UTC')`
  : `t.updated_at ${comparison} ${param(moment.text)}::timestamptz`

// ─── The OpenAPI document ──────────────────────────────────────────────────

const RESPONSE_OK = (type) => ({
  description: 'The document.',
  content: { [type]: {} },
})
const RESPONSE_ERRORS = {
  400: { description: 'An unknown or invalid parameter.' },
  401: { description: 'No service credential, or a wrong one.' },
  404: {
    description: 'No such collection for this credential, or no such feature.',
  },
}
/** the credentials every collection needs */
const BASIC = { security: [{ basic: [] }] }
const ITEMS_RESPONSES = { 200: RESPONSE_OK(GEOJSON_TYPE), ...RESPONSE_ERRORS }
const DOCUMENT_RESPONSES = { 200: RESPONSE_OK(JSON_TYPE), ...RESPONSE_ERRORS }
/**
 * The shared parameters. Clients read them by reference: GDAL, for one,
 * takes a service's page size from `#/components/parameters/limit`.
 */
const ref = (name) => ({ $ref: `#/components/parameters/${name}` })
const parameters = (limitDefault, limitMax) => ({
  collectionId: {
    name: 'collectionId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  },
  featureId: {
    name: 'featureId',
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  },
  limit: {
    name: 'limit',
    in: 'query',
    description: 'Features per page.',
    schema: {
      type: 'integer',
      minimum: 1,
      maximum: limitMax,
      default: limitDefault,
    },
  },
  offset: {
    name: 'offset',
    in: 'query',
    description: 'Where the page begins. The next link carries it.',
    schema: { type: 'integer', minimum: 0, default: 0 },
  },
  bbox: {
    name: 'bbox',
    in: 'query',
    description:
      'Only features meeting the box: west, south, east, north (CRS84).',
    schema: {
      type: 'array',
      items: { type: 'number' },
      minItems: 4,
      maxItems: 4,
    },
  },
  'bbox-crs': {
    name: 'bbox-crs',
    in: 'query',
    description: 'Only CRS84.',
    schema: { type: 'string' },
  },
  datetime: {
    name: 'datetime',
    in: 'query',
    description:
      'Only features whose row changed at that instant, or in that interval.',
    schema: { type: 'string' },
  },
  sortby: {
    name: 'sortby',
    in: 'query',
    description:
      'A property of the collection, with a leading - for descending.',
    schema: { type: 'string' },
  },
  property: {
    name: 'property',
    in: 'query',
    description: 'Any property of the collection, for an exact match.',
    schema: { type: 'string' },
  },
})

/** what the six paths are, with their parameters */
export const openApiDocument = (
  baseUrl,
  title,
  description,
  limitDefault,
  limitMax,
) => ({
  openapi: '3.0.3',
  info: { title, description, version: '1.0.0' },
  servers: [{ url: baseUrl }],
  paths: {
    '/': {
      get: { summary: 'The landing page', responses: DOCUMENT_RESPONSES },
    },
    '/conformance': {
      get: {
        summary: 'The conformance classes',
        responses: DOCUMENT_RESPONSES,
      },
    },
    '/collections': {
      get: {
        summary: 'The collections the credential may read',
        ...BASIC,
        responses: DOCUMENT_RESPONSES,
      },
    },
    '/collections/{collectionId}': {
      get: {
        summary: 'One collection',
        ...BASIC,
        parameters: [ref('collectionId')],
        responses: DOCUMENT_RESPONSES,
      },
    },
    '/collections/{collectionId}/items': {
      get: {
        summary: 'The features of a collection, one page at a time',
        ...BASIC,
        parameters: [
          ref('collectionId'),
          ref('limit'),
          ref('offset'),
          ref('bbox'),
          ref('bbox-crs'),
          ref('datetime'),
          ref('sortby'),
          ref('property'),
        ],
        responses: ITEMS_RESPONSES,
      },
    },
    '/collections/{collectionId}/items/{featureId}': {
      get: {
        summary: 'One feature',
        ...BASIC,
        parameters: [ref('collectionId'), ref('featureId')],
        responses: ITEMS_RESPONSES,
      },
    },
  },
  components: {
    securitySchemes: { basic: { type: 'http', scheme: 'basic' } },
    parameters: parameters(limitDefault, limitMax),
  },
})

// ─── Geometry kinds ────────────────────────────────────────────────────────

/** the one geometry type a collection has, when all its features share a kind */
const geometryTypeOf = (flags) => {
  const kinds = [
    [flags[0], 'MultiPoint'],
    [flags[1], 'MultiLineString'],
    [flags[2], 'MultiPolygon'],
  ]
    .filter(([has]) => has)
    .map(([, type]) => type)
  return (
    kinds.length === 1 ? kinds[0]
    : kinds.length > 1 ? 'GeometryCollection'
    : null
  )
}

// ─── The service ───────────────────────────────────────────────────────────

/**
 * @param {Options} options
 * @returns {(request: Request) => Promise<Response>}
 */
export const createOapifService = (options) => {
  const base = options.baseUrl.replace(/\/+$/, '')
  const title = options.title ?? 'promote-species OGC API – Features'
  const description =
    options.description ??
    'Vector layers published by their projects. Every collection belongs to one project and needs a service credential of that project (HTTP Basic auth).'
  const limitDefault = options.limitDefault ?? 1000
  const limitMax = Math.min(options.limitMax ?? 10_000, 10_000)
  const log = options.log ?? (() => {})
  // field definitions are configuration, not features: they are not read on the service's role
  const withConfig = options.withConfig ?? options.withReader
  /** collection id → { value, until } */
  const extents = new Map()

  /** the project of the request's credential, or the response to send instead */
  const projectOf = async (request) => {
    const basic = parseBasicAuth(request.headers.authorization)
    if (!basic) return unauthorized()
    let credential
    try {
      credential = await options.lookupCredential(
        basic.username,
        basic.secret,
        request,
      )
    } catch (error) {
      log(error, 'oapif: looking up a credential failed')
      return unauthorized()
    }
    return credential ? credential.projectId : unauthorized()
  }

  /** the collection the path names, for that project, or the response to send instead */
  const collectionOf = async (projectId, id) => {
    const row =
      UUID_PATTERN.test(id) ?
        await options.collectionById(id.toLowerCase())
      : null
    return row && row.projectId === projectId ?
        { row }
      : { response: notFound('No such collection.') }
  }

  /**
   * The box and the geometry kinds of a collection, from its rows; null when
   * that took too long. Kept for ten minutes.
   */
  const extentOf = (collection, source) =>
    options.withReader((reader) =>
      reader.withBudget(EXTENT_BUDGET_MS, () =>
        reader.query(
          `SELECT ST_XMin(box) AS west, ST_YMin(box) AS south, ST_XMax(box) AS east, ST_YMax(box) AS north,
                  points, lines, polygons
           FROM (
             SELECT ST_Extent(t.geometry) AS box,
                    bool_or(NOT ST_IsEmpty(ST_CollectionExtract(t.geometry, 1))) AS points,
                    bool_or(NOT ST_IsEmpty(ST_CollectionExtract(t.geometry, 2))) AS lines,
                    bool_or(NOT ST_IsEmpty(ST_CollectionExtract(t.geometry, 3))) AS polygons
           FROM ${source.table} t
           WHERE ${source.scope} AND ${hasGeometry(source)}
           ) totals`,
          [source.parameter],
        ),
      ),
    )

  const extentCached = async (collection, source) => {
    const cached = extents.get(collection.id)
    if (cached && cached.until > Date.now()) return cached.value
    let value = null
    try {
      const { rows } = await extentOf(collection, source)
      const row = rows[0]
      value = {
        bbox:
          row?.west == null ?
            null
          : [[row.west, row.south, row.east, row.north]],
        kinds: [row?.points, row?.lines, row?.polygons],
      }
    } catch (error) {
      // the extent is nice to have: clients read it off the features instead
      log(error, `oapif: the extent of ${collection.id} took too long`)
    }
    extents.set(collection.id, { value, until: Date.now() + EXTENT_CACHE_MS })
    return value
  }

  /** what a collection is, as the collections document describes it */
  const describe = async (collection, language, withLinks) => {
    const extent = await extentCached(collection, sourceOf(collection))
    // an upload layer keeps its counts, so its kinds need no query
    const counts = collection.layerCounts
    const kinds =
      counts ?
        [
          counts.point_count > 0,
          counts.line_count > 0,
          counts.polygon_count > 0,
        ]
      : extent?.kinds
    const geometryType = kinds ? geometryTypeOf(kinds) : null
    const items = `${base}/collections/${collection.id}/items`
    const links = [
      link(
        `${base}/collections/${collection.id}`,
        'self',
        JSON_TYPE,
        'This collection',
      ),
      ...(withLinks ? [link(`${base}/collections`, 'parent')] : []),
      link(items, 'items', GEOJSON_TYPE, 'The features of the collection'),
    ]
    return {
      id: collection.id,
      title: titleOf(collection, language),
      ...(collection.description ?
        { description: collection.description }
      : {}),
      itemType: 'feature',
      crs: [CRS84],
      ...(geometryType ? { geometryType } : {}),
      ...(extent?.bbox ?
        { extent: { spatial: { bbox: extent.bbox, crs: CRS84 } } }
      : {}),
      links,
    }
  }

  /** the request's own address, and the address of the page after it */
  const urlOf = (request, searchParams = request.searchParams) =>
    `${base}${request.path}${searchParams.toString() ? `?${searchParams}` : ''}`

  /**
   * The properties a collection serves: an upload's are its layer's keys, an
   * own layer's its table and the project's fields. `query` is the
   * configuration connection's.
   */
  const propertiesOf = async (collection, query) => {
    const available =
      collection.layerType === 'upload' ?
        uploadProperties(collection.layerProperties ?? [])
      : await ownPropertiesOf(query, {
          table: collection.ownTable,
          level: collection.ownTableLevel,
          projectId: collection.projectId,
        })
    return selectedProperties(available, collection.properties)
  }

  /**
   * One page of features.
   * @returns {Promise<{ features: object[], links: object[], numberReturned: number, numberMatched?: number } | Response>}
   */
  const itemsPage = async (request, row, limit, offset) => {
    const source = sourceOf(row)
    /** $1 is the scope; every condition adds its parameters after it */
    const params = [source.parameter]
    const param = (value) => {
      params.push(value)
      return `$${params.length}`
    }

    // which rows the designer published: the list filter as it was then.
    // One that no longer compiles stops the collection, it never opens it.
    let published = ''
    if (
      row.layerType === 'own' &&
      ['places', 'actions', 'checks'].includes(row.ownTable)
    ) {
      try {
        published = filterStringFromFilter(
          Array.isArray(row.filter) ? row.filter : [],
        )
      } catch (error) {
        log(error, `oapif: the filter of ${row.id} does not compile`)
        return problem(
          500,
          'Internal Server Error',
          'The filter of this collection does not compile. Its designer has to publish it again.',
        )
      }
    }

    // the properties the designer chose, by the names consumers know
    const properties = await withConfig((query) => propertiesOf(row, query))
    const byName = new Map(properties.map((entry) => [entry.name, entry]))

    const conditions = [source.scope, hasGeometry(source)]
    if (published) conditions.push(`(${published})`)

    for (const [name, value] of request.searchParams) {
      if (ITEMS_PARAMETERS.has(name)) continue
      const entry = byName.get(name)
      if (!entry)
        return badRequest(
          `"${name}" is not a parameter of the items, nor a property of this collection.`,
        )
      // a property the layer lost has no value, so it matches nothing
      conditions.push(
        entry.property ?
          `${propertyText(propertySql(entry.property))} = ${param(value)}`
        : 'FALSE',
      )
    }

    const { error: bboxError, bbox } = parseBbox(request.searchParams)
    if (bboxError) return badRequest(bboxError)
    if (bbox)
      conditions.push(
        `t.geometry && ST_MakeEnvelope(${bbox.map(param).join(', ')}, 4326)`,
      )

    const {
      error: datetimeError,
      from,
      until,
      untilInclusive,
      exact,
    } = parseDatetime(request.searchParams)
    if (datetimeError) return badRequest(datetimeError)
    if (exact) conditions.push(updatedAtCondition(from, '=', param))
    else {
      if (from) conditions.push(updatedAtCondition(from, '>=', param))
      if (until)
        conditions.push(
          updatedAtCondition(until, untilInclusive ? '<=' : '<', param),
        )
    }

    // the row's id ends every order, so a page never repeats or skips a feature
    const order = [`t.${quoteIdent(source.id)}`]
    const sortby = request.searchParams.get('sortby')
    if (sortby !== null) {
      const descending = sortby.startsWith('-')
      const name = descending ? sortby.slice(1) : sortby.replace(/^\+/, '')
      const entry = byName.get(name)
      if (!entry)
        return badRequest(`"${name}" is not a property of this collection.`)
      order.unshift(
        `${entry.property ? propertyText(propertySql(entry.property)) : 'NULL'} ${descending ? 'DESC' : 'ASC'} NULLS LAST`,
      )
    }

    const where = conditions.join(' AND ')
    // a collection whose designer chose no property has the first two only
    const columns = [
      `${quoteIdent(source.id)} AS id`,
      `${geometryOf(source)} AS geometry`,
      ...properties.map(
        ({ property, name }) =>
          `${property ? propertySql(property) : 'NULL'} AS ${quoteIdent(name)}`,
      ),
    ]
    const page = () =>
      options.withReader((reader) =>
        reader.query(
          `SELECT jsonb_build_object(
             'type', 'Feature',
             'id', id::text,
             'geometry', ST_AsGeoJSON(geometry, 9)::jsonb,
             'properties', jsonb_build_object(${properties
               .map(({ name }) => `${quoteLiteral(name)}, ${quoteIdent(name)}`)
               .join(', ')}))
           AS feature
           FROM (
             SELECT ${columns.join(', ')}
             FROM ${source.table} t
             WHERE ${where}
             ORDER BY ${order.join(', ')}
             LIMIT ${param(limit)} OFFSET ${param(offset)}
           ) page`,
          params,
        ),
      )
    const { rows } = await page()
    const features = rows.map((row) => row.feature)

    // how many there are: worth a short query on the first page only.
    // The count has every parameter of the page but the last two, its limit
    // and offset
    let numberMatched
    if (offset === 0) {
      try {
        const { rows: counted } = await options.withReader((reader) =>
          reader.withBudget(COUNT_BUDGET_MS, () =>
            reader.query(
              `SELECT count(*) AS count FROM ${source.table} t WHERE ${where}`,
              params.slice(0, -2),
            ),
          ),
        )
        numberMatched = Number(counted[0].count)
      } catch (error) {
        log(error, `oapif: counting ${row.id} took too long`)
      }
    }

    const more =
      numberMatched !== undefined ?
        offset + limit < numberMatched
      : features.length === limit
    const links = [link(urlOf(request), 'self', GEOJSON_TYPE)]
    if (more) {
      const next = new URLSearchParams(request.searchParams)
      next.set('offset', String(offset + limit))
      links.push(link(urlOf(request, next), 'next', GEOJSON_TYPE))
    }
    return { features, links, numberReturned: features.length, numberMatched }
  }

  const items = async (request, row) => {
    const limitParameter = integerParameter(
      request.searchParams,
      'limit',
      limitDefault,
      1,
      limitMax,
    )
    if (limitParameter.error) return badRequest(limitParameter.error)
    const offsetParameter = integerParameter(
      request.searchParams,
      'offset',
      0,
      0,
      2 ** 31 - 1,
    )
    if (offsetParameter.error) return badRequest(offsetParameter.error)
    const page = await itemsPage(
      request,
      row,
      limitParameter.value,
      offsetParameter.value,
    )
    if (page instanceof Response) return page
    return json(
      {
        type: 'FeatureCollection',
        features: page.features,
        timeStamp: new Date().toISOString(),
        numberMatched: page.numberMatched,
        numberReturned: page.numberReturned,
        links: page.links,
      },
      GEOJSON_TYPE,
      { 'Content-Crs': `<${CRS84}>` },
    )
  }

  const item = async (row, featureId) => {
    if (!UUID_PATTERN.test(featureId)) return notFound('No such feature.')
    const source = sourceOf(row)
    const properties = await withConfig((query) => propertiesOf(row, query))
    const { rows } = await options.withReader((reader) =>
      reader.query(
        `SELECT jsonb_build_object(
           'type', 'Feature',
           'id', t.${quoteIdent(source.id)}::text,
           'geometry', ST_AsGeoJSON(${geometryOf(source)}, 9)::jsonb,
           'properties', jsonb_build_object(${properties
             .map(
               ({ property, name }) =>
                 `${quoteLiteral(name)}, ${property ? propertySql(property) : 'NULL'}`,
             )
             .join(', ')}))
         AS feature
         FROM ${source.table} t
         WHERE ${source.scope} AND t.${quoteIdent(source.id)} = $2::uuid`,
        [source.parameter, featureId],
      ),
    )
    return rows[0] ?
        json(rows[0].feature, GEOJSON_TYPE, { 'Content-Crs': `<${CRS84}>` })
      : notFound('No such feature.')
  }

  const routes = [
    {
      pattern: /^\/$/,
      public: true,
      handle: () =>
        json({
          title,
          description,
          links: [
            link(`${base}/`, 'self'),
            link(
              `${base}/api`,
              'service-desc',
              'application/vnd.oai.openapi+json;version=3.0',
              'The API definition',
            ),
            link(
              `${base}/conformance`,
              'conformance',
              JSON_TYPE,
              'The conformance classes',
            ),
            link(`${base}/collections`, 'data', JSON_TYPE, 'The collections'),
          ],
        }),
    },
    {
      pattern: /^\/conformance$/,
      public: true,
      handle: () => json({ conformsTo: CONFORMANCE }),
    },
    {
      pattern: /^\/api$/,
      public: true,
      handle: () =>
        json(
          openApiDocument(base, title, description, limitDefault, limitMax),
          'application/vnd.oai.openapi+json;version=3.0',
        ),
    },
    {
      pattern: /^\/collections$/,
      handle: async (request, projectId) => {
        const language = languageOf(request.headers.acceptLanguage)
        const rows = await options.collectionsOfProject(projectId)
        const collections = await Promise.all(
          rows.map((row) => describe(row, language, false)),
        )
        return json({
          title,
          description,
          links: [
            link(`${base}/collections`, 'self'),
            link(`${base}/`, 'parent'),
          ],
          collections,
        })
      },
    },
    {
      pattern: /^\/collections\/([^/]+)$/,
      handle: async (request, projectId, id) => {
        const found = await collectionOf(projectId, id)
        if (found.response) return found.response
        return json(
          await describe(
            found.row,
            languageOf(request.headers.acceptLanguage),
            true,
          ),
        )
      },
    },
    {
      pattern: /^\/collections\/([^/]+)\/items$/,
      handle: async (request, projectId, id) => {
        const found = await collectionOf(projectId, id)
        if (found.response) return found.response
        return items(request, found.row)
      },
    },
    {
      pattern: /^\/collections\/([^/]+)\/items\/([^/]+)$/,
      handle: async (request, projectId, id, featureId) => {
        const found = await collectionOf(projectId, id)
        if (found.response) return found.response
        return item(found.row, featureId)
      },
    },
  ]

  /** a path segment as text; one that is not valid percent-encoding stays as it is */
  const decode = (text) => {
    try {
      return decodeURIComponent(text)
    } catch {
      return text
    }
  }

  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD')
      return new Response(null, {
        status: 405,
        headers: { Allow: 'GET, HEAD' },
      })
    if (!acceptsJson(request.headers.accept)) return notAcceptable()
    // the content of this service is JSON; `f` can only say so
    const format = request.searchParams.get('f')
    if (format !== null && format !== 'json')
      return format === 'html' ? notAcceptable() : (
          badRequest(
            `"f" takes "json": "${format}" is no format of this service.`,
          )
        )

    const path =
      request.path.length > 1 ? request.path.replace(/\/+$/, '') : request.path
    const route = routes.find((candidate) => candidate.pattern.test(path))
    if (!route) return notFound('No such resource.')
    const match = route.pattern.exec(path)
    try {
      if (route.public) return await route.handle(request)
      const projectId = await projectOf(request)
      if (!(typeof projectId === 'string')) return projectId
      return await route.handle(
        request,
        projectId,
        ...match.slice(1).map(decode),
      )
    } catch (error) {
      log(error, 'oapif: a request failed')
      return problem(
        500,
        'Internal Server Error',
        'The service could not answer that request.',
      )
    }
  }
}
