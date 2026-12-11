import { randomUUID } from 'node:crypto'
import { afterAll, expect, it } from 'vitest'
import { addProjectMember } from '../src/modules/addProjectMember.ts'
import { createTestDb } from './helpers/createTestDb.ts'

const { db, ids } = await createTestDb()
afterAll(() => db.close())
const projectId = ids.project
const sibling = randomUUID()
const child = randomUUID()
await db.query(
  'INSERT INTO subprojects (project_id, subproject_id) VALUES ($1,$2)',
  [projectId, sibling],
)
await db.query(
  'INSERT INTO places (subproject_id, parent_id, place_id, level) VALUES ($1,$2,$3,2)',
  [ids.subproject, ids.place, child],
)

const roles = async (email: string) =>
  (
    await db.query<{ id: string; role: string }>(
      `SELECT id, role FROM (
     SELECT project_id AS id, role, project_user_id FROM project_roles
     UNION ALL SELECT subproject_id, role, project_user_id FROM subproject_roles
     UNION ALL SELECT place_id, role, project_user_id FROM place_roles
   ) roles JOIN project_users USING (project_user_id) WHERE email = $1 AND project_id = $2 ORDER BY id`,
      [email, projectId],
    )
  ).rows

it('inserts the chosen project role directly, locally and in the queued draft', async () => {
  const { createdId, operations } = await addProjectMember(
    db,
    ids.designer,
    { kind: 'project', projectId },
    '  Restricted@Example.com ',
    'write-specific',
  )
  expect(operations.map(({ table, draft }) => [table, draft.role])).toEqual([
    ['project_users', undefined],
    ['project_roles', 'write-specific'],
  ])
  expect(operations[0].draft.project_user_id).toBe(createdId)
  expect(await roles('restricted@example.com')).toEqual([
    { id: projectId, role: 'write-specific' },
  ])
})

it('grants a general subproject role without granting its sibling, including in the outbox', async () => {
  const { operations, createdId } = await addProjectMember(
    db,
    ids.designer,
    { kind: 'subproject', projectId, subprojectId: ids.subproject },
    'north@example.com',
    'write-all',
  )
  expect(operations.map(({ table, draft }) => [table, draft.role])).toEqual([
    ['project_users', undefined],
    ['project_roles', 'read-specific'],
    ['subproject_roles', 'write-all'],
  ])
  expect(operations[2].draft.subproject_role_id).toBe(createdId)
  expect(await roles('north@example.com')).toEqual(
    expect.arrayContaining([
      { id: projectId, role: 'read-specific' },
      { id: ids.subproject, role: 'write-all' },
      { id: child, role: 'write-all' },
    ]),
  )
  expect(await roles('north@example.com')).not.toContainEqual(
    expect.objectContaining({ id: sibling }),
  )
})

it('adds only the path to a level-two place and preserves it when adding a second assignment', async () => {
  const email = 'field@example.com'
  const placeScope = (placeId: string) => ({
    kind: 'place' as const,
    projectId,
    placeId,
  })
  const { operations, createdId } = await addProjectMember(
    db,
    ids.designer,
    placeScope(child),
    email,
    'write-all',
  )
  expect(
    operations.map(({ table, draft }) => [table, draft.place_id, draft.role]),
  ).toEqual([
    ['project_users', undefined, undefined],
    ['project_roles', undefined, 'read-specific'],
    ['subproject_roles', undefined, 'read-specific'],
    ['place_roles', ids.place, 'read-specific'],
    ['place_roles', child, 'write-all'],
  ])
  const first = await roles(email)
  expect(first).toHaveLength(4)
  expect(first).toContainEqual({ id: child, role: 'write-all' })
  expect(first).not.toContainEqual(
    expect.objectContaining({ id: ids.otherPlace }),
  )
  const another = await addProjectMember(
    db,
    ids.designer,
    placeScope(ids.otherPlace),
    email,
    'read-all',
  )
  expect(another.operations).toHaveLength(1)
  expect(
    await addProjectMember(
      db,
      ids.designer,
      placeScope(child),
      email.toUpperCase(),
      'read-all',
    ),
  ).toEqual({ createdId, operations: [] })
  expect(await roles(email)).toEqual(
    expect.arrayContaining([
      ...first,
      { id: ids.otherPlace, role: 'read-all' },
    ]),
  )
})

it('rolls back the directory and all new ancestors if the grant is refused', async () => {
  const email = 'denied@example.com'
  await expect(
    addProjectMember(
      db,
      ids.designer,
      { kind: 'place', projectId, placeId: child },
      email,
      'design',
    ),
  ).rejects.toMatchObject({ reason: 'permission' })
  expect(
    (await db.query('SELECT FROM project_users WHERE email = $1', [email]))
      .rows,
  ).toHaveLength(0)
})

it('does not cascade over pre-existing grants in a membership with a missing parent', async () => {
  const email = 'outsider@example.com'
  const before = await roles(email)
  await expect(
    addProjectMember(
      db,
      ids.designer,
      { kind: 'subproject', projectId, subprojectId: sibling },
      email,
      'read-all',
    ),
  ).rejects.toMatchObject({ reason: 'existingChildren' })
  expect(await roles(email)).toEqual(before)
})
