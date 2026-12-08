import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  Chosen,
  Diagnostics,
  KeptEdit,
  Overview,
  SubprojectView,
} from '../../src/agent/protocol.ts'
import {
  ANSWER_TIMEOUT_MS,
  GRACE_MS,
  RESTART_DELAYS_MS,
  createSupervisor,
  type Spawn,
  type SupervisorView,
} from '../../src/main/supervisor.ts'
import { speak } from '../../src/main/state.ts'
import { aStatus } from '../statusFixture.ts'
import { spawns } from './fakeAgent.ts'

// The supervisor without Electron: an agent process of the test's, and the
// clock in the test's hand — the restarts are timed, and so is the giving up.

const AN_EDIT = 'a50b4c1e-0000-7000-8000-000000000001'
const ANOTHER = 'a50b4c1e-0000-7000-8000-000000000002'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  // whatever language a test spoke: English, as every other test here expects
  speak('en')
})

/** starts the supervisor, as the app does */
const running = (spawn: Spawn) => {
  const supervisor = createSupervisor(spawn)
  supervisor.start()
  return supervisor
}

describe('the supervisor of the agent', () => {
  it('starts the agent once, and follows what it reports', () => {
    const { spawn, processes, last } = spawns()
    const supervisor = createSupervisor(spawn)
    expect(supervisor.view.phase).toBe('stopped')

    supervisor.start()
    supervisor.start()
    expect(processes).toHaveLength(1)
    expect(supervisor.view.phase).toBe('starting')
    expect(supervisor.view.status).toBeNull()

    last().report(aStatus({ sync: { ...aStatus().sync, appliedStages: 3 } }))
    expect(supervisor.view.phase).toBe('running')
    expect(supervisor.view.status?.sync.appliedStages).toBe(3)

    last().report(aStatus({ paused: true }))
    expect(supervisor.view.phase).toBe('paused')
    last().report(aStatus())
    expect(supervisor.view.phase).toBe('running')
  })

  it('shows of the channel only what is a status, and only from the agent it started', () => {
    const { spawn, last } = spawns()
    const supervisor = running(spawn)

    for (const notAStatus of [
      null,
      'status',
      { event: 'status' },
      { event: 'status', status: { pid: 1 } },
      { event: 'other', status: aStatus() },
      { id: 1, ok: true },
    ]) {
      last().say(notAStatus)
    }
    expect(supervisor.view.status).toBeNull()

    last().report(aStatus())
    expect(supervisor.view.status).toEqual(aStatus())

    // an agent that went away speaks for nothing
    const gone = last()
    gone.exit(0)
    gone.report(aStatus())
    expect(supervisor.view.status).toBeNull()
  })

  it('asks the agent to pause and to resume, and waits for its answer', async () => {
    const { spawn, last } = spawns()
    const supervisor = running(spawn)

    const pausing = supervisor.pause()
    expect(last().sent).toEqual([{ id: 1, command: 'pause' }])
    last().answer(1, true)
    await expect(pausing).resolves.toBeUndefined()

    const resuming = supervisor.resume()
    expect(last().sent.at(-1)).toEqual({ id: 2, command: 'resume' })
    last().answer(2, false, 'the service cannot be reached')
    await expect(resuming).rejects.toThrow('the service cannot be reached')
  })

  it('asks for the overview and passes on a discard — and lets only what is an overview through', async () => {
    const { spawn, last } = spawns()
    const supervisor = running(spawn)
    const listed: Overview = {
      present: true,
      bytes: 318,
      projects: [],
      edits: [],
      layers: [],
    }

    const asking = supervisor.overview()
    expect(last().sent).toEqual([{ id: 1, command: 'overview' }])
    last().say({ id: 1, ok: true, result: listed })
    await expect(asking).resolves.toBe(listed)

    // the channel is the agent's: an answer that is no overview does not reach the window
    const again = supervisor.overview()
    last().say({
      id: 2,
      ok: true,
      result: { present: 'yes', bytes: 0, projects: [], edits: [] },
    })
    await expect(again).rejects.toThrow(
      'the agent answered something that is not an overview',
    )

    const discarding = supervisor.discardEdits([AN_EDIT, ANOTHER])
    expect(last().sent.at(-1)).toEqual({
      id: 3,
      command: 'discardEdits',
      ids: [AN_EDIT, ANOTHER],
    })
    last().answer(3, true)
    await expect(discarding).resolves.toBeUndefined()

    // with no agent, both are refused — and in time, as every command
    last().exit(0)
    await expect(supervisor.overview()).rejects.toThrow(
      'the agent is not running',
    )
    await expect(supervisor.discardEdits([AN_EDIT])).rejects.toThrow(
      'the agent is not running',
    )
  })

  it('asks for the diagnostics, and lets only what are diagnostics through', async () => {
    const { spawn, last } = spawns()
    const supervisor = running(spawn)
    const quiet = { count: 0, last: null }
    const known: Diagnostics = {
      cursors: [],
      lastAppliedAt: null,
      errors: { refused: quiet, apply: quiet, timeout: quiet, other: quiet },
      rows: [],
      edits: { pending: 0, sent: 0, rejected: 0 },
      workingSet: [],
    }

    const asking = supervisor.diagnostics()
    expect(last().sent).toEqual([{ id: 1, command: 'diagnostics' }])
    last().say({ id: 1, ok: true, result: known })
    await expect(asking).resolves.toBe(known)

    // the channel is the agent's: an answer that is no diagnostics reaches no report
    const again = supervisor.diagnostics()
    last().say({ id: 2, ok: true, result: { cursors: 'all of them' } })
    await expect(again).rejects.toThrow(
      'the agent answered something that is not diagnostics',
    )

    // with no agent: refused
    last().exit(0)
    await expect(supervisor.diagnostics()).rejects.toThrow(
      'the agent is not running',
    )
  })

  it('asks for a project’s subprojects, and hands a choice over — and lets only the right answers through', async () => {
    const { spawn, last } = spawns()
    const supervisor = running(spawn)
    const listed: SubprojectView[] = [
      { id: AN_EDIT, name: 'Abies alba Mill.', places: 12, inGis: true },
    ]
    const chosen: Chosen = { chosen: 1, dropped: 1100, created: 0 }

    const asking = supervisor.subprojectsOf(AN_EDIT)
    expect(last().sent).toEqual([
      { id: 1, command: 'subprojectsOf', projectId: AN_EDIT },
    ])
    last().say({ id: 1, ok: true, result: listed })
    await expect(asking).resolves.toBe(listed)

    // the channel is the agent's: an answer that is no list of subprojects reaches no window
    const again = supervisor.subprojectsOf(AN_EDIT)
    last().say({ id: 2, ok: true, result: { subprojects: listed } })
    await expect(again).rejects.toThrow(
      'the agent answered something that is not a list of subprojects',
    )

    const choosing = supervisor.chooseSubprojects(AN_EDIT, [ANOTHER])
    expect(last().sent.at(-1)).toEqual({
      id: 3,
      command: 'chooseSubprojects',
      projectId: AN_EDIT,
      subprojectIds: [ANOTHER],
    })
    last().say({ id: 3, ok: true, result: chosen })
    await expect(choosing).resolves.toBe(chosen)

    // null: every subproject, the project whole again
    const wholing = supervisor.chooseSubprojects(AN_EDIT, null)
    expect(last().sent.at(-1)).toEqual({
      id: 4,
      command: 'chooseSubprojects',
      projectId: AN_EDIT,
      subprojectIds: null,
    })
    last().say({ id: 4, ok: true, result: { chosen: 1, dropped: 0 } })
    await expect(wholing).rejects.toThrow(
      'the agent did not say what the choice came to',
    )

    // with no agent: refused
    last().exit(0)
    await expect(supervisor.subprojectsOf(AN_EDIT)).rejects.toThrow(
      'the agent is not running',
    )
    await expect(
      supervisor.chooseSubprojects(AN_EDIT, null),
    ).rejects.toThrow('the agent is not running')
  })

  it('asks for the waiting edits, and hands a file’s text over — and lets only the right answers through', async () => {
    const { spawn, last } = spawns()
    const supervisor = running(spawn)
    const waiting: KeptEdit[] = [
      {
        table: 'places',
        rowId: AN_EDIT,
        label: null,
        state: 'pending',
        message: null,
        createdAt: '2026-12-05T10:00:03.000Z',
        baseUpdatedAt: '2026-12-05T09:00:00.000Z',
        geojson: { type: 'MultiPoint', coordinates: [[8.6, 47.6]] },
      },
    ]

    const asking = supervisor.exportEdits()
    expect(last().sent).toEqual([{ id: 1, command: 'exportEdits' }])
    last().say({ id: 1, ok: true, result: waiting })
    await expect(asking).resolves.toBe(waiting)

    // the channel is the agent's: an answer that is no list of edits reaches no file
    const again = supervisor.exportEdits()
    last().say({ id: 2, ok: true, result: { edits: waiting } })
    await expect(again).rejects.toThrow(
      'the agent answered something that is not a list of edits',
    )

    // the text, and nothing beside it
    const bringing = supervisor.importEdits('{"kind":"ps-companion-edits"}')
    expect(last().sent.at(-1)).toEqual({
      id: 3,
      command: 'importEdits',
      text: '{"kind":"ps-companion-edits"}',
    })
    last().say({ id: 3, ok: true, result: { kept: 1, broken: 0 } })
    await expect(bringing).resolves.toEqual({ kept: 1, broken: 0 })

    const unsaid = supervisor.importEdits('{}')
    last().say({ id: 4, ok: true, result: { kept: 1 } })
    await expect(unsaid).rejects.toThrow(
      'the agent did not say how many edits came back',
    )
  })

  it('gives up on a command the agent does not answer', async () => {
    const { spawn, last } = spawns()
    const supervisor = running(spawn)

    const pausing = supervisor.pause()
    vi.advanceTimersByTime(ANSWER_TIMEOUT_MS - 1)
    last().answer(99, true)
    await Promise.resolve()
    vi.advanceTimersByTime(1)
    await expect(pausing).rejects.toThrow('did not answer "pause" in 30 s')
  })

  it('refuses a command while the agent is not running', async () => {
    const { spawn } = spawns()
    const supervisor = createSupervisor(spawn)

    await expect(supervisor.pause()).rejects.toThrow('the agent is not running')
    await expect(supervisor.resume()).rejects.toThrow(
      'the agent is not running',
    )
    expect(supervisor.view.phase).toBe('stopped')
  })

  it('refuses at once a command that cannot be put on the channel', async () => {
    const { spawn, last } = spawns()
    const supervisor = running(spawn)
    last().alive = false

    await expect(supervisor.pause()).rejects.toThrow('the channel is closed')
    // refused, and nothing left waiting for an answer
    last().alive = true
    const resuming = supervisor.resume()
    expect(last().sent).toEqual([{ id: 2, command: 'resume' }])
    last().answer(2, true)
    await expect(resuming).resolves.toBeUndefined()
  })

  it('stops the agent as it is asked to, and ends there', async () => {
    const { spawn, last, processes } = spawns()
    const supervisor = running(spawn)

    const stopping = supervisor.stop()
    expect(supervisor.view.phase).toBe('stopping')
    expect(last().sent).toEqual([{ id: 1, command: 'stop' }])
    last().answer(1, true)
    last().exit(0)
    await expect(stopping).resolves.toBeUndefined()

    expect(supervisor.view.phase).toBe('stopped')
    expect(last().killed).toEqual([])
    // ended as it was told to: not started again
    vi.advanceTimersByTime(10 * 60_000)
    expect(processes).toHaveLength(1)
  })

  it('makes the agent end when it does not: SIGTERM, then SIGKILL', async () => {
    const { spawn, last, processes } = spawns()
    const supervisor = running(spawn)

    const stopping = supervisor.stop()
    vi.advanceTimersByTime(GRACE_MS.stop - 1)
    expect(last().killed).toEqual([])
    vi.advanceTimersByTime(1)
    expect(last().killed).toEqual(['SIGTERM'])
    vi.advanceTimersByTime(GRACE_MS.term - 1)
    expect(last().killed).toEqual(['SIGTERM'])
    vi.advanceTimersByTime(1)
    expect(last().killed).toEqual(['SIGTERM', 'SIGKILL'])

    last().exit(null, 'SIGKILL')
    await expect(stopping).resolves.toBeUndefined()
    expect(supervisor.view.phase).toBe('stopped')
    vi.advanceTimersByTime(10 * 60_000)
    expect(processes).toHaveLength(1)
  })

  it('does not start the agent again when it said why it dies', () => {
    const { spawn, last, processes } = spawns()
    const supervisor = running(spawn)
    last().report(aStatus())

    last().dieOf('set PS_PASSWORD to the password of the user')
    last().exit(1)

    expect(supervisor.view).toMatchObject({
      phase: 'refused',
      reason: 'set PS_PASSWORD to the password of the user',
      status: null,
    })
    vi.advanceTimersByTime(10 * 60_000)
    expect(processes).toHaveLength(1)
  })

  it('refuses at once an agent that cannot be started', () => {
    const throwing = createSupervisor(() => {
      throw new Error('spawn EACCES')
    })
    throwing.start()
    expect(throwing.view).toMatchObject({
      phase: 'refused',
      reason: 'spawn EACCES',
    })

    // a child_process that could not be spawned: its pid is not, its error
    // says why — whichever of error and exit comes first, and both may
    const toldFirst = spawns()
    const byError = createSupervisor(toldFirst.spawn)
    byError.start()
    toldFirst.last().neverWas()
    toldFirst.last().fail(new Error('spawn electron ENOENT'))
    toldFirst.last().exit(2, null)
    expect(byError.view).toMatchObject({
      phase: 'refused',
      reason: 'as it could not be started: spawn electron ENOENT',
    })

    const goneFirst = spawns()
    const byExit = createSupervisor(goneFirst.spawn)
    byExit.start()
    goneFirst.last().neverWas()
    goneFirst.last().exit(2, null)
    goneFirst.last().fail(new Error('spawn electron ENOENT'))
    expect(byExit.view).toMatchObject({
      phase: 'refused',
      reason: 'as it could not be started',
    })

    vi.advanceTimersByTime(10 * 60_000)
    expect(toldFirst.processes).toHaveLength(1)
    expect(goneFirst.processes).toHaveLength(1)
  })

  it('takes a message that could not be delivered as no death', () => {
    const { spawn, last } = spawns()
    const supervisor = running(spawn)
    last().report(aStatus())

    last().fail(new Error('channel closed'))

    expect(supervisor.view.phase).toBe('running')
    expect(supervisor.view.status).toEqual(aStatus())
  })

  it('starts the agent again after it went away, with a growing pause — until it is enough', () => {
    const { spawn, last, processes } = spawns()
    const supervisor = running(spawn)
    const now = Date.now()

    last().exit(null, 'SIGKILL')
    expect(supervisor.view).toMatchObject({
      phase: 'restarting',
      reason: 'went away on SIGKILL',
      restarts: 1,
      retryAt: now + RESTART_DELAYS_MS[0],
      status: null,
    })
    vi.advanceTimersByTime(RESTART_DELAYS_MS[0]! - 1)
    expect(processes).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(processes).toHaveLength(2)
    expect(supervisor.view).toMatchObject({
      phase: 'starting',
      retryAt: null,
    })

    for (const [index, delay] of RESTART_DELAYS_MS.slice(1).entries()) {
      last().exit(1)
      expect(supervisor.view.phase).toBe('restarting')
      vi.advanceTimersByTime(delay! - 1)
      expect(processes).toHaveLength(index + 2)
      vi.advanceTimersByTime(1)
      expect(processes).toHaveLength(index + 3)
    }

    // the sixth time is one too many
    last().exit(1)
    expect(supervisor.view).toMatchObject({
      phase: 'failed',
      reason: `went away ${RESTART_DELAYS_MS.length + 1} times, the last of it with code 1`,
      retryAt: null,
    })
    vi.advanceTimersByTime(10 * 60_000)
    expect(processes).toHaveLength(RESTART_DELAYS_MS.length + 1)
  })

  it('says its own reasons and refusals in the language spoken', async () => {
    speak('de')
    const { spawn, last } = spawns()
    const supervisor = running(spawn)

    // refused without a word: the supervisor's words, not the agent's
    const pausing = supervisor.pause()
    last().say({ id: 1, ok: false })
    await expect(pausing).rejects.toThrow(
      'abgelehnt ohne Grund anzugeben',
    )
    // the agent ended while a command was out
    const again = supervisor.pause()
    last().exit(1)
    await expect(again).rejects.toThrow('der Agent ist beendet')
    expect(supervisor.view).toMatchObject({
      phase: 'restarting',
      reason: 'mit Code 1 verschwunden',
    })
    await expect(supervisor.pause()).rejects.toThrow(
      'der Agent läuft nicht',
    )

    // French from here on — until it is enough
    speak('fr')
    vi.advanceTimersByTime(RESTART_DELAYS_MS[0]!)
    for (const delay of RESTART_DELAYS_MS.slice(1)) {
      last().exit(1)
      vi.advanceTimersByTime(delay!)
    }
    last().exit(1)
    expect(supervisor.view).toMatchObject({
      phase: 'failed',
      reason: `a disparu ${RESTART_DELAYS_MS.length + 1} fois, la dernière avec le code 1`,
    })

    // and Italian: nothing is started again from signed out
    speak('it')
    await supervisor.signOut('il motivo')
    await expect(supervisor.restart()).rejects.toThrow(
      'disconnesso — accedi prima',
    )
  })

  it('does not make the start that was due once it is told to stop', async () => {
    const { spawn, last, processes } = spawns()
    const supervisor = running(spawn)
    last().exit(1)
    expect(supervisor.view.phase).toBe('restarting')

    await expect(supervisor.stop()).resolves.toBeUndefined()
    expect(supervisor.view).toMatchObject({
      phase: 'stopped',
      retryAt: null,
    })
    vi.advanceTimersByTime(10 * 60_000)
    expect(processes).toHaveLength(1)
  })

  it('restarts on request from wherever the agent is', async () => {
    const { spawn, last, processes } = spawns()
    const supervisor = running(spawn)
    last().dieOf('set PS_PASSWORD')
    last().exit(1)
    expect(supervisor.view.phase).toBe('refused')

    const restarting = supervisor.restart()
    last().exit(0)
    await restarting
    expect(processes).toHaveLength(2)
    expect(supervisor.view.phase).toBe('starting')

    // and counts anew
    last().exit(1)
    expect(supervisor.view.phase).toBe('restarting')
  })

  it('tells the view whenever it changes', () => {
    const { spawn, last } = spawns()
    const supervisor = createSupervisor(spawn)
    const told: SupervisorView['phase'][] = []
    const untell = supervisor.onChange((view) => told.push(view.phase))

    supervisor.start()
    last().report(aStatus())
    last().exit(1)
    expect(told).toEqual(['starting', 'running', 'restarting'])

    untell()
    vi.advanceTimersByTime(RESTART_DELAYS_MS[0]!)
    expect(told).toEqual(['starting', 'running', 'restarting'])
    expect(supervisor.view.phase).toBe('starting')
  })
})

// A sign-in that ended is no failure of the agent's: there is nothing to
// start again until the user signs in (src/main/identity.ts).
describe('a sign-in that ended', () => {
  it('has the agent say so, with its cause — and it is not started again', async () => {
    const { spawn, last, processes } = spawns()
    const supervisor = running(spawn)
    last().report(aStatus())

    last().say({
      event: 'fatal',
      error: 'You signed out here.',
      cause: 'signed-out',
    })
    last().exit(1)
    expect(supervisor.view).toEqual({
      phase: 'signedOut',
      reason: 'You signed out here.',
      retryAt: null,
      restarts: 0,
      status: null,
    })
    vi.advanceTimersByTime(60_000)
    expect(processes).toHaveLength(1)
    await expect(supervisor.restart()).rejects.toThrow(
      'signed out — sign in first',
    )

    // signed in again: started as from stopped
    supervisor.start()
    expect(processes).toHaveLength(2)
    expect(supervisor.view.phase).toBe('starting')
  })

  it('is told by its cause, not by its words', () => {
    const { spawn, last } = spawns()
    const supervisor = running(spawn)
    last().say({ event: 'fatal', error: 'signed out', cause: 'revoked' })
    last().exit(1)
    expect(supervisor.view.phase).toBe('refused')
  })
})

describe('signing out', () => {
  it('ends the agent as a stop does, and leaves it at that', async () => {
    const { spawn, last } = spawns()
    const supervisor = running(spawn)
    last().report(aStatus())

    const signingOut = supervisor.signOut('You signed out here.')
    expect(last().sent).toEqual([{ id: 1, command: 'stop' }])
    expect(supervisor.view.phase).toBe('stopping')
    last().exit(0)
    await expect(signingOut).resolves.toBeUndefined()
    expect(supervisor.view).toMatchObject({
      phase: 'signedOut',
      reason: 'You signed out here.',
    })

    // where nothing runs, it is only said
    const told: SupervisorView['phase'][] = []
    supervisor.onChange((view) => told.push(view.phase))
    await expect(supervisor.signOut('You signed out here.')).resolves.toBeUndefined()
    expect(told).toEqual([])
    expect(supervisor.view.phase).toBe('signedOut')
  })

  it('makes no start that was due', async () => {
    const { spawn, last } = spawns()
    const supervisor = running(spawn)
    last().report(aStatus())
    last().exit(1)
    expect(supervisor.view.phase).toBe('restarting')

    const signingOut = supervisor.signOut('You signed out here.')
    await expect(signingOut).resolves.toBeUndefined()
    vi.advanceTimersByTime(60_000)
    expect(supervisor.view.phase).toBe('signedOut')
  })
})

// What the agent asks for over the channel (protocol.ts): the session, and
// the hour's token — answered from what the Electron side hands over.
describe('what the agent asks for', () => {
  const me = {
    id: '00000000-0000-7000-8000-000000000042',
    email: 'me@example.com',
    name: 'Me',
  }

  it('is answered under the id it asked with', async () => {
    const { spawn, last } = spawns()
    const answer = vi.fn(async (what: 'session' | 'token') =>
      what === 'session' ?
        { ok: true as const, result: me }
      : { ok: true as const, result: { token: 't', expiresAt: 1 } },
    )
    const supervisor = createSupervisor(spawn, { answer })
    supervisor.start()

    last().say({ ask: { id: 7, what: 'session' } })
    await vi.waitFor(() =>
      expect(last().sent).toEqual([{ told: { id: 7, ok: true, result: me } }]),
    )
    last().say({ ask: { id: 8, what: 'token' } })
    await vi.waitFor(() =>
      expect(last().sent.at(-1)).toEqual({
        told: { id: 8, ok: true, result: { token: 't', expiresAt: 1 } },
      }),
    )
    expect(answer).toHaveBeenCalledTimes(2)
    // an ask is no answer to a command: nothing of the agent's life changed
    expect(supervisor.view.phase).toBe('starting')
  })

  it('is refused by name where nobody is signed in', async () => {
    const { spawn, last } = spawns()
    // nothing answers: the companion was given no sign-in
    const supervisor = createSupervisor(spawn)
    supervisor.start()

    last().say({ ask: { id: 3, what: 'token' } })
    await vi.waitFor(() =>
      expect(last().sent).toEqual([
        {
          told: {
            id: 3,
            ok: false,
            error: 'Nobody is signed in on this computer.',
            cause: 'signed-out',
          },
        },
      ]),
    )
  })

  it('is said where answering went wrong — as no sign-in that ended', async () => {
    const { spawn, last } = spawns()
    const supervisor = createSupervisor(spawn, {
      answer: async () => {
        throw new Error('the auth server was not reached')
      },
    })
    supervisor.start()

    last().say({ ask: { id: 1, what: 'token' } })
    await vi.waitFor(() =>
      expect(last().sent).toEqual([
        { told: { id: 1, ok: false, error: 'the auth server was not reached' } },
      ]),
    )
  })

  it('is nobody’s where it is not an ask', async () => {
    const { spawn, last } = spawns()
    const answer = vi.fn()
    const supervisor = createSupervisor(spawn, { answer })
    supervisor.start()

    for (const notAnAsk of [
      null,
      'ask',
      { ask: {} },
      { ask: { id: 1, what: 'password' } },
      { ask: { id: 'one', what: 'token' } },
      { ask: { id: 1.5, what: 'token' } },
      // a command's shape is the parent's to send, not the agent's
      { id: 1, command: 'status' },
    ]) {
      last().say(notAnAsk)
    }
    await Promise.resolve()
    await Promise.resolve()
    // nothing reached the channel: no answer, and no command either
    expect(last().sent).toEqual([])
    expect(answer).not.toHaveBeenCalled()
  })

  it('is answered only to the agent that asked', async () => {
    const { spawn, last, processes } = spawns()
    let answerIt: (told: { ok: true; result: unknown }) => void =
      () => undefined
    const supervisor = createSupervisor(spawn, {
      answer: () =>
        new Promise<{ ok: true; result: unknown }>((resolve) => {
          answerIt = resolve
        }),
    })
    supervisor.start()
    last().say({ ask: { id: 1, what: 'session' } })

    // the agent went away before the answer came
    last().exit(1)
    answerIt({ ok: true, result: me })
    vi.advanceTimersByTime(RESTART_DELAYS_MS[0]!)
    expect(processes).toHaveLength(2)
    // nothing was put on the channel of either
    expect(processes[0]?.sent).toEqual([])
    expect(processes[1]?.sent).toEqual([])
  })
})
