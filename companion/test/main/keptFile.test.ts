import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { MAX_KEPT_BYTES, type KeptEdit } from '../../src/agent/protocol.ts'
import {
  createKeptFile,
  keptDocument,
  keptFileName,
  type KeptFileOptions,
} from '../../src/main/keptFile.ts'

// The file the waiting edits are kept in, and the one they are brought back
// from (src/main/keptFile.ts): the desktop is asked where and which — the
// window names no path —, and a file is written whole or not at all.

const AN_EDIT: KeptEdit = {
  table: 'places',
  rowId: '30000000-0000-7000-8000-000000000001',
  label: 'A point',
  state: 'pending',
  message: null,
  createdAt: '2026-12-08T10:00:03.000Z',
  baseUpdatedAt: '2026-12-08T09:00:00.000Z',
  geojson: { type: 'Point', coordinates: [8.5, 47.5] },
}

const KEPT_AT = Date.UTC(2026, 11, 8, 10, 30)
const document = keptDocument([AN_EDIT], { version: '0.1.3', now: KEPT_AT })
const text = `${JSON.stringify(document, null, 2)}\n`

/** a directory of this test's own, and the files in it */
let dir: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ps-kept-edits-'))
})
afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})
const file = (name: string) => join(dir, name)
const files = async () => (await readdir(dir)).sort()

const NOWHERE: Pick<KeptFileOptions, 'askWhere' | 'askWhich'> = {
  askWhere: async () => null,
  askWhich: async () => null,
}

describe('the document of a list of edits', () => {
  it('says what it is, when it was kept, and by which companion', () => {
    expect(document).toEqual({
      kind: 'ps-companion-edits',
      version: 1,
      keptAt: '2026-12-08T10:30:00.000Z',
      companion: '0.1.3',
      edits: [AN_EDIT],
    })
    expect(keptFileName(KEPT_AT)).toBe('ps-companion-edits-2026-12-08.json')
    // the day in UTC, wherever this runs: not the clock here
    expect(keptFileName(0)).toBe('ps-companion-edits-1970-01-01.json')
  })
})

describe('the file the waiting edits are kept in', () => {
  it('is written whole, where the desktop said — under the name of its day', async () => {
    const where = file('ps-companion-edits-2026-12-08.json')
    const askWhere = vi.fn(async (_name: string) => where)
    const kept = createKeptFile({ askWhere, askWhich: async () => null })

    await expect(kept.save(document)).resolves.toBe(where)
    // offered: the name of the day the document was kept
    expect(askWhere).toHaveBeenCalledWith('ps-companion-edits-2026-12-08.json')
    // the document as text, indented, ending in a newline — and nothing
    // beside it: no temporary file is left
    expect(await readFile(where, 'utf8')).toBe(text)
    expect(await files()).toEqual(['ps-companion-edits-2026-12-08.json'])

    // an older file, longer than the new one: replaced whole
    await writeFile(where, `${'an older file, '.repeat(100)}`)
    await expect(kept.save(document)).resolves.toBe(where)
    expect(await readFile(where, 'utf8')).toBe(text)
    expect(await files()).toEqual(['ps-companion-edits-2026-12-08.json'])
  })

  it('is not written where the desktop said nowhere', async () => {
    const kept = createKeptFile(NOWHERE)
    await expect(kept.save(document)).resolves.toBeNull()
    expect(await files()).toEqual(['ps-companion-edits-2026-12-08.json'])
  })

  it('is not left half where it could not be written', async () => {
    // a directory that is not there: nothing can be written
    const nowhere = createKeptFile({
      ...NOWHERE,
      askWhere: async () => file('nowhere/ps-companion-edits.json'),
    })
    await expect(nowhere.save(document)).rejects.toThrow('ENOENT')
    expect(await files()).toEqual(['ps-companion-edits-2026-12-08.json'])

    // the place is taken by a directory of files: written beside it, it
    // cannot be put there — and what was written beside it is gone again
    await mkdir(file('taken'))
    await writeFile(file('taken/a-file'), 'x')
    try {
      const taken = createKeptFile({
        ...NOWHERE,
        askWhere: async () => file('taken'),
      })
      await expect(taken.save(document)).rejects.toThrow()
      expect(await files()).toEqual([
        'ps-companion-edits-2026-12-08.json',
        'taken',
      ])
    } finally {
      await rm(file('taken'), { recursive: true, force: true })
    }
  })
})

describe('the file edits are brought back from', () => {
  const OF_MINE = { ...NOWHERE, askWhich: async () => file('kept.json') }

  it('is read as its text — and nothing where the desktop said none', async () => {
    await writeFile(file('kept.json'), text)
    await expect(createKeptFile(OF_MINE).read()).resolves.toBe(text)
    await expect(createKeptFile(NOWHERE).read()).resolves.toBeNull()
    // a file that is not there: the error is the desktop's own
    const missing = createKeptFile({
      ...NOWHERE,
      askWhich: async () => file('not-there.json'),
    })
    await expect(missing.read()).rejects.toThrow('ENOENT')
  })

  it('is not read where it holds more than a command carries', async () => {
    const big = file('big.json')
    const ofBig = createKeptFile({ ...NOWHERE, askWhich: async () => big })
    try {
      await writeFile(big, 'x'.repeat(MAX_KEPT_BYTES + 1))
      await expect(ofBig.read()).rejects.toThrow(
        `the file holds more than is read: at most ${MAX_KEPT_BYTES} bytes`,
      )
      // one byte less: read, whole
      await writeFile(big, 'x'.repeat(MAX_KEPT_BYTES))
      await expect(ofBig.read()).resolves.toHaveLength(MAX_KEPT_BYTES)
    } finally {
      await rm(big, { force: true })
    }
  })
})
