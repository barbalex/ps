import { randomBytes, randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import {
  ensureProjectFixture,
  ensureUser,
  grantRoles,
  login,
  psql,
} from './helpers.ts'

/**
 * A tab starts its shape streams only once its database worker has won the
 * tab election (src/modules/syncLeader.ts). PGliteWorker tells the page so
 * with a `leader-now` message — and listens for it only once an awaited lock
 * grant lets it continue, while the worker posts `ready` and `leader-now`
 * back to back. A page that is busy at that moment (a first run is still
 * loading its modules) handles both in a row, without a listener: the
 * database works, the tab never syncs, and after 90 s of "Syncing with
 * server" the app shows an empty database. The worker now announces its
 * election itself.
 *
 * The busy page is simulated by handing it that lock late, which keeps the
 * library's listener from being installed in time.
 */

const projectId = 'd1500000-0000-7000-8000-000000000001'
const subprojectId = 'd1500000-0000-7000-8000-000000000002'
const placeLevelId = 'd1500000-0000-7000-8000-000000000003'
const placeId = 'd1500000-0000-7000-8000-000000000004'
const email = `sync-leader-${randomUUID()}@example.com`
const password = randomBytes(32).toString('base64url')
let userId: string | undefined

test.beforeAll(async () => {
  await ensureProjectFixture({
    projectId,
    projectName: 'Leader election',
    placeLevelId,
    subprojectId,
    subprojectName: 'Leader scope',
    placeId,
    placeName: 'First',
  })
  userId = await ensureUser({
    email,
    password,
    name: 'E2E Sync Leader',
  })
  await grantRoles({
    email,
    userId,
    projectId,
    role: 'read-all',
    subprojectIds: [subprojectId],
    placeIds: [placeId],
  })
})

test.afterAll(() => {
  if (!userId) return
  psql(`BEGIN;
    SET LOCAL electric.syncing = true;
    DELETE FROM project_users WHERE auth_user_id = '${userId}' AND email = '${email}';
    DELETE FROM users WHERE user_id = '${userId}' AND email = '${email}';
    COMMIT;`)
})

test('the sync starts although the page was busy when its worker announced the election', async ({
  page,
  context,
}) => {
  await context.addInitScript(() => {
    const request = navigator.locks.request.bind(navigator.locks)
    // every request goes through unchanged but the one for the tab-close
    // lock, the page takes while it initialises the worker client
    async function delayed<T>(
      name: string,
      optionsOrCallback: LockOptions | LockGrantedCallback<T>,
      maybeCallback?: LockGrantedCallback<T>,
    ): Promise<Awaited<T>> {
      const callback =
        typeof optionsOrCallback === 'function' ? optionsOrCallback : (
          maybeCallback
        )
      if (!callback) throw new Error('lock request without a callback')
      const options =
        typeof optionsOrCallback === 'function' ? {} : optionsOrCallback
      if (!name.startsWith('pglite-tab-close:'))
        return request(name, options, callback)
      return request(name, options, (lock) => {
        // the lock is held as long as the callback's promise is pending
        const granted = new Promise<T>((resolve) =>
          setTimeout(() => resolve(callback(lock)), 300),
        )
        // errors of the callback must not reject the lock request
        return granted.then(
          (value) => value,
          () => undefined as T,
        )
      })
    }
    navigator.locks.request = delayed
  })

  await login(page, email, password)
  await expect(
    page.locator(`a[href="/data/projects/${projectId}"]`).first(),
  ).toBeVisible({ timeout: 60_000 })

  // the page knows its worker leads, from the announcement
  const isLeader = await page.evaluate(
    () =>
      (
        window as unknown as {
          __pglite_db__?: { isLeader?: boolean }
        }
      ).__pglite_db__?.isLeader,
  )
  expect(isLeader).toBe(true)
})
