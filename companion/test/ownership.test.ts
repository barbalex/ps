import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { claimOwnership } from '../src/agent/ownership.ts'

// Whose data a data directory holds — local-postgis-sync-proposal.md, §8:
// written down by the first agent that opens it for an account, refused for
// another account, and nothing wiped either way.

const me = {
  id: '00000000-0000-7000-8000-000000000042',
  email: 'me@example.com',
  name: 'Me',
}
const other = {
  id: '00000000-0000-7000-8000-000000000043',
  email: 'other@example.com',
  name: 'Other',
}

let dir = ''

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ps-companion-owner-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const ownerFile = () => join(dir, 'owner.json')
const owner = async () =>
  JSON.parse(await readFile(ownerFile(), 'utf8')) as Record<string, string>

describe('the owner of a data directory', () => {
  it('is written down by the first agent that opens it for an account', async () => {
    await claimOwnership(dir, me, () => new Date('2026-12-05T10:00:00.000Z'))
    expect(await owner()).toEqual({
      userId: me.id,
      email: me.email,
      name: me.name,
      since: '2026-12-05T10:00:00.000Z',
    })
  })

  it('is the same account any number of times — by its id', async () => {
    await claimOwnership(dir, me)
    // the account’s address or name may have changed since
    await expect(
      claimOwnership(dir, { ...me, email: 'new@example.com', name: 'New' }),
    ).resolves.toBeUndefined()
    // what was written first stays
    expect(await owner()).toEqual({
      userId: me.id,
      email: me.email,
      name: me.name,
      since: expect.any(String),
    })
  })

  it('is refused for another account — and nothing is wiped', async () => {
    await claimOwnership(dir, me)
    await writeFile(join(dir, 'places'), 'the data')

    // the companion's window can remove the data, asked: it is named as the way
    await expect(claimOwnership(dir, other)).rejects.toThrow(
      `the data directory ${dir} holds the data of me@example.com: sign in with that account, remove that data, or use another directory (--data-dir)`,
    )
    expect(await readFile(join(dir, 'places'), 'utf8')).toBe('the data')
    expect((await owner()).userId).toBe(me.id)
  })

  it('is refused where the file says not whose data it is', async () => {
    for (const broken of ['not json', 'null', '{}', '[]']) {
      await writeFile(ownerFile(), broken)
      await expect(claimOwnership(dir, me)).rejects.toThrow(
        'says not whose data it holds',
      )
      // nothing is written over it
      expect(await readFile(ownerFile(), 'utf8')).toBe(broken)
    }
  })
})
