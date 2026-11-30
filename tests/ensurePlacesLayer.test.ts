import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { v7 as uuidv7 } from 'uuid'

/**
 * Creating a place ensures the places layer of its level — the first level's
 * always (it is the base), the second's only while that place level is
 * configured: the rule (own_vector_layers_needed) removes places_2 the
 * moment its level is gone, see ownVectorLayers.test.ts.
 */

type Db = Awaited<
  ReturnType<typeof import('./helpers/createTestDb.ts').createTestDb>
>['db']
type StoreModule = typeof import('../src/store.ts')
type EnsureModule = typeof import('../src/modules/ensurePlacesLayer.ts')

let client: Db
let projectId: string
let store: StoreModule
let ensurePlacesLayer: EnsureModule['ensurePlacesLayer']
let setSpy: ReturnType<typeof vi.spyOn>

// the operations queued since the spy was (re)created
const queued = () =>
  setSpy.mock.calls
    .filter(([atom]) => atom === store.addOperationAtom)
    .map(([, operation]) => operation as { table: string })

const placesLayers = async () =>
  (
    await client.query<{ name: string | null }>(
      `SELECT name FROM vector_layers
        WHERE project_id = $1 AND own_table = 'places'
        ORDER BY name`,
      [projectId],
    )
  ).rows.map((row) => row.name)

// a place level as a fixture brings it: under electric.syncing
const addPlaceLevel = async (level: 1 | 2) => {
  await client.transaction(async (tx) => {
    await tx.exec("SET LOCAL electric.syncing = 'true'")
    await tx.query(
      `INSERT INTO place_levels (place_level_id, project_id, level)
       VALUES ($1, $2, $3)`,
      [uuidv7(), projectId, level],
    )
  })
}

beforeAll(async () => {
  const { createTestDb } = await import('./helpers/createTestDb.ts')
  const fixture = await createTestDb([
    '08_syncIgnoreDuplicateInsertTriggers.sql',
  ])
  client = fixture.db
  projectId = fixture.ids.project
  store = await import('../src/store.ts')
  ;({ ensurePlacesLayer } = await import('../src/modules/ensurePlacesLayer.ts'))
}, 120_000)

beforeEach(async () => {
  store.store.set(store.pgliteDbAtom, client)
  store.store.set(store.operationsQueueAtom, [])
  setSpy = vi.spyOn(store.store, 'set')
  // the project as a fixture brings it: no place levels, no places layers
  await client.transaction(async (tx) => {
    await tx.exec("SET LOCAL electric.syncing = 'true'")
    await tx.query('DELETE FROM place_levels WHERE project_id = $1', [
      projectId,
    ])
    await tx.query(
      `DELETE FROM vector_layers WHERE project_id = $1 AND own_table = 'places'`,
      [projectId],
    )
  })
})

afterEach(() => {
  setSpy.mockRestore()
})

afterAll(async () => {
  await client?.close()
})

describe('ensurePlacesLayer', () => {
  it('builds the first level’s places layer — before any level is configured', async () => {
    expect(await ensurePlacesLayer(projectId, 1)).toEqual(expect.any(String))
    expect(await placesLayers()).toEqual(['places_1'])

    // again is free
    expect(await ensurePlacesLayer(projectId, 1)).toEqual(expect.any(String))
    expect(await placesLayers()).toEqual(['places_1'])
  })

  it('builds the second level’s places layer while that level is configured', async () => {
    await addPlaceLevel(2)

    expect(await ensurePlacesLayer(projectId, 2)).toEqual(expect.any(String))
    expect(await placesLayers()).toEqual(['places_2'])
    // the layer and its display, as queued operations
    expect(queued().map((operation) => operation.table)).toEqual([
      'vector_layers',
      'vector_layer_displays',
    ])
  })

  it('builds none for a second level that is not configured — and queues nothing', async () => {
    expect(await ensurePlacesLayer(projectId, 2)).toBeNull()
    expect(await placesLayers()).toEqual([])
    expect(queued()).toEqual([])
  })
})
