import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { isDataReport } from '../src/agent/protocol.ts'
import { packageDir } from '../src/agent/paths.ts'

/**
 * The agent runs unbundled, from its files, under the Node that Electron
 * brings (src/main/index.ts) — 24.23, which strips TypeScript's types and
 * transforms nothing else. Node 26 runs this suite and accepts more: a
 * parameter property passed every unit test, and the agent the shell started
 * died at once, five times over (phase B, part 3). So the entry is run here
 * as the shell runs it — its one run over a data directory, which needs no
 * stack and ends by itself (src/main/dataRemoval.ts) — under Electron's
 * binary. ESLint's erasable-syntax-only names the line before that.
 */

// what `electron` is outside Electron: its binary
const electron = createRequire(import.meta.url)('electron') as string

let dir: string

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ps-companion-entry-'))
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('the agent’s entry under the Node that Electron brings', () => {
  it('runs from its files, as the shell starts it', () => {
    const run = spawnSync(
      electron,
      [
        join(packageDir, 'src', 'agent', 'main.ts'),
        '--inspect-data',
        '--data-dir',
        dir,
      ],
      {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        encoding: 'utf8',
        timeout: 60_000,
      },
    )
    // what went wrong is the message — Node's own, with the file and the line
    expect(run.stderr).toBe('')
    expect(run.error).toBeUndefined()
    expect(run.status).toBe(0)
    const last = run.stdout.trim().split('\n').at(-1) ?? ''
    const told = JSON.parse(last) as { event?: unknown; report?: unknown }
    expect(told.event).toBe('report')
    expect(isDataReport(told.report)).toBe(true)
    expect(told.report).toMatchObject({ present: false, owner: null })
  })
})
