import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createApp, type AppDeps } from '../../src/main/app.ts'
import type { CompanionView } from '../../src/main/bridge.ts'
import type { LogLine } from '../../src/main/logs.ts'
import { createSupervisor } from '../../src/main/supervisor.ts'
import { aStatus } from '../statusFixture.ts'
import { spawns } from './fakeAgent.ts'

// The companion wired together — the agent under its supervisor, the tray,
// the window and the log — with a tray, a window and a quit of the test's.

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

const info = {
  version: '0.1.0',
  electron: '45.6.1',
  node: '24.23.0',
  platform: 'linux x64',
}

const harness = ({ tray: withTray = true } = {}) => {
  const { spawn, last, processes } = spawns()
  const supervisor = createSupervisor(spawn)
  const lines: LogLine[] = []
  const told: CompanionView[] = []
  const tray = { update: vi.fn() }
  const deps = {
    showWindow: vi.fn(),
    openPath: vi.fn(async (_path: string) => ''),
    quit: vi.fn(),
    info,
    tell: vi.fn((view: CompanionView) => {
      told.push(view)
    }),
  }
  const app = createApp({
    supervisor,
    log: {
      line: (stream, text) => {
        lines.push({ stream, text })
      },
      tail: (count) => lines.slice(-count),
    },
    tray: withTray ? tray : null,
    ...deps,
  } satisfies AppDeps)
  return { app, supervisor, last, processes, lines, told, tray, deps }
}

/** lets what was set off run its course */
const settled = async () => {
  for (let round = 0; round < 10; round++) await Promise.resolve()
}

describe('the companion as an application', () => {
  it('starts the agent once, and keeps the tray and the window told', async () => {
    const { app, last, processes, tray, told } = harness()
    expect(told).toEqual([])

    app.start()
    app.start()
    expect(processes).toHaveLength(1)
    expect(tray.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: 'starting' }),
    )
    expect(told.at(-1)).toEqual({
      supervisor: expect.objectContaining({ phase: 'starting' }),
      app: { ...info, dataDir: null },
    })

    last().report(aStatus())
    expect(tray.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: 'running', status: aStatus() }),
    )
    expect(told.at(-1)).toEqual({
      supervisor: expect.objectContaining({ phase: 'running' }),
      app: { ...info, dataDir: '/home/me/.ps-companion' },
    })
    expect(await app.bridge.view()).toEqual(told.at(-1))
  })

  it('goes on where the desktop has no place for a tray', async () => {
    const { app, last, told, deps } = harness({ tray: false })
    app.start()
    last().report(aStatus())

    expect(told.at(-1)?.supervisor.phase).toBe('running')
    app.trayAction('show')
    expect(deps.showWindow).toHaveBeenCalledTimes(1)
    const pausing = app.bridge.pause()
    expect(last().sent).toEqual([{ id: 1, command: 'pause' }])
    last().answer(1, true)
    await expect(pausing).resolves.toBeUndefined()
  })

  it('hands the window’s calls to the agent', async () => {
    const { app, last, lines } = harness()
    app.start()

    const pausing = app.bridge.pause()
    expect(last().sent).toEqual([{ id: 1, command: 'pause' }])
    last().answer(1, true)
    await expect(pausing).resolves.toBeUndefined()

    const resuming = app.bridge.resume()
    expect(last().sent.at(-1)).toEqual({ id: 2, command: 'resume' })
    last().answer(2, false, 'the service cannot be reached')
    await expect(resuming).rejects.toThrow('the service cannot be reached')

    app.trayAction('show')
    await settled()
    lines.push({ stream: 'stderr', text: 'the last line' })
    expect(await app.bridge.logs(1)).toEqual([
      { stream: 'stderr', text: 'the last line' },
    ])

    await app.bridge.quit()
    // quit goes to the app, not to the agent: that is prepareQuit's
    expect(last().sent).toHaveLength(2)
  })

  it('does what the tray’s entries say', async () => {
    const { app, last, processes, deps } = harness()
    app.start()
    last().report(aStatus())

    app.trayAction('status')
    app.trayAction('show')
    expect(deps.showWindow).toHaveBeenCalledTimes(1)

    // running: the toggle pauses
    app.trayAction('toggle')
    await settled()
    expect(last().sent.at(-1)).toEqual({ id: 1, command: 'pause' })
    last().answer(1, true)
    await settled()
    last().report(aStatus({ paused: true }))

    // paused: it resumes
    app.trayAction('toggle')
    await settled()
    expect(last().sent.at(-1)).toEqual({ id: 2, command: 'resume' })
    last().answer(2, true)
    await settled()

    app.trayAction('restart')
    await settled()
    expect(last().sent.at(-1)).toEqual({ id: 3, command: 'stop' })
    expect(processes).toHaveLength(1)
    last().exit(0)
    await settled()
    expect(processes).toHaveLength(2)
    expect(app.view().supervisor.phase).toBe('starting')

    app.trayAction('quit')
    expect(deps.quit).toHaveBeenCalledTimes(1)
  })

  it('opens the data directory once the agent said where it is', async () => {
    const { app, last, deps } = harness()
    app.start()
    await expect(app.bridge.openDataDirectory()).rejects.toThrow(
      'the agent has not said yet where its data lives',
    )
    expect(deps.openPath).not.toHaveBeenCalled()

    last().report(aStatus({ dataDir: '/home/me/elsewhere' }))
    await expect(app.bridge.openDataDirectory()).resolves.toBeUndefined()
    expect(deps.openPath).toHaveBeenCalledWith('/home/me/elsewhere')

    // the window cannot name a path
    await app.bridge.openDataDirectory()
    expect(vi.mocked(deps.openPath).mock.calls).toEqual([
      ['/home/me/elsewhere'],
      ['/home/me/elsewhere'],
    ])

    vi.mocked(deps.openPath).mockResolvedValueOnce('No application found')
    await expect(app.bridge.openDataDirectory()).rejects.toThrow(
      'No application found',
    )
  })

  it('keeps the agent’s life in the log, and a choice that went wrong too', async () => {
    const { app, last, lines, told } = harness()
    // the app's lines carry the time, as the agent's do
    const stamp = /^\d\d:\d\d:\d\d\.\d{3} /
    const said = (of: { stream: string; text: string }[]) =>
      of.map((line) => [line.stream, line.text.replace(stamp, '')])
    app.start()
    expect(lines).toEqual([])

    last().report(aStatus())
    expect(said(lines)).toEqual([['stdout', 'agent running (pid 4242)']])
    expect(lines[0]?.text).toMatch(stamp)
    // every round's status is no new life
    last().report(aStatus())
    expect(lines).toHaveLength(1)

    last().exit(1)
    expect(said(lines).at(-1)).toEqual([
      'stderr',
      '! Restarting — went away with code 1',
    ])

    vi.advanceTimersByTime(1_000)
    last().dieOf('set PS_PASSWORD to the password of the user')
    last().exit(1)
    expect(said(lines).at(-1)).toEqual([
      'stderr',
      '! Not started: set PS_PASSWORD to the password of the user',
    ])

    // what the tray was asked for and could not be had: told, and outlived
    const toldSoFar = told.length
    app.trayAction('toggle')
    await settled()
    expect(said(lines).at(-1)).toEqual(['stderr', '! the agent is not running'])
    expect(told).toHaveLength(toldSoFar + 1)
    expect(app.view().supervisor.phase).toBe('refused')

    expect(said(await app.bridge.logs(3))).toEqual([
      ['stderr', '! Restarting — went away with code 1'],
      ['stderr', '! Not started: set PS_PASSWORD to the password of the user'],
      ['stderr', '! the agent is not running'],
    ])
  })

  it('ends the agent before the app quits, and once', async () => {
    const { app, last } = harness()
    app.start()
    last().report(aStatus())

    const quitting = app.prepareQuit()
    expect(last().sent).toEqual([{ id: 1, command: 'stop' }])
    expect(app.view().supervisor.phase).toBe('stopping')
    last().exit(0)
    await expect(quitting).resolves.toBeUndefined()
    expect(app.view().supervisor.phase).toBe('stopped')
    await expect(app.prepareQuit()).resolves.toBeUndefined()
    expect(last().sent).toHaveLength(1)
  })
})
