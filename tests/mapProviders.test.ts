import { createHash } from 'node:crypto'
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

/**
 * A project gets the seeded map providers (backend/db/init/08_mapProviders.sql,
 * dev-doc section 21) without anyone adding them: the WMS and WFS services
 * are there on the client that creates the project offline and, once its
 * insert syncs, on the server — the same rows with the same ids, so what
 * Electric delivers of them reconciles by primary key.
 *
 * Two in-memory Postgres stand in for the two sides, as in
 * vectorLayerDisplaysCreation.test.ts: the client's database (the app's
 * schema and triggers, as PGlite runs them) and the server's (plus the
 * write-permission triggers and apply_operations).
 */

type Db = Awaited<
  ReturnType<typeof import('./helpers/createTestDb.ts').createTestDb>
>['db']
type StoreModule = typeof import('../src/store.ts')
type CreateRowsModule = typeof import('../src/modules/createRows.ts')
type Operation = { table: string; operation: string }

const WRITER = '00000000-0000-7000-8000-000000000002' // write-all in the fixture
const ACCOUNT = '60000000-0000-7000-8000-000000000001' // the writer's account
const FEDERAL_WMS = 'https://wms.geo.admin.ch/'
const claimsOfWriter = `SET request.jwt.claims = '{"role":"app_user","user_id":"${WRITER}"}';`

// the id the SQL derives for a seed: md5 of kind, url and project, with the
// version and the variant nibble set to 8 — the contract between the two sides
const derivedId = (kind: string, url: string, projectId: string) => {
  const nibbles = [
    ...createHash('md5')
      .update(`map_provider/${kind}/${url}/${projectId}`)
      .digest('hex'),
  ]
  nibbles[12] = '8'
  nibbles[16] = '8'
  const hex = nibbles.join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

type SeededService = { kind: 'wms' | 'wfs'; url: string; id: string }

let client: Db
let server: Db
let store: StoreModule
let createRows: CreateRowsModule
let setSpy: ReturnType<typeof vi.spyOn>

const queued = (): Operation[] =>
  setSpy.mock.calls
    .filter(([atom]) => atom === store.addOperationAtom)
    .map(([, operation]) => operation as Operation)

const servicesSql = `
  SELECT 'wms'::text AS kind, url, wms_service_id AS id FROM wms_services WHERE project_id = $1
  UNION ALL
  SELECT 'wfs', url, wfs_service_id FROM wfs_services WHERE project_id = $1
  ORDER BY kind, url`

// the providers of a project, as both sides list them
const servicesOf = async (db: Db, projectId: string) =>
  (await db.query<SeededService>(servicesSql, [projectId])).rows

// what Electric does with a row the client already has: inserts it again by
// primary key while applying the batch
const redeliver = async (projectId: string, rows: SeededService[]) =>
  client.transaction(async (tx) => {
    await tx.exec("SET LOCAL electric.syncing = 'true'")
    for (const row of rows) {
      const table = row.kind === 'wms' ? 'wms_services' : 'wfs_services'
      const column = row.kind === 'wms' ? 'wms_service_id' : 'wfs_service_id'
      await tx.query(
        `INSERT INTO ${table}(${column}, project_id, url) VALUES ($1, $2, $3)`,
        [row.id, projectId, row.url],
      )
    }
  })

// a project that syncs in: inserted the way a receiving client gets it
const insertSyncedProject = async (projectId: string) =>
  client.transaction(async (tx) => {
    await tx.exec("SET LOCAL electric.syncing = 'true'")
    await tx.query('INSERT INTO projects(project_id) VALUES ($1)', [projectId])
  })

// the server applies what the client queued: "status: rows" per operation
const applyOnServer = async (operations: Operation[]) =>
  (
    await server.query<{ status: string; detail: string }>(
      'SELECT * FROM apply_operations($1::jsonb)',
      [
        JSON.stringify(
          operations.map((operation) => ({
            ...operation,
            time: '2026-12-01T12:00:00Z',
          })),
        ),
      ],
    )
  ).rows.map((row) => `${row.status}: ${row.detail}`)

beforeAll(async () => {
  const { createTestDb } = await import('./helpers/createTestDb.ts')
  const [clientFixture, serverFixture] = await Promise.all([
    createTestDb(['08_syncIgnoreDuplicateInsertTriggers.sql']),
    createTestDb(['12_writePermissionTriggers.sql', '14_applyOperations.sql']),
  ])
  client = clientFixture.db
  server = serverFixture.db
  store = await import('../src/store.ts')
  createRows = await import('../src/modules/createRows.ts')
  // on the server every write is an app user's
  await server.exec(claimsOfWriter)
})

afterAll(async () => {
  await client?.close()
  await server?.close()
})

beforeEach(() => {
  store.store.set(store.pgliteDbAtom, client)
  setSpy = vi.spyOn(store.store, 'set')
})

afterEach(() => {
  setSpy.mockRestore()
})

describe('provision_project_map_providers', () => {
  it('gives a new project every seeded service, offline and on the server, with the same ids', async () => {
    const project = await createRows.createProject(ACCOUNT)
    // the providers are the trigger's work, not the user's: nothing is queued
    expect(queued().map((operation) => operation.table)).toEqual(['projects'])

    const clientRows = await servicesOf(client, project)
    // a bunch, of both kinds
    expect(clientRows.length).toBeGreaterThan(3)
    expect(new Set(clientRows.map((row) => row.kind))).toEqual(
      new Set(['wms', 'wfs']),
    )
    expect(clientRows.map((row) => row.url)).toContain(FEDERAL_WMS)
    // each id is the derived one, so the server makes the same rows
    for (const row of clientRows) {
      expect(row.id).toBe(derivedId(row.kind, row.url, project))
    }

    expect(await applyOnServer(queued())).toEqual(['applied: 1 rows'])
    const serverRows = await servicesOf(server, project)
    expect(serverRows).toEqual(clientRows)

    // Electric re-delivers rows the creator already has, by server PK: the
    // duplicate guard drops them, nothing doubles
    await redeliver(project, serverRows)
    expect(await servicesOf(client, project)).toEqual(serverRows)
  })

  it('seeds the url alone: no layers, and no offline allowance to answer for', async () => {
    const project = '74000000-0000-7000-8000-000000000001'
    await client.query(`INSERT INTO projects (project_id) VALUES ($1)`, [
      project,
    ])
    const services = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM wms_services s
         WHERE s.project_id = $1 AND s.version IS NULL AND s.image_formats IS NULL
           AND s.offline_allowed = false AND s.offline_max_days IS NULL`,
      [project],
    )
    const wmsCount = (
      await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM wms_services WHERE project_id = $1`,
        [project],
      )
    ).rows[0].n
    expect(services.rows[0].n).toBe(wmsCount)
    // the layers come from the capabilities fetch, not from the seed
    expect(
      (
        await client.query(
          `SELECT count(*)::int AS n FROM wms_service_layers l
             JOIN wms_services s USING (wms_service_id) WHERE s.project_id = $1`,
          [project],
        )
      ).rows[0].n,
    ).toBe(0)
    expect(
      (
        await client.query(
          `SELECT count(*)::int AS n FROM wfs_service_layers l
             JOIN wfs_services s USING (wfs_service_id) WHERE s.project_id = $1`,
          [project],
        )
      ).rows[0].n,
    ).toBe(0)
  })

  it('is silent for a project that syncs in; the backfill gives it the providers, once', async () => {
    const remote = '74000000-0000-7000-8000-000000000002'
    await insertSyncedProject(remote)
    expect(await servicesOf(client, remote)).toEqual([])

    await client.query('SELECT provision_project_map_providers($1)', [remote])
    const rows = await servicesOf(client, remote)
    expect(rows.length).toBeGreaterThan(3)
    for (const row of rows) {
      expect(row.id).toBe(derivedId(row.kind, row.url, remote))
    }
    // idempotent
    await client.query('SELECT provision_project_map_providers($1)', [remote])
    expect(await servicesOf(client, remote)).toEqual(rows)
  })

  it('does not take over a service the project already has with that url', async () => {
    const project = '74000000-0000-7000-8000-000000000003'
    const ownId = '75000000-0000-7000-8000-000000000001'
    await insertSyncedProject(project)
    // the user added the federal WMS by hand before the seed existed,
    // without the trailing slash of the seed
    await client.query(
      `INSERT INTO wms_services(wms_service_id, project_id, url, version) VALUES ($1, $2, $3, '1.3.0')`,
      [ownId, project, 'https://wms.geo.admin.ch'],
    )
    await client.query('SELECT provision_project_map_providers($1)', [project])
    const federal = (await servicesOf(client, project)).filter(
      (row) => row.url.replace(/\/$/, '') === FEDERAL_WMS.replace(/\/$/, ''),
    )
    expect(federal).toEqual([
      { kind: 'wms', url: 'https://wms.geo.admin.ch', id: ownId },
    ])
    expect(
      (
        await client.query(
          `SELECT version FROM wms_services WHERE wms_service_id = $1`,
          [ownId],
        )
      ).rows,
    ).toEqual([{ version: '1.3.0' }])
  })

  it('on the server, the backfill runs as its file does: in a transaction under the sync flag', async () => {
    const existing = '74000000-0000-7000-8000-000000000005'
    await insertSyncedProject(existing)
    await client.query('SELECT provision_project_map_providers($1)', [existing])
    const expected = await servicesOf(client, existing)

    // a project of the server database, created before the seed existed
    await server.transaction(async (tx) => {
      await tx.exec("SET LOCAL electric.syncing = 'true'")
      await tx.query('INSERT INTO projects(project_id) VALUES ($1)', [existing])
    })
    // called plainly it is a write like any other: an app user's session with
    // a role on the project is required — the backfill file sets the flag
    // for exactly that
    await expect(
      server.query('SELECT provision_project_map_providers($1)', [existing]),
    ).rejects.toThrow(/Authentication required|Insufficient permissions/)
    expect(await servicesOf(server, existing)).toEqual([])

    await server.transaction(async (tx) => {
      await tx.exec("SET LOCAL electric.syncing = 'true'")
      await tx.query('SELECT provision_project_map_providers($1)', [existing])
    })
    expect(await servicesOf(server, existing)).toEqual(expected)
  })

  it('lets a project remove a seeded service; only a backfill gives it back', async () => {
    const project = '74000000-0000-7000-8000-000000000004'
    await client.query(`INSERT INTO projects (project_id) VALUES ($1)`, [
      project,
    ])
    const before = await servicesOf(client, project)
    const removed = before.find((row) => row.kind === 'wms')!
    await client.query(`DELETE FROM wms_services WHERE wms_service_id = $1`, [
      removed.id,
    ])
    // nothing else that happens to the project brings it back
    await client.query(
      `UPDATE projects SET name = 'Renamed' WHERE project_id = $1`,
      [project],
    )
    expect(await servicesOf(client, project)).toEqual(
      before.filter((row) => row.id !== removed.id),
    )
    // a re-run of the backfill does, under the same id
    await client.query('SELECT provision_project_map_providers($1)', [project])
    expect(await servicesOf(client, project)).toEqual(before)
  })

  it('re-points a service that moved when it runs again, as a backfill does', async () => {
    const project = '74000000-0000-7000-8000-000000000006'
    await insertSyncedProject(project)
    // provisioned under the address Schwyz's WMS has left since
    const oldUrl = 'https://wms.geo.sz.ch'
    const newUrl = 'https://map.geo.sz.ch/mapserv_proxy'
    const movedId = derivedId('wms', oldUrl, project)
    await client.query(
      `INSERT INTO wms_services(wms_service_id, project_id, url, version) VALUES ($1, $2, $3, '1.3.0')`,
      [movedId, project, oldUrl],
    )
    await client.query('SELECT provision_project_map_providers($1)', [project])

    // the same row, under its id — the layers built on it stay valid — and
    // no second one for the new address
    const rows = await servicesOf(client, project)
    expect(rows.find((row) => row.id === movedId)).toEqual({
      kind: 'wms',
      url: newUrl,
      id: movedId,
    })
    expect(rows.filter((row) => row.url === newUrl)).toHaveLength(1)
    expect(
      (
        await client.query(
          'SELECT version FROM wms_services WHERE wms_service_id = $1',
          [movedId],
        )
      ).rows,
    ).toEqual([{ version: '1.3.0' }])

    // exactly what a project created now gets (the ids are the project's own)
    const fresh = '74000000-0000-7000-8000-000000000007'
    await client.query(`INSERT INTO projects (project_id) VALUES ($1)`, [fresh])
    const addresses = (list: SeededService[]) =>
      list.map(({ kind, url }) => ({ kind, url }))
    expect(addresses(rows)).toEqual(addresses(await servicesOf(client, fresh)))
  })

  it('leaves the old row of a project that has the new address already', async () => {
    const project = '74000000-0000-7000-8000-000000000008'
    await insertSyncedProject(project)
    // the user added Schwyz's WMS under its new address before the seed
    // knew it: the old row is theirs to keep or remove
    const ownId = '75000000-0000-7000-8000-000000000002'
    const seededId = derivedId('wms', 'https://wms.geo.sz.ch', project)
    await client.query(
      `INSERT INTO wms_services(wms_service_id, project_id, url) VALUES
         ($1, $2, 'https://map.geo.sz.ch/mapserv_proxy'),
         ($3, $2, 'https://wms.geo.sz.ch')`,
      [ownId, project, seededId],
    )
    await client.query('SELECT provision_project_map_providers($1)', [project])
    expect(
      (await servicesOf(client, project)).filter((row) =>
        row.url.includes('geo.sz.ch'),
      ),
    ).toEqual([
      { kind: 'wms', url: 'https://map.geo.sz.ch/mapserv_proxy', id: ownId },
      { kind: 'wms', url: 'https://wms.geo.sz.ch', id: seededId },
    ])
  })
})
