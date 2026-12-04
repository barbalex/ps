import { test, expect, chromium, type Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  psql,
  ensureUser,
  grantRoles,
  ensureProjectFixture,
  login,
} from './helpers.ts'

/**
 * The sync reads a table anew when its shape changes (must-refetch): the
 * service's answer to another column list, or to a log that no longer reaches
 * back. pglite-sync clears the table and applies the new snapshot in one
 * transaction, through clearForRefetch (src/modules/syncRefetch.ts). The
 * browser database's foreign keys are deferred, and a plain clear took the
 * children of a cascading key along at the commit: a re-read of checks
 * emptied its taxa, quantities and files in every browser that met it.
 *
 * A browser of its own — a persistent profile, this spec's alone — syncs with
 * a narrower column list for checks, then loads the real one. The table is
 * read anew (the column arrives), and the files of the check stay.
 */

const E2E_EMAIL =
  process.env.E2E_EMAIL ?? `e2e-sync-shape-change-${Date.now()}@test.ch`
const E2E_PASSWORD = process.env.E2E_PASSWORD ?? 'e2e-test-password-123'

const E2E_PROJECT_ID = '66000000-0000-7000-8000-000000000001'
const E2E_PLACE_LEVEL_ID = '66000000-0000-7000-8000-000000000002'
const E2E_SUBPROJECT_ID = '66000000-0000-7000-8000-000000000003'
const E2E_PLACE_ID = '66000000-0000-7000-8000-000000000004'
const E2E_CHECK_ID = '66000000-0000-7000-8000-000000000005'
const E2E_LIST_ID = '66000000-0000-7000-8000-000000000008'
const E2E_LIST_VALUE_ID = '66000000-0000-7000-8000-000000000009'
const E2E_CHECK_TAXON_ID = '66000000-0000-7000-8000-000000000010'
const E2E_FILE_IDS = [
  '66000000-0000-7000-8000-000000000006',
  '66000000-0000-7000-8000-000000000007',
]
const PROJECT_URL = `/data/projects/${E2E_PROJECT_ID}`

type Db = {
  query(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: Record<string, unknown>[] }>
}

// rows of the browser database; null while there is no database or no table
// yet — the schema comes after the database
const rowsOf = (page: Page, sql: string, params: unknown[] = []) =>
  page.evaluate(
    async ([statement, values]) => {
      try {
        const db = (window as unknown as { __pglite_db__: Db }).__pglite_db__
        if (!db) return null
        return (await db.query(statement, values)).rows
      } catch {
        return null
      }
    },
    [sql, params] as const,
  )

// the check's files in the browser database: null while there is none yet
const filesOf = async (page: Page) => {
  const rows = await rowsOf(
    page,
    'SELECT file_id FROM files WHERE check_id = $1',
    [E2E_CHECK_ID],
  )
  return rows?.length ?? null
}

// whether the browser has the server's value of the column, or its default
const relevantOf = async (page: Page) => {
  const rows = await rowsOf(
    page,
    'SELECT relevant_for_reports::text AS v FROM checks WHERE check_id = $1',
    [E2E_CHECK_ID],
  )
  return rows?.[0]?.v ?? null
}

const listValueOf = async (page: Page) =>
  rowsOf(page, 'SELECT sort FROM list_values WHERE list_value_id = $1', [
    E2E_LIST_VALUE_ID,
  ])

test.describe('the sync reads a table anew when its shape changes', () => {
  test.beforeAll(async () => {
    const userId = await ensureUser({
      email: E2E_EMAIL,
      password: E2E_PASSWORD,
      name: 'E2E Sync Shape Change',
    })

    await ensureProjectFixture({
      projectId: E2E_PROJECT_ID,
      projectName: 'e2e_sync_shape_change_project',
      placeLevelId: E2E_PLACE_LEVEL_ID,
      subprojectId: E2E_SUBPROJECT_ID,
      subprojectName: 'e2e_sync_shape_change_subproject',
      placeId: E2E_PLACE_ID,
      placeName: 'e2e sync shape change population',
    })

    await grantRoles({
      email: E2E_EMAIL,
      userId,
      projectId: E2E_PROJECT_ID,
      role: 'write-all',
      subprojectIds: [E2E_SUBPROJECT_ID],
      placeIds: [E2E_PLACE_ID],
    })

    // a check with two files. Its column is off on the server, where the
    // table's default is on: a browser without the column shows it on
    psql(`
      SET electric.syncing TO 'true';

      INSERT INTO checks (check_id, place_id, date, relevant_for_reports)
      VALUES ('${E2E_CHECK_ID}', '${E2E_PLACE_ID}', '2026-01-01', FALSE)
      ON CONFLICT (check_id) DO UPDATE SET relevant_for_reports = FALSE;

      INSERT INTO files (file_id, project_id, subproject_id, place_id, check_id, name)
      VALUES ${E2E_FILE_IDS.map(
        (id, index) =>
          `('${id}', '${E2E_PROJECT_ID}', '${E2E_SUBPROJECT_ID}', '${E2E_PLACE_ID}', '${E2E_CHECK_ID}', 'e2e file ${index + 1}')`,
      ).join(', ')}
      ON CONFLICT (file_id) DO NOTHING;

      INSERT INTO lists (list_id, project_id, name, value_type)
      VALUES ('${E2E_LIST_ID}', '${E2E_PROJECT_ID}', 'e2e shape list', 'text')
      ON CONFLICT (list_id) DO NOTHING;
      INSERT INTO list_values (list_value_id, list_id, value_text, sort)
      VALUES ('${E2E_LIST_VALUE_ID}', '${E2E_LIST_ID}', 'e2e option', 42)
      ON CONFLICT (list_value_id) DO NOTHING;
      UPDATE list_values SET sort = 42 WHERE list_value_id = '${E2E_LIST_VALUE_ID}';
      INSERT INTO check_taxa (check_taxon_id, check_id, data)
      VALUES ('${E2E_CHECK_TAXON_ID}', '${E2E_CHECK_ID}', '{"methode":"counted"}')
      ON CONFLICT (check_taxon_id) DO NOTHING;
      UPDATE check_taxa SET data = '{"methode":"counted"}' WHERE check_taxon_id = '${E2E_CHECK_TAXON_ID}';
    `)
  })

  test('a narrower column list, then the real one: the column arrives and the files of the check stay', async () => {
    const profile = fs.mkdtempSync(
      path.join(os.tmpdir(), 'ps-e2e-shape-change-'),
    )
    const context = await chromium.launchPersistentContext(profile, {
      headless: true,
      ignoreHTTPSErrors: true,
      baseURL: 'http://localhost:5176',
    })
    try {
      // the first load's shapes leave one column of checks out — a subset is
      // what the auth server lets through — the second load gets the real
      // module. Routing keeps the browser from caching it in between.
      let narrow = true
      await context.route(
        /\/src\/modules\/shapeDefinitions\.mjs/,
        async (route) => {
          if (!narrow) return route.continue()
          const response = await route.fetch()
          const body = await response.text()
          const narrowedChecks = body.replace(
            /(\n\s*checks:\s*\{\s*columns:\s*\[[^\]]*?)\s*'relevant_for_reports',/,
            '$1',
          )
          expect(
            narrowedChecks,
            'the checks shape names relevant_for_reports',
          ).not.toBe(body)
          const narrowed = narrowedChecks.replace(
            /(\n\s*list_values:\s*\{\s*columns:\s*\[[^\]]*?)\s*'sort',/,
            '$1',
          )
          expect(narrowed, 'the list values shape names sort').not.toBe(
            narrowedChecks,
          )
          await route.fulfill({ response, body: narrowed })
        },
      )

      const first = await context.newPage()
      await login(first, E2E_EMAIL, E2E_PASSWORD)
      // synced without the column: the browser shows the table's default
      await expect.poll(() => filesOf(first), { timeout: 240_000 }).toBe(2)
      expect(await relevantOf(first)).toBe('true')
      await expect
        .poll(async () => (await listValueOf(first))?.length, {
          timeout: 240_000,
        })
        .toBe(1)
      expect((await listValueOf(first))?.[0]?.sort).toBeNull()
      await expect
        .poll(
          async () =>
            (
              await rowsOf(
                first,
                'SELECT data FROM check_taxa WHERE check_taxon_id = $1',
                [E2E_CHECK_TAXON_ID],
              )
            )?.[0]?.data,
          { timeout: 240_000 },
        )
        .toEqual({ methode: 'counted' })

      narrow = false
      await first.close()
      const second = await context.newPage()
      await second.goto(PROJECT_URL)
      // the changed list is answered with a new read of checks: the server's
      // value arrives …
      await expect
        .poll(() => relevantOf(second), { timeout: 240_000 })
        .toBe('false')
      await expect
        .poll(async () => (await listValueOf(second))?.[0]?.sort, {
          timeout: 240_000,
        })
        .toBe(42)
      expect(
        (
          await rowsOf(
            second,
            'SELECT data FROM check_taxa WHERE check_taxon_id = $1',
            [E2E_CHECK_TAXON_ID],
          )
        )?.[0]?.data,
      ).toEqual({ methode: 'counted' })
      // … and what refers to checks is still there, right after and a while on
      expect(await filesOf(second)).toBe(2)
      await second.waitForTimeout(5000)
      expect(await filesOf(second)).toBe(2)
    } finally {
      await context.close()
      fs.rmSync(profile, { recursive: true, force: true })
    }
  })
})
