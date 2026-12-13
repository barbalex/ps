import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'

import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'
import { exportSql } from '../src/modules/validatedOnly.ts'

describe('validated records only in exports', () => {
  let db: PGlite
  let ids: TestFixture['ids']
  const checks = {
    validated: randomUUID(),
    toValidate: randomUUID(),
    returned: randomUUID(),
    outside: randomUUID(),
  }
  const files = {
    ofValidatedCheckOnPendingPlace: randomUUID(),
    ofPendingCheck: randomUUID(),
    ofPendingPlace: randomUUID(),
    ofProject: randomUUID(),
  }

  beforeAll(async () => {
    ;({ db, ids } = await createTestDb())
    // inserts take their state from the project's settings, and a new part
    // sends its record back to validation: set the states last
    await db.exec(`
      INSERT INTO checks (check_id, place_id) VALUES
        ('${checks.validated}', '${ids.place}'),
        ('${checks.toValidate}', '${ids.otherPlace}'),
        ('${checks.returned}', '${ids.otherPlace}'),
        ('${checks.outside}', '${ids.otherPlace}');
      INSERT INTO check_quantities (check_id)
      SELECT check_id FROM checks;
      INSERT INTO files (file_id, project_id, place_id, check_id) VALUES
        ('${files.ofValidatedCheckOnPendingPlace}', '${ids.project}', '${ids.place}', '${checks.validated}'),
        ('${files.ofPendingCheck}', '${ids.project}', '${ids.otherPlace}', '${checks.toValidate}'),
        ('${files.ofPendingPlace}', '${ids.project}', '${ids.place}', NULL),
        ('${files.ofProject}', '${ids.project}', NULL, NULL);
      UPDATE places SET validation_state = 'to_validate'
      WHERE place_id = '${ids.place}';
      UPDATE checks SET validation_state = 'validated'
      WHERE check_id = '${checks.validated}';
      UPDATE checks SET validation_state = 'to_validate'
      WHERE check_id = '${checks.toValidate}';
      UPDATE checks SET validation_state = 'returned'
      WHERE check_id = '${checks.returned}';
    `)
  })

  const rowsOf = async (sql: string, options = {}) =>
    (await db.query(exportSql({ sql, validatedOnly: true, ...options }))).rows

  it('leaves the SQL alone without options', () => {
    const sql = 'SELECT * FROM checks'
    expect(exportSql({ sql })).toBe(sql)
    expect(exportSql({ sql, validatedOnly: false })).toBe(sql)
  })

  it('leaves out pending records and keeps those outside validation', async () => {
    const rows = await rowsOf('SELECT check_id FROM checks ORDER BY check_id')
    expect(rows.map((row) => row.check_id).sort()).toEqual(
      [checks.validated, checks.outside].sort(),
    )
  })

  it('counts a record by its own state, not its place’s', async () => {
    const rows = await rowsOf(
      `SELECT c.check_id, p.place_id FROM checks c
       LEFT JOIN places p USING (place_id)
       WHERE c.check_id = '${checks.validated}'`,
    )
    expect(rows).toEqual([{ check_id: checks.validated, place_id: null }])
  })

  it('lets parts follow their record', async () => {
    const rows = await rowsOf('SELECT check_id FROM check_quantities')
    expect(rows.map((row) => row.check_id).sort()).toEqual(
      [checks.validated, checks.outside].sort(),
    )
  })

  it('lets a file follow its most specific record', async () => {
    const rows = await rowsOf('SELECT file_id FROM files')
    expect(rows.map((row) => row.file_id).sort()).toEqual(
      [files.ofValidatedCheckOnPendingPlace, files.ofProject].sort(),
    )
  })

  it('merges with the base table filter', async () => {
    const rows = await rowsOf('SELECT place_id FROM places', {
      baseTable: 'places',
      filterString: 'level = 1',
    })
    expect(rows).toEqual([{ place_id: ids.otherPlace }])
  })

  it('wraps SQL with its own WITH, keeping order and duplicate names', async () => {
    const rows = (
      await db.query<{ check_id: string }>(
        exportSql({
          sql: `-- checks, newest id first
            WITH picked AS (SELECT check_id FROM checks)
            SELECT check_id, check_id FROM picked ORDER BY check_id DESC;`,
          validatedOnly: true,
        }),
      )
    ).rows
    expect(rows.map((row) => row.check_id)).toEqual(
      [checks.validated, checks.outside].sort().reverse(),
    )
  })
})
