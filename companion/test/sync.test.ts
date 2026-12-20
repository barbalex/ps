import { FetchError } from '@electric-sql/client'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'

import { openDatabase, setupSchema } from '../src/agent/database.ts'
import { isExpiredHandle, startSync } from '../src/agent/sync.ts'
import {
  keyOf,
  startShapeService,
  type Message,
  type ShapeService,
} from './shapeService.ts'

// port 9 (discard): nothing listens there
const unreachable = 'http://127.0.0.1:9/v1/shape'

/** no error of a kind yet */
const quiet = { count: 0, last: null }

const open = async () => {
  const db = await openDatabase()
  await setupSchema(db)
  return db
}

const databases: PGlite[] = []
const services: ShapeService[] = []
afterEach(async () => {
  for (const db of databases.splice(0)) await db.close()
  for (const service of services.splice(0)) await service.close()
})

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** polls until the condition holds; false after the time */
const until = async (
  condition: () => boolean | Promise<boolean>,
  ms = 10_000,
) => {
  const begin = Date.now()
  while (Date.now() - begin < ms) {
    if (await condition()) return true
    await sleep(25)
  }
  return condition()
}

describe('the sync of the agent', () => {
  it('refuses a table no shape delivers', async () => {
    const db = await open()
    databases.push(db)
    await expect(
      startSync(db, {
        url: unreachable,
        userId: 'user-1',
        token: async () => 't',
        tables: ['nope'],
      }),
    ).rejects.toThrow('--tables nope: no shape delivers this table')
  })

  it('subscribes the shapes in FK-safe stages and is not blocked by a service that cannot be reached', async () => {
    const db = await open()
    databases.push(db)
    let tokenAsked = 0
    const errors: string[] = []

    const sync = await startSync(db, {
      url: unreachable,
      userId: 'user-1',
      token: async () => {
        tokenAsked += 1
        return 'the-token'
      },
      tables: ['projects', 'subprojects', 'places', 'actions', 'checks'],
      onError: (message) => errors.push(message),
    })

    // parents first: every table's foreign-key parents sit in an earlier stage
    expect(sync.levels.length).toBeGreaterThan(1)
    const stageOf = (table: string) =>
      sync.levels.findIndex((level) => level.includes(table))
    expect(stageOf('projects')).toBeLessThan(stageOf('subprojects'))
    expect(stageOf('subprojects')).toBeLessThan(stageOf('places'))
    expect(stageOf('places')).toBeLessThan(stageOf('actions'))
    expect(sync.levels.flat().sort()).toEqual([
      'actions',
      'checks',
      'places',
      'projects',
      'subprojects',
    ])

    // subscribed, and waiting: the service is not reached
    expect(sync.isApplied()).toBe(false)
    expect(sync.appliedStages()).toBe(0)
    expect(sync.isUpToDate()).toBe(false)

    // every shape request carries the user's token
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(tokenAsked).toBeGreaterThan(0)

    sync.unsubscribe()
    expect(sync.isApplied()).toBe(false)
  })
})

// The server refuses a shape with 403 where the request is not what its shape
// definitions allow (backend/auth/shapeDefinitions.mjs): a companion out of
// step with the server. Nothing it can try again changes that — so it does
// not try (local-postgis-sync-proposal.md, §13: "update needed").
describe('a shape the server refuses', () => {
  it('ends the attempt for good — told once, with its table, and the error as it came', async () => {
    const service = await startShapeService()
    services.push(service)
    service.addTable('projects', {})
    service.refuse('projects')
    const db = await open()
    databases.push(db)
    const told: { message: string; error: unknown }[] = []
    const refusals: unknown[] = []

    const sync = await startSync(db, {
      url: service.url,
      userId: 'user-1',
      token: async () => 'the-token',
      tables: ['projects'],
      onError: (message, error) => told.push({ message, error }),
      onRefused: (refusal) => refusals.push(refusal),
    })

    expect(await until(() => sync.refused !== null)).toBe(true)
    expect(sync.refused).toEqual({ table: 'projects' })
    expect(refusals).toEqual([{ table: 'projects' }])
    // the stream's error once, with the library's error object; its words are
    // the request's, cut short (describe) — the status is on the object
    expect(told).toHaveLength(1)
    expect(told[0]!.message).toMatch(/^HTTP Error 403 at .*[?&]table=projects/)
    expect((told[0]!.error as { status?: unknown }).status).toBe(403)
    expect(sync.errors).toBe(1)
    expect(sync.lastError).toBe(told[0]!.message)
    // counted where it belongs — for the diagnostics report; nothing applied
    expect(sync.errorsByKind).toEqual({
      refused: { count: 1, last: told[0]!.message },
      apply: quiet,
      timeout: quiet,
      other: quiet,
    })
    expect(sync.lastAppliedAt).toBeNull()
    // nothing is pending, and nothing was started anew
    expect(sync.retryAt).toBeNull()
    expect(sync.restarts).toBe(0)
    expect(sync.isApplied()).toBe(false)
    expect(sync.isUpToDate()).toBe(false)

    // the one request: the stream is not taken up again
    await sleep(1_500)
    expect(service.requests('projects')).toBe(1)
    expect(told).toHaveLength(1)
    sync.unsubscribe()
  })

  // The library's words are the request's address, and the user's id is in
  // it — digits as any other. One holding "409" is no expired handle: taken
  // for one, the refusal was neither told nor counted
  it('is told the same where the address holds the digits of an expired handle', async () => {
    const service = await startShapeService()
    services.push(service)
    service.addTable('projects', {})
    service.refuse('projects')
    const db = await open()
    databases.push(db)
    const told: { message: string; error: unknown }[] = []
    const refusals: unknown[] = []

    const sync = await startSync(db, {
      url: service.url,
      userId: '10000000-0000-7000-8000-00000000c409',
      token: async () => 'the-token',
      tables: ['projects'],
      onError: (message, error) => told.push({ message, error }),
      onRefused: (refusal) => refusals.push(refusal),
    })

    expect(await until(() => sync.refused !== null)).toBe(true)
    expect(refusals).toEqual([{ table: 'projects' }])
    // the id is in the address the error names, digits and all
    expect(told).toHaveLength(1)
    expect(told[0]!.message).toMatch(/^HTTP Error 403 at .*c409/)
    expect(sync.errors).toBe(1)
    expect(sync.errorsByKind.refused.count).toBe(1)
    sync.unsubscribe()
  })

  it('is no refusal when the error is another', async () => {
    const db = await open()
    databases.push(db)
    const told: { message: string; error: unknown }[] = []
    const refusals: unknown[] = []

    const sync = await startSync(db, {
      url: unreachable,
      userId: 'user-1',
      token: async () => 'the-token',
      tables: ['projects'],
      onError: (message, error) => told.push({ message, error }),
      onRefused: (refusal) => refusals.push(refusal),
    })
    await sleep(300)
    expect(sync.refused).toBeNull()
    expect(refusals).toEqual([])
    sync.unsubscribe()
  })
})

// An error of a stream that is no refusal is told once and counted by its
// kind, and the stream tries again — by the library's words too, which name
// the request's address
describe('an error of a stream that is no refusal', () => {
  it('is told and counted where the address holds the digits of an expired handle', async () => {
    // no table added: the service knows none, and answers 404
    const service = await startShapeService()
    services.push(service)
    const db = await open()
    databases.push(db)
    const told: { message: string; error: unknown }[] = []

    const sync = await startSync(db, {
      url: service.url,
      userId: '10000000-0000-7000-8000-00000000c409',
      token: async () => 'the-token',
      tables: ['projects'],
      onError: (message, error) => told.push({ message, error }),
    })

    expect(await until(() => sync.errors > 0)).toBe(true)
    expect(sync.refused).toBeNull()
    expect(told.at(-1)!.message).toMatch(/^HTTP Error 404 at .*c409/)
    expect((told.at(-1)!.error as { status?: unknown }).status).toBe(404)
    expect(sync.errorsByKind.refused).toEqual(quiet)
    expect(sync.errorsByKind.other.count).toBe(sync.errors)
    expect(sync.lastError).toBe(told.at(-1)!.message)
    sync.unsubscribe()
  })
})

// An expired handle is the library's 409 by the status its error carries —
// never "409" among the words, which name the request's address
describe('an expired shape handle', () => {
  // a port and a user's id, each holding the digits
  const at =
    'http://127.0.0.1:40921/v1/shape?table=projects&params%5B1%5D=10000000-0000-7000-8000-00000000c409'

  it('is the library’s 409, by its status', () => {
    expect(
      isExpiredHandle(new FetchError(409, undefined, undefined, {}, at)),
    ).toBe(true)
    expect(isExpiredHandle({ status: 409 })).toBe(true)
  })

  it('is not digits in the words of another error', () => {
    // a refusal
    expect(
      isExpiredHandle(
        new FetchError(403, '{"error":"FORBIDDEN"}', undefined, {}, at),
      ),
    ).toBe(false)
    // the one 409 the library hands on: a snapshot stuck in a loop of them
    expect(
      isExpiredHandle(
        new FetchError(
          502,
          undefined,
          undefined,
          {},
          at,
          'Snapshot request stuck in 409 retry loop after 5 attempts.',
        ),
      ),
    ).toBe(false)
    // words alone, with no status behind them
    expect(isExpiredHandle(new Error(`HTTP Error 409 at ${at}`))).toBe(false)
    expect(isExpiredHandle('409')).toBe(false)
    expect(isExpiredHandle(null)).toBe(false)
  })
})

// What a diagnostics report is made of (src/agent/diagnostics.ts): when a
// commit of the server's changes was applied last, and the errors by their
// kind. The real, patched library against the stand-in, on one real table.
describe('what the sync knows of itself', () => {
  const id = '10000000-0000-7000-8000-000000000001'
  const aProject = (name: string): Message => ({
    key: keyOf('projects', id),
    value: { project_id: id, name },
    headers: { operation: 'insert', tags: ['t'], active_conditions: [true] },
  })
  const serviceFor = async () => {
    const service = await startShapeService()
    services.push(service)
    service.addTable('projects', {
      project_id: { type: 'uuid', not_null: true, pk_index: 0 },
      name: { type: 'text' },
    })
    return service
  }

  it('notes when a change of the server was last applied', async () => {
    const service = await serviceFor()
    service.setSnapshot('projects', [aProject('One')])
    const db = await open()
    databases.push(db)
    const before = Date.now()
    const sync = await startSync(db, {
      url: service.url,
      userId: 'user-1',
      token: async () => 'the-token',
      tables: ['projects'],
    })

    // the snapshot committed is an apply too
    expect(await until(() => sync.lastAppliedAt !== null)).toBe(true)
    const snapshotAt = sync.lastAppliedAt!
    expect(snapshotAt).toBeGreaterThanOrEqual(before)
    expect(snapshotAt).toBeLessThanOrEqual(Date.now())
    expect(sync.errorsByKind).toEqual({
      refused: quiet,
      apply: quiet,
      timeout: quiet,
      other: quiet,
    })

    // a change that arrives and is applied comes later
    await sleep(20)
    service.push('projects', {
      type: 'update',
      key: keyOf('projects', id),
      value: { name: 'Renamed' },
      tags: ['t'],
    })
    expect(await until(() => (sync.lastAppliedAt ?? 0) > snapshotAt)).toBe(true)
    sync.unsubscribe()
  })

  it('counts an error by its kind, with the last one’s words', async () => {
    const service = await serviceFor()
    service.setSnapshot('projects', [aProject('One')])
    const db = await open()
    databases.push(db)
    const told: { message: string; error: unknown }[] = []
    const sync = await startSync(db, {
      url: service.url,
      userId: 'user-1',
      token: async () => 'the-token',
      tables: ['projects'],
      onError: (message, error) => told.push({ message, error }),
    })
    expect(await until(() => sync.lastAppliedAt !== null)).toBe(true)

    // a row the database cannot take — a key that is no uuid: the apply fails
    service.push('projects', {
      type: 'insert',
      key: keyOf('projects', 'no-uuid'),
      value: { project_id: 'no-uuid', name: 'Broken' },
      tags: ['t'],
    })
    expect(await until(() => sync.errorsByKind.apply.count === 1)).toBe(true)
    expect((told.at(-1)!.error as { name?: unknown }).name).toBe(
      'SyncApplyError',
    )
    expect(sync.errorsByKind.apply.last).toBe(told.at(-1)!.message)
    expect(sync.errorsByKind.other).toEqual(quiet)
    sync.unsubscribe()
  })
})
