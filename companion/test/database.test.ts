import { readFileSync } from 'node:fs'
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
  it('is set up on a first run with the files the browser runs, and left alone afterwards', async () => {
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
    expect(await setupSchema(db)).toBe('exists')
    const kept = await db.query<{ name: string }>(
      `SELECT name FROM public.projects`,
    )
    expect(kept.rows).toEqual([{ name: 'kept' }])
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
})
