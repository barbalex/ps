import { afterAll, beforeAll, expect, it } from 'vitest'
import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'
import { exportSql } from '../src/modules/validatedOnly.ts'

// The seeds write their queries as text, so nothing checks them against the
// schema: queries naming the old user tables (subproject_users, place_users)
// failed only when someone ran them. Run every seeded export and quality
// control with its parameters bound as the runners bind them.

let fixture: TestFixture

beforeAll(async () => {
  fixture = await createTestDb(['09_seedQcs.sql', '13_seedExports.sql'])
})
afterAll(async () => {
  await fixture.db.close()
})

type SeededQuery = {
  name_de: string
  level: 'root' | 'project' | 'subproject'
  filter_by_year: boolean | null
  sql: string
}

const year = 2026

// mirrors the root, project and subproject runners in src/formsAndLists
const paramsFor = ({ level, filter_by_year, sql }: SeededQuery) => {
  const params: (string | number)[] = []
  if (level === 'root') {
    if (sql.includes('$1')) params.push(year)
    return params
  }
  if (sql.includes('$1')) {
    params.push(
      level === 'project' ? fixture.ids.project : fixture.ids.subproject,
    )
  }
  if (filter_by_year && sql.includes('$2')) params.push(year)
  return params
}

const failuresOf = async (
  table: 'qcs' | 'exports',
  prepare: (sql: string) => string = (sql) => sql,
) => {
  const { rows } = await fixture.db.query<SeededQuery>(
    `SELECT name_de, level, filter_by_year, sql FROM ${table} ORDER BY name_de`,
  )
  expect(rows.length).toBeGreaterThan(0)
  const failures: string[] = []
  for (const query of rows) {
    try {
      await fixture.db.query(prepare(query.sql), paramsFor(query))
    } catch (error) {
      failures.push(`${query.name_de}: ${(error as Error).message}`)
    }
  }
  return failures
}

it('runs every seeded quality control', async () => {
  expect(await failuresOf('qcs')).toEqual([])
})

it('runs every seeded export, also with validated records only', async () => {
  expect(await failuresOf('exports')).toEqual([])
  expect(
    await failuresOf('exports', (sql) =>
      exportSql({ sql, validatedOnly: true }),
    ),
  ).toEqual([])
})
