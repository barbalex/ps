import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import {
  asAppUser,
  asSuperuser,
  getPolicyFixture,
} from './helpers/rolePoliciesFixture.ts'
import { projectViewLayers } from '../src/modules/projectMapTemplate.ts'

it('captures only the rendered project stack in draw order, including inactive background tiles', () => {
  const rows = [
    { id: 'tile', active: false, background: true },
    { id: 'own', active: true, background: false },
    { id: 'hidden', active: false, background: false },
  ]
  const order = ['foreign', 'own', 'hidden', 'tile', 'base']
  const background = (id: string) => id === 'base'
  expect(projectViewLayers(order, false, rows, background)).toEqual([
    'own',
    'tile',
    'base',
  ])
  expect(projectViewLayers(order, true, rows, background)).toEqual([
    'own',
    'hidden',
    'tile',
    'base',
  ])
  expect(projectViewLayers([], true, rows, background)).toEqual([])
})

it('snapshots an invitation, not its first login, and leaves existing members alone', async () => {
  const { db, ids, other } = await getPolicyFixture()
  await asSuperuser(db)
  await db.exec(
    readFileSync(
      new URL('../backend/db/init/34_projectMapTemplates.sql', import.meta.url),
      'utf8',
    ),
  )
  const a = {
    layers: [],
    filter: [{ subproject_id: ids.subproject }],
    bounds: [45, 5, 48, 9],
    area: 'inside',
  }
  const b = { ...a, filter: [], area: 'all' }
  const save = (view: object, project = ids.project) =>
    db.query('SELECT save_project_map_template($1, $2)', [
      project,
      JSON.stringify(view),
    ])
  const read = async (project = ids.project) =>
    (
      await db.query<{
        state: {
          current: typeof a | null
          initial: typeof a | null
          membership: string | null
        }
      }>('SELECT project_map_template($1) AS state', [project])
    ).rows[0].state
  const exportPreferences = (projectIds: string[]) =>
    db.query<{ preferences: Record<string, unknown> }>(
      'SELECT project_map_preferences_for_export($1::uuid[]) AS preferences',
      [projectIds],
    )
  const membership = randomUUID()
  const member = randomUUID()
  const ack = () =>
    db.query('SELECT acknowledge_project_map_template($1,$2)', [
      ids.project,
      membership,
    ])

  await asAppUser(db, ids.designer)
  expect((await read()).current).toBeNull()
  await expect(save(a, other.project)).rejects.toMatchObject({ code: '42501' })
  await expect(save({})).rejects.toMatchObject({ code: '22023' })
  await save(a)
  await db.query(
    `INSERT INTO project_users(project_user_id,project_id,email)
    VALUES ($1,$2,'map-invite@example.com')`,
    [membership, ids.project],
  )
  await save(b)
  expect(await read()).toEqual({ current: b, initial: null, membership: null })
  for (const id of [ids.reader, ids.writer]) {
    await asAppUser(db, id)
    expect(await read()).toEqual({
      current: b,
      initial: null,
      membership: null,
    })
    await expect(save(a)).rejects.toMatchObject({ code: '42501' })
    await expect(read(other.project)).rejects.toMatchObject({ code: '42501' })
    await expect(
      db.query('SELECT * FROM map_preferences.starting_views'),
    ).rejects.toMatchObject({ code: '42501' })
    await ack() // must not consume the invitee's copy
  }
  await asSuperuser(db)
  await db.query(
    `INSERT INTO users(user_id,email) VALUES ($1,'map-invite@example.com')`,
    [member],
  )
  await asAppUser(db, member)
  await expect(read()).rejects.toMatchObject({ code: '42501' })
  await asAppUser(db, ids.designer)
  await db.query(
    `INSERT INTO project_roles(project_id,project_user_id,role)
    VALUES ($1,$2,'read-specific')`,
    [ids.project, membership],
  )
  await asAppUser(db, member)
  expect(await read()).toEqual({ current: b, initial: a, membership })
  expect((await exportPreferences([ids.project])).rows[0]?.preferences).toEqual(
    {
      [ids.project]: { current: b, initial: a, membership },
    },
  )
  await ack()
  expect(await read()).toEqual({ current: b, initial: null, membership: null })
  await asAppUser(db, ids.reader)
  expect((await exportPreferences([ids.project])).rows[0]?.preferences).toEqual(
    {
      [ids.project]: { current: b, initial: null, membership: null },
    },
  )
  await expect(exportPreferences([other.project])).rejects.toMatchObject({
    code: '42501',
  })
})

it('restores a project template and only the importing member’s initial view', async () => {
  const { db, ids, other } = await getPolicyFixture()
  await asSuperuser(db)
  await db.exec(
    readFileSync(
      new URL('../backend/db/init/34_projectMapTemplates.sql', import.meta.url),
      'utf8',
    ),
  )
  const current = {
    layers: [],
    filter: [],
    bounds: [45, 5, 48, 9],
    area: 'all',
  }
  const initial = { ...current, area: 'inside' }
  const restore = (
    project: string,
    template: object | null,
    seed: object | null,
  ) =>
    db.query('SELECT restore_project_map_preferences($1, $2, $3)', [
      project,
      template ? JSON.stringify(template) : null,
      seed ? JSON.stringify(seed) : null,
    ])
  const read = () =>
    db.query<{
      state: { current: unknown; initial: unknown; membership: string | null }
    }>('SELECT project_map_template($1) AS state', [ids.project])

  await asAppUser(db, ids.designer)
  await restore(ids.project, current, initial)
  expect((await read()).rows[0]?.state).toMatchObject({
    current,
    initial,
    membership: expect.any(String),
  })
  await expect(restore(ids.project, current, {})).rejects.toMatchObject({
    code: '22023',
  })
  await asAppUser(db, ids.reader)
  await expect(restore(ids.project, current, initial)).rejects.toMatchObject({
    code: '42501',
  })
  await expect(restore(other.project, current, initial)).rejects.toMatchObject({
    code: '42501',
  })
})
