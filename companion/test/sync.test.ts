import type { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'

import { openDatabase, setupSchema } from '../src/agent/database.ts'
import { startSync } from '../src/agent/sync.ts'

// port 9 (discard): nothing listens there
const unreachable = 'http://127.0.0.1:9/v1/shape'

const open = async () => {
  const db = await openDatabase()
  await setupSchema(db)
  return db
}

const databases: PGlite[] = []
afterEach(async () => {
  for (const db of databases.splice(0)) await db.close()
})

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
