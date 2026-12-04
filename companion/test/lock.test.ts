import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { acquireLock, lockHolder } from '../src/agent/lock.ts'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ps-companion-lock-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('the agent’s lock on a data directory', () => {
  it('makes this process the one agent of it, until it releases', async () => {
    const release = await acquireLock(dir)
    expect(await lockHolder(dir)).toBe(process.pid)
    await expect(acquireLock(dir)).rejects.toThrow(
      `another agent serves ${dir} (pid ${process.pid}) — stop it first`,
    )

    await release()
    expect(await lockHolder(dir)).toBe(null)
    const again = await acquireLock(dir)
    await again()
  })

  it('takes over the lock of a process that is gone', async () => {
    const gone = spawnSync(process.execPath, ['-e', ''])
    await writeFile(join(dir, 'agent.lock'), `${gone.pid}\n`)
    expect(await lockHolder(dir)).toBe(null)

    const release = await acquireLock(dir)
    expect(await readFile(join(dir, 'agent.lock'), 'utf8')).toBe(
      `${process.pid}\n`,
    )
    await release()
  })

  it('is not held by a file that names no process', async () => {
    await writeFile(join(dir, 'agent.lock'), 'not a pid')
    expect(await lockHolder(dir)).toBe(null)
    const release = await acquireLock(dir)
    await release()
  })
})
