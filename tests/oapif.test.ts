import { afterAll, beforeAll, expect, it } from 'vitest'

import {
  COLLECTION_BY_ID_SQL,
  COLLECTIONS_OF_PROJECT_SQL,
  createOapifService,
  parseBbox,
  parseBasicAuth,
  parseDatetime,
} from '../backend/auth/oapifCore.mjs'
import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'

// The OGC API – Features service, request by request, on the real schema:
// who gets to see what, which rows a collection serves, and how consumers
// can ask for them.

let fixture: TestFixture
let handle: ReturnType<typeof createOapifService>
const logged: string[] = []

const project = {
  a: '10000000-0000-7000-8000-000000000001',
  b: '10000000-0000-7000-8000-000000000002',
}
const subprojectOfB = '20000000-0000-7000-8000-000000000002'
const place = {
  withoutGeometry: '30000000-0000-7000-8000-000000000005',
  level2: '30000000-0000-7000-8000-000000000003',
  ofB: '30000000-0000-7000-8000-000000000004',
}
const check = {
  volunteer: '31000000-0000-7000-8000-000000000002',
  field: '31000000-0000-7000-8000-000000000003',
}
const layer = {
  upload: '71000000-0000-7000-8000-000000000001',
  places1: '71000000-0000-7000-8000-000000000002',
  places2: '71000000-0000-7000-8000-000000000003',
  checks2: '71000000-0000-7000-8000-000000000004',
  area: '71000000-0000-7000-8000-000000000005',
  placesOfB: '71000000-0000-7000-8000-000000000006',
}
const publication = {
  upload: '72000000-0000-7000-8000-000000000001',
  places1: '72000000-0000-7000-8000-000000000002',
  places2: '72000000-0000-7000-8000-000000000003',
  checks2: '72000000-0000-7000-8000-000000000004',
  area: '72000000-0000-7000-8000-000000000005',
  lost: '72000000-0000-7000-8000-000000000006',
  none: '72000000-0000-7000-8000-000000000007',
  broken: '72000000-0000-7000-8000-000000000008',
  ofB: '72000000-0000-7000-8000-000000000009',
}
const uploaded = [
  '73000000-0000-7000-8000-000000000001',
  '73000000-0000-7000-8000-000000000002',
  '73000000-0000-7000-8000-000000000003',
]
const list = '50000000-2222-4000-8000-000000000001'

/** the app keeps every geometry a WGS 84 collection, even a single point */
const point = (x: number, y: number) =>
  `ST_ForceCollection(ST_SetSRID(ST_MakePoint(${x}, ${y}), 4326))`
const line = (from: [number, number], to: [number, number]) =>
  `ST_ForceCollection(ST_SetSRID(ST_MakeLine(ST_MakePoint(${from[0]}, ${from[1]}), ST_MakePoint(${to[0]}, ${to[1]})), 4326))`

const credentials: Record<string, { secret: string; projectId: string }> = {
  'user-a': { secret: 'secret-a', projectId: project.a },
  'user-b': { secret: 'secret-b', projectId: project.b },
}

type Get = {
  auth?: 'a' | 'b' | 'none' | 'wrong'
  acceptLanguage?: string
  accept?: string
}
const basic = (auth: NonNullable<Get['auth']>) => {
  if (auth === 'none') return undefined
  const name = auth === 'b' ? 'user-b' : 'user-a'
  const secret =
    auth === 'b' ? 'secret-b'
    : auth === 'wrong' ? 'nope'
    : 'secret-a'
  return `Basic ${btoa(`${name}:${secret}`)}`
}
const get = async (
  path: string,
  { auth = 'a', acceptLanguage, accept }: Get = {},
) => {
  const response = await handle({
    method: 'GET',
    path: path.split('?')[0]!,
    searchParams: new URLSearchParams(path.split('?')[1] ?? ''),
    headers: { authorization: basic(auth), acceptLanguage, accept },
  })
  return { response, body: await response.json() }
}
const itemsPath = (id: string) => `/collections/${id}/items`

beforeAll(async () => {
  fixture = await createTestDb()
  const { db } = fixture
  const place1 = fixture.ids.place
  await db.exec(`
    UPDATE projects SET name = 'Demo', geometry = ST_Multi(ST_MakeEnvelope(7, 46, 9, 48, 4326))
      WHERE project_id = '${project.a}';

    -- another place on level 1, without a geometry: nothing to serve
    INSERT INTO places (place_id, subproject_id, name) VALUES
      ('${place.withoutGeometry}', '${fixture.ids.subproject}', 'No geometry');
    -- a place on level 2 under the first place
    INSERT INTO places (place_id, parent_id, level, name, geometry) VALUES
      ('${place.level2}', '${place1}', 2, 'Part',
        ST_ForceCollection(ST_SetSRID(ST_MakeEnvelope(7.6, 46.6, 7.7, 46.7, 4326), 4326)));

    -- two checks on that place, of two kinds
    INSERT INTO checks (check_id, place_id, date, data, geometry) VALUES
      ('${check.volunteer}', '${place.level2}', '2019-05-01',
        '{"typ": "Freiwilligen-Kontrolle", "count": 2}', ${point(7.5, 46.5)}),
      ('${check.field}', '${place.level2}', '2020-05-01',
        '{"typ": "Feld-Kontrolle"}', ${line([8, 47], [8.1, 47.1])});

    -- the kind is a list: its values are their own labels
    INSERT INTO lists (list_id, project_id, name, value_type) VALUES
      ('${list}', '${project.a}', 'Kontrolle', 'text');
    INSERT INTO fields (name, level, list_id, project_id, table_name) VALUES
      ('typ', 2, '${list}', '${project.a}', 'checks'),
      ('count', 2, NULL, '${project.a}', 'checks');
    INSERT INTO list_values (list_id, value_text) VALUES
      ('${list}', 'Freiwilligen-Kontrolle'),
      ('${list}', 'Feld-Kontrolle');

    -- another project, with a place and a publication of its own
    INSERT INTO projects (project_id, name) VALUES ('${project.b}', 'Other');
    INSERT INTO subprojects (subproject_id, project_id, name)
      VALUES ('${subprojectOfB}', '${project.b}', 'Other part');
    INSERT INTO places (place_id, subproject_id, name, geometry) VALUES
      ('${place.ofB}', '${subprojectOfB}', 'Elsewhere', ${point(20, 50)});

    INSERT INTO vector_layers (vector_layer_id, project_id, type, own_table, own_table_level, properties,
                               point_count, line_count, polygon_count) VALUES
      ('${layer.upload}', '${project.a}', 'upload', NULL, NULL,
        '["Name", "art", "id", "nested"]', 2, 1, 0),
      ('${layer.places1}', '${project.a}', 'own', 'places', 1, NULL, NULL, NULL, NULL),
      ('${layer.places2}', '${project.a}', 'own', 'places', 2, NULL, NULL, NULL, NULL),
      ('${layer.checks2}', '${project.a}', 'own', 'checks', 2, NULL, NULL, NULL, NULL),
      ('${layer.area}', '${project.a}', 'own', 'current_project_area', NULL, NULL, NULL, NULL, NULL),
      ('${layer.placesOfB}', '${project.b}', 'own', 'places', 1, NULL, NULL, NULL, NULL);

    INSERT INTO vector_layer_publications (vector_layer_publication_id, vector_layer_id, label_de, label_en, description, filter, properties) VALUES
      ('${publication.upload}', '${layer.upload}', 'Hochgeladen', 'Uploaded', 'Three features', NULL,
        '["Name", "art", "id_2"]'),
      ('${publication.places1}', '${layer.places1}', 'Orte', 'Places', NULL, NULL, NULL),
      ('${publication.places2}', '${layer.places2}', 'Teile', NULL, NULL, NULL, '[]'),
      ('${publication.checks2}', '${layer.checks2}', 'Freiwilligen-Kontrollen', NULL, NULL,
        '[{"data.typ": {"$eq": "Freiwilligen-Kontrolle"}}]', '["check_id", "data_typ_label", "data_count"]'),
      ('${publication.area}', '${layer.area}', 'Projektfläche', NULL, NULL, NULL, NULL),
      ('${publication.lost}', '${layer.upload}', 'Verloren', NULL, NULL, NULL, '["Name", "gone"]'),
      ('${publication.none}', '${layer.upload}', 'Nichts', NULL, NULL, NULL, '[]'),
      ('${publication.broken}', '${layer.checks2}', 'Kaputt', NULL, NULL, '[{"data.typ": {"$eq": {}}}]', NULL),
      ('${publication.ofB}', '${layer.placesOfB}', 'Anderes', NULL, NULL, NULL, NULL);
  `)
  // the first place: two points, so one MultiPoint
  await db.query(
    `UPDATE places SET geometry = ST_ForceCollection(ST_Collect(
         ST_SetSRID(ST_MakePoint(7, 46), 4326), ST_SetSRID(ST_MakePoint(7.2, 46.2), 4326))),
       data = '{"name": "one"}'
     WHERE place_id = $1`,
    [place1],
  )
  for (const [index, geometry, properties] of [
    [
      0,
      point(6, 45),
      { Name: 'First', art: 'A', id: 'mine', nested: { a: [1, 2] } },
    ],
    [1, line([6, 45], [6.5, 45.5]), { Name: 'Second', art: 'B', id: 'yours' }],
    [2, point(9.5, 47.5), { Name: 'Third', art: 'A', id: 'theirs' }],
  ] as const) {
    // the geometry is an expression of literals, so it goes into the text
    await db.query(
      `INSERT INTO vector_layer_geoms (vector_layer_geom_id, vector_layer_id, geometry, properties)
       VALUES ($1, $2, ${geometry}, $3)`,
      [uploaded[index], layer.upload, JSON.stringify(properties)],
    )
  }

  const query = (text: string, params?: unknown[]) =>
    db.query(text, params as never)
  // the connection of the service's read-only role, as on the server: it
  // sees the tables collections are built from, and none of the configuration
  // (27_oapif.sql grants it no more). A request for one of those fails, as it
  // would there
  const CONFIG_TABLES =
    /\b(fields|lists|list_values_labels|vector_layers|vector_layer_publications|users|project_users|project_roles|accounts)\b/
  const onReader = async (text: string, params?: unknown[]) => {
    if (CONFIG_TABLES.test(text))
      throw Object.assign(
        new Error(
          `permission denied for table (${text.match(CONFIG_TABLES)![0]})`,
        ),
        { code: '42501' },
      )
    return db.query(text, params as never)
  }
  handle = createOapifService({
    baseUrl: 'https://features.example.test/',
    limitDefault: 2,
    withReader: async (fn) =>
      fn({ query: onReader, withBudget: (_milliseconds, inner) => inner() }),
    withConfig: async (fn) => fn(query),
    collectionsOfProject: async (projectId) =>
      (await query(COLLECTIONS_OF_PROJECT_SQL, [projectId])).rows,
    collectionById: async (id) =>
      (await query(COLLECTION_BY_ID_SQL, [id])).rows[0] ?? null,
    lookupCredential: async (username, secret) => {
      const credential = credentials[username]
      return credential?.secret === secret ?
          { projectId: credential.projectId }
        : null
    },
    log: (_error, message) => {
      logged.push(message)
    },
  })
})
afterAll(async () => {
  await fixture?.db.close()
})

// ─── The public documents ──────────────────────────────────────────────────

it('answers the landing page, the conformance classes and the API definition without a credential', async () => {
  const landing = await get('/', { auth: 'none' })
  expect(landing.response.status).toBe(200)
  expect(landing.response.headers.get('Content-Type')).toContain(
    'application/json',
  )
  expect(
    landing.body.links.map((entry: { rel: string; href: string }) => [
      entry.rel,
      entry.href,
    ]),
  ).toEqual([
    ['self', 'https://features.example.test/'],
    ['service-desc', 'https://features.example.test/api'],
    ['conformance', 'https://features.example.test/conformance'],
    ['data', 'https://features.example.test/collections'],
  ])
  // nothing to learn here about who publishes what
  expect(JSON.stringify(landing.body)).not.toMatch(/Demo|Orte|Hochgeladen/)

  const conformance = await get('/conformance', { auth: 'none' })
  expect(conformance.body.conformsTo).toEqual([
    'http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/core',
    'http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/oas30',
    'http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/geojson',
  ])

  const api = await get('/api', { auth: 'none' })
  expect(api.response.headers.get('Content-Type')).toContain('openapi')
  expect(api.body.openapi).toBe('3.0.3')
  expect(Object.keys(api.body.paths)).toEqual([
    '/',
    '/conformance',
    '/collections',
    '/collections/{collectionId}',
    '/collections/{collectionId}/items',
    '/collections/{collectionId}/items/{featureId}',
  ])
  // the parameters are references, as clients read them: GDAL takes a
  // service's page size from #/components/parameters/limit
  const references = JSON.stringify(api.body.paths).match(
    /#\/components\/parameters\/[A-Za-z-]+/g,
  )
  expect(references?.length).toBeGreaterThan(5)
  for (const reference of references ?? [])
    expect(api.body.components.parameters, reference).toHaveProperty(
      reference.split('/').pop()!,
    )
  expect(api.body.components.parameters.limit).toEqual({
    name: 'limit',
    in: 'query',
    description: 'Features per page.',
    // this service's page size is 2, so that paging can be tested
    schema: { type: 'integer', minimum: 1, maximum: 10000, default: 2 },
  })
  expect(api.body.components.securitySchemes).toEqual({
    basic: { type: 'http', scheme: 'basic' },
  })
})

// ─── Credentials ───────────────────────────────────────────────────────────

it('asks for a credential on everything that tells about collections', async () => {
  for (const path of [
    '/collections',
    `/collections/${publication.upload}`,
    itemsPath(publication.upload),
  ]) {
    for (const auth of ['none', 'wrong'] as const) {
      const { response } = await get(path, { auth })
      expect(response.status, `${path} (${auth})`).toBe(401)
      expect(response.headers.get('WWW-Authenticate'), path).toBe(
        'Basic realm="promote-species", charset="UTF-8"',
      )
    }
  }
})

it('parses the Basic header, and nothing else', () => {
  expect(parseBasicAuth(`Basic ${btoa('anne:se:cret')}`)).toEqual({
    username: 'anne',
    secret: 'se:cret',
  })
  for (const header of [
    undefined,
    '',
    'Bearer abc',
    'Basic',
    'Basic !!!',
    `Basic ${btoa('no separator')}`,
  ]) {
    expect(parseBasicAuth(header), String(header)).toBeNull()
  }
})

it('lists a project its own collections, and nobody else’s', async () => {
  const { response, body } = await get('/collections')
  expect(response.status).toBe(200)
  expect(
    body.collections.map((collection: { id: string }) => collection.id).sort(),
  ).toEqual(
    Object.values(publication)
      .filter((id) => id !== publication.ofB)
      .sort(),
  )
  // the other project's publication is not even mentioned
  expect(JSON.stringify(body)).not.toContain(publication.ofB)
  expect(
    (await get('/collections', { auth: 'b' })).body.collections,
  ).toHaveLength(1)

  const places = body.collections.find(
    (collection: { id: string }) => collection.id === publication.places1,
  )
  expect(places).toMatchObject({
    id: publication.places1,
    title: 'Orte',
    itemType: 'feature',
    crs: ['http://www.opengis.net/def/crs/OGC/1.3/CRS84'],
    geometryType: 'MultiPoint',
    extent: { spatial: { bbox: [[7, 46, 7.2, 46.2]] } },
  })
  expect(places.links.map((entry: { rel: string }) => entry.rel)).toEqual([
    'self',
    'items',
  ])
  // an upload takes its geometry type from the layer's counts: points and a line
  expect(
    body.collections.find(
      (collection: { id: string }) => collection.id === publication.upload,
    ),
  ).toMatchObject({
    title: 'Hochgeladen',
    description: 'Three features',
    geometryType: 'GeometryCollection',
    extent: { spatial: { bbox: [[6, 45, 9.5, 47.5]] } },
  })
})

it('titles a collection in the language the client asks for, German as the fallback', async () => {
  // the upload has no French label: German
  const german = await get(`/collections/${publication.upload}`, {
    acceptLanguage: 'fr-CH, fr;q=0.9',
  })
  expect(german.body.title).toBe('Hochgeladen')
  expect(german.body.links.map((entry: { rel: string }) => entry.rel)).toEqual([
    'self',
    'parent',
    'items',
  ])
  expect(
    (
      await get(`/collections/${publication.upload}`, {
        acceptLanguage: 'en-US,en;q=0.9',
      })
    ).body.title,
  ).toBe('Uploaded')
})

it('answers 404, not 403, for a collection of another project', async () => {
  const { response, body } = await get(itemsPath(publication.upload), {
    auth: 'b',
  })
  expect(response.status).toBe(404)
  expect(body.title).toBe('Not Found')
  expect(
    (await get(`/collections/${publication.upload}`, { auth: 'b' })).response
      .status,
  ).toBe(404)
})

it('refuses what it does not serve', async () => {
  expect((await get('/nope')).response.status).toBe(404)
  expect((await get('/collections/not-a-uuid')).response.status).toBe(404)
  expect(
    (await get(`/collections/${crypto.randomUUID()}`)).response.status,
  ).toBe(404)
  expect(
    (
      await handle({
        method: 'POST',
        path: itemsPath(publication.upload),
        searchParams: new URLSearchParams(),
        headers: { authorization: basic('a') },
      })
    ).status,
  ).toBe(405)
  expect((await get('/collections?f=html')).response.status).toBe(406)
  expect((await get('/collections?f=xml')).response.status).toBe(400)
  expect(
    (await get('/collections', { accept: 'text/html' })).response.status,
  ).toBe(406)
  expect(
    (await get('/collections', { accept: 'text/html,application/json' }))
      .response.status,
  ).toBe(200)
  expect((await get('/collections', { accept: '*/*' })).response.status).toBe(
    200,
  )
})

// ─── Features ──────────────────────────────────────────────────────────────

it('serves an upload layer with the properties the designer chose, in geometries a GIS can use', async () => {
  const { response, body } = await get(itemsPath(publication.upload))
  expect(response.status).toBe(200)
  expect(response.headers.get('Content-Type')).toContain('application/geo+json')
  // a URI in angle brackets: the grammar of OGC API - Features Part 2
  expect(response.headers.get('Content-Crs')).toBe(
    '<http://www.opengis.net/def/crs/OGC/1.3/CRS84>',
  )
  expect(body.type).toBe('FeatureCollection')
  // a collection of one geometry is that geometry
  expect(
    body.features.map(
      (feature: { geometry: { type: string } }) => feature.geometry.type,
    ),
  ).toEqual(['Point', 'LineString'])
  expect(body.features[0]).toEqual({
    type: 'Feature',
    id: uploaded[0],
    geometry: { type: 'Point', coordinates: [6, 45] },
    // in the chosen order; "id" stays reserved, so the key moved to id_2
    properties: { Name: 'First', art: 'A', id_2: 'mine' },
  })
  expect(body).toMatchObject({ numberReturned: 2, numberMatched: 3 })
  expect(
    body.links.map((entry: { rel: string; href: string }) => [
      entry.rel,
      entry.href,
    ]),
  ).toEqual([
    ['self', `https://features.example.test${itemsPath(publication.upload)}`],
    [
      'next',
      `https://features.example.test${itemsPath(publication.upload)}?offset=2`,
    ],
  ])
})

it('pages with limit and offset, as the next link says', async () => {
  const next = await get(`${itemsPath(publication.upload)}?offset=2`)
  expect(next.body.numberReturned).toBe(1)
  // the count runs on the first page only
  expect(next.body.numberMatched).toBeUndefined()
  expect(next.body.links.map((entry: { rel: string }) => entry.rel)).toEqual([
    'self',
  ])

  const page = await get(`${itemsPath(publication.upload)}?limit=1&offset=1`)
  expect(page.body.features[0].id).toBe(uploaded[1])
  expect(page.body.links[1].href).toContain('limit=1&offset=2')
})

it('serves only rows with a geometry, each level of its own', async () => {
  const level1 = await get(itemsPath(publication.places1))
  expect(level1.body.numberMatched).toBe(1)
  expect(level1.body.features[0]).toMatchObject({
    id: fixture.ids.place,
    geometry: {
      type: 'MultiPoint',
      coordinates: [
        [7, 46],
        [7.2, 46.2],
      ],
    },
    // "name" is the place's own column; the data key of the same name is no defined field
    properties: { name: null, subproject_id_label: 'Test Subproject' },
  })
  // the other project's place is not in it, whatever its geometry
  expect(JSON.stringify(level1.body)).not.toContain(place.ofB)

  const level2 = await get(itemsPath(publication.places2))
  expect(
    level2.body.features.map((feature: { id: string }) => feature.id),
  ).toEqual([place.level2])
  expect(level2.body.features[0].geometry.type).toBe('Polygon')
  // nothing chosen: no properties at all
  expect(level2.body.features[0].properties).toEqual({})
})

it('serves the rows the published filter selected, with their labels', async () => {
  const { body } = await get(itemsPath(publication.checks2))
  expect(body.numberMatched).toBe(1)
  expect(body.features[0]).toMatchObject({
    id: check.volunteer,
    geometry: { type: 'Point', coordinates: [7.5, 46.5] },
    properties: {
      check_id: check.volunteer,
      data_typ_label: 'Freiwilligen-Kontrolle',
      data_count: 2,
    },
  })
  // a consumer can only narrow: the other kind stays out
  expect(
    (await get(`${itemsPath(publication.checks2)}?data_count=2`)).body
      .numberMatched,
  ).toBe(1)
  expect(
    (await get(`${itemsPath(publication.checks2)}?data_typ_label=Nicht`)).body
      .numberMatched,
  ).toBe(0)
})

it('serves validated rows only where the publication says so, each by its own state', async () => {
  const validatedOnly = '72000000-0000-7000-8000-000000000010'
  const all = '72000000-0000-7000-8000-000000000011'
  const { db } = fixture
  await db.exec(`
    INSERT INTO vector_layer_publications (vector_layer_publication_id, vector_layer_id, label_de, validated_only)
    VALUES ('${validatedOnly}', '${layer.checks2}', 'Validierte Kontrollen', TRUE),
           ('${all}', '${layer.checks2}', 'Alle Kontrollen', FALSE);
  `)
  const ids = async (id: string) =>
    (await get(`${itemsPath(id)}?limit=10`)).body.features
      .map((feature: { id: string }) => feature.id)
      .sort()
  try {
    // outside validation counts as validated; pending is left out, and a
    // pending place does not hide its checks
    await db.exec(`
      UPDATE places SET validation_state = 'to_validate' WHERE place_id = '${place.level2}';
      UPDATE checks SET validation_state = NULL WHERE check_id = '${check.volunteer}';
      UPDATE checks SET validation_state = 'returned' WHERE check_id = '${check.field}';
    `)
    expect(await ids(validatedOnly)).toEqual([check.volunteer])
    expect(await ids(all)).toEqual([check.field, check.volunteer].sort())

    await db.exec(`
      UPDATE checks SET validation_state = 'validated' WHERE check_id = '${check.field}';
      UPDATE checks SET validation_state = 'to_validate' WHERE check_id = '${check.volunteer}';
    `)
    expect(await ids(validatedOnly)).toEqual([check.field])
  } finally {
    await db.exec(`
      DELETE FROM vector_layer_publications
        WHERE vector_layer_publication_id IN ('${validatedOnly}', '${all}');
      UPDATE places SET validation_state = NULL WHERE place_id = '${place.level2}';
      UPDATE checks SET validation_state = NULL
        WHERE check_id IN ('${check.volunteer}', '${check.field}');
    `)
  }
})

it('lets consumers filter, sort and ask by box and time', async () => {
  const path = itemsPath(publication.upload)
  const names = (body: { features: { properties: { Name: string } }[] }) =>
    body.features.map((feature) => feature.properties.Name)

  const filtered = await get(`${path}?art=A`)
  expect(filtered.body.numberMatched).toBe(2)
  expect(names(filtered.body)).toEqual(['First', 'Third'])

  const sorted = await get(`${path}?sortby=-Name&limit=10`)
  expect(names(sorted.body)).toEqual(['Third', 'Second', 'First'])

  // only what meets the box
  expect((await get(`${path}?bbox=6,45,6.6,45.6`)).body.numberMatched).toBe(2)

  // datetime is the row's updated_at: everything since 2000, nothing before
  expect((await get(`${path}?datetime=2000-01-01/..`)).body.numberMatched).toBe(
    3,
  )
  expect((await get(`${path}?datetime=../2000-01-01`)).body.numberMatched).toBe(
    0,
  )
})

it('refuses parameters it does not know, and values it cannot take', async () => {
  const path = itemsPath(publication.upload)
  const unknown = await get(`${path}?unknown=1`)
  expect(unknown.response.status).toBe(400)
  expect(unknown.body.detail).toContain('"unknown"')
  // a property the publication leaves out is no parameter either
  expect((await get(`${path}?nested=%7B%7D`)).response.status).toBe(400)
  for (const query of [
    'limit=0',
    'limit=10001',
    'limit=abc',
    'offset=-1',
    'bbox=1,2,3',
    'bbox=181,0,182,1',
    'bbox=5,5,4,6',
    'bbox=1,2,3,4&bbox-crs=EPSG:2056',
    'datetime=yesterday',
    'datetime=2019-13-01',
    'datetime=2020-01-01/2020-01-02/2020-01-03',
    'datetime=../..',
    'sortby=nope',
  ]) {
    const { response, body: problem } = await get(`${path}?${query}`)
    expect(response.status, query).toBe(400)
    expect(problem.detail, query).toBeTypeOf('string')
  }
})

it('serves one feature, and nothing for an id it does not have', async () => {
  const { response, body } = await get(
    `${itemsPath(publication.upload)}/${uploaded[1]}`,
  )
  expect(response.status).toBe(200)
  expect(body).toMatchObject({
    type: 'Feature',
    id: uploaded[1],
    geometry: { type: 'LineString' },
  })
  // a feature of another collection, or none at all
  expect(
    (await get(`${itemsPath(publication.upload)}/${place.level2}`)).response
      .status,
  ).toBe(404)
  expect(
    (await get(`${itemsPath(publication.upload)}/abc`)).response.status,
  ).toBe(404)
})

it("serves the project's area as one feature", async () => {
  const { body } = await get(itemsPath(publication.area))
  expect(body.numberMatched).toBe(1)
  expect(body.features[0]).toMatchObject({
    id: project.a,
    geometry: { type: 'MultiPolygon' },
    properties: { project_id: project.a, name: 'Demo' },
  })
  expect(body.features[0].properties).not.toHaveProperty('account_id')
})

it('keeps a property the layer lost as null, and serves none when the designer chose none', async () => {
  const lost = await get(itemsPath(publication.lost))
  expect(lost.body.numberMatched).toBe(3)
  expect(lost.body.features[0].properties).toEqual({
    Name: 'First',
    gone: null,
  })
  const none = await get(itemsPath(publication.none))
  expect(none.body.features[0].properties).toEqual({})
  // a lost property is still a parameter, matching nothing
  expect(
    (await get(`${itemsPath(publication.lost)}?gone=x`)).body.numberMatched,
  ).toBe(0)
})

it('stops a collection whose published filter does not compile, instead of opening it', async () => {
  const { response, body } = await get(itemsPath(publication.broken))
  expect(response.status).toBe(500)
  expect(body.detail).toContain('does not compile')
  expect(logged.some((message) => message.includes('does not compile'))).toBe(
    true,
  )
})

// ─── What is nice to have ──────────────────────────────────────────────────

it('answers without the count and the extent when they take too long', async () => {
  const canceling = Object.assign(
    new Error('canceling statement due to statement timeout'),
    {
      code: '57014',
    },
  )
  const slow = createOapifService({
    baseUrl: 'https://features.example.test',
    limitDefault: 10,
    withReader: async (fn) =>
      fn({
        query: (text: string, params?: unknown[]) =>
          fixture.db.query(text, params as never),
        withBudget: () => Promise.reject(canceling),
      }),
    collectionsOfProject: async (projectId) =>
      (await fixture.db.query(COLLECTIONS_OF_PROJECT_SQL, [projectId])).rows,
    collectionById: async (id) =>
      (await fixture.db.query(COLLECTION_BY_ID_SQL, [id])).rows[0] ?? null,
    lookupCredential: async () => ({ projectId: project.a }),
  })
  const call = async (path: string) => {
    const response = await slow({
      method: 'GET',
      path,
      searchParams: new URLSearchParams(),
      headers: { authorization: basic('a') },
    })
    return { response, body: await response.json() }
  }
  const features = await call(itemsPath(publication.upload))
  expect(features.response.status).toBe(200)
  expect(features.body.numberReturned).toBe(3)
  expect(features.body.numberMatched).toBeUndefined()
  const described = await call(`/collections/${publication.upload}`)
  expect(described.body).not.toHaveProperty('extent')
})

// ─── The parsers ───────────────────────────────────────────────────────────

it('reads a bbox in CRS84', () => {
  const search = (query: string) => new URLSearchParams(query)
  expect(parseBbox(search(''))).toEqual({})
  expect(parseBbox(search('bbox=5.5,46,10.5,48'))).toEqual({
    bbox: [5.5, 46, 10.5, 48],
  })
  expect(
    parseBbox(
      search(
        'bbox=5,46,10,48,0,100&bbox-crs=http://www.opengis.net/def/crs/OGC/1.3/CRS84',
      ),
    ),
  ).toEqual({ bbox: [5, 46, 10, 48] })
  expect(parseBbox(search('bbox=1e1,46,11,48'))).toEqual({
    bbox: [10, 46, 11, 48],
  })
  expect(parseBbox(search('bbox=1,2,3'))).toHaveProperty('error')
  expect(parseBbox(search('bbox=1,2,3,4&bbox-crs=EPSG:2056'))).toHaveProperty(
    'error',
  )
})

it('reads datetime: instants and intervals, a date as all of its day, month or year', () => {
  const search = (query: string) => new URLSearchParams(query)
  expect(parseDatetime(search(''))).toEqual({})
  expect(parseDatetime(search('datetime=2019'))).toEqual({
    from: { text: '2019', day: true },
    until: { text: '2020', day: true },
  })
  expect(parseDatetime(search('datetime=2019-05'))).toEqual({
    from: { text: '2019-05', day: true },
    until: { text: '2019-06', day: true },
  })
  expect(parseDatetime(search('datetime=2019-12-31'))).toEqual({
    from: { text: '2019-12-31', day: true },
    until: { text: '2020-01-01', day: true },
  })
  expect(parseDatetime(search('datetime=2019-05-01T10:00:00Z'))).toMatchObject({
    from: { text: '2019-05-01T10:00:00Z', day: false },
    until: { text: '2019-05-01T10:00:00Z', day: false },
    exact: true,
  })
  // a date ends an interval with its last moment; a timestamp with itself
  expect(parseDatetime(search('datetime=../2019-12-31'))).toEqual({
    from: null,
    until: { text: '2020-01-01', day: true },
    untilInclusive: false,
  })
  expect(
    parseDatetime(search('datetime=2019-01-01T00:00:00Z/..')),
  ).toMatchObject({
    from: { text: '2019-01-01T00:00:00Z', day: false },
    until: null,
  })
  expect(
    parseDatetime(search('datetime=2019-01-01/2019-05-01T10:00:00Z')),
  ).toMatchObject({
    until: { text: '2019-05-01T10:00:00Z', day: false },
    untilInclusive: true,
  })
  for (const invalid of [
    'yesterday',
    '2019-13-01',
    '2019-02-30',
    '2020-01-01/2020-01-02/2020-01-03',
    '..',
    '../..',
    '2019-01-01/noon',
  ]) {
    expect(
      parseDatetime(search(`datetime=${invalid}`)),
      invalid,
    ).toHaveProperty('error')
  }
})
