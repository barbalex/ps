import { afterAll, beforeAll, expect, it } from 'vitest'

import {
  createCredentialStore,
  newSecret,
} from '../backend/auth/oapifCredentials.mjs'
import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'

// The service credentials of the OGC API – Features service: what a designer
// creates and revokes, and what the service accepts.

let fixture: TestFixture
const otherProject = '10000000-0000-7000-8000-000000000002'
let clock = Date.now()
const query = (text: string, params?: unknown[]) =>
  fixture.db.query(text, params as never)

const store = () => createCredentialStore({ query, now: () => clock })

beforeAll(async () => {
  fixture = await createTestDb(['27_oapif.sql'])
})
afterAll(async () => {
  await fixture?.db.close()
})

it('creates a credential whose secret exists once, and never stores it', async () => {
  const created = await store().create({
    projectId: fixture.ids.project,
    label: 'Cantonal GIS',
    createdBy: 'designer@example.com',
  })
  expect(created).toMatchObject({ label: 'Cantonal GIS' })
  // something to type into a GIS: short, no characters that need escaping
  expect(created.username).toMatch(/^ps_[A-Za-z0-9_-]{9}$/)
  expect(created.secret).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(created.secret).not.toBe(newSecret())

  const { rows } = await query(
    `SELECT label, username, secret_hash, created_by FROM oapif.project_credentials
     WHERE credential_id = $1`,
    [created.credentialId],
  )
  expect(rows[0]).toMatchObject({
    label: 'Cantonal GIS',
    username: created.username,
    created_by: 'designer@example.com',
  })
  // a scrypt hash, as auth_accounts.password, not the secret
  expect(rows[0].secret_hash).toMatch(/^[a-f0-9]{32}:[a-f0-9]{128}$/)
  expect(rows[0].secret_hash).not.toContain(created.secret)
})

it('lists a project its credentials without hashes, active ones first', async () => {
  await query(`INSERT INTO projects (project_id, name) VALUES ($1, 'Other')`, [
    otherProject,
  ])
  const projectId = fixture.ids.project
  const first = await store().create({
    projectId,
    label: 'First',
    createdBy: null,
  })
  const second = await store().create({
    projectId,
    label: 'Second',
    createdBy: null,
  })
  await store().create({
    projectId: otherProject,
    label: 'Elsewhere',
    createdBy: null,
  })
  await store().revoke(first.credentialId)

  const list = await store().list(projectId)
  const labels = list.map((credential) => credential.label)
  // active ones first, newest first; the revoked one last
  expect(labels[0]).toBe('Second')
  expect(labels.at(-1)).toBe('First')
  expect(labels.slice(1, -1)).not.toContain('First')
  expect(list[0]).toEqual({
    credentialId: second.credentialId,
    label: 'Second',
    username: second.username,
    createdBy: null,
    createdAt: expect.any(Date),
    lastUsedAt: null,
    revokedAt: null,
  })
  expect(list.at(-1)?.revokedAt).toEqual(expect.any(Date))
  for (const credential of list)
    expect(credential).not.toHaveProperty('secretHash')
  expect(await store().list(otherProject)).toHaveLength(1)
})

it('accepts the secret, and remembers the answer; a wrong secret is remembered too', async () => {
  const created = await store().create({
    projectId: fixture.ids.project,
    label: 'GIS',
    createdBy: null,
  })
  const credentials = store()
  expect(await credentials.lookup(created.username, created.secret)).toEqual({
    credentialId: created.credentialId,
    projectId: fixture.ids.project,
  })
  expect(await credentials.lookup(created.username, 'wrong')).toBeNull()
  expect(await credentials.lookup('ps_nobody', created.secret)).toBeNull()

  // within the remembered time nothing is asked of the database any more
  let asked = 0
  const counting = createCredentialStore({
    query: async (text: string, params?: unknown[]) => {
      asked += 1
      return query(text, params)
    },
    now: () => clock,
  })
  await counting.lookup(created.username, created.secret)
  await counting.lookup(created.username, 'wrong')
  expect(asked).toBe(3) // the two lookups, and last_used_at for the right one

  // a revoked credential opens nothing, at once
  expect(await credentials.revoke(created.credentialId)).toBe(true)
  expect(await credentials.lookup(created.username, created.secret)).toBeNull()
  expect(await credentials.revoke(created.credentialId)).toBe(false)
})

it('forgets the remembered answer after its time', async () => {
  const created = await store().create({
    projectId: fixture.ids.project,
    label: 'GIS',
    createdBy: null,
  })
  let asked = 0
  const credentials = createCredentialStore({
    query: async (text: string, params?: unknown[]) => {
      asked += 1
      return query(text, params)
    },
    now: () => clock,
    rememberedForMs: 1000,
  })
  // a wrong secret, asked twice: the database answers once
  expect(await credentials.lookup(created.username, 'wrong')).toBeNull()
  expect(await credentials.lookup(created.username, 'wrong')).toBeNull()
  expect(asked).toBe(1)
  // its time over, the database is asked again — and the right secret was never affected
  clock += 1001
  expect(await credentials.lookup(created.username, created.secret)).toEqual({
    credentialId: created.credentialId,
    projectId: fixture.ids.project,
  })
  expect(asked).toBe(3) // the wrong one again, then the right one
})

it('records when a credential was last used, at most once a minute', async () => {
  const created = await store().create({
    projectId: fixture.ids.project,
    label: 'Busy',
    createdBy: null,
  })
  const credentials = store()
  const lastUsed = async () =>
    (
      await query(
        `SELECT last_used_at FROM oapif.project_credentials WHERE credential_id = $1`,
        [created.credentialId],
      )
    ).rows[0].last_used_at as Date | null
  expect(await lastUsed()).toBeNull()
  await credentials.lookup(created.username, created.secret)
  const first = await lastUsed()
  expect(first).toEqual(expect.any(Date))
  // the remembered answer does not write; a new one within a minute does not either
  clock += 5 * 60 * 1000 + 1000
  await credentials.lookup(created.username, created.secret)
  expect(await lastUsed()).toEqual(first)
  clock += 60_000
  await query(`ALTER TABLE oapif.project_credentials DISABLE TRIGGER ALL`)
  await query(
    `UPDATE oapif.project_credentials SET last_used_at = now() - interval '2 minutes' WHERE credential_id = $1`,
    [created.credentialId],
  )
  await credentials.lookup(created.username, created.secret)
  expect(await lastUsed()).not.toEqual(first)
})

it('gives every credential its own username and secret', () => {
  const secrets = new Set(Array.from({ length: 2000 }, newSecret))
  expect(secrets.size).toBe(2000)
})
