import { describe, expect, it } from 'vitest'

import { menuOf, tooltipOf } from '../../src/main/menu.ts'
import type { Phase, SupervisorView } from '../../src/main/supervisor.ts'
import {
  APP_NAME,
  signedOutWhy,
  stateKind,
  stateLine,
  stateWhy,
  stateWord,
} from '../../src/main/state.ts'
import { aStatus } from '../statusFixture.ts'

// What the tray says, and the window's headline: one wording for both, and
// nothing of Electron in it.

const view = (
  phase: Phase,
  changes: Partial<SupervisorView> = {},
): SupervisorView => ({
  phase,
  reason: null,
  retryAt: null,
  restarts: 0,
  status: null,
  ...changes,
})

describe('the agent’s state in words', () => {
  it.each([
    [view('starting'), 'Starting'],
    [view('stopping'), 'Stopping'],
    [view('stopped'), 'Stopped'],
    [
      view('signedOut', { reason: 'Nobody is signed in on this computer.' }),
      'Signed out: Nobody is signed in on this computer.',
    ],
    [view('paused', { status: aStatus({ paused: true }) }), 'Paused'],
    [
      view('refused', { reason: 'set PS_PASSWORD to the password' }),
      'Not started: set PS_PASSWORD to the password',
    ],
    [view('refused'), 'Not started: without saying why'],
    [
      view('restarting', { reason: 'went away with code 1' }),
      'Restarting — went away with code 1',
    ],
    [view('restarting'), 'Restarting — it went away'],
    [
      view('failed', { reason: 'went away 6 times' }),
      'Failed: went away 6 times',
    ],
    [view('running'), 'Running'],
    [
      view('running', {
        status: aStatus({
          sync: { ...aStatus().sync, retryAt: 1_762_700_000 },
        }),
      }),
      'Waiting for the service',
    ],
    [
      view('running', {
        status: aStatus({
          sync: {
            ...aStatus().sync,
            applied: false,
            appliedStages: 3,
            upToDate: false,
          },
        }),
      }),
      'Syncing — 3 of 7 stages',
    ],
    [view('running', { status: aStatus() }), 'Up to date'],
    [
      view('running', {
        status: aStatus({ sync: { ...aStatus().sync, upToDate: false } }),
      }),
      'Catching up',
    ],
  ] as const)('%s is “%s”', (seen, line) => {
    expect(stateLine(seen)).toBe(line)
  })

  it.each([
    [view('starting'), 'busy'],
    [view('stopping'), 'busy'],
    [view('stopped'), 'gone'],
    [
      view('signedOut', { reason: 'You signed out here.' }),
      'gone',
    ],
    [view('paused', { status: aStatus({ paused: true }) }), 'paused'],
    [view('refused', { reason: 'no' }), 'bad'],
    [view('restarting', { reason: 'went away' }), 'bad'],
    [view('failed', { reason: 'went away' }), 'bad'],
    [view('running'), 'busy'],
    [view('running', { status: aStatus() }), 'ok'],
    [
      view('running', {
        status: aStatus({
          sync: { ...aStatus().sync, applied: false, upToDate: false },
        }),
      }),
      'busy',
    ],
    // waiting for the service to come back: wrong, and shown so
    [
      view('running', {
        status: aStatus({
          sync: { ...aStatus().sync, retryAt: 1_762_700_000 },
        }),
      }),
      'bad',
    ],
  ] as const)('%s is %s', (seen, kind) => {
    expect(stateKind(seen)).toBe(kind)
  })
})

// The window's badge is the state alone, and the why stands under it: a
// reason is a sentence, and a badge is cut short. The tray's line is the
// two together.
describe('the window’s badge and the tray’s line', () => {
  it.each([
    [view('running', { status: aStatus() }), 'Up to date', null],
    [
      view('running', { status: aStatus({ paused: true }) }),
      'Up to date',
      null,
    ],
    [view('paused', { status: aStatus({ paused: true }) }), 'Paused', null],
    [view('stopped'), 'Stopped', null],
    [
      view('signedOut', { reason: signedOutWhy('ended') }),
      'Signed out',
      signedOutWhy('ended'),
    ],
    [
      view('refused', { reason: 'set PS_PASSWORD to the password' }),
      'Not started',
      'set PS_PASSWORD to the password',
    ],
    [view('refused'), 'Not started', 'without saying why'],
    [
      view('restarting', { reason: 'went away on SIGKILL' }),
      'Restarting',
      'went away on SIGKILL',
    ],
    [view('restarting'), 'Restarting', 'it went away'],
    [
      view('failed', { reason: 'went away 6 times' }),
      'Failed',
      'went away 6 times',
    ],
  ] as const)('%s is %s, why %s', (seen, word, why) => {
    expect(stateWord(seen)).toBe(word)
    expect(stateWhy(seen)).toBe(why)
    expect(stateLine(seen)).toBe(
      why === null ? word : (
        `${word}${seen.phase === 'restarting' ? ' — ' : ': '}${why}`
      ),
    )
  })
})

describe('the tray', () => {
  it('says the state in its tooltip', () => {
    expect(tooltipOf(view('running', { status: aStatus() }))).toBe(
      `${APP_NAME} — up to date`,
    )
    expect(
      tooltipOf(view('paused', { status: aStatus({ paused: true }) })),
    ).toBe(`${APP_NAME} — paused`)
    expect(tooltipOf(view('stopped'))).toBe(`${APP_NAME} — stopped`)
    expect(
      tooltipOf(
        view('signedOut', { reason: 'Nobody is signed in on this computer.' }),
      ),
    ).toBe(`${APP_NAME} — signed out: nobody is signed in on this computer.`)
  })

  it('has the same entries whatever the state, enabled as it allows', () => {
    const running = view('running', { status: aStatus() })
    expect(menuOf(running)).toEqual([
      { id: 'show', label: 'Show window', enabled: true },
      { id: 'status', label: 'Up to date', enabled: false },
      { id: 'toggle', label: 'Pause syncing', enabled: true },
      { id: 'restart', label: 'Restart agent', enabled: true },
      { id: 'signOut', label: 'Sign out', enabled: true },
      { id: 'quit', label: 'Quit', enabled: true },
    ])

    const paused = view('paused', { status: aStatus({ paused: true }) })
    expect(menuOf(paused)[2]).toEqual({
      id: 'toggle',
      label: 'Resume syncing',
      enabled: true,
    })

    for (const phase of [
      'starting',
      'stopping',
      'stopped',
      'refused',
      'restarting',
      'failed',
    ] as const) {
      expect(
        menuOf(view(phase)).map((entry) => entry.id),
        phase,
      ).toEqual(['show', 'status', 'toggle', 'restart', 'signOut', 'quit'])
      expect(menuOf(view(phase))[2]?.label, phase).toBe('Pause syncing')
      expect(menuOf(view(phase))[2]?.enabled, phase).toBe(false)
    }
    expect(menuOf(view('starting'))[3]?.enabled).toBe(true)
    expect(menuOf(view('stopping'))[3]?.enabled).toBe(false)
    expect(menuOf(view('restarting'))[3]?.enabled).toBe(false)
    for (const phase of ['stopped', 'refused', 'failed'] as const) {
      expect(menuOf(view(phase))[3]?.enabled, phase).toBe(true)
    }
    // signing out ends the agent too: not while one ends or is about to come
    expect(menuOf(view('starting'))[4]?.enabled).toBe(true)
    expect(menuOf(view('stopping'))[4]?.enabled).toBe(false)
    expect(menuOf(view('restarting'))[4]?.enabled).toBe(false)
    for (const entry of menuOf(
      view('refused', { reason: 'set PS_PASSWORD' }),
    )) {
      expect(
        entry.enabled || entry.id === 'status' || entry.id === 'toggle',
      ).toBe(true)
    }
    expect(
      menuOf(view('refused', { reason: 'set PS_PASSWORD' }))[1]?.label,
    ).toBe('Not started: set PS_PASSWORD')
  })

  it('offers signing in where nobody is signed in, and nothing else to run', () => {
    expect(
      menuOf(
        view('signedOut', { reason: 'Nobody is signed in on this computer.' }),
      ),
    ).toEqual([
      { id: 'show', label: 'Show window', enabled: true },
      {
        id: 'status',
        label: 'Signed out: Nobody is signed in on this computer.',
        enabled: false,
      },
      { id: 'signIn', label: 'Sign in…', enabled: true },
      { id: 'quit', label: 'Quit', enabled: true },
    ])
  })
})

describe('why nobody is signed in', () => {
  it('is said the same wherever it is shown', () => {
    for (const why of [
      'never',
      'signed-out',
      'ended',
      'unreadable',
    ] as const) {
      expect(signedOutWhy(why)).toMatch(/^[A-Z].*\.$/)
    }
    expect(signedOutWhy('ended')).toContain('ninety days')
    expect(signedOutWhy('unreadable')).toContain('Sign in again')
  })
})
