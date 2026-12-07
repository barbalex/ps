import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DataReport, Overview } from '../../src/agent/protocol.ts'
import { createApp, type AppDeps } from '../../src/main/app.ts'
import type { CompanionView } from '../../src/main/bridge.ts'
import type { IdentityState } from '../../src/main/identity.ts'
import type { LogLine } from '../../src/main/logs.ts'
import { createSupervisor } from '../../src/main/supervisor.ts'
import type { Release } from '../../src/main/update.ts'
import { aStatus } from '../statusFixture.ts'
import { fakeIdentity } from './fakeIdentity.ts'
import { spawns } from './fakeAgent.ts'

// The companion wired together — the sign-in, the agent under its
// supervisor, the tray, the window and the log — with a tray, a window and a
// quit of the test's.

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
  language: 'en' as const,
}

const AN_EDIT = 'a50b4c1e-0000-7000-8000-000000000001'
const DATA_DIR = '/home/me/.ps-companion'

/** what the agent says of the data directory in its one run over it */
const report: DataReport = {
  present: true,
  bytes: 318,
  projects: [{ id: 'p1', name: 'A project', subprojects: 1, places: 3 }],
  edits: [],
  layers: [],
  owner: {
    userId: '00000000-0000-7000-8000-000000000099',
    email: 'someone-else@example.com',
    name: 'Someone Else',
  },
  unsent: 2,
}

/** what the serving agent answers */
const overview: Overview = {
  present: true,
  bytes: 318,
  projects: [{ id: 'p1', name: 'A project', subprojects: 1, places: 3 }],
  edits: [],
  layers: [],
}

/** the signed-in user the fake identity knows */
const signedIn: IdentityState = {
  state: 'signed-in',
  user: {
    id: '00000000-0000-7000-8000-000000000042',
    email: 'me@example.com',
    name: 'Me',
  },
  sessionOnly: false,
}

/** what a test may change of the app's — the tray, and what is faked above all, are its own choice here */
type Overridden = Partial<
  Omit<AppDeps, 'tray' | 'supervisor' | 'identity' | 'removal' | 'log'>
>

const harness = ({
  tray: withTray = true,
  left = signedIn,
  ...extra
}: { tray?: boolean; left?: IdentityState } & Overridden = {}) => {
  const { spawn, last, processes } = spawns()
  const supervisor = createSupervisor(spawn)
  const identityOf = fakeIdentity(left)
  const lines: LogLine[] = []
  const told: CompanionView[] = []
  const tray = { update: vi.fn() }
  const removal = {
    inspect: vi.fn(async () => report),
    remove: vi.fn(async (_discardEdits: boolean) => undefined),
  }
  const deps = {
    showWindow: vi.fn(),
    openPath: vi.fn(async (_path: string) => ''),
    quit: vi.fn(),
    info,
    dataDir: DATA_DIR,
    tell: vi.fn((view: CompanionView) => {
      told.push(view)
    }),
  }
  const app = createApp({
    supervisor,
    identity: identityOf.identity,
    removal,
    log: {
      line: (stream, text) => {
        lines.push({ stream, text })
      },
      tail: (count) => lines.slice(-count),
    },
    tray: withTray ? tray : null,
    ...deps,
    ...extra,
  } satisfies AppDeps)
  return {
    app,
    supervisor,
    identity: identityOf,
    removal,
    last,
    processes,
    lines,
    told,
    tray,
    deps,
  }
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
    await settled()
    expect(processes).toHaveLength(1)
    expect(tray.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: 'starting' }),
    )
    expect(told.at(-1)).toEqual({
      supervisor: expect.objectContaining({ phase: 'starting' }),
      identity: signedIn,
      app: { ...info, dataDir: DATA_DIR, update: null },
    })
    expect(await app.bridge.view()).toEqual(told.at(-1))

    last().report(aStatus())
    expect(tray.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: 'running', status: aStatus() }),
    )
    // the directory is the main process's to name, not the agent's to report
    expect(told.at(-1)).toEqual({
      supervisor: expect.objectContaining({ phase: 'running' }),
      identity: signedIn,
      app: { ...info, dataDir: DATA_DIR, update: null },
    })
    expect(await app.bridge.view()).toEqual(told.at(-1))
  })

  it('starts no agent where nobody is signed in, and says why', async () => {
    const { app, identity, processes, told, tray } = harness({
      left: { state: 'signed-out', why: 'never' },
    })
    app.start()
    await settled()
    expect(processes).toHaveLength(0)
    expect(app.view()).toMatchObject({
      supervisor: {
        phase: 'signedOut',
        reason: 'Nobody is signed in on this computer.',
      },
      identity: { state: 'signed-out', why: 'never' },
    })
    // the tray and the window are told, as for any other state
    expect(tray.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: 'signedOut' }),
    )
    expect(told.at(-1)?.supervisor.phase).toBe('signedOut')

    // signing in is the way on: the agent starts once there is a session
    await app.bridge.signIn()
    await settled()
    expect(identity.identity.signIn).toHaveBeenCalledTimes(1)
    expect(processes).toHaveLength(1)
    expect(app.view().supervisor.phase).toBe('starting')
  })

  it('signs out: the agent ends, and nothing is started again', async () => {
    const { app, last, processes, identity } = harness()
    app.start()
    await settled()
    last().report(aStatus())

    const signingOut = app.bridge.signOut()
    await settled()
    // ended as gently as the agent lets itself be — it is asked first
    expect(last().sent).toEqual([{ id: 1, command: 'stop' }])
    expect(identity.identity.signOut).not.toHaveBeenCalled()
    last().exit(0)
    await expect(signingOut).resolves.toBeUndefined()
    expect(identity.identity.signOut).toHaveBeenCalledTimes(1)
    expect(app.view()).toMatchObject({
      supervisor: { phase: 'signedOut', reason: 'You signed out here.' },
      identity: { state: 'signed-out', why: 'signed-out' },
    })
    expect(processes).toHaveLength(1)

    // nothing comes of restarting from here
    await expect(app.bridge.restart()).rejects.toThrow(
      'signed out — sign in first',
    )
    expect(processes).toHaveLength(1)
  })

  it('goes on where the desktop has no place for a tray', async () => {
    const { app, last, told, deps } = harness({ tray: false })
    app.start()
    await settled()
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
    await settled()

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
    await settled()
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

    // signing out from the tray ends the agent and the sign-in
    app.trayAction('signOut')
    await settled()
    expect(last().sent.at(-1)).toEqual({ id: 4, command: 'stop' })
    last().exit(0)
    await settled()
    expect(app.view()).toMatchObject({
      supervisor: { phase: 'signedOut' },
      identity: { state: 'signed-out', why: 'signed-out' },
    })

    // and signing in from the tray shows the window and starts the agent
    app.trayAction('signIn')
    await settled()
    expect(deps.showWindow).toHaveBeenCalledTimes(2)
    expect(processes).toHaveLength(3)
    expect(app.view().supervisor.phase).toBe('starting')

    app.trayAction('quit')
    expect(deps.quit).toHaveBeenCalledTimes(1)
  })

  it('opens the data directory the main process named — before any agent said anything', async () => {
    const { app, deps, processes } = harness({
      left: { state: 'signed-out', why: 'never' },
    })
    app.start()
    await settled()
    expect(processes).toHaveLength(0)

    await expect(app.bridge.openDataDirectory()).resolves.toBeUndefined()
    expect(deps.openPath).toHaveBeenCalledWith(DATA_DIR)

    // the window cannot name a path
    await app.bridge.openDataDirectory()
    expect(vi.mocked(deps.openPath).mock.calls).toEqual([
      [DATA_DIR],
      [DATA_DIR],
    ])

    vi.mocked(deps.openPath).mockResolvedValueOnce('No application found')
    await expect(app.bridge.openDataDirectory()).rejects.toThrow(
      'No application found',
    )
  })

  it('says what the local data holds: of the agent where it serves, of its one run where none does', async () => {
    const { app, last, removal } = harness()
    // no agent yet: one run of the agent comes at what is there
    await expect(app.bridge.overview()).resolves.toBe(report)
    expect(removal.inspect).toHaveBeenCalledTimes(1)

    // starting: neither can say yet
    app.start()
    await settled()
    expect(app.view().supervisor.phase).toBe('starting')
    await expect(app.bridge.overview()).rejects.toThrow(
      'the agent is starting — ask again in a moment',
    )
    expect(removal.inspect).toHaveBeenCalledTimes(1)

    // serving: the agent is asked, and its answer says whose data it is
    last().report(aStatus({ edits: { pending: 1, sent: 0, rejected: 2 } }))
    const asking = app.bridge.overview()
    expect(last().sent).toEqual([{ id: 1, command: 'overview' }])
    last().say({ id: 1, ok: true, result: overview })
    const shown = await asking
    expect(shown).toEqual({
      ...overview,
      owner: {
        userId: aStatus().user.id,
        email: aStatus().user.email,
        name: aStatus().user.name,
      },
      unsent: 3,
    })
    expect(removal.inspect).toHaveBeenCalledTimes(1)

    // ended: one run again
    last().dieOf('went away')
    last().exit(1)
    await settled()
    expect(app.view().supervisor.phase).toBe('refused')
    await expect(app.bridge.overview()).resolves.toBe(report)
    expect(removal.inspect).toHaveBeenCalledTimes(2)
  })

  it('has the agent discard one refused edit by its id', async () => {
    const { app, last, removal } = harness()
    app.start()
    await settled()
    const discarding = app.bridge.discardEdit(AN_EDIT)
    expect(last().sent).toEqual([
      { id: 1, command: 'discardEdits', ids: [AN_EDIT] },
    ])
    last().answer(1, true)
    await expect(discarding).resolves.toBeUndefined()
    expect(removal.remove).not.toHaveBeenCalled()
  })

  it('removes the local data: the agent ends first, and starts anew — the sign-in stays', async () => {
    const { app, last, processes, removal, identity, lines } = harness()
    app.start()
    await settled()
    last().report(aStatus())

    const removing = app.bridge.removeData(false)
    await settled()
    // the agent holds the database and the lock on its directory: asked to end first
    expect(last().sent).toEqual([{ id: 1, command: 'stop' }])
    expect(removal.remove).not.toHaveBeenCalled()
    last().exit(0)
    await expect(removing).resolves.toBeUndefined()
    expect(removal.remove).toHaveBeenCalledWith(false)
    // a new agent over the empty directory; nobody signed out
    expect(processes).toHaveLength(2)
    expect(app.view().supervisor.phase).toBe('starting')
    expect(app.view().identity).toEqual(signedIn)
    expect(identity.identity.signOut).not.toHaveBeenCalled()
    expect(
      lines.filter((line) => line.text.includes('removed the local data')),
    ).toHaveLength(1)

    // told to discard the waiting edits: said so to the one run
    last().report(aStatus())
    const again = app.bridge.removeData(true)
    await settled()
    last().exit(0)
    await again
    expect(removal.remove).toHaveBeenLastCalledWith(true)
    expect(processes).toHaveLength(3)
  })

  it('removes the local data signed out: nothing is started', async () => {
    const { app, removal, processes } = harness({
      left: { state: 'signed-out', why: 'signed-out' },
    })
    app.start()
    await settled()
    await expect(app.bridge.removeData(false)).resolves.toBeUndefined()
    expect(removal.remove).toHaveBeenCalledWith(false)
    expect(processes).toHaveLength(0)
    // and it stays "signed out": a sign-in starts the agent from there
    expect(app.view()).toMatchObject({
      supervisor: { phase: 'signedOut' },
      identity: { state: 'signed-out', why: 'signed-out' },
    })
    await app.bridge.signIn()
    await settled()
    expect(processes).toHaveLength(1)
  })

  it('removes the local data from refused — the data of another account — and starts anew', async () => {
    const { app, last, processes, removal, identity } = harness()
    app.start()
    await settled()
    last().dieOf(
      'the data directory /home/me/.ps-companion holds the data of someone-else@example.com',
    )
    last().exit(1)
    await settled()
    expect(app.view().supervisor.phase).toBe('refused')

    // nothing runs: the one run removes, and the agent starts over the empty directory
    await expect(app.bridge.removeData(false)).resolves.toBeUndefined()
    expect(last().sent).toEqual([])
    expect(removal.remove).toHaveBeenCalledWith(false)
    expect(processes).toHaveLength(2)
    expect(app.view().supervisor.phase).toBe('starting')
    expect(app.view().identity).toEqual(signedIn)
    expect(identity.identity.signIn).not.toHaveBeenCalled()
  })

  it('brings the agent back where the removal was refused — nothing was removed', async () => {
    const { app, last, processes, removal } = harness()
    app.start()
    await settled()
    last().report(aStatus())
    removal.remove.mockRejectedValueOnce(
      new Error(
        '2 edit(s) in /home/me/.ps-companion are not accepted by the server',
      ),
    )

    const removing = app.bridge.removeData(false)
    await settled()
    last().exit(0)
    await expect(removing).rejects.toThrow('are not accepted by the server')
    expect(app.view().supervisor.phase).toBe('starting')
    expect(processes).toHaveLength(2)
  })

  it('keeps the agent’s life in the log, and a choice that went wrong too', async () => {
    const { app, last, lines, told } = harness()
    // the app's lines carry the time, as the agent's do
    const stamp = /^\d\d:\d\d:\d\d\.\d\d\d /
    const said = (of: { stream: string; text: string }[]) =>
      of.map((line) => [line.stream, line.text.replace(stamp, '')])
    app.start()
    await settled()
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
    await settled()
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

  it('says in the log what restore could not read', async () => {
    const { app, identity, lines, processes } = harness()
    identity.restore.mockRejectedValueOnce(new Error('EACCES: permission denied'))
    app.start()
    await settled()
    expect(processes).toHaveLength(0)
    expect(lines).toEqual([{ stream: 'stderr', text: '! EACCES: permission denied' }])
  })
})

describe('a newer companion', () => {
  const HOUR = 60 * 60 * 1000
  const SIX_HOURS = 6 * HOUR
  const NEWER: Release = {
    version: '0.1.1',
    address: 'https://github.com/barbalex/ps/releases/tag/companion-v0.1.1',
  }

  /** how often what was told changed its `app.update`, from where on */
  const changesOf = (told: CompanionView[], from: number): number => {
    let changes = 0
    let last: Release | null | undefined
    for (const view of told.slice(from)) {
      if (view.app.update !== last) {
        changes += 1
        last = view.app.update
      }
    }
    return changes
  }

  it('is asked for at start and then every few hours, and told where the answer changed', async () => {
    const answers: (Release | null)[] = [null, NEWER, NEWER, null]
    const askForUpdate = vi.fn(async () => answers.shift() ?? null)
    const { app, told } = harness({ askForUpdate, every: SIX_HOURS })
    app.start()
    await settled()
    expect(askForUpdate).toHaveBeenCalledTimes(1)
    expect(app.view().app.update).toBeNull()
    const from = told.length

    // not before the hours went by
    await vi.advanceTimersByTimeAsync(SIX_HOURS - 1)
    expect(askForUpdate).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(askForUpdate).toHaveBeenCalledTimes(2)
    expect(app.view().app.update).toEqual(NEWER)
    expect(changesOf(told, from)).toBe(1)

    // the same answer again is nothing new
    await vi.advanceTimersByTimeAsync(SIX_HOURS)
    expect(askForUpdate).toHaveBeenCalledTimes(3)
    expect(changesOf(told, from)).toBe(1)

    // and a release that is gone is offered no more
    await vi.advanceTimersByTimeAsync(SIX_HOURS)
    expect(askForUpdate).toHaveBeenCalledTimes(4)
    expect(app.view().app.update).toBeNull()
    expect(changesOf(told, from)).toBe(2)
  })

  it('is not said where the ask failed — and asked again sooner than in six hours', async () => {
    const askForUpdate = vi
      .fn<() => Promise<Release | null>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(null)
    const { app, told, lines } = harness({ askForUpdate, every: SIX_HOURS })
    app.start()
    await settled()
    expect(askForUpdate).toHaveBeenCalledTimes(1)
    const before = told.length

    // a quarter of an hour later, not six: the next ask
    await vi.advanceTimersByTimeAsync(15 * 60 * 1000 - 1)
    expect(askForUpdate).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(askForUpdate).toHaveBeenCalledTimes(2)
    expect(app.view().app.update).toBeNull()
    expect(told).toHaveLength(before)
    // the failure is in nobody’s words
    expect(lines.filter((line) => line.text.includes('offline'))).toEqual([])
  })

  it('is left alone by a quit: nothing asks after the app ended', async () => {
    const askForUpdate = vi.fn(async () => null)
    const { app, last } = harness({ askForUpdate, every: HOUR })
    app.start()
    await settled()
    last().report(aStatus())
    const quitting = app.prepareQuit()
    last().exit(0)
    await quitting
    await vi.advanceTimersByTimeAsync(3 * HOUR)
    expect(askForUpdate).toHaveBeenCalledTimes(1)
  })
})
