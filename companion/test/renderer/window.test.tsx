import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { AgentStatus } from '../../src/agent/protocol.ts'
import type { IdentityState } from '../../src/main/identity.ts'
import type { CompanionApi } from '../../src/main/preload.ts'
import type { SupervisorView } from '../../src/main/supervisor.ts'
import {
  About,
  App,
  SignedIn,
  StateBadge,
  Why,
} from '../../src/renderer/App.tsx'
import {
  GIS_LAYERS,
  clock,
  connectionUri,
  gisViews,
  inSeconds,
  said,
} from '../../src/renderer/format.ts'
import { Connections, Edits, Sync } from '../../src/renderer/Sections.tsx'
import { signedOutWhy } from '../../src/main/state.ts'
import { texts } from '../../src/renderer/texts.ts'
import { aStatus } from '../statusFixture.ts'

// The window, rendered in Node as it is written: what it says of a status is
// a plain function of it. How it behaves once Electron tells it something is
// companion/test/desktop (Playwright).

// the times the window says are the desktop's: here a known zone
const zone = process.env.TZ
beforeAll(() => {
  process.env.TZ = 'UTC'
})
afterAll(() => {
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

/** what was rendered, as one text */
const words = (markup: string) =>
  markup
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, '\n')
    .split('\n')
    .filter((word) => word !== '')
    .join('\n')

/** the three cards of a status */
const cards = (status: AgentStatus) =>
  renderToStaticMarkup(
    <>
      <Sync status={status} />
      <Edits status={status} />
      <Connections
        status={status}
        copying={false}
        onCopy={() => undefined}
      />
    </>,
  )

const seen = (
  phase: SupervisorView['phase'],
  changes: Partial<SupervisorView>,
) =>
  ({
    phase,
    reason: null,
    retryAt: null,
    restarts: 0,
    status: null,
    ...changes,
  }) satisfies SupervisorView

describe('the window’s corner', () => {
  it('shows the state in its colour, and why apart', () => {
    expect(
      renderToStaticMarkup(
        <>
          <StateBadge supervisor={seen('running', { status: aStatus() })} />
          <Why supervisor={seen('running', { status: aStatus() })} />
        </>,
      ),
    ).toBe('<span class="state state--ok">Up to date</span>')

    expect(
      renderToStaticMarkup(
        <>
          <StateBadge
            supervisor={seen('refused', { reason: 'set PS_PASSWORD' })}
          />
          <Why supervisor={seen('refused', { reason: 'set PS_PASSWORD' })} />
        </>,
      ),
    ).toBe(
      '<span class="state state--bad">Not started</span><p class="why">set PS_PASSWORD</p>',
    )
    expect(
      renderToStaticMarkup(
        <Why supervisor={seen('failed', { reason: 'went away 6 times' })} />,
      ),
    ).toBe('<p class="why">went away 6 times</p>')
    expect(renderToStaticMarkup(<Why supervisor={seen('refused', {})} />)).toBe(
      '<p class="why">without saying why</p>',
    )
    expect(renderToStaticMarkup(<Why supervisor={seen('paused', {})} />)).toBe(
      '',
    )
  })

  it('says when a new start is due', () => {
    const retryAt = Date.now() + 12_500
    expect(
      renderToStaticMarkup(
        <Why
          supervisor={seen('restarting', {
            reason: 'went away with code 1',
            retryAt,
          })}
        />,
      ),
    ).toBe(
      `<p class="why">went away with code 1 — ${texts.againIn(inSeconds(retryAt))}</p>`,
    )
  })

  it('says why nobody is signed in — quietly, for it is no fault', () => {
    const signedOut = seen('signedOut', {
      reason: signedOutWhy('ended'),
    })
    expect(
      renderToStaticMarkup(
        <>
          <StateBadge supervisor={signedOut} />
          <Why supervisor={signedOut} />
        </>,
      ),
    ).toBe(
      `<span class="state state--gone">Signed out</span><p class="why why--quiet">${signedOutWhy('ended')}</p>`,
    )
  })

  it('says who is signed in, and when that is for this session only', () => {
    const me = {
      id: '00000000-0000-7000-8000-000000000042',
      email: 'me@example.com',
      name: 'Me',
    }
    const shown = (identity: Extract<IdentityState, { state: 'signed-in' }>) =>
      renderToStaticMarkup(<SignedIn identity={identity} />)

    expect(shown({ state: 'signed-in', user: me, sessionOnly: false })).toBe(
      '<p class="signed-in">Signed in as me@example.com (Me)</p>',
    )
    // an account without a name of its own: the address says it
    expect(
      shown({
        state: 'signed-in',
        user: { ...me, name: '' },
        sessionOnly: false,
      }),
    ).toBe('<p class="signed-in">Signed in as me@example.com</p>')
    // where nothing could be kept: said, as a status
    expect(
      words(shown({ state: 'signed-in', user: me, sessionOnly: true })),
    ).toBe(`Signed in as me@example.com (Me)\n${texts.sessionOnly}`)
    expect(
      shown({ state: 'signed-in', user: me, sessionOnly: true }),
    ).toContain('role="status"')
  })

  it('says what it is where it was opened outside the companion', () => {
    expect(words(renderToStaticMarkup(<App api={undefined} />))).toBe(
      `${texts.title}\n${texts.noBridge}`,
    )
  })

  it('says what it is, signed in or not', () => {
    expect(words(renderToStaticMarkup(<About />))).toBe(texts.whatItIs)
    // a bridge that was not asked yet: the window before the main process told it anything
    const silent: CompanionApi = {
      view: async () => {
        throw new Error('not asked')
      },
      onView: () => () => undefined,
      pause: async () => undefined,
      resume: async () => undefined,
      stop: async () => undefined,
      restart: async () => undefined,
      logs: async () => [],
      openDataDirectory: async () => undefined,
      signIn: async () => undefined,
      signOut: async () => undefined,
      quit: async () => undefined,
    }
    expect(words(renderToStaticMarkup(<App api={silent} />))).toContain(
      texts.whatItIs,
    )
    // and nothing of it outside the companion
    expect(words(renderToStaticMarkup(<App api={undefined} />))).not.toContain(
      'This companion keeps a copy',
    )
  })
})

describe('what the window says of a status', () => {
  it('is the sync up to date, with nothing to mind', () => {
    const shown = words(cards(aStatus()))
    expect(shown).toContain(texts.stages(7, 7))
    expect(shown).toContain(`${texts.errors}\n${texts.none}`)
    expect(shown).toContain(texts.scopeNothingLeft('10:00:07'))
    expect(shown).toContain(texts.clientsQuiet)
    expect(shown).not.toContain(texts.service)
  })

  it('is a sync that is behind, with what went wrong', () => {
    const retryAt = Date.now() + 12_500
    const shown = words(
      cards(
        aStatus({
          sync: {
            stages: 7,
            appliedStages: 3,
            applied: false,
            upToDate: false,
            errors: 4,
            lastError: 'the service cannot be reached',
            restarts: 2,
            retryAt,
          },
          scope: {
            at: '2026-12-05T10:00:07.000Z',
            pruned: { projects: 2, subprojects: 0, places: 1 },
          },
          gate: {
            waitingSince: null,
            failures: 3,
            lastFailure: 'canceling statement due to conflict',
          },
          edits: { pending: 2, sent: 1, rejected: 0 },
        }),
      ),
    )
    expect(shown).toContain(texts.stages(3, 7))
    expect(shown).toContain(texts.errorsOf(4, 'the service cannot be reached'))
    expect(shown).toContain(texts.serviceRetrying(2, inSeconds(retryAt)))
    expect(shown).toContain(texts.scopeLeft('10:00:07', '2 projects, 1 place'))
    expect(shown).toContain(
      texts.clientsFailed(3, 'canceling statement due to conflict'),
    )
    expect(shown).toContain(texts.pending(2, false))
    expect(shown).toContain(texts.sent(1))
  })

  it('is a sync that was started again, paused, behind a GIS client', () => {
    const waitingSince = Date.now() - 5_000
    const shown = words(
      cards(
        aStatus({
          paused: true,
          sync: { ...aStatus().sync, restarts: 1 },
          scope: {
            at: '2026-12-05T10:00:07.000Z',
            pruned: null,
            error: 'the service cannot be reached',
          },
          gate: { waitingSince, failures: 0, lastFailure: null },
          edits: { pending: 2, sent: 1, rejected: 0 },
          connections: {
            activeConnections: 7,
            queuedQueries: 2,
            maxConnections: 50,
          },
        }),
      ),
    )
    expect(shown).toContain(texts.serviceRestarted(1))
    expect(shown).toContain(
      texts.scopeError('10:00:07', 'the service cannot be reached'),
    )
    expect(shown).toContain(texts.clientsWaiting(clock(waitingSince)))
    expect(shown).toContain(texts.pending(2, true))
    expect(shown).toContain(texts.rejected(0))
    expect(shown).toContain(texts.inUse(7, 50, 2))
  })

  it('is a scope not compared yet, or compared without a count', () => {
    expect(words(cards(aStatus({ scope: null })))).toContain(texts.scopeNotYet)
    expect(
      words(
        cards(
          aStatus({ scope: { at: '2026-12-05T10:00:07.000Z', pruned: null } }),
        ),
      ),
    ).toContain(texts.scopeAt('10:00:07'))
  })

  it('is what a GIS connects with — the string itself only on the clipboard', () => {
    const markup = cards(aStatus({ port: 55433 }))
    const shown = words(markup)
    for (const part of [
      texts.host,
      '127.0.0.1',
      texts.port,
      '55433',
      texts.database,
      'postgres',
      texts.user,
      texts.password,
      texts.copy,
    ]) {
      expect(shown).toContain(part)
    }
    expect(shown).not.toContain('postgresql://')
  })

  it('says how QGIS connects, beside the values — and what is not tried yet', () => {
    const markup = cards(aStatus())
    // open at first: whoever does not know the way sees it
    expect(markup).toContain('<details class="how" open="">')
    const shown = words(markup)
    expect(shown).toContain(texts.inQgis)
    for (const step of texts.qgisSteps) expect(shown).toContain(step)
    for (const [views, key] of [
      ['places_points, places_lines, places_polygons', 'place_id'],
      ['actions_points, actions_lines, actions_polygons', 'action_id'],
      ['checks_points, checks_lines, checks_polygons', 'check_id'],
      ['projects', 'project_id'],
    ] as const) {
      expect(shown).toContain(views)
      expect(shown).toContain(texts.key(key))
    }
    expect(shown.indexOf(texts.copy)).toBeLessThan(shown.indexOf(texts.inQgis))
    expect(shown).toContain(texts.theProjectAreas)
    expect(shown).toContain(texts.fromGis)
    expect(shown).toContain(texts.otherGis)
  })
})

describe('the window’s small calculations', () => {
  it('say the time of day, to the second', () => {
    expect(clock('2026-12-05T10:00:07.000Z')).toBe('10:00:07')
    expect(clock(Date.UTC(2026, 11, 5, 23, 59, 59))).toBe('23:59:59')
    expect(clock(Date.UTC(2026, 11, 5, 0, 0, 1))).toBe('00:00:01')
  })

  it('count the seconds until a moment', () => {
    const now = 1_762_700_000_000
    expect(inSeconds(now + 1, now)).toBe(1)
    expect(inSeconds(now + 1_000, now)).toBe(1)
    expect(inSeconds(now + 12_500, now)).toBe(13)
    expect(inSeconds(now - 5_000, now)).toBe(1)
  })

  it('name the connection as one string', () => {
    expect(connectionUri(55432)).toBe(
      'postgresql://postgres:postgres@127.0.0.1:55432/postgres',
    )
  })

  it('name the layers of the gis schema as a GIS lists them, each under its key', () => {
    expect(GIS_LAYERS.map((layer) => [gisViews(layer), layer.key])).toEqual([
      [['places_points', 'places_lines', 'places_polygons'], 'place_id'],
      [['actions_points', 'actions_lines', 'actions_polygons'], 'action_id'],
      [['checks_points', 'checks_lines', 'checks_polygons'], 'check_id'],
      [['projects'], 'project_id'],
    ])
  })

  it('take the reason out of an error the main process sent', () => {
    expect(
      said(
        new Error(
          "Error invoking remote method 'companion:pause': Error: the agent is not running",
        ),
      ),
    ).toBe('the agent is not running')
    expect(
      said(
        new Error(
          "Error invoking remote method 'companion:logs': TypeError: a number of lines, 1 to 1000",
        ),
      ),
    ).toBe('a number of lines, 1 to 1000')
    expect(said(new Error('plain'))).toBe('plain')
    expect(said('a string')).toBe('a string')
    expect(said(42)).toBe('42')
    expect(said(undefined)).toBe('undefined')
  })
})
