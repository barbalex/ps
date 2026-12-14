import { readdirSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  firstRunSql,
  hasSchema,
  openDatabase,
  setupSchema,
} from '../src/agent/database.ts'
import { sharedDir } from '../src/agent/paths.ts'

describe('the local database', () => {
  it('uses the browser schema on first run and preserves data when upgrading older shapes', async () => {
    const db = await openDatabase()
    expect(await hasSchema(db)).toBe(false)

    expect(await setupSchema(db)).toBe('created')
    expect(await hasSchema(db)).toBe(true)
    const { rows } = await db.query<{ table_name: string }>(`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('projects', 'subprojects', 'places', 'actions', 'checks', 'users')
      ORDER BY table_name
    `)
    expect(rows.map((row) => row.table_name)).toEqual([
      'actions',
      'checks',
      'places',
      'projects',
      'subprojects',
      'users',
    ])

    await db.exec(
      `INSERT INTO projects (project_id, name) VALUES ('10000000-0000-7000-8000-000000000001', 'kept')`,
    )
    await db.exec(`
      ALTER TABLE place_levels DROP COLUMN order_by;
      ALTER TABLE table_views DROP COLUMN order_by;
    `)
    expect(await setupSchema(db)).toBe('exists')
    await db.query('SELECT order_by FROM place_levels UNION ALL SELECT order_by FROM table_views')
    const kept = await db.query<{ name: string }>(
      `SELECT name FROM public.projects`,
    )
    expect(kept.rows).toEqual([{ name: 'kept' }])
    await db.close()
  })

  it('forgets the project-level assignment keys an older database holds, in its sync guard too', async () => {
    const db = await openDatabase()
    expect(await setupSchema(db)).toBe('created')
    // a database of a companion before 14 December 2026: the key, and the
    // stale-unique guard made from it
    await db.exec(`
      ALTER TABLE project_qc_assignments
        ADD CONSTRAINT project_qc_assignments_project_id_project_qc_id_key
        UNIQUE (project_id, project_qc_id);
    `)
    await db.exec(
      readFileSync(join(sharedDir, 'sql', 'syncReplaceStaleUniqueRows.sql'), 'utf8'),
    )

    expect(await setupSchema(db)).toBe('exists')
    const project = '10000000-0000-7000-8000-000000000003'
    const qc = '12000000-0000-7000-8000-000000000001'
    const first = '11000000-0000-7000-8000-000000000001'
    const second = '11000000-0000-7000-8000-000000000002'
    // as the sync delivers them: one project qc assigned to two subprojects
    await db.exec(`
      SET electric.syncing TO 'true';
      INSERT INTO projects (project_id, name) VALUES ('${project}', 'p');
      INSERT INTO subprojects (subproject_id, project_id, name) VALUES
        ('${first}', '${project}', 'a'), ('${second}', '${project}', 'b');
      INSERT INTO project_qcs (project_qc_id, project_id, name_de)
        VALUES ('${qc}', '${project}', 'q');
      INSERT INTO project_qc_assignments (project_id, subproject_id, project_qc_id) VALUES
        ('${project}', '${first}', '${qc}'), ('${project}', '${second}', '${qc}');
    `)
    const kept = await db.query(`SELECT 1 FROM project_qc_assignments`)
    expect(kept.rows).toHaveLength(2)
    await db.close()
  })

  it('names files that the mirror delivered, in the browser database', () => {
    const files = firstRunSql.filter((entry) => entry !== 'postgis extension')
    expect(files.length).toBeGreaterThan(10)
    for (const file of files) {
      expect(readFileSync(join(sharedDir, 'sql', file), 'utf8')).not.toBe('')
    }
    expect(firstRunSql.at(0)).toBe('immutableDate.sql')
    expect(firstRunSql.at(1)).toBe('postgis extension')
  })

  it('keeps a database in a directory whose path holds a space — as a Mac’s does — and finds it again', async () => {
    // "Application Support" on a Mac. Given to PGlite as a file address, the
    // space arrived as %20 and the directory could not be made — found on
    // 7 December 2026, with an installed companion, right after the sign-in
    const scratch = await mkdtemp(join(tmpdir(), 'ps-companion database-'))
    const dataDir = join(
      scratch,
      'Library',
      'Application Support',
      'ps-companion',
      'data',
    )
    try {
      // as the agent's lock makes it before any database is opened
      await mkdir(dataDir, { recursive: true })
      const db = await openDatabase(dataDir)
      expect(await setupSchema(db)).toBe('created')
      await db.exec(
        `INSERT INTO projects (project_id, name) VALUES ('10000000-0000-7000-8000-000000000002', 'kept')`,
      )
      await db.close()

      const again = await openDatabase(dataDir)
      const kept = await again.query<{ name: string }>(
        'SELECT name FROM public.projects',
      )
      expect(kept.rows).toEqual([{ name: 'kept' }])
      await again.close()

      // it is this directory and no other: something is in it, and nothing
      // else was made under the scratch folder
      expect(readdirSync(dataDir).length).toBeGreaterThan(0)
      expect(readdirSync(scratch)).toEqual(['Library'])
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  })
})
