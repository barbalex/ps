import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  Chosen,
  DataReport,
  Diagnostics,
  KeptEdit,
  KeptEdits,
  Overview,
  SubprojectView,
} from '../../src/agent/protocol.ts'
import { createApp, type AppDeps } from '../../src/main/app.ts'
import type { CompanionView } from '../../src/main/bridge.ts'
import type { IdentityState } from '../../src/main/identity.ts'
import type { LogLine } from '../../src/main/logs.ts'
import { RELEASES_AT } from '../../src/main/outside.ts'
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
  // a checkout here: nobody asks for a newer companion (update.test.ts)
  installed: false,
}

const AN_EDIT = 'a50b4c1e-0000-7000-8000-000000000001'
const ANOTHER = 'a50b4c1e-0000-7000-8000-000000000002'
const DATA_DIR = '/home/me/.ps-companion'

/** what the agent says of the data directory in its one run over it */
const report: DataReport = {
  present: true,
  bytes: 318,
  projects: [{ id: 'p1', name: 'A project', subprojects: 1, places: 3, chosen: null }],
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
  projects: [{ id: 'p1', name: 'A project', subprojects: 1, places: 3, chosen: null }],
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

/** what the serving agent knows of its sync, for a diagnostics report */
const quiet = { count: 0, last: null }
const known: Diagnostics = {
  cursors: [
    {
      subscription: 'ps-sync-stage-1',
      shape: 'projects',
      handle: 'handle-projects',
      offset: '100_0',
      lastLsn: '100',
    },
  ],
  lastAppliedAt: null,
  errors: { refused: quiet, apply: quiet, timeout: quiet, other: quiet },
  rows: [],
  edits: { pending: 0, sent: 0, rejected: 0 },
  workingSet: [],
}

/** the waiting edits as the agent lists them for a file */
const waiting: KeptEdit[] = [
  {
    table: 'places',
    rowId: AN_EDIT,
    label: 'A point',
    state: 'rejected',
    message: 'not yours',
    createdAt: '2026-12-05T10:00:03.000Z',
    baseUpdatedAt: '2026-12-05T09:00:00.000Z',
    geojson: { type: 'MultiPoint', coordinates: [[8.6, 47.6]] },
  },
]
/** a file of kept edits, as the main process reads it */
const KEPT = '{"kind":"ps-companion-edits","version":1,"edits":[]}'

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
  /** the file of kept edits: the desktop is asked where, and which */
  const keptFile = {
    save: vi.fn(
      async (_document: KeptEdits): Promise<string | null> =>
        '/home/me/ps-companion-edits.json',
    ),
    read: vi.fn(async (): Promise<string | null> => KEPT),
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
    keptFile,
    ...deps,
    ...extra,
  } satisfies AppDeps)
  return {
    app,
    supervisor,
    identity: identityOf,
    removal,
    keptFile,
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
      app: {
        ...info,
        dataDir: DATA_DIR,
        update: null,
        releases: RELEASES_AT,
        startWithComputer: null,
        tray: true,
      },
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
      app: {
        ...info,
        dataDir: DATA_DIR,
        update: null,
        releases: RELEASES_AT,
        startWithComputer: null,
        tray: true,
      },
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

  it('has the agent list a project’s subprojects, and choose them for the GIS — by their ids', async () => {
    const { app, last, removal } = harness()
    app.start()
    await settled()

    const listed: SubprojectView[] = [
      { id: ANOTHER, name: 'Abies alba Mill.', places: 12, inGis: true },
    ]
    const listing = app.bridge.subprojects(AN_EDIT)
    expect(last().sent).toEqual([
      { id: 1, command: 'subprojectsOf', projectId: AN_EDIT },
    ])
    last().say({ id: 1, ok: true, result: listed })
    await expect(listing).resolves.toBe(listed)

    const chosen: Chosen = { chosen: 1, dropped: 5, created: 0 }
    const choosing = app.bridge.chooseSubprojects(AN_EDIT, [ANOTHER])
    expect(last().sent.at(-1)).toEqual({
      id: 2,
      command: 'chooseSubprojects',
      projectId: AN_EDIT,
      subprojectIds: [ANOTHER],
    })
    last().say({ id: 2, ok: true, result: chosen })
    await expect(choosing).resolves.toBe(chosen)
    // the data stays: removing it is the window's own choice
    expect(removal.remove).not.toHaveBeenCalled()
  })

  // the report for support (local-postgis-sync-proposal.md, §10): what the
  // agent knows where it serves — and said where none does
  it('writes the diagnostics: of the agent where it serves, and says so where none does', async () => {
    const { app, last, removal, lines } = harness()
    lines.push({ stream: 'stdout', text: '00:00:01 the agent said this' })

    // no agent: the directory is read by the agent's one run, and said
    const without = await app.bridge.diagnostics()
    expect(without).toContain('companion: 0.1.0 (a checkout)')
    expect(without).toContain('agent: none serves — no sync, no edits sent')
    expect(without).toContain(
      'data: 318 B; 1 projects, 1 subprojects, 3 places; 2 edit(s) the server has not accepted; of user 00000000-0000-7000-8000-000000000099',
    )
    expect(removal.inspect).toHaveBeenCalledTimes(1)

    // serving: the agent is asked — first what the data holds, as for the
    // window's own overview, then what it knows of its sync
    app.start()
    await settled()
    last().report(aStatus({ edits: { pending: 1, sent: 0, rejected: 2 } }))
    const asking = app.bridge.diagnostics()
    expect(last().sent).toEqual([{ id: 1, command: 'overview' }])
    last().say({ id: 1, ok: true, result: overview })
    await settled()
    expect(last().sent.at(-1)).toEqual({ id: 2, command: 'diagnostics' })
    last().say({ id: 2, ok: true, result: known })
    const text = await asking
    expect(text).toContain('edits: 1 waiting, 0 sent, 2 rejected')
    expect(text).toContain(
      'cursors: ps-sync-stage-1/projects handle-projects at 100_0 (lsn 100)',
    )
    expect(text).toContain(
      'data: 318 B; 1 projects, 1 subprojects, 3 places; 3 edit(s) the server has not accepted; of user 00000000-0000-7000-8000-000000000042',
    )
    // the log's end is in it
    expect(text).toContain('  00:00:01 the agent said this')
    expect(removal.inspect).toHaveBeenCalledTimes(1)
  })

  // waiting edits kept in a file, and brought back (keptFile.ts): the
  // window names no path — the main process asks the desktop where and which
  it('keeps the waiting edits in a file — a document of the main process’s making — and nothing where none was chosen', async () => {
    const { app, last, keptFile, removal } = harness()
    // no agent: refused, as every command is
    await expect(app.bridge.keepEdits()).rejects.toThrow(
      'the agent is not running',
    )
    expect(keptFile.save).not.toHaveBeenCalled()

    app.start()
    await settled()
    last().report(aStatus({ edits: { pending: 2, sent: 0, rejected: 1 } }))
    const keeping = app.bridge.keepEdits()
    expect(last().sent).toEqual([{ id: 1, command: 'exportEdits' }])
    last().say({ id: 1, ok: true, result: waiting })
    await expect(keeping).resolves.toEqual({
      waiting: waiting.length,
      kept: waiting.length,
      path: '/home/me/ps-companion-edits.json',
    })
    // what it is, when it was kept and by which companion: said by the main process
    expect(keptFile.save).toHaveBeenCalledWith({
      kind: 'ps-companion-edits',
      version: 1,
      keptAt: expect.any(String),
      companion: '0.1.0',
      edits: waiting,
    })
    // keeping is not removing
    expect(removal.remove).not.toHaveBeenCalled()

    // no file chosen: nothing kept — and said so by the count and the path
    keptFile.save.mockResolvedValueOnce(null)
    const cancelled = app.bridge.keepEdits()
    last().say({ id: 2, ok: true, result: waiting })
    await expect(cancelled).resolves.toEqual({
      waiting: waiting.length,
      kept: 0,
      path: null,
    })

    // an answer that is no list of edits: refused, and no file asked for
    keptFile.save.mockClear()
    const unsaid = app.bridge.keepEdits()
    last().say({ id: 3, ok: true, result: { edits: waiting } })
    await expect(unsaid).rejects.toThrow(
      'the agent answered something that is not a list of edits',
    )
    expect(keptFile.save).not.toHaveBeenCalled()

    // nothing waits at the agent: said so, and no file asked for
    const none = app.bridge.keepEdits()
    last().say({ id: 4, ok: true, result: [] })
    await expect(none).resolves.toEqual({ waiting: 0, kept: 0, path: null })
    expect(keptFile.save).not.toHaveBeenCalled()
  })

  it('brings edits back from a file: its text is what reaches the agent', async () => {
    const { app, last, keptFile } = harness()
    app.start()
    await settled()
    last().report(aStatus())

    const bringing = app.bridge.bringEdits()
    expect(keptFile.read).toHaveBeenCalledTimes(1)
    await settled()
    expect(last().sent).toEqual([{ id: 1, command: 'importEdits', text: KEPT }])
    last().say({ id: 1, ok: true, result: { kept: 2, broken: 1 } })
    await expect(bringing).resolves.toEqual({ kept: 2, broken: 1 })

    // no file chosen: nothing is asked of the agent
    keptFile.read.mockResolvedValueOnce(null)
    await expect(app.bridge.bringEdits()).resolves.toBeNull()
    expect(last().sent).toHaveLength(1)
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

// whether the companion starts with the computer (startUp.ts): the user's
// choice, said in the view — refused where no desktop starts this companion
describe('starting with the computer', () => {
  /** the switch as a stand-in keeps it */
  const aStartUp = () => {
    const startUp = {
      on: null as boolean | null,
      read: vi.fn(async () => {
        startUp.on = false
        return false
      }),
      set: vi.fn(async (on: boolean) => {
        startUp.on = on
        return on
      }),
    }
    return startUp
  }

  it('is not offered where the companion was not installed', async () => {
    const { app } = harness()
    app.start()
    await settled()
    expect(app.view().app.startWithComputer).toBeNull()
    await expect(app.bridge.startWithComputer(true)).rejects.toThrow(
      'this companion was not installed: no desktop starts it',
    )
  })

  it('is read at the start, said in the view, and turned from the window', async () => {
    const startUp = aStartUp()
    const { app, told } = harness({ startUp, tray: false })
    expect(app.view().app.startWithComputer).toBeNull()
    app.start()
    await settled()
    expect(startUp.read).toHaveBeenCalledTimes(1)
    // off by default, and this desktop has no tray
    expect(app.view().app).toMatchObject({
      startWithComputer: false,
      tray: false,
    })
    const before = told.length
    await app.bridge.startWithComputer(true)
    expect(startUp.set).toHaveBeenCalledWith(true)
    // the window is told, as for any other change
    expect(told.length).toBeGreaterThan(before)
    expect(app.view().app.startWithComputer).toBe(true)
    // what went wrong is the window's to say
    startUp.set.mockRejectedValueOnce(new Error('EACCES: permission denied'))
    await expect(app.bridge.startWithComputer(false)).rejects.toThrow(
      'EACCES: permission denied',
    )

    // a platform that takes the switch silently not (a Mac may, while the
    // companion is not signed): said — and the view says what stands
    startUp.set.mockImplementationOnce(async () => {
      startUp.on = false
      return false
    })
    await expect(app.bridge.startWithComputer(true)).rejects.toThrow(
      'The switch did not take: the computer still does not start the companion with it.',
    )
    expect(app.view().app.startWithComputer).toBe(false)
    // turning it off where it stands off is no failure
    startUp.set.mockImplementationOnce(async () => {
      startUp.on = false
      return false
    })
    await expect(app.bridge.startWithComputer(false)).resolves.toBeUndefined()
    // and the other way: off was asked for, on it stands
    startUp.set.mockImplementationOnce(async () => {
      startUp.on = true
      return true
    })
    await expect(app.bridge.startWithComputer(false)).rejects.toThrow(
      'The switch did not take: the computer still starts the companion with it.',
    )
  })

  it('says nothing where the switch could not be read — and says so in the log', async () => {
    const startUp = aStartUp()
    startUp.read.mockImplementation(async () => {
      throw new Error('EACCES: permission denied')
    })
    const { app, lines } = harness({ startUp })
    app.start()
    await settled()
    expect(app.view().app.startWithComputer).toBeNull()
    expect(lines).toContainEqual({
      stream: 'stderr',
      text: '! whether the companion starts with the computer could not be read — EACCES: permission denied',
    })
  })

  it('opens the window where the system started it and nobody is signed in — and only then', async () => {
    const nobody: IdentityState = { state: 'signed-out', why: 'never' }
    // started by the system, and nobody is signed in: the window is the way on
    const signedOut = harness({ left: nobody, startedHidden: true })
    signedOut.app.start()
    await settled()
    expect(signedOut.deps.showWindow).toHaveBeenCalledTimes(1)

    // started by the system, signed in: the companion works on, unseen
    const signedIn = harness({ startedHidden: true })
    signedIn.app.start()
    await settled()
    expect(signedIn.deps.showWindow).toHaveBeenCalledTimes(0)

    // started by a person: the window is theirs already
    const person = harness({ left: nobody })
    person.app.start()
    await settled()
    expect(person.deps.showWindow).toHaveBeenCalledTimes(0)

    // no tray: the window was shown at the start, for there is no way back
    const noTray = harness({ tray: false, left: nobody, startedHidden: true })
    noTray.app.start()
    await settled()
    expect(noTray.deps.showWindow).toHaveBeenCalledTimes(0)

    // the kept sign-in could not be read: opened, for something is wrong
    const broken = harness({ startedHidden: true })
    broken.identity.restore.mockRejectedValueOnce(
      new Error('EACCES: permission denied'),
    )
    broken.app.start()
    await settled()
    expect(broken.deps.showWindow).toHaveBeenCalledTimes(1)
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
