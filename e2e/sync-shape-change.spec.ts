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
const E2E_FILE_IDS = [
  '66000000-0000-7000-8000-000000000006',
  '66000000-0000-7000-8000-000000000007',
]
const PROJECT_URL = `/data/projects/${E2E_PROJECT_ID}`

type Db = {
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>
}

// rows of the browser database; null while there is no database or no table
// yet — the schema comes after the database
const rowsOf = (page: Page, sql: string, params: unknown[] = []) =>
  page.evaluate(
    async ([statement, values]) => {
      try {
        const db = (window as unknown as { __pglite_db__: Db })
          .__pglite_db__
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
  const rows = await rowsOf(page, 'SELECT file_id FROM files WHERE check_id = $1', [
    E2E_CHECK_ID,
  ])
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
    `)
  })

  test('a narrower column list, then the real one: the column arrives and the files of the check stay', async () => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-e2e-shape-change-'))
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
          const narrowed = body.replace(
            /(\n\s*checks:\s*\{\s*columns:\s*\[[^\]]*?)\s*'relevant_for_reports',/,
            '$1',
          )
          expect(narrowed, 'the checks shape names relevant_for_reports').not.toBe(body)
          await route.fulfill({ response, body: narrowed })
        },
      )

      const first = await context.newPage()
      await login(first, E2E_EMAIL, E2E_PASSWORD)
      // synced without the column: the browser shows the table's default
      await expect.poll(() => filesOf(first), { timeout: 240_000 }).toBe(2)
      expect(await relevantOf(first)).toBe('true')

      narrow = false
      await first.close()
      const second = await context.newPage()
      await second.goto(PROJECT_URL)
      // the changed list is answered with a new read of checks: the server's
      // value arrives …
      await expect.poll(() => relevantOf(second), { timeout: 240_000 }).toBe('false')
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
