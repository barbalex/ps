import type { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'

import { diagnosticsOf, type SyncFacts } from '../src/agent/diagnostics.ts'
import { shapeDefinitions } from '../src/shared/shapeDefinitions.mjs'
import { createAgentDb, ids, seed } from './helpers.ts'

// What the agent reads of its sync and its data for a diagnostics report
// (src/agent/diagnostics.ts) — local-postgis-sync-proposal.md, §10:
// "committed cursors, … dataset sizes …". Positions and counts, and no row.

const databases: PGlite[] = []
afterEach(async () => {
  for (const db of databases.splice(0)) await db.close()
})

const quiet = { count: 0, last: null }
/** a sync that applied nothing and erred in no way */
const noSync: SyncFacts = {
  lastAppliedAt: null,
  errorsByKind: { refused: quiet, apply: quiet, timeout: quiet, other: quiet },
}

/** the table the sync library keeps its subscriptions' positions in — made as the library makes it */
const subscriptionsOf = (db: PGlite) =>
  db.exec(`
    CREATE SCHEMA IF NOT EXISTS electric;
    CREATE TABLE IF NOT EXISTS electric.subscriptions_metadata (
      key TEXT PRIMARY KEY,
      shape_metadata JSONB NOT NULL,
      last_lsn TEXT NOT NULL
    );
  `)

const open = async () => {
  const db = await createAgentDb()
  databases.push(db)
  return db
}

describe('what the agent knows of its sync and its data', () => {
  it('says no cursors where the sync kept none yet', async () => {
    const db = await open()
    const { cursors } = await diagnosticsOf(db, noSync)
    expect(cursors).toEqual([])
  })

  it('lists every subscription’s shapes with the position its stream committed', async () => {
    const db = await open()
    await subscriptionsOf(db)
    await db.exec(`
      INSERT INTO electric.subscriptions_metadata (key, shape_metadata, last_lsn) VALUES
        ('ps-sync-stage-2', '{"actions": {"handle": "handle-actions", "offset": "120_3"}, "checks": {"handle": "handle-checks", "offset": "-1"}}', '120'),
        ('ps-sync-stage-1', '{"projects": {"handle": "handle-projects", "offset": "100_0"}}', '100');
    `)
    const { cursors } = await diagnosticsOf(db, noSync)
    expect(cursors).toEqual([
      {
        subscription: 'ps-sync-stage-1',
        shape: 'projects',
        handle: 'handle-projects',
        offset: '100_0',
        lastLsn: '100',
      },
      {
        subscription: 'ps-sync-stage-2',
        shape: 'actions',
        handle: 'handle-actions',
        offset: '120_3',
        lastLsn: '120',
      },
      {
        subscription: 'ps-sync-stage-2',
        shape: 'checks',
        handle: 'handle-checks',
        offset: '-1',
        lastLsn: '120',
      },
    ])
  })

  it('counts the rows of every table a shape delivers — and says nothing of a row', async () => {
    const db = await open()
    seed(db)
    const { rows } = await diagnosticsOf(db, noSync)
    expect(rows.map(({ table }) => table).sort()).toEqual(
      Object.keys(shapeDefinitions).sort(),
    )
    const of = (table: string) => rows.find((row) => row.table === table)!.rows
    expect(of('projects')).toBe(2)
    expect(of('subprojects')).toBe(1)
    expect(of('users')).toBe(0)
    // the fixture's words are in none of it
    expect(JSON.stringify(rows)).not.toContain('Test Project')
  })

  it('counts the edits by their state, and says when a change was last applied', async () => {
    const db = await open()
    seed(db)
    await db.exec(`
      INSERT INTO ps_gis.geometry_edits (table_name, row_id, geometry, base_updated_at, state, message)
      SELECT 'places', place_id, geometry, updated_at, 'rejected', 'not yours'
      FROM places WHERE place_id = '${ids.point}';
    `)
    const appliedAt = Date.UTC(2026, 11, 7, 22, 38, 19)
    const { edits, lastAppliedAt, errors, cursors, rows } = await diagnosticsOf(
      db,
      {
        lastAppliedAt: appliedAt,
        errorsByKind: {
          refused: { count: 1, last: 'HTTP Error 403 at …' },
          apply: quiet,
          timeout: quiet,
          other: quiet,
        },
      },
    )
    expect(edits).toEqual({ pending: 0, sent: 0, rejected: 1 })
    expect(lastAppliedAt).toBe('2026-12-07T22:38:19.000Z')
    expect(errors.refused).toEqual({ count: 1, last: 'HTTP Error 403 at …' })
    // nothing else is said: no cursor, and the words of a row nowhere
    expect(cursors).toEqual([])
    expect(JSON.stringify(rows)).not.toContain('not yours')
  })

  it('says nothing applied where nothing was', async () => {
    const db = await open()
    expect((await diagnosticsOf(db, noSync)).lastAppliedAt).toBeNull()
  })
})
