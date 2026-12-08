import { describe, expect, it, vi } from 'vitest'

import { SignedOut } from '../src/agent/auth.ts'
import {
  ASK_TIMEOUT_MS,
  attachControl,
  type Handlers,
} from '../src/agent/control.ts'
import type {
  BroughtBack,
  Chosen,
  Diagnostics,
  KeptEdit,
  Overview,
  SubprojectView,
  ToParent,
} from '../src/agent/protocol.ts'
import { aStatus } from './statusFixture.ts'

// The agent's side of the local protocol on a channel: what a command makes
// it do, what it answers, and what it tells on its own. The channel is the
// Electron main process's to open (src/main/supervisor.ts).

const AN_EDIT = 'a50b4c1e-0000-7000-8000-000000000001'
const ANOTHER = 'a50b4c1e-0000-7000-8000-000000000002'
const KEPT = '{"kind":"ps-companion-edits","version":1,"edits":[]}'

/** what the agent knows of its sync for a diagnostics report: nothing yet */
const quiet = { count: 0, last: null }
const noDiagnostics: Diagnostics = {
  cursors: [],
  lastAppliedAt: null,
  errors: { refused: quiet, apply: quiet, timeout: quiet, other: quiet },
  rows: [],
  edits: { pending: 0, sent: 0, rejected: 0 },
  workingSet: [],
}

/** a channel to a parent that notes everything it is told, and speaks to the agent when told to */
const channel = (send: (message: ToParent) => void = () => undefined) => {
  const sent: ToParent[] = []
  let tell: (message: unknown) => void = () => {
    throw new Error('the agent listens to no channel')
  }
  const control = attachControl({
    send: (message) => {
      sent.push(message)
      send(message)
    },
    receive: (handle) => {
      tell = handle
    },
  })
  return { control, sent, tell: (message: unknown) => tell(message) }
}

/** the agent: what a command can make it do */
const agent = (changes: Partial<Handlers> = {}): Handlers => ({
  status: vi.fn(() => aStatus()),
  pause: vi.fn(),
  resume: vi.fn(),
  stop: vi.fn(),
  overview: vi.fn((): Overview => ({
    present: true,
    bytes: 12,
    projects: [],
    edits: [],
    layers: [],
  })),
  discardEdits: vi.fn(),
  subprojectsOf: vi.fn((): SubprojectView[] => []),
  chooseSubprojects: vi.fn((): Chosen => ({ chosen: null, dropped: 0, created: 0 })),
  diagnostics: vi.fn((): Diagnostics => noDiagnostics),
  exportEdits: vi.fn((): KeptEdit[] => []),
  importEdits: vi.fn((): BroughtBack => ({ kept: 0, broken: 0 })),
  ...changes,
})

/** the answers to commands that reached the agent are written in turn: let them */
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('the agent on a channel', () => {
  it('answers a status request with the status', async () => {
    const status = aStatus({ paused: true })
    const { control, sent, tell } = channel()
    control.serve(agent({ status: () => status }))

    tell({ id: 1, command: 'status' })
    await settled()

    expect(sent).toEqual([{ id: 1, ok: true, result: status }])
  })

  it('does what pause and resume say, and answers them', async () => {
    const own = agent()
    const { control, sent, tell } = channel()
    control.serve(own)

    tell({ id: 1, command: 'pause' })
    tell({ id: 2, command: 'resume' })
    await settled()

    expect(own.pause).toHaveBeenCalledTimes(1)
    expect(own.resume).toHaveBeenCalledTimes(1)
    expect(sent).toEqual([
      { id: 1, ok: true },
      { id: 2, ok: true },
    ])
  })

  it('answers the overview with what the agent lists, and discards the edits it names', async () => {
    const listed: Overview = {
      present: true,
      bytes: 318,
      projects: [{ id: AN_EDIT, name: 'A project', subprojects: 0, places: 2, chosen: null }],
      edits: [],
      layers: [],
    }
    const own = agent({ overview: vi.fn(async () => listed) })
    const { control, sent, tell } = channel()
    control.serve(own)

    tell({ id: 1, command: 'overview' })
    tell({ id: 2, command: 'discardEdits', ids: [AN_EDIT, ANOTHER] })
    tell({ id: 3, command: 'discardEdits', ids: [] })
    await settled()

    // the refused one is answered at once; the others in their turn
    expect(
      [...sent].sort((a, b) => ('id' in a && 'id' in b ? a.id - b.id : 0)),
    ).toEqual([
      { id: 1, ok: true, result: listed },
      { id: 2, ok: true },
      {
        id: 3,
        ok: false,
        error: `discardEdits names the edits by their id: at least one, at most 200`,
      },
    ])
    expect(own.discardEdits).toHaveBeenCalledTimes(1)
    expect(own.discardEdits).toHaveBeenCalledWith([AN_EDIT, ANOTHER])
    // a discard that fails is said, as every command's failure is
    own.discardEdits = vi.fn(async () => {
      throw new Error('the database is busy')
    })
    tell({ id: 4, command: 'discardEdits', ids: [AN_EDIT] })
    await settled()
    expect(sent.find((message) => 'id' in message && message.id === 4)).toEqual(
      {
        id: 4,
        ok: false,
        error: 'the database is busy',
      },
    )
  })

  it('says what went wrong where the diagnostics cannot be read', async () => {
    const { control, sent, tell } = channel()
    control.serve(
      agent({
        diagnostics: vi.fn(async () => {
          throw new Error('the database is busy')
        }),
      }),
    )

    tell({ id: 1, command: 'diagnostics' })
    await settled()

    expect(sent).toEqual([{ id: 1, ok: false, error: 'the database is busy' }])
  })

  it('answers the diagnostics with what the agent knows of its sync', async () => {
    const known: Diagnostics = {
      ...noDiagnostics,
      cursors: [
        {
          subscription: 'ps-sync-stage-1',
          shape: 'projects',
          handle: 'handle-projects',
          offset: '100_0',
          lastLsn: '100',
        },
      ],
      lastAppliedAt: '2026-12-08T00:00:00.000Z',
      rows: [{ table: 'projects', rows: 2 }],
    }
    const own = agent({ diagnostics: vi.fn(async () => known) })
    const { control, sent, tell } = channel()
    control.serve(own)

    tell({ id: 1, command: 'diagnostics' })
    await settled()

    expect(own.diagnostics).toHaveBeenCalledTimes(1)
    expect(sent).toEqual([{ id: 1, ok: true, result: known }])
  })

  // the working set (workingSet.ts): a project's subprojects are listed, and
  // a choice is answered with what it came to — once the layers are as chosen
  it('answers a project’s subprojects, and a choice with what it came to', async () => {
    const listed: SubprojectView[] = [
      { id: AN_EDIT, name: 'Abies alba Mill.', places: 12, inGis: true },
    ]
    const chosen: Chosen = { chosen: 1, dropped: 1100, created: 0 }
    const own = agent({
      subprojectsOf: vi.fn(async () => listed),
      chooseSubprojects: vi.fn(async () => chosen),
    })
    const { control, sent, tell } = channel()
    control.serve(own)

    tell({ id: 1, command: 'subprojectsOf', projectId: AN_EDIT })
    tell({
      id: 2,
      command: 'chooseSubprojects',
      projectId: AN_EDIT,
      subprojectIds: [ANOTHER],
    })
    tell({ id: 3, command: 'chooseSubprojects', projectId: AN_EDIT, subprojectIds: null })
    tell({ id: 4, command: 'subprojectsOf', projectId: 'Test Project' })
    tell({ id: 5, command: 'chooseSubprojects', projectId: AN_EDIT, subprojectIds: 'all' })
    await settled()

    expect(own.subprojectsOf).toHaveBeenCalledTimes(1)
    expect(own.subprojectsOf).toHaveBeenCalledWith(AN_EDIT)
    expect(own.chooseSubprojects).toHaveBeenCalledTimes(2)
    expect(own.chooseSubprojects).toHaveBeenNthCalledWith(1, AN_EDIT, [ANOTHER])
    expect(own.chooseSubprojects).toHaveBeenNthCalledWith(2, AN_EDIT, null)
    expect(
      [...sent].sort((a, b) => ('id' in a && 'id' in b ? a.id - b.id : 0)),
    ).toEqual([
      { id: 1, ok: true, result: listed },
      { id: 2, ok: true, result: chosen },
      { id: 3, ok: true, result: chosen },
      {
        id: 4,
        ok: false,
        error: 'subprojectsOf names the project by its id: a uuid',
      },
      {
        id: 5,
        ok: false,
        error:
          'chooseSubprojects names the subprojects by their id — uuids, at most 5000 — or gives null for all of them',
      },
    ])

    // a project the local data has not is said, as every failure is
    own.chooseSubprojects = vi.fn(async () => {
      throw new Error('the local data has no such project — it may not have arrived yet')
    })
    tell({ id: 6, command: 'chooseSubprojects', projectId: AN_EDIT, subprojectIds: null })
    await settled()
    expect(sent.find((message) => 'id' in message && message.id === 6)).toEqual({
      id: 6,
      ok: false,
      error: 'the local data has no such project — it may not have arrived yet',
    })
  })

  // keeping waiting edits in a file, and bringing them back (keptEdits.ts):
  // the agent reads no file and writes none — the text is what travels
  it('answers the waiting edits for a file, and brings back what a file’s text holds', async () => {
    const waiting: KeptEdit[] = [
      {
        table: 'places',
        rowId: ANOTHER,
        label: 'A point',
        state: 'rejected',
        message: 'not yours',
        createdAt: '2026-12-05T10:00:03.000Z',
        baseUpdatedAt: '2026-12-05T09:00:00.000Z',
        geojson: { type: 'MultiPoint', coordinates: [[8.6, 47.6]] },
      },
    ]
    const own = agent({
      exportEdits: vi.fn(async () => waiting),
      importEdits: vi.fn(async () => ({ kept: 1, broken: 2 })),
    })
    const { control, sent, tell } = channel()
    control.serve(own)

    tell({ id: 1, command: 'exportEdits' })
    tell({ id: 2, command: 'importEdits', text: KEPT })
    tell({ id: 3, command: 'importEdits', text: { path: '/etc/passwd' } })
    await settled()

    expect(own.exportEdits).toHaveBeenCalledTimes(1)
    expect(own.importEdits).toHaveBeenCalledTimes(1)
    expect(own.importEdits).toHaveBeenCalledWith(KEPT)
    expect(
      [...sent].sort((a, b) => ('id' in a && 'id' in b ? a.id - b.id : 0)),
    ).toEqual([
      { id: 1, ok: true, result: waiting },
      { id: 2, ok: true, result: { kept: 1, broken: 2 } },
      {
        id: 3,
        ok: false,
        error:
          'importEdits takes the text of a file of kept edits: at most 67108864 bytes',
      },
    ])

    // a file that is none is refused with its words, as every failure is
    own.importEdits = vi.fn(async () => {
      throw new Error('this is not a file of kept edits: another kind')
    })
    tell({ id: 4, command: 'importEdits', text: KEPT })
    await settled()
    expect(sent.find((message) => 'id' in message && message.id === 4)).toEqual(
      {
        id: 4,
        ok: false,
        error: 'this is not a file of kept edits: another kind',
      },
    )
  })

  it('answers with what went wrong when a command fails', async () => {
    const { control, sent, tell } = channel()
    control.serve(
      agent({
        resume: vi.fn(async () => {
          throw new Error('the service cannot be reached')
        }),
      }),
    )

    tell({ id: 5, command: 'resume' })
    await settled()

    expect(sent).toEqual([
      { id: 5, ok: false, error: 'the service cannot be reached' },
    ])
  })

  it('answers the stop before it stops — the shutdown ends the process', async () => {
    const { control, sent, tell } = channel()
    let answered = false
    control.serve(
      agent({
        stop: vi.fn(() => {
          answered = sent.some((message) => 'id' in message && message.id === 9)
        }),
      }),
    )

    tell({ id: 9, command: 'stop' })
    await settled()

    expect(answered).toBe(true)
    expect(sent).toEqual([{ id: 9, ok: true }])
  })

  it('answers that it is still starting until it serves', async () => {
    const own = agent()
    const { control, sent, tell } = channel()

    tell({ id: 1, command: 'status' })
    tell({ id: 2, command: 'pause' })
    await settled()
    expect(sent).toEqual([
      { id: 1, ok: false, error: 'the agent is still starting' },
      { id: 2, ok: false, error: 'the agent is still starting' },
    ])

    control.serve(own)
    tell({ id: 3, command: 'pause' })
    await settled()
    expect(own.pause).toHaveBeenCalledTimes(1)
  })

  it('refuses what is no command, by id where the message has one — and does nothing', async () => {
    const own = agent()
    const { control, sent, tell } = channel()
    control.serve(own)

    tell({ id: 2, command: 'wipe' })
    tell({ id: 3 })
    tell({ command: 'wipe' })
    tell('pause')
    tell(null)
    tell({ id: 4, command: 'pause', table: 'places', sql: 'DROP TABLE places' })
    await settled()

    expect(sent).toEqual([
      { id: 2, ok: false, error: 'unknown command: wipe' },
      { id: 3, ok: false, error: 'unknown command: undefined' },
      { id: 4, ok: true },
    ])
    expect(own.pause).toHaveBeenCalledTimes(1)
    expect(own.status).not.toHaveBeenCalled()
    expect(own.resume).not.toHaveBeenCalled()
    expect(own.stop).not.toHaveBeenCalled()
  })

  it('runs the commands one after the other, in the order they came', async () => {
    let release!: () => void
    const { control, sent, tell } = channel()
    control.serve(
      agent({
        pause: vi.fn(() => new Promise<void>((resolve) => (release = resolve))),
      }),
    )

    tell({ id: 1, command: 'pause' })
    tell({ id: 2, command: 'status' })
    await settled()
    expect(sent).toEqual([])

    release()
    await settled()
    expect(sent.map((message) => 'id' in message && message.id)).toEqual([1, 2])
  })

  it('tells the status when it changed, and only then', async () => {
    const { control, sent } = channel()
    const status = aStatus()

    control.statusChanged(status)
    control.statusChanged(aStatus())
    control.statusChanged(aStatus({ paused: true }))
    await settled()

    expect(sent).toEqual([
      { event: 'status', status },
      { event: 'status', status: aStatus({ paused: true }) },
    ])
  })

  it('tells why it dies before it does', async () => {
    const { control, sent } = channel()

    await control.fatal(new Error('set PS_PASSWORD to the password'))

    expect(sent).toEqual([
      { event: 'fatal', error: 'set PS_PASSWORD to the password' },
    ])
  })

  it('goes on speaking to a parent that is gone', async () => {
    // an unhandled rejection would fail this run: none may come of it
    const own = agent()
    const { control, sent, tell } = channel(() => {
      throw new Error('channel closed')
    })

    control.serve(own)
    tell({ id: 1, command: 'status' })
    control.statusChanged(aStatus())
    await control.fatal('the end')
    await settled()

    // it tried to tell all three, each a message of the protocol
    expect(sent).toHaveLength(3)
    expect(sent).toContainEqual({ id: 1, ok: true, result: aStatus() })
    expect(sent).toContainEqual({ event: 'status', status: aStatus() })
    expect(sent).toContainEqual({ event: 'fatal', error: 'the end' })
  })

  it('tells why it dies with its cause, where a sign-in that ended is why', async () => {
    const { control, sent } = channel()

    await control.fatal(new SignedOut('You signed out here.'), 'signed-out')

    expect(sent).toEqual([
      { event: 'fatal', error: 'You signed out here.', cause: 'signed-out' },
    ])
  })
})

// What the agent asks of its parent: the session, and the hour's token —
// src/main/identity.ts holds the credential, the agent never does.
describe('what the agent asks of its parent', () => {
  it('goes out under an id of its own, and the answer ends the waiting', async () => {
    const { control, sent, tell } = channel()

    const session = control.ask('session')
    await settled()
    expect(sent).toEqual([{ ask: { id: 1, what: 'session' } }])
    const token = control.ask('token')
    await settled()
    expect(sent.at(-1)).toEqual({ ask: { id: 2, what: 'token' } })

    // answered in any order
    const granted = { token: 'the hour’s token', expiresAt: 1 }
    tell({ told: { id: 2, ok: true, result: granted } })
    tell({
      told: {
        id: 1,
        ok: false,
        error: 'Nobody is signed in on this computer.',
        cause: 'signed-out',
      },
    })
    await expect(session).resolves.toEqual({
      ok: false,
      error: 'Nobody is signed in on this computer.',
      cause: 'signed-out',
    })
    await expect(token).resolves.toEqual({ ok: true, result: granted })
  })

  it('is no command, and its answer is no answer to one', async () => {
    const { sent, tell } = channel()
    // the answer to an ask nobody waits for: dropped, and not taken for a command
    tell({ told: { id: 9, ok: true, result: 'late' } })
    tell({ told: { id: 9, ok: false, error: 'late' } })
    await settled()
    expect(sent).toEqual([])
  })

  it('waits no longer than the parent may take', async () => {
    vi.useFakeTimers()
    try {
      const { control } = channel()
      const asked = control.ask('token')
      vi.advanceTimersByTime(ASK_TIMEOUT_MS)
      await expect(asked).resolves.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('is nothing where the channel is gone', async () => {
    const { control } = channel(() => {
      throw new Error('channel closed')
    })
    await expect(control.ask('session')).resolves.toBeNull()
  })
})
