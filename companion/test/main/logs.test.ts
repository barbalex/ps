import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createLog, lineSplitter } from '../../src/main/logs.ts'

// The agent's output, kept in memory for the window and in a file that does
// not grow without end (local-postgis-sync-proposal.md, §10).

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'companion-log-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('the log of the agent', () => {
  it('cuts a stream into lines as its chunks arrive', () => {
    const lines = lineSplitter()
    expect(lines('a\nb\n')).toEqual(['a', 'b'])
    // what follows the last newline is not a line yet
    expect(lines('c')).toEqual([])
    expect(lines('\nd\n\n')).toEqual(['c', 'd'])
    // the end of the stream makes a last line of what is left
    expect(lines('e', true)).toEqual(['e'])
    expect(lines('', true)).toEqual([])

    const once = lineSplitter()
    expect(once('x\ny', true)).toEqual(['x', 'y'])
  })

  it('keeps the last lines in memory, oldest first', () => {
    const log = createLog({ file: join(dir, 'agent.log'), keep: 3 })
    for (const n of [1, 2, 3, 4, 5]) {
      log.line(n % 2 === 0 ? 'stderr' : 'stdout', `line ${n}`)
    }
    expect(log.tail(2)).toEqual([
      { stream: 'stderr', text: 'line 4' },
      { stream: 'stdout', text: 'line 5' },
    ])
    expect(log.tail(10)).toHaveLength(3)
    expect(log.tail(0)).toEqual([])
    log.line('stdout', 'line 6')
    expect(log.tail(10)[0]?.text).toBe('line 4')
  })

  it('writes every line to the file, one each, and waits for it', async () => {
    const file = join(dir, 'agent.log')
    const log = createLog({ file })
    log.line('stdout', 'first')
    log.line('stderr', 'second')
    await log.flush()
    expect(await readFile(file, 'utf8')).toBe('first\nsecond\n')

    // what was is gone with a start: nothing of it is written again
    log.line('stdout', 'third')
    await log.flush()
    expect(await readFile(file, 'utf8')).toBe('first\nsecond\nthird\n')
  })

  it('starts the file anew from a size, keeping what was once', async () => {
    const file = join(dir, 'agent.log')
    // 8 bytes of an earlier run: the log knows of them
    await writeFile(file, 'old one\n')
    const log = createLog({ file, maxBytes: 20 })
    for (const n of [1, 2, 3]) log.line('stdout', `line ${n}`)
    await log.flush()
    // 8 + 7 = 15, 22 from the second: the third starts the file anew
    expect(await readFile(`${file}.1`, 'utf8')).toBe(
      'old one\nline 1\nline 2\n',
    )
    expect(await readFile(file, 'utf8')).toBe('line 3\n')

    for (const n of [4, 5, 6]) log.line('stdout', `line ${n}`)
    await log.flush()
    // 7, 14, 21 from the sixth: it starts anew, and the copy takes the
    // first's place — what was is kept once
    expect(await readFile(`${file}.1`, 'utf8')).toBe('line 3\nline 4\nline 5\n')
    expect(await readFile(file, 'utf8')).toBe('line 6\n')
  })

  it('goes on when the file cannot be written: the lines are in memory still', async () => {
    const inTheWay = join(dir, 'a file, not a directory')
    await writeFile(inTheWay, '')
    const log = createLog({ file: join(inTheWay, 'agent.log') })
    log.line('stdout', 'still shown')
    await expect(log.flush()).resolves.toBeUndefined()
    expect(log.tail(10)).toEqual([{ stream: 'stdout', text: 'still shown' }])
    expect(await readdir(dir)).toEqual(['a file, not a directory'])
  })
})
