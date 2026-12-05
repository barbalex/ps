import type { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { Client } from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { installGate, type Gate } from '../src/agent/gate.ts'
import {
  POINT_TEXT,
  createAgentDb,
  ids,
  resetFixture,
  shownIn,
  views,
} from './helpers.ts'

/**
 * The gate against the socket package as it is: real connections, real
 * protocol messages. These tests are what an upgrade of
 * @electric-sql/pglite-socket has to pass — the gate works with the
 * package's internals.
 */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const until = async (condition: () => boolean, what: string) => {
  const startedAt = Date.now()
  while (!condition()) {
    if (Date.now() - startedAt > 10_000) {
      throw new Error(`timed out waiting for ${what}`)
    }
    await sleep(5)
  }
}

let db: PGlite
let server: PGLiteSocketServer
let gate: Gate
let port: number

beforeAll(async () => {
  db = await createAgentDb()
  await resetFixture(db)
  await db.exec(`CREATE TABLE public.agent_test_marker (source text)`)
  server = new PGLiteSocketServer({
    db,
    port: 0,
    host: '127.0.0.1',
    maxConnections: 50,
  })
  gate = installGate(db, server)
  await server.start()
  port = Number(server.getServerConn().split(':')[1])
})

afterEach(async () => {
  // a regression leaves a client's transaction open, and every cleanup
  // behind it would wait forever: end it
  if (db.isInTransaction()) await db.exec('ROLLBACK')
  await db.transaction((tx) => tx.query(`TRUNCATE public.agent_test_marker`))
  await resetFixture(db)
})

afterAll(async () => {
  await server.stop()
  await db.close()
})

const connect = async () => {
  const client = new Client({
    host: '127.0.0.1',
    port,
    user: 'postgres',
    password: 'postgres',
    database: 'postgres',
  })
  await client.connect()
  return client
}

/** what reached the marker table */
const marker = async () => {
  const { rows } = await db.transaction((tx) =>
    tx.query<{ source: string }>(
      `SELECT source FROM public.agent_test_marker ORDER BY source`,
    ),
  )
  return rows.map((row) => row.source)
}

/**
 * Runs `play` while an apply fails under way: a transaction that inserts
 * into the marker table and stays open until the play is over — then rolls
 * back, as an apply that fails does. Returns the apply's error. The play
 * gets a promise that resolves once the agent's transaction has begun.
 */
const withFailingApply = async (
  play: (entered: Promise<void>) => Promise<void>,
) => {
  let enter!: () => void
  let release!: () => void
  const entered = new Promise<void>((resolve) => {
    enter = resolve
  })
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  const outcome = db
    .transaction(async (tx) => {
      await tx.query(`INSERT INTO public.agent_test_marker VALUES ('agent')`)
      enter()
      await released
      throw new Error('simulated apply failure')
    })
    .catch((error: Error) => error.message)
  try {
    await play(entered)
  } finally {
    // whatever the play found: an agent transaction left open holds every later one
    release()
  }
  return outcome
}

describe('the gate', () => {
  it('waits for a client’s open transaction, which its owner can still end', async () => {
    const owner = await connect()
    const other = await connect()
    try {
      await owner.query('BEGIN')
      await owner.query('SELECT 1')

      let agentRan = false
      const agent = db
        .transaction((tx) =>
          tx.query(`INSERT INTO public.agent_test_marker VALUES ('agent')`),
        )
        .then(() => {
          agentRan = true
        })
      await until(() => gate.waitingSince !== null, 'the agent to wait')

      // another client's statement waits too
      let otherDone = false
      const others = other.query('SELECT 1').then(() => {
        otherDone = true
      })
      await sleep(150)
      expect(agentRan).toBe(false)
      expect(otherDone).toBe(false)

      // the owner ends its transaction: the agent runs, then the other client
      await owner.query('COMMIT')
      await agent
      await others
      expect(agentRan).toBe(true)
      expect(otherDone).toBe(true)
      expect(gate.waitingSince).toBe(null)
      expect(await marker()).toEqual(['agent'])
    } finally {
      await owner.end()
      await other.end()
    }
  })

  it('keeps a client’s statement out of the agent’s transaction', async () => {
    const client = await connect()
    try {
      // the client was the last to run a statement, and has no transaction open
      await client.query('BEGIN')
      await client.query('SELECT 1')
      await client.query('COMMIT')

      let clientDone = false
      let statement: Promise<void> = Promise.resolve()
      const outcome = await withFailingApply(async (entered) => {
        await entered
        // the owner check alone lets this statement through: the open
        // transaction is the agent's, and the client is the last handler.
        // It then runs inside the agent's transaction, is answered as done —
        // and is gone with the agent's rollback
        statement = client
          .query(`INSERT INTO public.agent_test_marker VALUES ('client')`)
          .then(() => {
            clientDone = true
          })
        await sleep(150)
        expect(clientDone).toBe(false)
      })

      expect(outcome).toBe('simulated apply failure')
      // the agent's rollback is over: the statement ran, on its own
      await statement
      expect(clientDone).toBe(true)
      // the client's write survived; the agent's did not
      expect(await marker()).toEqual(['client'])
      expect(gate.failures).toBe(1)
      expect(gate.lastFailure).toBe('simulated apply failure')
    } finally {
      await client.end()
    }
  })

  it('lets a GIS read in a read-only transaction complete while an apply fails', async () => {
    const qgis = await connect()
    try {
      // a cursor in a read-only transaction: how QGIS reads
      await qgis.query('BEGIN READ ONLY')
      await qgis.query(
        `DECLARE qgis_n CURSOR FOR SELECT place_id FROM gis.${views.placesPoints}`,
      )

      const outcome = await withFailingApply(async () => {
        // the apply waits for the read's transaction, which the read can still finish
        await until(() => gate.waitingSince !== null, 'the agent to wait')
        const fetched = await qgis.query('FETCH FORWARD 2000 FROM qgis_n')
        // step 0: without the gate this read came back with no rows and no
        // error (the layer holds the one point of its level)
        expect(fetched.rowCount).toBe(1)
        await qgis.query('CLOSE qgis_n')
        await qgis.query('COMMIT')
      })

      expect(outcome).toBe('simulated apply failure')
      expect(
        await shownIn(db, `${views.placesPoints}`, 'place_id', ids.point),
      ).toEqual({
        geometry: POINT_TEXT,
        edit_state: null,
      })
    } finally {
      await qgis.end()
    }
  })

  it('keeps an edit made through a view through a failing apply', async () => {
    const qgis = await connect()
    try {
      await qgis.query(`
        UPDATE gis.${views.placesPoints}
        SET geometry = ST_SetSRID(ST_MakePoint(8.6, 47.6), 4326)::geometry(MultiPoint, 4326)
        WHERE place_id = '${ids.point}'
      `)
      const pending = {
        geometry: 'MULTIPOINT((8.6 47.6))',
        edit_state: 'pending',
      }
      expect(
        await shownIn(db, `${views.placesPoints}`, 'place_id', ids.point),
      ).toEqual(pending)

      expect(await withFailingApply((entered) => entered)).toBe(
        'simulated apply failure',
      )
      expect(
        await shownIn(db, `${views.placesPoints}`, 'place_id', ids.point),
      ).toEqual(pending)
    } finally {
      await qgis.end()
    }
  })

  it('leaves no transaction open when a connection goes away while its statements wait', async () => {
    const cutOff = await connect()
    const outcome = await withFailingApply(async (entered) => {
      await entered
      // its BEGIN waits behind the agent's transaction — and never gets a COMMIT
      const ignore = () => undefined
      void cutOff.query('BEGIN').catch(ignore)
      await sleep(100)
      await cutOff.end().catch(ignore)
      // the server has seen the connection go, while the agent's transaction is still open
      await sleep(100)
    })
    expect(outcome).toBe('simulated apply failure')

    await sleep(100)
    expect(db.isInTransaction()).toBe(false)
    // behind a transaction of a connection that is gone, every other client would wait forever
    const probe = await connect()
    try {
      const answered = await Promise.race([
        probe.query('SELECT 1').then(() => true),
        sleep(3000).then(() => false),
      ])
      expect(answered).toBe(true)
    } finally {
      await probe.end()
    }
  })

  it('runs agent transactions one after another', async () => {
    await Promise.all([
      db.transaction((tx) =>
        tx.query(`INSERT INTO public.agent_test_marker VALUES ('one')`),
      ),
      db.transaction((tx) =>
        tx.query(`INSERT INTO public.agent_test_marker VALUES ('two')`),
      ),
    ])
    expect(await marker()).toEqual(['one', 'two'])
  })

  it('refuses to install where the socket package has no queue to hook', () => {
    expect(() => installGate(db, {} as PGLiteSocketServer)).toThrow(
      'pglite-socket changed, review gate.ts',
    )
  })
})
