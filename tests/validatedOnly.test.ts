import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'

import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'
import {
  ExportBypassError,
  exportSql,
  queryExport,
} from '../src/modules/validatedOnly.ts'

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

  describe('reading a narrowed table around the narrowing', () => {
    const refusal = (sql: string, options = {}) =>
      queryExport(db, { sql, validatedOnly: true, ...options }).then(
        () => null,
        (error: unknown) => error,
      )

    it('refuses a qualified name, a view and a subquery', async () => {
      await db.exec('CREATE VIEW checks_view AS SELECT * FROM checks')
      for (const sql of [
        'SELECT check_id FROM public.checks',
        'SELECT check_id FROM checks_view',
        `SELECT c.check_id FROM checks c
         WHERE (SELECT count(*) FROM "public"."places") > 0`,
      ]) {
        const error = await refusal(sql)
        expect(error, sql).toBeInstanceOf(ExportBypassError)
      }
      expect(
        ((await refusal('SELECT * FROM public.places')) as ExportBypassError)
          .tables,
      ).toEqual(['places'])
    })

    it('refuses the base table read around the app’s filter', async () => {
      const options = {
        validatedOnly: false,
        baseTable: 'places',
        filterString: 'level = 1',
      }
      expect(
        await refusal('SELECT place_id FROM public.places', options),
      ).toBeInstanceOf(ExportBypassError)
      expect(
        await queryExport(db, {
          sql: 'SELECT check_id FROM public.checks',
          ...options,
        }),
      ).toHaveLength(4)
    })

    it('runs names the narrowing reaches, own CTEs and parameters', async () => {
      const rows = await queryExport(db, {
        sql: `SELECT c.check_id FROM checks c
              JOIN check_quantities USING (check_id)
              LEFT JOIN files f USING (check_id)
              WHERE c.check_id <> $1`,
        params: [checks.outside],
        validatedOnly: true,
      })
      expect(rows).toEqual([{ check_id: checks.validated }])
      expect(
        await queryExport(db, {
          sql: 'WITH checks AS (SELECT 1 AS one) SELECT one FROM checks',
          validatedOnly: true,
        }),
      ).toEqual([{ one: 1 }])
    })

    it('checks nothing without options', async () => {
      expect(
        await queryExport(db, { sql: 'SELECT check_id FROM public.checks' }),
      ).toHaveLength(4)
    })
  })
})
