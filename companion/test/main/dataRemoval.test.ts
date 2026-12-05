import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DataReport } from '../../src/agent/protocol.ts'
import { createRemoval } from '../../src/main/dataRemoval.ts'
import { aStatus } from '../statusFixture.ts'
import { FakeProcess } from './fakeAgent.ts'

// The agent's one run over the data directory, as the main process waits on
// it: what it reports passes, its refusal is said in its words, and a run
// that ends without a word is no answer. And one at a time: a run holds the
// directory until it ends.

const report: DataReport = {
  present: true,
  bytes: 318,
  projects: [],
  edits: [],
  layers: [],
  owner: null,
  unsent: 0,
}

const harness = () => {
  const runs: FakeProcess[] = []
  const flags: string[][] = []
  const removal = createRemoval(
    (own) => {
      flags.push(own)
      const run = new FakeProcess()
      runs.push(run)
      return run
    },
    { timeoutMs: 1_000 },
  )
  return { removal, flags, runs, last: () => runs.at(-1)! }
}

/** lets what waits on a run that ended take its turn */
const turn = async () => {
  for (let at = 0; at < 4; at++) await Promise.resolve()
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('the agent’s one run over the data directory', () => {
  it('says what the directory holds', async () => {
    const { removal, flags, last } = harness()
    const asking = removal.inspect()
    expect(flags).toEqual([['--inspect-data']])
    last().say({ event: 'report', report })
    await expect(asking).resolves.toBe(report)
  })

  it('removes — with the flag that says to discard the waiting edits only where it is told', async () => {
    const { removal, flags, last } = harness()
    const removing = removal.remove(false)
    expect(flags).toEqual([['--remove-data']])
    // what it came to: nothing there any more
    last().say({
      event: 'report',
      report: { ...report, present: false, bytes: 0 },
    })
    await expect(removing).resolves.toBeUndefined()
    // gone: only then is the directory the next run's
    last().exit(0)
    await turn()

    const again = removal.remove(true)
    expect(flags.at(-1)).toEqual(['--remove-data', '--discard-edits'])
    last().say({ event: 'report', report })
    await expect(again).resolves.toBeUndefined()
  })

  it('refuses as the run refused, in its words', async () => {
    const { removal, last } = harness()
    const removing = removal.remove(false)
    last().dieOf(
      '2 edit(s) in /home/me/.ps-companion are not accepted by the server',
    )
    last().exit(1)
    await expect(removing).rejects.toThrow('are not accepted by the server')
  })

  it('is no answer where it ended without a word', async () => {
    const { removal, last } = harness()
    const asking = removal.inspect()
    last().exit(0)
    await expect(asking).rejects.toThrow(
      'the run over the data directory ended with code 0 before it said what it came to',
    )

    const again = removal.inspect()
    last().exit(null, 'SIGTERM')
    await expect(again).rejects.toThrow('ended with SIGTERM before it said')
  })

  it('lets only what is a report through', async () => {
    const { removal, last } = harness()
    const asking = removal.inspect()
    for (const notAReport of [
      null,
      { event: 'status', status: aStatus() },
      { event: 'report' },
      {
        event: 'report',
        report: {
          present: 'yes',
          bytes: 0,
          projects: [],
          edits: [],
          owner: null,
          unsent: 0,
        },
      },
      { event: 'report', report: { ...report, unsent: '0' } },
    ]) {
      last().say(notAReport)
    }
    last().exit(0)
    await expect(asking).rejects.toThrow('before it said what it came to')
  })

  it('is refused where the agent could not be started', async () => {
    const { removal, last } = harness()
    const asking = removal.inspect()
    last().fail(new Error('spawn electron ENOENT'))
    await expect(asking).rejects.toThrow(
      'the agent could not be started: spawn electron ENOENT',
    )

    const throwing = createRemoval(() => {
      throw new Error('no binary')
    })
    await expect(throwing.inspect()).rejects.toThrow('no binary')
  })

  it('is given up on where it says nothing in time', async () => {
    const { removal, last } = harness()
    const asking = removal.inspect()
    vi.advanceTimersByTime(999)
    last().say({ event: 'status', status: aStatus() })
    vi.advanceTimersByTime(1)
    await expect(asking).rejects.toThrow(
      'the run over the data directory said nothing in 1 s',
    )
    expect(last().killed).toEqual(['SIGKILL'])
  })

  it('is ended by an answer once: what it says later changes nothing', async () => {
    const { removal, last } = harness()
    const asking = removal.inspect()
    last().say({ event: 'report', report })
    last().dieOf('too late')
    last().exit(1)
    await expect(asking).resolves.toBe(report)
  })

  it('is one at a time: the next starts when the one before ended — answered though it is', async () => {
    const { removal, flags, runs } = harness()
    const looking = removal.inspect()
    const removing = removal.remove(false)
    // the first is booting: the second does not start, for they would meet
    // in the data directory
    expect(flags).toEqual([['--inspect-data']])

    runs[0]!.say({ event: 'report', report })
    await expect(looking).resolves.toBe(report)
    // answered — and holding the directory until it ends
    expect(flags).toEqual([['--inspect-data']])

    runs[0]!.exit(0)
    await turn()
    expect(flags).toEqual([['--inspect-data'], ['--remove-data']])
    runs[1]!.say({
      event: 'report',
      report: { ...report, present: false, bytes: 0 },
    })
    await expect(removing).resolves.toBeUndefined()
  })

  it('lets the next come once the one before was given up on and killed', async () => {
    const { removal, flags, last } = harness()
    const asking = removal.inspect()
    vi.advanceTimersByTime(1_000)
    await expect(asking).rejects.toThrow('said nothing in 1 s')
    expect(last().killed).toEqual(['SIGKILL'])
    // killed, not gone yet: still one at a time
    const next = removal.inspect()
    expect(flags).toHaveLength(1)
    last().exit(null, 'SIGKILL')
    await turn()
    expect(flags).toHaveLength(2)
    last().say({ event: 'report', report })
    await expect(next).resolves.toBe(report)
  })

  it('lets the next come at once where the one before could not be started', async () => {
    let starts = 0
    const runs: FakeProcess[] = []
    const removal = createRemoval(
      () => {
        if (starts++ === 0) throw new Error('no binary')
        const run = new FakeProcess()
        runs.push(run)
        return run
      },
      { timeoutMs: 1_000 },
    )
    await expect(removal.inspect()).rejects.toThrow('no binary')
    const next = removal.inspect()
    expect(runs).toHaveLength(1)
    runs[0]!.say({ event: 'report', report })
    await expect(next).resolves.toBe(report)
  })
})
