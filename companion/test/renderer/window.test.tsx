import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type {
  AgentStatus,
  DataReport,
  EditView,
  LayerView,
  SubprojectView,
} from '../../src/agent/protocol.ts'
import type { IdentityState } from '../../src/main/identity.ts'
import type { CompanionView } from '../../src/main/bridge.ts'
import type { CompanionApi } from '../../src/main/preload.ts'
import type { SupervisorView } from '../../src/main/supervisor.ts'
import {
  About,
  App,
  Diagnostics,
  Footer,
  SignedIn,
  StartUp,
  StateBadge,
  Why,
} from '../../src/renderer/App.tsx'
import {
  GIS_KEYS,
  GIS_SHAPES,
  choiceOf,
  clock,
  connectionUri,
  featureOf,
  foundUnder,
  inSeconds,
  namedBy,
  noticeOf,
  said,
  sizeOf,
} from '../../src/renderer/format.ts'
import {
  Connections,
  Edits,
  HowToConnect,
  LocalData,
  Sync,
} from '../../src/renderer/Sections.tsx'
import { SubprojectPicker } from '../../src/renderer/SubprojectPicker.tsx'
import {
  howToConnectStands,
  rememberHowToConnect,
  type Kept,
} from '../../src/renderer/remember.ts'
import {
  RELEASES_AT,
  outsideAddress,
  releaseAddress,
} from '../../src/main/outside.ts'
import { refusedWhy, signedOutWhy } from '../../src/main/state.ts'
import { texts } from '../../src/renderer/texts.ts'
import { aStatus } from '../statusFixture.ts'

// The window, rendered in Node as it is written: what it says of a status is
// a plain function of it. How it behaves once Electron tells it something is
// companion/test/desktop (Playwright).

const AN_EDIT = 'a50b4c1e-0000-7000-8000-000000000001'
const ANOTHER = 'a50b4c1e-0000-7000-8000-000000000002'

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

/** what the companion is, as it is read: the marks of the bold word away */
const plain = texts.whatItIs.map((part) => part.replaceAll('**', ''))

/** the cards of a status, with nothing listed yet — as the board orders them */
const cards = (status: AgentStatus) =>
  renderToStaticMarkup(
    <>
      <Sync status={status} />
      <Edits
        status={status}
        edits={null}
        asking={null}
        busy={false}
        onCopy={() => undefined}
        onAskDiscard={() => undefined}
        onKeep={() => undefined}
        onKeepFile={() => undefined}
        onBringEdits={() => undefined}
        onDiscard={() => undefined}
      />
      <Connections
        status={status}
        copying={false}
        onCopy={() => undefined}
      />
      <HowToConnect
        open
        onLeave={() => undefined}
        layers={null}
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

  // the server refused a shape (§13): the badge says what to do, and the line
  // under it leads to the newest companion — opened by the desktop's browser
  it('says “update needed” when the server refused a shape — with the way to the newest release', () => {
    const refused = seen('running', {
      status: aStatus({
        sync: {
          ...aStatus().sync,
          applied: false,
          appliedStages: 4,
          upToDate: false,
          refused: { table: 'actions' },
        },
      }),
    })
    expect(renderToStaticMarkup(<StateBadge supervisor={refused} />)).toBe(
      '<span class="state state--bad">Update needed</span>',
    )
    const link = (address: string) =>
      `<a href="${address}" target="_blank" rel="noopener noreferrer">${texts.newestRelease}</a>`
    // the releases where no newer companion is known
    expect(
      renderToStaticMarkup(
        <Why
          supervisor={refused}
          release={RELEASES_AT}
        />,
      ),
    ).toBe(`<p class="why">${refusedWhy('actions')} ${link(RELEASES_AT)}</p>`)
    expect(releaseAddress(RELEASES_AT)).toBe(RELEASES_AT)
    // the update's own address where one is
    const update =
      'https://github.com/barbalex/ps/releases/tag/companion-v0.1.1'
    expect(
      renderToStaticMarkup(
        <Why
          supervisor={refused}
          release={update}
        />,
      ),
    ).toBe(`<p class="why">${refusedWhy('actions')} ${link(update)}</p>`)
    // no refusal, no link
    expect(
      renderToStaticMarkup(
        <Why
          supervisor={seen('running', { status: aStatus() })}
          release={RELEASES_AT}
        />,
      ),
    ).toBe('')
    expect(outsideAddress(RELEASES_AT)).toBe(RELEASES_AT)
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

  // the way to the report for support (proposal, §10): one button, and what
  // the report holds — and does not
  it('offers the diagnostics for support, saying what they hold', () => {
    const offered = renderToStaticMarkup(
      <Diagnostics
        busy={false}
        onCopy={() => undefined}
      />,
    )
    expect(words(offered)).toBe(
      `${texts.copyDiagnostics}\n \n${texts.diagnosticsWhat}`,
    )
    expect(offered).toContain('<button type="button">')
    // while the window waits for something, the button waits too
    expect(
      renderToStaticMarkup(
        <Diagnostics
          busy
          onCopy={() => undefined}
        />,
      ),
    ).toContain('<button type="button" disabled="">')
  })

  it('says in the footer what runs here — and, where a newer companion exists, the way to it', () => {
    const app = {
      version: '0.1.0',
      electron: '45.6.1',
      node: '24.23.0',
      platform: 'linux x64',
      dataDir: '/home/me/.local/share/ps-companion/data',
      language: 'en',
      update: null,
      releases: RELEASES_AT,
      installed: true,
      startWithComputer: null,
      tray: true,
    } satisfies CompanionView['app']
    expect(
      words(
        renderToStaticMarkup(
          <Footer
            app={app}
            status={null}
          />,
        ),
      ),
    ).toBe([texts.about(app), texts.dataDir(app.dataDir)].join('\n'))
    // with the agent, where one serves
    const serving = aStatus()
    expect(
      words(
        renderToStaticMarkup(
          <Footer
            app={app}
            status={serving}
          />,
        ),
      ),
    ).toContain(texts.agent(serving.pid, clock(serving.startedAt)))
    // nothing said of an update where none is
    expect(
      words(
        renderToStaticMarkup(
          <Footer
            app={app}
            status={serving}
          />,
        ),
      ),
    ).not.toContain('update')

    // a newer companion: one line, and the link to its installer — opened by
    // the desktop's browser, never by the window, and one the main process
    // lets out
    const newer = {
      ...app,
      update: {
        version: '0.1.1',
        address: 'https://github.com/barbalex/ps/releases/tag/companion-v0.1.1',
      },
    }
    const markup = renderToStaticMarkup(
      <Footer
        app={newer}
        status={null}
      />,
    )
    expect(markup).toContain(
      `<div class="update">${texts.updateReady('0.1.1')} <a href="${newer.update.address}" target="_blank" rel="noopener noreferrer">${texts.download}</a></div>`,
    )
    expect(releaseAddress(newer.update.address)).toBe(newer.update.address)
  })

  it('says what it is, signed in or not', () => {
    const about = renderToStaticMarkup(<About />)
    // a paragraph per part, and the one word that matters stands bold
    expect(about.match(/<p>/g)).toHaveLength(texts.whatItIs.length)
    expect(about).toContain('<strong>geometries</strong>')
    expect(about).not.toContain('**')
    expect(words(about.replace(/<\/?strong>/g, ''))).toBe(plain.join('\n'))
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
      overview: async () => ({
        present: false,
        bytes: 0,
        projects: [],
        edits: [],
        owner: null,
        unsent: 0,
        layers: [],
      }),
      diagnostics: async () => '',
      keepEdits: async () => ({ waiting: 0, kept: 0, path: null }),
      bringEdits: async () => null,
      subprojects: async () => [],
      chooseSubprojects: async () => ({
        chosen: null,
        dropped: 0,
        created: 0,
      }),
      startWithComputer: async () => undefined,
      discardEdit: async () => undefined,
      removeData: async () => undefined,
      quit: async () => undefined,
    }
    // said in the window before anything else
    const said = renderToStaticMarkup(<App api={silent} />).replace(
      /<\/?strong>/g,
      '',
    )
    for (const part of plain) expect(words(said)).toContain(part)
    // and nothing of it outside the companion
    expect(words(renderToStaticMarkup(<App api={undefined} />))).not.toContain(
      'This companion enables you',
    )
  })
})

// whether the companion starts with the computer (proposal, §6): off by
// default, the user's choice
describe('the switch for starting with the computer', () => {
  const theSwitch = (on: boolean | null, tray = true, busy = false) =>
    renderToStaticMarkup(
      <StartUp
        on={on}
        tray={tray}
        busy={busy}
        onChoose={() => undefined}
      />,
    )

  it('is not shown where the companion says nothing of it — a checkout', () => {
    expect(theSwitch(null)).toBe('')
  })

  it('is a checkbox, as the companion says it stands', () => {
    const off = theSwitch(false)
    expect(off).toContain('<input type="checkbox"')
    expect(off).not.toContain('checked')
    expect(theSwitch(true)).toContain('checked=""')
    // the window waits for something: the switch waits too
    expect(theSwitch(true, true, true)).toContain('disabled=""')
  })

  it('says what it means — with a tray, and without one', () => {
    expect(words(theSwitch(false))).toBe(
      [texts.startWithComputer, texts.startWithComputerHow(true)].join('\n'),
    )
    expect(words(theSwitch(false, false))).toContain(
      texts.startWithComputerHow(false),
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
    // the service is named by the Sync card only when it was not reached
    expect(
      words(renderToStaticMarkup(<Sync status={aStatus()} />)),
    ).not.toContain(texts.service)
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
            refused: null,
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

  it('says how QGIS connects, under the values and across the board — and what is not tested yet, with the way to test it', () => {
    const markup = cards(aStatus())
    // open at first: whoever does not know the way sees it
    expect(markup).toContain('<details class="card card--how how" open="">')
    const shown = words(markup)
    expect(shown).toContain(texts.inQgis)
    for (const step of texts.qgisSteps) expect(shown).toContain(step)
    // after the values, and not inside their card
    expect(shown.indexOf(texts.copy)).toBeLessThan(shown.indexOf(texts.inQgis))
    expect(markup.indexOf('In QGIS')).toBeGreaterThan(
      markup.indexOf('card--connections'),
    )
    // how the layers are named — and no list the agent has not given
    expect(shown).toContain(texts.layersHow)
    expect(shown).not.toContain(texts.layersHere)
    expect(shown).not.toContain('<ul class="layers">')
    expect(shown).toContain(texts.fromGis)
    expect(shown).toContain(texts.otherGis)
  })

  it('lists the layers the agent says exist, each under its key — and nothing where it said none', () => {
    const withLayers = (layers: LayerView[] | null) =>
      renderToStaticMarkup(
        <HowToConnect
          open
          onLeave={() => undefined}
          layers={layers}
        />,
      )
    const listed = withLayers([
      {
        name: 'apflora_migrated_abies_alba_mill_populations_points',
        key: 'place_id',
      },
      {
        name: 'apflora_migrated_abies_alba_mill_population_checks_points',
        key: 'check_id',
      },
      { name: 'projects', key: 'project_id' },
    ])
    const shown = words(listed)
    expect(shown).toContain(texts.layersHere)
    // in the order the agent lists them, by name
    expect(
      [...listed.matchAll(/<code>([^<]+)<\/code>/g)].map(([, name]) => name),
    ).toEqual([
      'apflora_migrated_abies_alba_mill_populations_points',
      'apflora_migrated_abies_alba_mill_population_checks_points',
      'projects',
    ])
    expect(shown).toContain(texts.key('place_id'))
    expect(shown).toContain(texts.key('check_id'))
    expect(shown).toContain(texts.key('project_id'))
    // the rule stands beside the list
    expect(shown).toContain(texts.layersHow)
    // no layers yet, or none made: no list, and nothing promised
    for (const none of [[], null]) {
      const quiet = words(withLayers(none as LayerView[] | null))
      expect(quiet).not.toContain(texts.layersHere)
      expect(quiet).toContain(texts.layersHow)
    }
  })

  it('says the connection window of QGIS field by field — what to leave, what to choose', () => {
    const markup = cards(aStatus())
    const table = markup.slice(
      markup.indexOf('<table class="window">'),
      markup.indexOf('</table>'),
    )
    // every field with what to enter, in the window's order
    expect(words(table)).toBe(texts.qgisWindow.flat().join('\n'))
    // under the step that opens the window, and before the step after it
    const shown = words(markup)
    const opens = shown.indexOf(texts.qgisSteps[texts.qgisWindowAt]!)
    const first = shown.indexOf(texts.qgisWindow[0]![0])
    const after = shown.indexOf(texts.qgisSteps[texts.qgisWindowAt + 1]!)
    expect(opens).toBeGreaterThanOrEqual(0)
    expect(first).toBeGreaterThan(opens)
    expect(first).toBeLessThan(after)
    // what was left out before a user asked: no service, the SSL mode as it
    // stands, no session role, the Basic tab with both Store boxes
    for (const field of [
      'Service',
      'SSL mode',
      'Session role',
      'Authentication',
    ]) {
      expect(texts.qgisWindow.map(([name]) => name)).toContain(field)
    }
    expect(words(table)).toContain('leave it at prefer')
    expect(words(table)).toContain('the tab Basic')
  })

  it('links the tester’s guide — one of the window’s two links out, by language, to the addresses the main process lets out', () => {
    const markup = cards(aStatus())
    const shown = words(markup)
    expect(shown).toContain(texts.tryIt)
    for (const guide of texts.testersGuide) {
      expect(markup).toContain(`href="${guide.address}"`)
      expect(shown).toContain(guide.language)
      // opened by the desktop's browser, never by the window
      expect(markup).toContain('target="_blank"')
      expect(outsideAddress(guide.address)).toBe(guide.address)
    }
  })

  it('keeps the way from QGIS as it was left — in the window’s own storage, and nothing more', () => {
    // at first: open
    expect(howToConnectStands(null)).toBe(true)
    const values = new Map<string, string>()
    const store: Kept = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    }
    expect(howToConnectStands(store)).toBe(true)
    // closed once: closed from then on, under one key and no other
    rememberHowToConnect(store, false)
    expect(howToConnectStands(store)).toBe(false)
    expect([...values]).toEqual([['how-to-connect', 'closed']])
    // opened again: open from then on
    rememberHowToConnect(store, true)
    expect(howToConnectStands(store)).toBe(true)
    // where the window has no storage, nothing is kept — and nothing breaks
    expect(() => rememberHowToConnect(null, false)).not.toThrow()
    // closed, the card is closed; it says so when it is left
    const closed = renderToStaticMarkup(
      <HowToConnect
        open={false}
        onLeave={() => undefined}
        layers={null}
      />,
    )
    expect(closed).toContain('<details class="card card--how how"')
    expect(closed).not.toContain(' open=""')
  })
})

/** three edits as the agent lists them: the newest first */
const REFUSED: EditView = {
  id: AN_EDIT,
  table: 'places',
  rowId: ANOTHER,
  label: 'A point',
  state: 'rejected',
  message: 'permission denied for table places',
  createdAt: '2026-12-05T10:00:03.000Z',
  sentAt: null,
  geojson: '{"type":"MultiPoint","coordinates":[[8.6,47.6]]}',
}
const SENT: EditView = {
  ...REFUSED,
  id: 'a50b4c1e-0000-7000-8000-000000000003',
  table: 'checks',
  rowId: 'a50b4c1e-0000-7000-8000-000000000004',
  label: 'A check',
  state: 'sent',
  message: null,
  createdAt: '2026-12-05T10:00:05.000Z',
  sentAt: '2026-12-05T10:00:06.000Z',
}
const WAITING: EditView = {
  ...REFUSED,
  id: 'a50b4c1e-0000-7000-8000-000000000005',
  table: 'actions',
  // its row left the user's reach: nothing to name it by
  label: null,
  state: 'pending',
  message: null,
  createdAt: '2026-12-05T10:00:04.000Z',
}
const WITH_EDITS = aStatus({ edits: { pending: 1, sent: 1, rejected: 1 } })

/** the Edits card, as the window gives it its edits */
const editsCard = (
  status: AgentStatus,
  edits: EditView[] | null,
  asking: string | null = null,
) =>
  renderToStaticMarkup(
    <Edits
      status={status}
      edits={edits}
      asking={asking}
      busy={false}
      onCopy={() => undefined}
      onAskDiscard={() => undefined}
      onKeep={() => undefined}
      onKeepFile={() => undefined}
      onBringEdits={() => undefined}
      onDiscard={() => undefined}
    />,
  )

describe('the edits, one by one', () => {
  it('are listed under the counts: what, which row, since when — and the server’s words', () => {
    const shown = words(editsCard(WITH_EDITS, [SENT, REFUSED, WAITING]))
    expect(shown).toContain(texts.pending(1, false))
    expect(shown).toContain(texts.sent(1))
    expect(shown).toContain(texts.rejected(1))
    expect(shown).toContain('the place A point')
    expect(shown).toContain(` — ${texts.editRefused}`)
    expect(shown).toContain('permission denied for table places')
    // a row that left the user's reach is named by its id
    expect(shown).toContain(`the action ${WAITING.rowId}`)
    expect(shown).toContain(` — ${texts.editSince('10:00:04')}`)
    expect(shown).toContain(` — ${texts.editSent('10:00:06')}`)
    expect(shown.indexOf('the check A check')).toBeLessThan(
      shown.indexOf('the place A point'),
    )
  })

  it('say how many are not shown — the oldest', () => {
    const many = aStatus({ edits: { pending: 250, sent: 0, rejected: 0 } })
    expect(words(editsCard(many, [WAITING]))).toContain(texts.moreEdits(249))
    // a list a moment ahead of the counts says nothing of the kind
    expect(words(editsCard(aStatus(), [WAITING]))).not.toContain('not shown')
  })

  it('list nothing where nothing was listed yet', () => {
    // the way back from a file is offered always: nothing waits, and one may
    expect(words(editsCard(aStatus(), null))).toBe(
      [
        texts.edits,
        texts.pending(0, false),
        texts.sent(0),
        texts.rejected(0),
        texts.bringEdits,
      ].join('\n'),
    )
  })

  // the waiting edits kept in a file, and brought back (proposal, §10)
  it('offer the file where edits wait — and the way back from one, always', () => {
    const waiting = editsCard(WITH_EDITS, [SENT, REFUSED, WAITING])
    expect(waiting.match(new RegExp(`>${texts.keepEdits}<`))).toHaveLength(1)
    expect(waiting.match(new RegExp(`>${texts.bringEdits}<`))).toHaveLength(1)
    // a sent edit is the server’s already: nothing to keep
    const sentOnly = editsCard(
      aStatus({ edits: { pending: 0, sent: 1, rejected: 0 } }),
      [SENT],
    )
    expect(sentOnly).not.toContain(texts.keepEdits)
    expect(sentOnly).toContain(`>${texts.bringEdits}<`)
    // refused only: the file is for them too
    const refusedOnly = editsCard(
      aStatus({ edits: { pending: 0, sent: 0, rejected: 1 } }),
      [REFUSED],
    )
    expect(refusedOnly).toContain(`>${texts.keepEdits}<`)
  })

  it('offer the geometry to copy for what waits or was refused, and a discard for a refused one — asked first', () => {
    const markup = editsCard(WITH_EDITS, [SENT, REFUSED, WAITING])
    expect(markup.match(/>Copy geometry</g)).toHaveLength(2)
    expect(markup.match(/>Discard</g)).toHaveLength(1)
    expect(markup).not.toContain(texts.discardAsk)

    const asked = editsCard(WITH_EDITS, [SENT, REFUSED, WAITING], REFUSED.id)
    const shown = words(asked)
    expect(shown).toContain(texts.discardAsk)
    expect(shown).toContain(texts.discardIt)
    expect(shown).toContain(texts.keepIt)
    expect(asked.match(/>Discard</g)).toBeNull()
    expect(asked).toContain('role="alertdialog"')
    // the copy stays: the geometry can be kept before it is discarded
    expect(asked.match(/>Copy geometry</g)).toHaveLength(2)
  })
})

const A_PROJECT = '10000000-0000-7000-8000-000000000001'
const THIRD = 'a50b4c1e-0000-7000-8000-000000000003'

/** a project’s subprojects as the agent lists them, by name — two offered to the GIS, one not */
const THE_SUBPROJECTS: SubprojectView[] = [
  { id: AN_EDIT, name: 'Abies alba Mill.', places: 12, inGis: true },
  { id: ANOTHER, name: 'Pulsatilla vulgaris', places: 3, inGis: true },
  { id: THIRD, name: 'Carex digitata', places: 0, inGis: false },
]
const A_REPORT: DataReport = {
  present: true,
  bytes: 333_000_000,
  projects: [
    {
      id: A_PROJECT,
      name: 'A project',
      subprojects: 2,
      places: 14,
      chosen: null,
    },
    {
      id: '10000000-0000-7000-8000-000000000002',
      name: 'Another',
      subprojects: 0,
      places: 0,
      chosen: null,
    },
  ],
  edits: [],
  layers: [
    {
      name: 'apflora_migrated_abies_alba_mill_populations_points',
      key: 'place_id',
    },
  ],
  owner: {
    userId: '00000000-0000-7000-8000-000000000042',
    email: 'me@example.com',
    name: 'Me',
  },
  unsent: 2,
}

/** the Local data card, as the window gives it what the data holds */
const dataCard = (
  overview: DataReport | null,
  changes: {
    mine?: boolean
    signedIn?: boolean
    asking?: boolean
    /** whether an agent serves: the waiting edits can be kept in a file then */
    canKeep?: boolean
    /** whether an agent serves: a project’s subprojects can be chosen for the GIS then */
    canChoose?: boolean
    /** the project whose picker is open */
    picking?: string | null
    /** its subprojects as the agent lists them */
    subprojects?: SubprojectView[] | null
  } = {},
) =>
  renderToStaticMarkup(
    <LocalData
      overview={overview}
      mine={changes.mine ?? true}
      signedIn={changes.signedIn ?? true}
      canKeep={changes.canKeep ?? true}
      canChoose={changes.canChoose ?? true}
      picking={changes.picking ?? null}
      subprojects={changes.subprojects ?? null}
      asking={changes.asking ?? false}
      busy={false}
      onAsk={() => undefined}
      onKeep={() => undefined}
      onKeepFile={() => undefined}
      onPick={() => undefined}
      onChoose={() => undefined}
      onClosePicker={() => undefined}
      onRemove={() => undefined}
    />,
  )

describe('the local data', () => {
  it('is not shown where there is none', () => {
    expect(dataCard(null)).toBe('')
    expect(
      dataCard({ ...A_REPORT, present: false, bytes: 0, projects: [] }),
    ).toBe('')
  })

  it('says how much is on this computer, and the projects', () => {
    const shown = words(dataCard(A_REPORT))
    expect(shown).toContain(texts.localDataHolds(sizeOf(A_REPORT.bytes), 2, 14))
    expect(sizeOf(A_REPORT.bytes)).toBe('318 MB')
    // the name, and its counts beside it — and how many of its subprojects
    // the GIS offers: all, where the project is whole; nothing said of it
    // where a project has none
    expect(shown.split('\n').map((word) => word.trim())).toEqual(
      expect.arrayContaining([
        'A project',
        '(2 subprojects, 14 places, all in the GIS)',
        'Another',
        '(0 subprojects, 0 places)',
      ]),
    )
    expect(shown).toContain(texts.removeData)
    expect(shown).not.toContain(texts.removeAsk(null))
  })

  it('says of a reduced project how many of its subprojects the GIS offers — and offers the choice where an agent serves', () => {
    const [first, second] = A_REPORT.projects as [
      DataReport['projects'][number],
      DataReport['projects'][number],
    ]
    const reduced = {
      ...A_REPORT,
      projects: [{ ...first, chosen: 1 }, second],
    }
    expect(words(dataCard(reduced))).toContain(
      '(2 subprojects, 14 places, 1 of 2 in the GIS)',
    )
    // the way to the choice: a button per project that has subprojects — one here
    const buttons = (markup: string) =>
      markup.match(new RegExp(`>${texts.chooseSubprojects}<`, 'g')) ?? []
    expect(buttons(dataCard(A_REPORT))).toHaveLength(1)
    // not where no agent serves — nothing could be asked
    expect(buttons(dataCard(A_REPORT, { canChoose: false }))).toHaveLength(0)
    // nor where a project has one subproject: nothing to choose among
    expect(
      buttons(
        dataCard({
          ...A_REPORT,
          projects: [{ ...first, subprojects: 1 }, second],
        }),
      ),
    ).toHaveLength(0)
  })

  it('opens the picker under the project’s line: its subprojects while they are read, and their picker once they came', () => {
    const reading = dataCard(A_REPORT, { picking: A_PROJECT })
    expect(words(reading)).toContain(texts.readingSubprojects)
    // the project’s button gives way to the picker
    expect(reading).not.toContain(`>${texts.chooseSubprojects}<`)
    // another project’s stays
    const open = dataCard(A_REPORT, {
      picking: A_PROJECT,
      subprojects: THE_SUBPROJECTS,
    })
    expect(open).toContain('class="picker"')
    expect(open).toContain(`${texts.inTheGis} — A project`)
    expect(open).toContain(`>${texts.apply}<`)
    // the picker on its own is below
    expect(words(open)).toContain(texts.chosenOf(2, THE_SUBPROJECTS.length))
  })

  it('asks before the removal: what goes, what is lost, what stays', () => {
    const asked = dataCard(A_REPORT, { asking: true })
    const shown = words(asked)
    expect(shown).toContain(texts.removeAsk(null))
    expect(shown).toContain(texts.removeLoses(2))
    expect(shown).toContain(texts.removeAnew)
    expect(shown).toContain(texts.removeKeeps)
    // the button says that it discards the edits
    expect(shown).toContain(texts.removeDiscarding(2))
    expect(shown).toContain(texts.keepIt)
    // not the plain removal: the button says what it discards
    expect(shown.split('\n')).not.toContain(texts.removeIt)
    expect(asked).toContain('role="alertdialog"')
    // the file first: an agent serves here, and can list what waits
    expect(asked).toContain(`>${texts.removeKeepFirst}<`)
    expect(words(asked)).not.toContain(texts.removeKeepHow(true))
  })

  it('says, where no agent serves, how the waiting edits can be kept first — signed in or not', () => {
    // the agent could be started
    const idle = dataCard(A_REPORT, { asking: true, canKeep: false })
    expect(idle).not.toContain(texts.removeKeepFirst)
    expect(words(idle)).toContain(texts.removeKeepHow(true))
    // nobody is signed in: the way to the edits is the sign-in
    const signedOut = dataCard(A_REPORT, {
      asking: true,
      canKeep: false,
      signedIn: false,
    })
    expect(words(signedOut)).toContain(texts.removeKeepHow(false))
    // nothing waits to be lost: nothing said of a file, whoever serves
    for (const canKeep of [true, false]) {
      const nothing = dataCard(
        { ...A_REPORT, unsent: 0 },
        { asking: true, canKeep },
      )
      expect(words(nothing)).not.toContain(texts.removeKeepFirst)
      expect(words(nothing)).not.toContain(texts.removeKeepHow(true))
      expect(words(nothing)).not.toContain(texts.removeKeepHow(false))
    }
  })

  it('names another account’s data as whose it is, before anything is asked — and asks nothing of a download where nobody is signed in', () => {
    const theirs = {
      ...A_REPORT,
      owner: {
        userId: '00000000-0000-7000-8000-000000000099',
        email: 'someone-else@example.com',
        name: 'Someone Else',
      },
      unsent: 0,
    }
    // said in the card itself: a removal offered there is not the user's own
    expect(words(dataCard(theirs, { mine: false }))).toContain(
      texts.dataOf('someone-else@example.com'),
    )
    // and not said of the user's own data
    expect(words(dataCard(A_REPORT))).not.toContain(
      texts.dataOf('me@example.com'),
    )
    const shown = words(
      dataCard(theirs, { mine: false, signedIn: false, asking: true }),
    )
    expect(shown).toContain(texts.removeAsk('someone-else@example.com'))
    expect(shown.split('\n')).toContain(texts.removeIt)
    expect(shown).not.toContain(texts.removeAnew)
    expect(shown).not.toContain('lost with it')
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

  it('name the shapes a layer comes in, and the key of each table’s layers', () => {
    expect([...GIS_SHAPES]).toEqual(['points', 'lines', 'polygons'])
    expect({ ...GIS_KEYS }).toEqual({
      projects: 'project_id',
      places: 'place_id',
      actions: 'action_id',
      checks: 'check_id',
    })
  })

  it('say a size as a person reads it', () => {
    expect(sizeOf(0)).toBe('0 B')
    expect(sizeOf(1023)).toBe('1023 B')
    expect(sizeOf(1536)).toBe('1.5 KB')
    expect(sizeOf(9_500_000)).toBe('9.1 MB')
    expect(sizeOf(10 * 1024 * 1024)).toBe('10 MB')
    expect(sizeOf(333_000_000)).toBe('318 MB')
    expect(sizeOf(5 * 1024 ** 3)).toBe('5.0 GB')
  })

  it('give an edit as a GeoJSON feature, to keep its geometry', () => {
    const feature = JSON.parse(featureOf(REFUSED))
    expect(feature).toEqual({
      type: 'Feature',
      geometry: { type: 'MultiPoint', coordinates: [[8.6, 47.6]] },
      properties: { table: 'places', id: ANOTHER, label: 'A point' },
    })
    // given as it came where it is no GeoJSON: nothing of the user’s is dropped
    expect(featureOf({ ...REFUSED, geojson: 'not json' })).toBe('not json')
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

  // found by the shell's check on 8 December 2026: keeping the edits in a
  // file worked, and the window said nothing — the sentence the choice
  // returned was never read
  it('say of a choice what it says of itself — and only else what was given for it', () => {
    expect(noticeOf('3 edits kept in /home/me/kept.json', 'the given')).toBe(
      '3 edits kept in /home/me/kept.json',
    )
    // a desktop that was given no file: the choice says nothing, and nothing given says nothing
    expect(noticeOf(null, null)).toBeNull()
    expect(noticeOf(undefined, null)).toBeNull()
    // nothing said of itself: what was given
    expect(
      noticeOf(undefined, 'Signed out. The local database stays where it is.'),
    ).toBe('Signed out. The local database stays where it is.')
    expect(noticeOf(null, 'the given')).toBe('the given')
    // anything else that came of it is not a sentence
    expect(noticeOf(42, 'the given')).toBe('the given')
    expect(noticeOf({ kept: 2 }, null)).toBeNull()
    expect(noticeOf(['a', 'b'], null)).toBeNull()
  })
})

// the working set: which of a project's subprojects the GIS offers
// (agent/workingSet.ts) — the picker (SubprojectPicker.tsx)
describe('the picker of a project’s subprojects', () => {
  const project = A_REPORT.projects[0]!
  const picker = () =>
    renderToStaticMarkup(
      <SubprojectPicker
        project={project}
        subprojects={THE_SUBPROJECTS}
        busy={false}
        onApply={() => undefined}
        onCancel={() => undefined}
      />,
    )

  it('lists every subproject by name with its places — what the GIS offers now is ticked', () => {
    const markup = picker()
    const shown = words(markup)
    expect(shown).toContain(`${texts.inTheGis} — A project`)
    for (const { name } of THE_SUBPROJECTS) expect(shown).toContain(name)
    expect(shown).toContain(`(${texts.places(12)})`)
    expect(shown).toContain(`(${texts.places(3)})`)
    expect(shown).toContain(texts.chosenOf(2, THE_SUBPROJECTS.length))
    // three ticked boxes, two of them ticked
    expect(markup.match(/type="checkbox"/g)).toHaveLength(3)
    expect(markup.match(/checked=""/g)).toHaveLength(2)
    // nothing is searched yet: the way to choose what a search finds is not offered
    expect(shown).not.toContain(texts.noneFound)
  })

  it('offers three ways to choose — one by one, all or none, and names pasted one a line — and says what the choice means', () => {
    const markup = picker()
    const shown = words(markup).split('\n')
    expect(shown).toContain(texts.chooseAll)
    expect(shown).toContain(texts.chooseNone)
    // the way for a list of names: a box to paste them into, and what it does
    expect(markup).toContain(`placeholder="${texts.pasteNames}"`)
    expect(markup).toContain(`aria-label="${texts.pasteNames}"`)
    expect(shown).toContain(texts.chooseThem)
    // what it means, said before it is made
    expect(shown).toContain(texts.choiceWhat)
    expect(shown).toContain(texts.apply)
    expect(shown).toContain(texts.cancel)
    expect(markup).toContain('role="group"')
  })

  it('waits with the window: everything in it is disabled while a choice is made', () => {
    const waiting = words(picker())
    const still = renderToStaticMarkup(
      <SubprojectPicker
        project={project}
        subprojects={THE_SUBPROJECTS}
        busy
        onApply={() => undefined}
        onCancel={() => undefined}
      />,
    )
    expect(still.match(/<button[^>]*disabled=""/g)).toHaveLength(5)
    expect(still.match(/<input[^>]*disabled=""/g)).toHaveLength(4)
    expect(still.match(/<textarea[^>]*disabled=""/g)).toHaveLength(1)
    expect(words(still)).toBe(waiting)
  })

  it('applies the ids chosen — and null where every subproject is: the project whole again', () => {
    const all = new Set(THE_SUBPROJECTS.map(({ id }) => id))
    expect(choiceOf(all, THE_SUBPROJECTS.length)).toBeNull()
    expect(choiceOf(new Set([AN_EDIT]), THE_SUBPROJECTS.length)).toEqual([
      AN_EDIT,
    ])
    // none is a choice too
    expect(choiceOf(new Set(), THE_SUBPROJECTS.length)).toEqual([])
  })

  it('lists under a search the subprojects whose name holds every word of it — letting case go', () => {
    const ids = (search: string) =>
      foundUnder(THE_SUBPROJECTS, search).map(({ id }) => id)
    // nothing searched: every one
    expect(ids('')).toEqual([AN_EDIT, ANOTHER, THIRD])
    expect(ids('   ')).toEqual([AN_EDIT, ANOTHER, THIRD])
    expect(ids('alba')).toEqual([AN_EDIT])
    // the words in any order: a species is typed as it comes to mind
    expect(ids('mill ABIES')).toEqual([AN_EDIT])
    expect(ids('carex')).toEqual([THIRD])
    expect(ids('abies carex')).toEqual([])
    expect(ids('Fichte')).toEqual([])
  })

  it('takes names pasted, one a line — each matched on its whole name, and the ones matched by none named back', () => {
    // as a list comes out of a document: space around, a tab within, a line empty, twice over
    const pasted =
      '  abies alba mill. \nCarex\t\u00a0digitata\r\n\nPulsatilla VULGARIS\nFichte\nfichte\n\u00a0'
    expect(namedBy(THE_SUBPROJECTS, pasted)).toEqual({
      chosen: [THE_SUBPROJECTS[0], THE_SUBPROJECTS[2], THE_SUBPROJECTS[1]],
      notFound: ['Fichte', 'fichte'],
    })
    // the same name twice: chosen once
    expect(
      namedBy(THE_SUBPROJECTS, 'Abies alba Mill.\nABIES ALBA MILL.'),
    ).toEqual({
      chosen: [THE_SUBPROJECTS[0]],
      notFound: [],
    })
    // nothing pasted: nothing chosen, nothing missed
    expect(namedBy(THE_SUBPROJECTS, ' \n\u00a0')).toEqual({
      chosen: [],
      notFound: [],
    })
    // a word of a name names none: the list is matched whole, that a genus chooses no species
    expect(namedBy(THE_SUBPROJECTS, 'Abies')).toEqual({
      chosen: [],
      notFound: ['Abies'],
    })
    // two that read alike are both named
    const twin = 'a50b4c1e-0000-7000-8000-000000000009'
    const twins: SubprojectView[] = [
      ...THE_SUBPROJECTS,
      { ...THE_SUBPROJECTS[0]!, id: twin },
    ]
    expect(
      namedBy(twins, 'Abies alba Mill.').chosen.map(({ id }) => id),
    ).toEqual([AN_EDIT, twin])
  })
})
