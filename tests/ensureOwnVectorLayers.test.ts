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
 * A project that came in under electric.syncing — a fixture, a seed, an
 * import — has no own vector layers: the server triggers that make them skip
 * those writes. Places got a layer when the first place was created; checks
 * and actions had none to draw from. The client now completes the set by the
 * triggers' rules (dev-documentation.md §9).
 *
 * Two in-memory Postgres stand in for the two sides, as in
 * vectorLayerDisplaysCreation.test.ts: the client's database (the app's
 * schema and triggers, as PGlite runs them) and the server's (plus the
 * write-permission triggers and apply_operations, which applies the client's
 * queued operations the way PostgREST does).
 */

type Db = Awaited<
  ReturnType<typeof import('./helpers/createTestDb.ts').createTestDb>
>['db']
type StoreModule = typeof import('../src/store.ts')
type EnsureModule = typeof import('../src/modules/ensureOwnVectorLayers.ts')
type ServerLayer =
  import('../src/modules/fetchServerVectorLayers.ts').ServerVectorLayer
// what addOperationAtom is called with: the operation without id and time
type Operation = {
  table: string
  operation: string
  draft?: Record<string, unknown>
}

const WRITER = '00000000-0000-7000-8000-000000000002' // write-all in the fixture
const READER = '00000000-0000-7000-8000-000000000001' // read-all
const STRANGER = '00000000-0000-7000-8000-000000000005' // a role on one place only
const claimsOf = (userId: string) =>
  `SET request.jwt.claims = '{"role":"app_user","user_id":"${userId}"}';`
const OBSERVATION_IMPORT = '00000000-0000-7000-8000-0000000000aa'

let client: Db
let server: Db
let projectId: string
let placeId: string
let subprojectId: string
let store: StoreModule
let ensureOwnVectorLayers: EnsureModule['ensureOwnVectorLayers']
let removeOrphanOwnVectorLayers: EnsureModule['removeOrphanOwnVectorLayers']
let setSpy: ReturnType<typeof vi.spyOn>

// the operations queued since the spy was (re)created, oldest first
const queued = (): Operation[] =>
  setSpy.mock.calls
    .filter(([atom]) => atom === store.addOperationAtom)
    .map(([, operation]) => operation as Operation)

type OwnLayerRow = {
  vector_layer_id: string
  name: string | null
  own_table: string | null
  own_table_level: number | null
  displays: number
}

const ownLayersOf = async (db: Db) =>
  (
    await db.query<OwnLayerRow>(
      `SELECT vl.vector_layer_id::text AS vector_layer_id, vl.name, vl.own_table, vl.own_table_level,
              (SELECT count(*)::int FROM vector_layer_displays d WHERE d.vector_layer_id = vl.vector_layer_id) AS displays
       FROM vector_layers vl
       WHERE vl.project_id = $1 AND vl.type = 'own'
       ORDER BY vl.name`,
      [projectId],
    )
  ).rows

const layerNamesOf = async (db: Db) =>
  (await ownLayersOf(db)).map((row) => row.name)

// the server's layers with their displays, as fetchServerVectorLayers reads
// them: here straight from the server's database
const serverLayers = async (): Promise<ServerLayer[]> =>
  (
    await server.query<ServerLayer>(
      `SELECT vl.vector_layer_id, vl.project_id, vl.name, vl.type, vl.own_table, vl.own_table_level,
              coalesce(
                (SELECT json_agg(json_build_object('vector_layer_display_id', d.vector_layer_display_id))
                 FROM vector_layer_displays d WHERE d.vector_layer_id = vl.vector_layer_id),
                '[]') AS vector_layer_displays
       FROM vector_layers vl`,
    )
  ).rows

const ensure = (userId: string | null, readServer = serverLayers) =>
  ensureOwnVectorLayers([projectId], userId, readServer)

// the server applies what the client queued: "status: rows" per operation
const applyOnServer = async (operations: Operation[]) =>
  (
    await server.query<{ status: string; detail: string }>(
      `SELECT * FROM apply_operations($1::jsonb)`,
      [
        JSON.stringify(
          operations.map((operation) => ({
            ...operation,
            time: '2026-11-24T12:00:00Z',
          })),
        ),
      ],
    )
  ).rows.map((row) => `${row.status}: ${row.detail}`)

// what becomes of the queue in the app: the server applies it and it empties.
// Until then the project's layers count as pending and are left alone
const flush = async () => {
  const results = applyOnServer(queued())
  store.store.set(store.operationsQueueAtom, [])
  return results
}

// a place level as a fixture writes it: under electric.syncing, so the
// client's trigger makes no level-2 layers of its own
const addPlaceLevel = async (
  level: 1 | 2,
  flags: { observations?: boolean; actions?: boolean; checks?: boolean } = {},
) => {
  await client.transaction(async (tx) => {
    await tx.exec("SET LOCAL electric.syncing = 'true'")
    await tx.query(
      `INSERT INTO place_levels (place_level_id, project_id, level, observations, actions, checks)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        uuidv7(),
        projectId,
        level,
        flags.observations ?? false,
        flags.actions ?? false,
        flags.checks ?? false,
      ],
    )
  })
}

// a place level with actions and checks on: the level-1 layers the tests
// below look at layer by layer
const addLevel1WithActionsAndChecks = () =>
  addPlaceLevel(1, { actions: true, checks: true })

// what the place level form does when a table is switched on: a local write,
// queued for the server. Level 1: no trigger makes that level's layers, the
// provider alone does
const switchOn = (column: 'actions' | 'checks' | 'observations') =>
  client.query(
    `UPDATE place_levels SET "${column}" = true WHERE project_id = $1 AND level = 1`,
    [projectId],
  )

const addObservation = async () => {
  await client.transaction(async (tx) => {
    await tx.exec("SET LOCAL electric.syncing = 'true'")
    await tx.query(
      `INSERT INTO observation_imports (observation_import_id, subproject_id, name) VALUES ($1, $2, 'test')`,
      [OBSERVATION_IMPORT, subprojectId],
    )
    await tx.query(
      `INSERT INTO observations (observation_id, observation_import_id, place_id) VALUES ($1, $2, $3)`,
      [uuidv7(), OBSERVATION_IMPORT, placeId],
    )
  })
}

beforeAll(async () => {
  const { createTestDb } = await import('./helpers/createTestDb.ts')
  const [clientFixture, serverFixture] = await Promise.all([
    createTestDb(['08_syncIgnoreDuplicateInsertTriggers.sql']),
    createTestDb([
      '12_writePermissionTriggers.sql',
      '14_applyOperations.sql',
      // the write check on a layer's displays, which a display of an unknown
      // layer fails — with the message of a missing write permission
      '20_importVectorFeatures.sql',
    ]),
  ])
  client = clientFixture.db
  server = serverFixture.db
  projectId = clientFixture.ids.project
  placeId = clientFixture.ids.place
  subprojectId = clientFixture.ids.subproject
  store = await import('../src/store.ts')
  ;({ ensureOwnVectorLayers, removeOrphanOwnVectorLayers } =
    await import('../src/modules/ensureOwnVectorLayers.ts'))
  // on the server every write is an app user's
  await server.exec(claimsOf(WRITER))
})

beforeEach(async () => {
  store.store.set(store.pgliteDbAtom, client)
  store.store.set(store.operationsQueueAtom, [])
  setSpy = vi.spyOn(store.store, 'set')
  // the project as a fixture brings it, on both sides: no own layers, no
  // place levels, no observations
  for (const db of [client, server]) {
    await db.transaction(async (tx) => {
      await tx.exec("SET LOCAL electric.syncing = 'true'")
      await tx.query(
        'DELETE FROM observation_imports WHERE observation_import_id = $1',
        [OBSERVATION_IMPORT],
      )
      await tx.query('DELETE FROM place_levels WHERE project_id = $1', [
        projectId,
      ])
      await tx.query(
        `DELETE FROM vector_layers WHERE project_id = $1 AND type = 'own'`,
        [projectId],
      )
    })
  }
})

afterEach(() => {
  setSpy.mockRestore()
})

afterAll(async () => {
  await client?.close()
  await server?.close()
})

describe('ensureOwnVectorLayers', () => {
  it("builds a project's places layer before any level is configured — and nothing else", async () => {
    expect(await ensure(WRITER)).toBe(1)
    expect(await layerNamesOf(client)).toEqual(['places_1'])
    expect(
      queued()
        .filter((operation) => operation.table === 'vector_layers')
        .map((operation) => [
          operation.draft?.name,
          operation.draft?.own_table,
          operation.draft?.own_table_level,
        ]),
    ).toEqual([['places_1', 'places', 1]])
  })

  it("builds a table's layers only for the place levels that have it on", async () => {
    // as apflora: observations at both levels, actions at the second — and
    // no actions or checks layer at the first, whatever the table holds
    await addPlaceLevel(1, { observations: true })
    await addPlaceLevel(2, { observations: true, actions: true })

    expect(await ensure(WRITER)).toBe(3)
    expect(await layerNamesOf(client)).toEqual([
      'actions_2',
      'places_1',
      'places_2',
    ])
  })

  it("builds a table's layer when a place level switches it on", async () => {
    await addPlaceLevel(1, { actions: true })
    await ensure(WRITER)
    await flush()
    setSpy.mockClear()
    expect(await layerNamesOf(client)).toEqual(['actions_1', 'places_1'])

    await switchOn('checks')

    expect(await ensure(WRITER)).toBe(1)
    expect(await layerNamesOf(client)).toEqual([
      'actions_1',
      'checks_1',
      'places_1',
    ])
    // one display, both as queued operations
    expect(queued().map((operation) => operation.table)).toEqual([
      'vector_layers',
      'vector_layer_displays',
    ])
    expect(
      queued()
        .filter((operation) => operation.table === 'vector_layers')
        .map((operation) => [
          operation.draft?.name,
          operation.draft?.own_table,
          operation.draft?.own_table_level,
        ]),
    ).toEqual([['checks_1', 'checks', 1]])
  })

  it('gives a project that came in under electric.syncing the layers its place level activates', async () => {
    await addLevel1WithActionsAndChecks()

    expect(await ensure(WRITER)).toBe(3)
    expect(await layerNamesOf(client)).toEqual([
      'actions_1',
      'checks_1',
      'places_1',
    ])
    // one display each, both as queued operations
    expect((await ownLayersOf(client)).map((row) => row.displays)).toEqual([
      1, 1, 1,
    ])
    expect(queued().map((operation) => operation.table)).toEqual([
      'vector_layers',
      'vector_layer_displays',
      'vector_layers',
      'vector_layer_displays',
      'vector_layers',
      'vector_layer_displays',
    ])
    expect(
      queued()
        .filter((operation) => operation.table === 'vector_layers')
        .map((operation) => [
          operation.draft?.name,
          operation.draft?.own_table,
          operation.draft?.own_table_level,
        ]),
    ).toEqual([
      ['places_1', 'places', 1],
      ['actions_1', 'actions', 1],
      ['checks_1', 'checks', 1],
    ])
  })

  it('adds the level-2 layers once that place level exists and has the tables switched on', async () => {
    await ensure(WRITER)
    expect(await layerNamesOf(client)).toEqual(['places_1'])
    await flush()

    await addPlaceLevel(2, { actions: true })
    expect(await ensure(WRITER)).toBe(2)
    expect(await layerNamesOf(client)).toEqual([
      'actions_2',
      'places_1',
      'places_2',
    ])
  })

  it('reaches the server as queued operations, with one display per layer there too', async () => {
    await addPlaceLevel(2, { actions: true, checks: true })
    await ensure(WRITER)

    // places_1, places_2, actions_2 and checks_2
    const operations = queued()
    expect(operations).toHaveLength(8)
    expect(await applyOnServer(operations)).toEqual(
      Array(8).fill('applied: 1 rows'),
    )
    expect(await ownLayersOf(server)).toEqual(await ownLayersOf(client))
    expect((await ownLayersOf(server)).map((row) => row.displays)).toEqual(
      Array(4).fill(1),
    )
  })

  it('is free to run again: nothing is queued twice', async () => {
    await ensure(WRITER)
    setSpy.mockClear()

    expect(await ensure(WRITER)).toBe(0)
    expect(queued()).toEqual([])
  })

  it('gives a layer that reached the server without its display its display', async () => {
    await addLevel1WithActionsAndChecks()
    await ensure(WRITER)
    await flush()
    // the layer's operation was flushed, the display's was not: the client
    // closed between the two batches
    const checks1 = (await ownLayersOf(client)).find(
      (row) => row.name === 'checks_1',
    )!
    for (const db of [client, server]) {
      await db.query(
        'DELETE FROM vector_layer_displays WHERE vector_layer_id = $1',
        [checks1.vector_layer_id],
      )
    }
    setSpy.mockClear()

    expect(await ensure(WRITER)).toBe(0)
    const operations = queued()
    expect(
      operations.map((operation) => [
        operation.table,
        operation.operation,
        operation.draft?.vector_layer_id,
      ]),
    ).toEqual([['vector_layer_displays', 'insert', checks1.vector_layer_id]])
    expect((await ownLayersOf(client)).map((row) => row.displays)).toEqual([
      1, 1, 1,
    ])
    expect(await applyOnServer(operations)).toEqual(['applied: 1 rows'])
    expect((await ownLayersOf(server)).map((row) => row.displays)).toEqual([
      1, 1, 1,
    ])

    // complete now, on both sides
    setSpy.mockClear()
    await ensure(WRITER)
    expect(queued()).toEqual([])
  })

  it('leaves a layer that is displayed by a field to its displays', async () => {
    await addLevel1WithActionsAndChecks()
    await ensure(WRITER)
    // the queue emptied: the project is not skipped for pending layer inserts
    await flush()
    const checks1 = (await ownLayersOf(client)).find(
      (row) => row.name === 'checks_1',
    )!
    // one display per field value and none without — the first of them
    // draws what has no display of its own. On the server as here
    for (const db of [client, server]) {
      await db.query(
        'DELETE FROM vector_layer_displays WHERE vector_layer_id = $1',
        [checks1.vector_layer_id],
      )
      await db.query(
        `INSERT INTO vector_layer_displays (vector_layer_display_id, vector_layer_id, display_property_value)
         VALUES ($1, $2, '1')`,
        [uuidv7(), checks1.vector_layer_id],
      )
    }
    setSpy.mockClear()

    await ensure(WRITER)
    expect(queued()).toEqual([])
  })

  it('leaves a layer alone whose display only the copy lacks', async () => {
    await addLevel1WithActionsAndChecks()
    await ensure(WRITER)
    await flush()
    // the server's display was made on another device and has not arrived
    // here yet: one more would be a double
    const checks1 = (await ownLayersOf(client)).find(
      (row) => row.name === 'checks_1',
    )!
    await client.query(
      'DELETE FROM vector_layer_displays WHERE vector_layer_id = $1',
      [checks1.vector_layer_id],
    )
    setSpy.mockClear()

    await ensure(WRITER)
    expect(queued()).toEqual([])
  })

  it('takes a layer of that table and level as given, whatever its name', async () => {
    // fixtures name their own layers freely
    await addLevel1WithActionsAndChecks()
    await client.query(
      `INSERT INTO vector_layers (vector_layer_id, project_id, type, name, own_table, own_table_level)
       VALUES ($1, $2, 'own', 'InfoFormsChecks', 'checks', 1)`,
      [uuidv7(), projectId],
    )

    await ensure(WRITER)
    expect(await layerNamesOf(client)).toEqual([
      'InfoFormsChecks',
      'actions_1',
      'places_1',
    ])
  })

  it('leaves a project alone while its layer inserts are still queued', async () => {
    store.store.set(store.operationsQueueAtom, [
      {
        id: 'queued-elsewhere',
        time: '2026-11-24T12:00:00Z',
        table: 'vector_layers',
        operation: 'insert',
        draft: { project_id: projectId, name: 'checks_1' },
      },
    ])
    setSpy.mockClear()

    expect(await ensure(WRITER)).toBe(0)
    expect(queued()).toEqual([])
    expect(await layerNamesOf(client)).toEqual([])
  })

  it('adds the observation layers once there are observations, for the place levels that have them', async () => {
    await addPlaceLevel(1, { observations: true })
    await addPlaceLevel(2, { observations: true })
    await ensure(WRITER)
    expect(await layerNamesOf(client)).toEqual(['places_1', 'places_2'])
    await flush()

    await addObservation()
    expect(await ensure(WRITER)).toBe(6)
    expect(await layerNamesOf(client)).toEqual([
      'observations_assigned_1',
      'observations_assigned_2',
      'observations_assigned_lines_1',
      'observations_assigned_lines_2',
      'observations_not_to_assign',
      'observations_to_assess',
      'places_1',
      'places_2',
    ])
  })

  it('builds no observation layer while no place level has them — not even the level-less ones', async () => {
    await addPlaceLevel(1, { actions: true })
    await addObservation()
    await ensure(WRITER)
    expect(await layerNamesOf(client)).toEqual(['actions_1', 'places_1'])
    await flush()

    await switchOn('observations')

    expect(await ensure(WRITER)).toBe(4)
    expect(await layerNamesOf(client)).toEqual([
      'actions_1',
      'observations_assigned_1',
      'observations_assigned_lines_1',
      'observations_not_to_assign',
      'observations_to_assess',
      'places_1',
    ])
  })

  it('queues nothing for a user the server would turn away', async () => {
    // a lesser role's insert is rejected there and reverted here — and with
    // the operation gone from the queue the provider runs this again
    for (const userId of [READER, STRANGER, null]) {
      expect(await ensure(userId)).toBe(0)
    }
    expect(queued()).toEqual([])
    expect(await layerNamesOf(client)).toEqual([])

    // the rule this mirrors: the server's write check on vector_layers
    await server.exec(claimsOf(READER))
    try {
      expect(
        await applyOnServer([
          {
            table: 'vector_layers',
            operation: 'insert',
            draft: {
              vector_layer_id: uuidv7(),
              project_id: projectId,
              name: 'checks_1',
              type: 'own',
              own_table: 'checks',
              own_table_level: 1,
              max_features: 1000,
            },
          },
        ]),
      ).toEqual([expect.stringMatching(/^permission: /)])
    } finally {
      await server.exec(claimsOf(WRITER))
    }
  })

  describe('a local copy that lacks layers the server has', () => {
    // as while a first sync is still running: the server has the project's
    // layers, the local copy none of them
    const lagCopy = async () => {
      await addLevel1WithActionsAndChecks()
      await ensure(WRITER)
      await flush()
      await client.transaction(async (tx) => {
        await tx.exec("SET LOCAL electric.syncing = 'true'")
        await tx.query(
          `DELETE FROM vector_layers WHERE project_id = $1 AND type = 'own'`,
          [projectId],
        )
      })
      setSpy.mockClear()
    }

    it('is what had a display refused with "Project write permission required"', async () => {
      await lagCopy()
      // going by the local copy alone, every layer is built anew — under
      // ids the server does not know
      expect(await ensure(WRITER, async () => [])).toBe(3)

      // the layer's insert passes as done. The display's, for that unknown
      // id, is refused — by the trigger that also checks write permission
      expect(await applyOnServer(queued())).toEqual([
        expect.stringMatching(/^duplicate: /),
        expect.stringMatching(/^permission: Project write permission required/),
        expect.stringMatching(/^duplicate: /),
        expect.stringMatching(/^permission: Project write permission required/),
        expect.stringMatching(/^duplicate: /),
        expect.stringMatching(/^permission: Project write permission required/),
      ])
    })

    it('creates nothing for them: they arrive with the sync', async () => {
      await lagCopy()

      expect(await ensure(WRITER)).toBe(0)
      expect(queued()).toEqual([])
      expect(await layerNamesOf(client)).toEqual([])
    })

    it('takes a name the server has as given, whatever that layer draws', async () => {
      await addLevel1WithActionsAndChecks()
      const takenId = uuidv7()
      await server.query(
        `INSERT INTO vector_layers (vector_layer_id, project_id, type, name)
         VALUES ($1, $2, 'wfs', 'checks_1')`,
        [takenId, projectId],
      )
      try {
        await ensure(WRITER)
        expect(await layerNamesOf(client)).toEqual(['actions_1', 'places_1'])
      } finally {
        await server.query(
          `DELETE FROM vector_layers WHERE vector_layer_id = $1`,
          [takenId],
        )
      }
    })

    it('creates nothing as long as the server cannot be asked', async () => {
      expect(await ensure(WRITER, async () => null)).toBe(0)
      expect(queued()).toEqual([])
      expect(await layerNamesOf(client)).toEqual([])
    })
  })

  describe('removeOrphanOwnVectorLayers', () => {
    // the project's layers on both sides — except checks_1, which the copy
    // lacks and a run on it built under an id of its own: what such a run
    // left behind (the server refused the name, and the display made for it)
    const orphanChecksLayer = async () => {
      await addLevel1WithActionsAndChecks()
      await ensure(WRITER)
      await flush()
      const orphanId = uuidv7()
      await client.transaction(async (tx) => {
        await tx.exec("SET LOCAL electric.syncing = 'true'")
        await tx.query(
          `DELETE FROM vector_layers WHERE project_id = $1 AND name = 'checks_1'`,
          [projectId],
        )
        await tx.query(
          `INSERT INTO vector_layers (vector_layer_id, project_id, type, name, own_table, own_table_level)
           VALUES ($1, $2, 'own', 'checks_1', 'checks', 1)`,
          [orphanId, projectId],
        )
        await tx.query(
          `INSERT INTO vector_layer_displays (vector_layer_display_id, vector_layer_id) VALUES ($1, $2)`,
          [uuidv7(), orphanId],
        )
      })
      setSpy.mockClear()
      return orphanId
    }

    it('removes the leftover, with its display, and queues nothing', async () => {
      const orphanId = await orphanChecksLayer()
      const serverRow = (await serverLayers()).find(
        (layer) => layer.name === 'checks_1',
      )!

      // the server's layer cannot arrive while the leftover holds its name:
      // the sync would stop on this
      await expect(
        client.query(
          `INSERT INTO vector_layers (vector_layer_id, project_id, type, name, own_table, own_table_level)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            serverRow.vector_layer_id,
            projectId,
            serverRow.type,
            serverRow.name,
            serverRow.own_table,
            serverRow.own_table_level,
          ],
        ),
      ).rejects.toThrow(/vector_layer_names_should_be_unique_in_project/)

      expect(await removeOrphanOwnVectorLayers([projectId], serverLayers)).toBe(
        1,
      )
      expect(queued()).toEqual([])
      const left = await ownLayersOf(client)
      expect(left.map((row) => row.vector_layer_id)).not.toContain(orphanId)
      expect(left.map((row) => row.name)).toEqual(['actions_1', 'places_1'])
      // the server's layer can arrive now: the name is free again
      await client.transaction(async (tx) => {
        await tx.exec("SET LOCAL electric.syncing = 'true'")
        await tx.query(
          `INSERT INTO vector_layers (vector_layer_id, project_id, type, name, own_table, own_table_level)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            serverRow.vector_layer_id,
            projectId,
            serverRow.type,
            serverRow.name,
            serverRow.own_table,
            serverRow.own_table_level,
          ],
        )
      })
      expect(await layerNamesOf(client)).toEqual([
        'actions_1',
        'checks_1',
        'places_1',
      ])
    })

    it('keeps every layer the server knows, and every layer that is on its way', async () => {
      await addLevel1WithActionsAndChecks()
      await ensure(WRITER)
      await flush()
      // a layer of the project is queued: not an orphan, whatever its name
      store.store.set(store.operationsQueueAtom, [
        {
          id: 'queued-elsewhere',
          time: '2026-11-24T12:00:00Z',
          table: 'vector_layers',
          rowIdName: 'vector_layer_id',
          rowId: 'not-on-the-server',
          operation: 'insert',
          draft: {
            vector_layer_id: 'not-on-the-server',
            project_id: projectId,
            name: 'places_1',
          },
        },
      ])

      expect(await removeOrphanOwnVectorLayers([projectId], serverLayers)).toBe(
        0,
      )
      expect(await layerNamesOf(client)).toEqual([
        'actions_1',
        'checks_1',
        'places_1',
      ])
    })

    it('removes nothing as long as the server cannot be asked', async () => {
      await orphanChecksLayer()

      expect(
        await removeOrphanOwnVectorLayers([projectId], async () => null),
      ).toBe(0)
      expect(await layerNamesOf(client)).toEqual([
        'actions_1',
        'checks_1',
        'places_1',
      ])
    })
  })
})
