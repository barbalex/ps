import { describe, expect, it } from 'vitest'

import type { DataReport, Diagnostics } from '../../src/agent/protocol.ts'
import type { CompanionView } from '../../src/main/bridge.ts'
import {
  diagnosticsText,
  mask,
  maskTokens,
} from '../../src/main/diagnostics.ts'
import type { IdentityState } from '../../src/main/identity.ts'
import type { LogLine } from '../../src/main/logs.ts'
import type { SupervisorView } from '../../src/main/supervisor.ts'
import { aStatus } from '../statusFixture.ts'

// The report for whoever supports a user (local-postgis-sync-proposal.md,
// §10): versions, dataset sizes, committed cursors, last successful apply
// and categorized errors — and no token, no row and no position, whatever
// came into it.

const NOW = Date.UTC(2026, 11, 7, 23, 30, 0)
const AN_EDIT = 'a50b4c1e-0000-7000-8000-000000000001'
const quiet = { count: 0, last: null }

const agent: Diagnostics = {
  cursors: [
    {
      subscription: 'ps-sync-stage-1',
      shape: 'projects',
      handle: 'handle-projects',
      offset: '100_0',
      lastLsn: '100',
    },
  ],
  lastAppliedAt: '2026-12-07T22:38:19.000Z',
  errors: {
    refused: quiet,
    apply: quiet,
    timeout: { count: 2, last: 'stage 3/7 not committed after 300s' },
    other: quiet,
  },
  rows: [
    { table: 'projects', rows: 5 },
    { table: 'users', rows: 0 },
  ],
  edits: { pending: 2, sent: 0, rejected: 1 },
  workingSet: [],
}

/** what the data directory holds — with a name, a label and a geometry in it that the report must not repeat */
const report: DataReport = {
  present: true,
  bytes: 1_300_000_000,
  projects: [
    {
      id: 'p1',
      name: 'THE PROJECT’S NAME',
      subprojects: 1,
      places: 3,
      chosen: null,
    },
    { id: 'p2', name: 'ANOTHER NAME', subprojects: 2, places: 4, chosen: 2 },
  ],
  edits: [
    {
      id: AN_EDIT,
      table: 'places',
      rowId: '30000000-0000-7000-8000-000000000001',
      label: 'THE PLACE’S LABEL',
      state: 'rejected',
      message: 'THE SERVER’S WORDS TO THIS USER',
      createdAt: '2026-12-05T10:00:03.000Z',
      sentAt: null,
      geojson: '{"type":"MultiPoint","coordinates":[[8.53,47.52]]}',
    },
  ],
  layers: [{ name: 'a_layer', key: 'place_id' }],
  owner: {
    userId: 'u1',
    email: 'them@example.com',
    name: 'THE OWNER’S NAME',
  },
  unsent: 3,
}

const signedIn: IdentityState = {
  state: 'signed-in',
  user: {
    id: '00000000-0000-7000-8000-000000000042',
    email: 'me@example.com',
    name: 'My Name',
  },
  sessionOnly: false,
}

const seen = (changes: Partial<SupervisorView> = {}): SupervisorView => ({
  phase: 'running',
  reason: null,
  retryAt: null,
  restarts: 0,
  status: aStatus(),
  ...changes,
})

const app = {
  version: '0.1.3',
  electron: '45.6.1',
  node: '24.23.0',
  platform: 'linux x64',
  dataDir: '/home/me/.local/share/ps-companion/data',
  language: 'en',
  update: null,
  releases: 'https://github.com/barbalex/ps/releases',
  installed: true,
  startWithComputer: true,
  tray: true,
} satisfies CompanionView['app']

const textOf = ({
  supervisor = seen(),
  identity = signedIn,
  data = report,
  ofAgent = agent,
  lines = [],
  installed = app,
}: {
  supervisor?: SupervisorView
  identity?: IdentityState
  data?: DataReport | null
  ofAgent?: Diagnostics | null
  lines?: LogLine[]
  installed?: CompanionView['app']
} = {}) =>
  diagnosticsText({
    view: { supervisor, identity, app: installed },
    report: data,
    agent: ofAgent,
    lines,
    now: NOW,
  })

/** every word of the fixtures that is a row's, or a position: none belongs in the report */
const PRIVATE = [
  'THE PROJECT’S NAME',
  'ANOTHER NAME',
  'THE PLACE’S LABEL',
  'THE SERVER’S WORDS',
  'THE OWNER’S NAME',
  'a_layer',
  '8.53',
  '47.52',
  'geojson',
]

describe('the diagnostics report', () => {
  it('says the companion, the sign-in, the state, the sync, the data and the log — a line per fact', () => {
    const lines: LogLine[] = [
      { stream: 'stdout', text: '22:38:19 listening on 127.0.0.1:55432' },
      { stream: 'stderr', text: '! the agent went away' },
    ]
    const text = textOf({ lines })
    const lines_ = text.split('\n')
    expect(lines_[0]).toBe('PS GIS companion — diagnostics')
    expect(lines_).toContain('written: 2026-12-07T23:30:00.000Z')
    expect(lines_).toContain('companion: 0.1.3 (installed)')
    expect(lines_).toContain('electron: 45.6.1')
    expect(lines_).toContain('node: 24.23.0')
    expect(lines_).toContain('platform: linux x64')
    expect(lines_).toContain('language: en')
    expect(lines_).toContain(
      'data directory: /home/me/.local/share/ps-companion/data',
    )
    expect(lines_).toContain('state: running')
    expect(lines_).toContain('starts with the computer: yes')
    expect(lines_).toContain('tray: yes')
    expect(lines_).toContain(
      'signed in: yes — user 00000000-0000-7000-8000-000000000042 (me@example.com)',
    )
    expect(lines_).toContain(
      'agent: pid 4242, started at 2026-12-05T10:00:00.000Z, listening on port 55432, paused: no',
    )
    expect(lines_).toContain(
      'sync: 7 of 7 stages applied; complete: yes; up to date: yes; errors: 0; restarts: 0',
    )
    // no error, so no line of one
    expect(lines_.some((of) => of.startsWith('last error:'))).toBe(false)
    expect(lines_).toContain('edits: 0 waiting, 0 sent, 0 rejected')
    expect(lines_).toContain('connections: 1 of 50 in use, 0 queued')
    expect(lines_).toContain(
      'gate: no GIS client holds the sync; 0 of the agent’s transactions failed on a GIS client’s',
    )
    expect(lines_).toContain(
      'scope: compared at 2026-12-05T10:00:07.000Z; pruned 0 projects, 0 subprojects, 0 places',
    )
    // the data: its size, how many, whose by id — and no name
    expect(lines_).toContain(
      'data: 1.21 GiB; 2 projects, 3 subprojects, 7 places; 3 edit(s) the server has not accepted; of user u1',
    )
    expect(lines_).toContain('last apply: 2026-12-07T22:38:19.000Z')
    expect(lines_).toContain(
      'errors by kind: refused 0; apply 0; timeout 2 (the last: stage 3/7 not committed after 300s); other 0',
    )
    expect(lines_).toContain('rows: projects 5, users 0')
    expect(lines_).toContain(
      'cursors: ps-sync-stage-1/projects handle-projects at 100_0 (lsn 100)',
    )
    expect(lines_).toContain('log, the last 2 line(s):')
    expect(lines_).toContain('  22:38:19 listening on 127.0.0.1:55432')
    expect(lines_).toContain('  ! the agent went away')
    expect(text.endsWith('\n')).toBe(true)
    for (const word of PRIVATE) expect(text).not.toContain(word)
  })

  it('says of the working set how many projects are reduced, and how many of their subprojects the GIS offers — and no name', () => {
    // of what the data directory holds, where that was had: the second
    // project of the fixture is reduced
    expect(textOf()).toContain(
      'working set: 1 project(s) reduced — 2 of 2 subprojects in the GIS',
    )
    const whole = {
      ...report,
      projects: report.projects.map((project) => ({
        ...project,
        chosen: null,
      })),
    }
    const everyProject = textOf({ data: whole })
    expect(everyProject).toContain(
      'working set: every project whole — all its subprojects in the GIS',
    )
    expect(everyProject).not.toContain('reduced')
    // where the directory was not read: of what the agent knows
    expect(
      textOf({
        data: null,
        ofAgent: {
          ...agent,
          workingSet: [
            { chosen: 20, subprojects: 586 },
            { chosen: 0, subprojects: 3 },
          ],
        },
      }),
    ).toContain(
      'working set: 2 project(s) reduced — 20 of 586 subprojects in the GIS; 0 of 3 subprojects in the GIS',
    )
    // neither was had: said
    expect(textOf({ data: null, ofAgent: null })).toContain(
      'working set: not read',
    )
  })

  it('says of a checkout that it is one, and of a sign-in what it is', () => {
    const checkout = textOf({
      installed: { ...app, installed: false, startWithComputer: null },
    })
    expect(checkout).toContain('companion: 0.1.3 (a checkout)')
    expect(checkout).toContain(
      'starts with the computer: not offered — a checkout —, or not read',
    )
    // installed, and off; or no tray
    const off = textOf({
      installed: { ...app, startWithComputer: false, tray: false },
    })
    expect(off).toContain('starts with the computer: no')
    expect(off).toContain('tray: no')
    const sessionOnly = textOf({
      identity: { ...signedIn, sessionOnly: true },
    })
    expect(sessionOnly).toContain(
      'signed in: yes — user 00000000-0000-7000-8000-000000000042 (me@example.com), for this session only',
    )
    // signed out: why, as the word the companion knows it by
    expect(
      textOf({
        supervisor: seen({ phase: 'signedOut', status: null }),
        identity: { state: 'signed-out', why: 'ended' },
        ofAgent: null,
      }),
    ).toContain('signed in: no (ended)')
  })

  it('names the refusal, the last error, a new start that is due and what went wrong at the gate and the scope', () => {
    const retryAt = Date.UTC(2026, 11, 7, 23, 31, 0)
    const text = textOf({
      supervisor: seen({
        phase: 'restarting',
        reason: 'went away on SIGKILL',
        retryAt,
        restarts: 3,
        status: null,
      }),
      ofAgent: null,
      data: null,
    })
    const lines_ = text.split('\n')
    expect(lines_).toContain(
      'state: restarting — went away on SIGKILL — a new start is due at 2026-12-07T23:31:00.000Z — started again 3 time(s)',
    )
    // no agent serves: said, and its part is not made up
    expect(lines_).toContain('agent: none serves — no sync, no edits sent')
    expect(lines_).toContain('data: not read')
    expect(text).not.toContain('cursors:')
    expect(text).not.toContain('rows:')

    const refused = textOf({
      supervisor: seen({
        status: aStatus({
          sync: {
            ...aStatus().sync,
            applied: false,
            appliedStages: 4,
            upToDate: false,
            errors: 1,
            lastError:
              'HTTP Error 403 at http://127.0.0.1:3001/v1/shape?table=actions',
            refused: { table: 'actions' },
          },
          gate: {
            waitingSince: Date.UTC(2026, 11, 7, 23, 0, 0),
            failures: 2,
            lastFailure: 'canceling statement due to conflict',
          },
          scope: {
            at: '2026-12-05T10:00:07.000Z',
            pruned: null,
            error: 'sync_scope did not answer',
          },
        }),
      }),
      ofAgent: null,
    })
    const lines2 = refused.split('\n')
    expect(lines2).toContain(
      'sync: 4 of 7 stages applied; complete: no; up to date: no; errors: 1; restarts: 0',
    )
    expect(lines2).toContain('refused by the server: actions')
    expect(lines2).toContain(
      'last error: HTTP Error 403 at http://127.0.0.1:3001/v1/shape?table=actions',
    )
    expect(lines2).toContain(
      'gate: a GIS client holds the sync since 2026-12-07T23:00:00.000Z; 2 of the agent’s transactions failed on a GIS client’s — the last: canceling statement due to conflict',
    )
    expect(lines2).toContain(
      'scope: compared at 2026-12-05T10:00:07.000Z; what it pruned is not said; error: sync_scope did not answer',
    )
    expect(refused).not.toContain('cursors:')
    expect(
      textOf({ supervisor: seen({ status: aStatus({ scope: null }) }) }),
    ).toContain('scope: not compared with the server yet')
    // nothing in the directory yet
    expect(
      textOf({
        data: {
          ...report,
          present: false,
          projects: [],
          edits: [],
          owner: null,
        },
      }),
    ).toContain('data: nothing in the data directory')
  })

  it('holds no token wherever it stood, and no position', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
    const lines: LogLine[] = [
      { stream: 'stderr', text: `Authorization: Bearer ${jwt}` },
      { stream: 'stdout', text: `asked with token=${jwt} and got 401` },
      { stream: 'stderr', text: 'Bearer abc.DEF-123 the rest is said' },
      {
        stream: 'stderr',
        text: 'the edit {"type":"Point","coordinates":[8.53,47.52]} was not valid',
      },
      {
        stream: 'stderr',
        text: 'SRID=4326;MULTIPOINT((8.5 47.5)) is what QGIS sent',
      },
    ]
    const text = textOf({
      supervisor: seen({
        status: aStatus({
          sync: {
            ...aStatus().sync,
            errors: 1,
            lastError: `the server said no to ${jwt}`,
          },
        }),
      }),
      ofAgent: {
        ...agent,
        errors: {
          ...agent.errors,
          other: { count: 1, last: 'the row at POINT(47.52 8.53) was refused' },
        },
        lastAppliedAt: null,
        cursors: [],
      },
      lines,
    })
    expect(text).not.toContain(jwt)
    expect(text).not.toContain('eyJ')
    expect(text).not.toContain('dBjftJeZ4CVP')
    expect(text).not.toContain('abc.DEF-123')
    expect(text).not.toContain('8.53')
    expect(text).not.toContain('47.52')
    expect(text).not.toContain('8.5 47.5')
    // said as masked, and the line is there
    expect(text).toContain('Authorization: Bearer <token>')
    expect(text).toContain('asked with token=<token> and got 401')
    expect(text).toContain('Bearer <token> the rest is said')
    expect(text).toContain('"coordinates":[<geometry>]')
    expect(text).toContain('MULTIPOINT((<geometry>))')
    expect(text).toContain('the server said no to <token>')
    expect(text).toContain(
      'other 1 (the last: the row at POINT(<geometry>) was refused)',
    )
    expect(text).toContain('last apply: never')
    expect(text).toContain('cursors: none committed')
  })

  it('masks a token and a position on their own', () => {
    expect(maskTokens('Bearer a.b.c')).toBe('Bearer <token>')
    expect(maskTokens('eyJ.a.b and eyJx.y-z_w.v')).toBe('<token> and <token>')
    expect(mask('x Bearer\tabc123= def')).toBe('x Bearer <token> def')
    expect(mask('a [1,2] and [[8.5,47.5],[8.1,47]] and [1,2,3]')).toBe(
      'a [<geometry>] and [[<geometry>],[<geometry>]] and [<geometry>]',
    )
    // two numbers with a space, before a comma or a bracket's end
    expect(mask('POINT(8.5 47.5) and 8 47,8.1 47)')).toBe(
      'POINT(<geometry>) and <geometry>,<geometry>)',
    )
    // one number alone, or two across a word, or three with more digits: left as they are
    expect(mask('pid 4242, 7 of 7 stages; 1000 2000, (lsn 100)')).toBe(
      'pid 4242, 7 of 7 stages; 1000 2000, (lsn 100)',
    )
  })
})
