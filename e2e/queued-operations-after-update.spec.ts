import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { ensureUser, grantRoles, login, psql } from './helpers.ts'

// An operation queued before the app update that renamed the table views is
// sent after it. The browser starts with a queue from the previous version:
// one update names the column of place_levels that enables a view by its old
// name — sent as written, the server would drop the column and answer
// applied, and the edit would be lost without a word. The queue is brought to
// the schema before its first send, and what it had to remove is said once.
test('a queue from before the update is sent under the new names', async ({
  page,
}) => {
  test.setTimeout(600_000)
  const project = randomUUID(),
    level = randomUUID(),
    view = randomUUID()
  const user = {
    email: `queued-${project}@example.com`,
    password: 'e2e-test-password-123',
  }
  const userId = await ensureUser({ ...user, name: 'Queued before' })
  const queue = [
    // newest first, as the queue keeps it
    {
      id: randomUUID(),
      time: '2026-11-10T18:30:00.000Z',
      table: 'place_levels',
      operation: 'update',
      rowIdName: 'place_level_id',
      rowId: level,
      // a field no version of the schema has: nothing left to apply
      draft: { views: {} },
    },
    {
      id: randomUUID(),
      time: '2026-11-10T18:29:00.000Z',
      table: 'place_levels',
      operation: 'update',
      rowIdName: 'place_level_id',
      rowId: level,
      draft: { filtered_views: { [view]: true } },
      prev: { filtered_views: {} },
    },
  ]
  try {
    psql(`SET electric.syncing=true;
      INSERT INTO accounts (account_id, user_id, email, type)
        VALUES ('${randomUUID()}', '${userId}', '${user.email}', 'free');
      INSERT INTO projects (project_id, name, account_id)
        VALUES ('${project}', 'Queued before the update',
          (SELECT account_id FROM accounts WHERE user_id = '${userId}'));
      INSERT INTO place_levels (place_level_id, project_id, level, name_singular_de, name_plural_de, table_views)
        VALUES ('${level}', '${project}', 1, 'Population', 'Populationen', '{}');`)
    await grantRoles({
      email: user.email,
      userId,
      projectId: project,
      role: 'own',
    })

    // the queue the previous version left, in the browser's storage
    const sent: { p_operations: { table: string; draft: unknown }[] }[] = []
    page.on('request', (request) => {
      if (!request.url().includes('/rpc/apply_operations')) return
      sent.push(request.postDataJSON() as (typeof sent)[number])
    })
    await page.addInitScript((operations) => {
      localStorage.setItem('language', '"en"')
      localStorage.setItem('operationsQueueAtom', JSON.stringify(operations))
    }, queue)
    await login(page, user.email, user.password)

    // said once: the one operation that could not be kept
    await expect(
      page.getByText('Pending changes after the app update', { exact: true }),
    ).toBeVisible({ timeout: 180_000 })
    await expect(
      page.getByText(
        'One pending change could not be synced after the app update and was removed from the queue: place_levels (update). Please redo it.',
        { exact: true },
      ),
    ).toBeVisible()

    // the other went up under the new name, and the server has the view enabled
    await expect.poll(() => sent.length).toBe(1)
    expect(sent[0]!.p_operations).toEqual([
      expect.objectContaining({
        table: 'place_levels',
        draft: { table_views: { [view]: true } },
      }),
    ])
    expect(
      psql(
        `SELECT table_views::text FROM place_levels WHERE place_level_id='${level}'`,
      ),
    ).toBe(`{"${view}": true}`)

    // nothing left
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            JSON.parse(localStorage.getItem('operationsQueueAtom') ?? '[]')
              .length,
        ),
      )
      .toBe(0)
  } finally {
    psql(`SET electric.syncing=true;
      DELETE FROM projects WHERE project_id='${project}';
      DELETE FROM users WHERE user_id='${userId}';`)
  }
})
