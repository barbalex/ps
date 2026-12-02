import { expect, test, type Page } from '@playwright/test'
import {
  ensureProjectFixture,
  ensureUser,
  grantRoles,
  login,
  psql,
} from './helpers.ts'

/**
 * A project's directory holds invitations and claimed entries, and they open
 * up differently: an invitation nobody has claimed goes to whoever signs in
 * with its address; an entry a user has claimed is theirs alone, whatever
 * address it carries. Through the real stack, as the shapes are authorized
 * by the auth server and materialized by the sync service: a later owner of
 * a claimed entry's address syncs nothing of the project.
 */

const PROJECT_ID = '7a100000-0000-7000-8000-000000000001'
const PLACE_LEVEL_ID = '7a100000-0000-7000-8000-000000000002'
const SUBPROJECT_ID = '7a100000-0000-7000-8000-000000000003'
const PLACE_ID = '7a100000-0000-7000-8000-000000000004'
const CLAIMANT = 'zcode-entry-claimant@test.ch'
const PASSWORD = 'e2e-test-password-123'
const PROJECT_LINK = `a[href="/data/projects/${PROJECT_ID}"]`

// every run gives the claimed entry an address of its own, with an account
// of its own: the entry is the claimant's from the first run on, and the
// setup must be repeatable
let laterOwner = ''
let claimantId = ''

type Db = { query(sql: string): Promise<{ rows: Record<string, unknown>[] }> }

/** logs in and waits until the browser database has synced every stage */
const loginAndSync = async (page: Page, email: string) => {
  const lines: string[] = []
  page.on('console', (message) => lines.push(message.text()))
  await login(page, email, PASSWORD)
  await expect
    .poll(() => lines.some((line) => line.startsWith('Initial sync done')), {
      timeout: 120_000,
    })
    .toBe(true)
}

const rowsOf = (page: Page, sql: string) =>
  page.evaluate(
    async (statement) =>
      (window as unknown as { __pglite_db__: Db }).__pglite_db__.query(
        statement,
      ),
    sql,
  )

test.beforeAll(async () => {
  await ensureProjectFixture({
    projectId: PROJECT_ID,
    projectName: 'e2e directory entry',
    placeLevelId: PLACE_LEVEL_ID,
    subprojectId: SUBPROJECT_ID,
    subprojectName: 'Population',
    placeId: PLACE_ID,
    placeName: 'Aesch',
  })
  // the claimant's entry, claimed from the start as a login would claim it
  claimantId = await ensureUser({
    email: CLAIMANT,
    password: PASSWORD,
    name: 'E2E Entry Claimant',
  })
  const hasEntry =
    psql(
      `SELECT count(*) FROM project_users WHERE project_id = '${PROJECT_ID}' AND auth_user_id = '${claimantId}'`,
    ) === '1'
  if (!hasEntry) {
    await grantRoles({
      email: CLAIMANT,
      userId: claimantId,
      projectId: PROJECT_ID,
      role: 'write-all',
      subprojectIds: [SUBPROJECT_ID],
      placeIds: [PLACE_ID],
    })
  }
  laterOwner = `zcode-entry-later-owner-${Date.now()}@test.ch`
  await ensureUser({
    email: laterOwner,
    password: PASSWORD,
    name: 'E2E Later Owner',
  })
  // the claimed entry comes to carry an address that is not the claimant's
  // — an old one, say, that has a new owner since
  psql(`
    SET electric.syncing TO 'true';
    UPDATE project_users SET email = '${laterOwner}'
    WHERE project_id = '${PROJECT_ID}' AND auth_user_id = '${claimantId}';
  `)
})

test('the later owner of a claimed entry’s address syncs nothing of the project', async ({
  page,
}) => {
  await loginAndSync(page, laterOwner)

  expect(
    (await rowsOf(page, 'SELECT count(*)::int AS count FROM project_users'))
      .rows[0]?.count,
  ).toBe(0)
  expect(
    (await rowsOf(page, 'SELECT count(*)::int AS count FROM projects')).rows[0]
      ?.count,
  ).toBe(0)
  await expect(page.locator(PROJECT_LINK)).toHaveCount(0)
})

test('the user who claimed the entry keeps the project', async ({ page }) => {
  await loginAndSync(page, CLAIMANT)

  await expect(page.locator(PROJECT_LINK).first()).toBeVisible()
  // a member's reach is the project's whole directory, other members
  // included; what matters is the claimant's own entry
  const entries = await rowsOf(
    page,
    `SELECT email, auth_user_id FROM project_users WHERE project_id = '${PROJECT_ID}'`,
  )
  const own = entries.rows.find((row) => row.auth_user_id === claimantId)
  expect(own?.email).toBe(laterOwner)
})
