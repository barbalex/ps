import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, describe, expect, it } from 'vitest'

import { openDatabase, setupSchema } from '../src/agent/database.ts'
import { applyGisSchema } from '../src/agent/gis.ts'
import { acquireLock } from '../src/agent/lock.ts'
import {
  EditsNotAccepted,
  inspectData,
  removeData,
} from '../src/agent/localData.ts'
import { claimOwnership } from '../src/agent/ownership.ts'
import { ids, seed } from './helpers.ts'

// The agent's one run over a data directory: what it says the directory
// holds, and its removal — on a real database on disk, closed before the run
// opens it, as it is where no agent serves.

const USER = {
  id: '00000000-0000-7000-8000-000000000042',
  email: 'me@example.com',
  name: 'Me',
}

/** the same, as the window is told whose data it is */
const WHOSE = { userId: USER.id, email: USER.email, name: USER.name }

const scratch = await mkdtemp(join(tmpdir(), 'ps-companion-local-data-'))
afterAll(async () => {
  await rm(scratch, { recursive: true, force: true })
})

/** a directory of its own with a database in it — set up as the agent sets one up */
const dataDirectory = async (name: string) => {
  const dir = join(scratch, name)
  const db = await openDatabase(dir)
  await setupSchema(db)
  await applyGisSchema(db)
  await db.close()
  return dir
}

const isThere = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

/** edits as the outbox holds them after a while: two waiting, one refused, one sent */
const withEdits = async (dir: string) => {
  const db: PGlite = await openDatabase(dir)
  try {
    await db.exec(`
      INSERT INTO ps_gis.geometry_edits (table_name, row_id, geometry, base_updated_at, state, message)
      SELECT 'places', gen_random_uuid(),
        ST_SetSRID(ST_MakePoint(8, 47), 4326)::geometry(MultiPoint, 4326), now(),
        (ARRAY['pending', 'pending', 'rejected', 'sent'])[i],
        CASE WHEN i = 3 THEN 'permission denied for table places' END
      FROM generate_series(1, 4) i;
    `)
  } finally {
    await db.close()
  }
}

const nothing = {
  present: false,
  bytes: 0,
  projects: [],
  edits: [],
  layers: [],
  owner: null,
  unsent: 0,
}

describe('what a data directory holds', () => {
  it('is nothing where there is no database — and the run makes none', async () => {
    const nowhere = join(scratch, 'nowhere')
    expect(await inspectData(nowhere)).toEqual(nothing)
    expect(await isThere(nowhere)).toBe(false)
  })

  it('is whose it is where the directory says so — with no database in it yet, still something to remove', async () => {
    const dir = join(scratch, 'owned-without-a-database')
    await claimOwnership(dir, USER)
    expect(await inspectData(dir)).toEqual({
      ...nothing,
      present: true,
      bytes: expect.any(Number),
      owner: WHOSE,
    })
  })

  it('is the projects, the edits and the size', async () => {
    const dir = await dataDirectory('a-database')
    await claimOwnership(dir, USER)
    await withEdits(dir)

    const shown = await inspectData(dir)
    expect(shown).toEqual({
      present: true,
      bytes: expect.any(Number),
      projects: [],
      // the project areas are the one layer: no project's rows arrived to
      // make another
      layers: [{ name: 'projects', key: 'project_id' }],
      owner: WHOSE,
      unsent: 3,
      edits: expect.arrayContaining([
        expect.objectContaining({ table: 'places', state: 'pending' }),
        expect.objectContaining({
          state: 'rejected',
          message: 'permission denied for table places',
        }),
        expect.objectContaining({ state: 'sent' }),
      ]),
    })
    expect(shown.edits).toHaveLength(4)
    expect(shown.bytes).toBeGreaterThan(1000)
  })

  it('is the projects of a directory an earlier companion made — every one whole, for it has not the working set’s tables, and the run adds none', async () => {
    const dir = await dataDirectory('of-companion-0.1.4')
    // as 0.1.4 left it (companion-v0.1.4): no working set (sql/gis-schema.sql)
    const db: PGlite = await openDatabase(dir)
    try {
      await seed(db)
      await db.exec(`
        DROP FUNCTION ps_gis.in_working_set(uuid, uuid);
        DROP TABLE ps_gis.chosen_subprojects;
        DROP TABLE ps_gis.reduced_projects;
      `)
    } finally {
      await db.close()
    }

    const shown = await inspectData(dir)
    expect(shown.projects).toEqual([
      {
        id: ids.otherProject,
        name: 'Other Project',
        subprojects: 0,
        places: 0,
        chosen: null,
      },
      {
        id: ids.project,
        name: 'Test Project',
        subprojects: 1,
        places: 4,
        chosen: null,
      },
    ])

    // the run applied no schema: the next start does
    const again: PGlite = await openDatabase(dir)
    try {
      const { rows } = await again.query(
        `SELECT to_regclass('ps_gis.reduced_projects')::text AS there`,
      )
      expect(rows).toEqual([{ there: null }])
    } finally {
      await again.close()
    }
  })

  it('is not said while another agent serves the directory', async () => {
    const dir = await dataDirectory('served')
    const release = await acquireLock(dir)
    try {
      await expect(inspectData(dir)).rejects.toThrow(
        `stop the agent that serves ${dir} first (pid ${process.pid})`,
      )
    } finally {
      await release()
    }
  })
})

describe('removing a data directory', () => {
  it('is refused while edits wait that the server has not accepted — and says how many', async () => {
    const dir = await dataDirectory('with-waiting-edits')
    await withEdits(dir)
    const removing = removeData(dir, { discardEdits: false })
    await expect(removing).rejects.toBeInstanceOf(EditsNotAccepted)
    await expect(removing).rejects.toMatchObject({ unsent: 3 })
    await expect(removing).rejects.toThrow(
      '3 edit(s) in ' + dir + ' are not accepted by the server',
    )
    // nothing went
    expect(await isThere(join(dir, 'PG_VERSION'))).toBe(true)
  })

  it('takes everything where it is told to discard them', async () => {
    const dir = await dataDirectory('discarded')
    await withEdits(dir)
    await expect(
      removeData(dir, { discardEdits: true }),
    ).resolves.toBeUndefined()
    expect(await isThere(dir)).toBe(false)
  })

  it('takes everything where nothing waits', async () => {
    const dir = await dataDirectory('nothing-waiting')
    await claimOwnership(dir, USER)
    await expect(
      removeData(dir, { discardEdits: false }),
    ).resolves.toBeUndefined()
    expect(await isThere(dir)).toBe(false)
    // and afterwards the directory holds nothing
    expect(await inspectData(dir)).toEqual(nothing)
  })

  it('is refused while another agent serves the directory', async () => {
    const dir = await dataDirectory('served-too')
    const release = await acquireLock(dir)
    try {
      await expect(removeData(dir, { discardEdits: true })).rejects.toThrow(
        `stop the agent that serves ${dir} first (pid ${process.pid})`,
      )
      expect(await isThere(dir)).toBe(true)
    } finally {
      await release()
    }
  })

  it('is nothing where there is nothing', async () => {
    await expect(
      removeData(join(scratch, 'nothing-there'), { discardEdits: false }),
    ).resolves.toBeUndefined()
  })
})
