import { describe, expect, it } from 'vitest'

import {
  askOf,
  idOf,
  isAgentStatus,
  isBroughtBack,
  isDataReport,
  isDiagnostics,
  isEditId,
  isKeptEdits,
  isOverview,
  MAX_KEPT_BYTES,
  MAX_LISTED_EDITS,
  messageOf,
  parseCommand,
  tellOf,
  userOf,
  type Diagnostics,
  type EditView,
  type KeptEdit,
  type Overview,
} from '../src/agent/protocol.ts'
import { aStatus } from './statusFixture.ts'

// The messages of the local protocol as the agent reads them. What a channel
// makes the agent do is companion/test/control.test.ts.

const AN_EDIT = 'a50b4c1e-0000-7000-8000-000000000001'
const ANOTHER = 'a50b4c1e-0000-7000-8000-000000000002'
const KEPT = '{"kind":"ps-companion-edits","version":1,"edits":[]}'

describe('the local protocol of the agent', () => {
  it('reads the nine commands', () => {
    for (const command of [
      'status',
      'pause',
      'resume',
      'stop',
      'overview',
      'diagnostics',
      'exportEdits',
    ]) {
      expect(parseCommand({ id: 1, command })).toEqual({ id: 1, command })
    }
    expect(parseCommand({ id: 1, command: 'importEdits', text: KEPT })).toEqual(
      { id: 1, command: 'importEdits', text: KEPT },
    )
    expect(
      parseCommand({ id: 1, command: 'discardEdits', ids: [AN_EDIT, ANOTHER] }),
    ).toEqual({ id: 1, command: 'discardEdits', ids: [AN_EDIT, ANOTHER] })
  })

  it('names the file of kept edits by its text — and nothing else', () => {
    const bring = (text: unknown) => parseCommand({ id: 1, command: 'importEdits', text })
    // a path named beside the text changes nothing: the agent reads no file
    expect(bring(KEPT)).toEqual({ id: 1, command: 'importEdits', text: KEPT })
    expect(
      parseCommand({ id: 1, command: 'importEdits', text: KEPT, path: '/etc/passwd' }),
    ).toEqual({ id: 1, command: 'importEdits', text: KEPT })
    for (const text of [undefined, null, 42, { kind: 'ps-companion-edits' }, 'x'.repeat(MAX_KEPT_BYTES + 1)]) {
      expect(() => bring(text), String(text).slice(0, 40)).toThrow(
        `importEdits takes the text of a file of kept edits: at most ${MAX_KEPT_BYTES} bytes`,
      )
    }
    // the most is allowed, and nothing else travels with it
    const most = 'x'.repeat(MAX_KEPT_BYTES)
    expect(bring(most)).toEqual({ id: 1, command: 'importEdits', text: most })
  })

  it('names the edits a discard is told, by their id — and nothing else', () => {
    const discard = (ids: unknown) =>
      parseCommand({ id: 1, command: 'discardEdits', ids })
    // a state named beside the ids changes nothing: the agent discards the refused among them
    expect(
      parseCommand({
        id: 1,
        command: 'discardEdits',
        ids: [AN_EDIT],
        state: 'pending',
      }),
    ).toEqual({ id: 1, command: 'discardEdits', ids: [AN_EDIT] })
    for (const ids of [
      undefined,
      'a50b4c1e-0000-7000-8000-000000000001',
      [],
      ['places', ANOTHER],
      [42],
      [AN_EDIT, null],
      Array.from({ length: MAX_LISTED_EDITS + 1 }, () => AN_EDIT),
    ]) {
      expect(() => discard(ids), JSON.stringify(ids)).toThrow(
        `discardEdits names the edits by their id: at least one, at most ${MAX_LISTED_EDITS}`,
      )
    }
    expect(() =>
      discard(Array.from({ length: MAX_LISTED_EDITS }, () => AN_EDIT)),
    ).not.toThrow()
    // a uuid is one in capitals too: the database knows them both
    expect(discard([AN_EDIT.toUpperCase()])).toEqual({
      id: 1,
      command: 'discardEdits',
      ids: [AN_EDIT.toUpperCase()],
    })
    expect(isEditId(AN_EDIT)).toBe(true)
    expect(isEditId('no')).toBe(false)
  })

  it('keeps nothing of a message but the command and its id', () => {
    expect(
      parseCommand({ id: 7, command: 'pause', sql: 'DROP TABLE places' }),
    ).toEqual({ id: 7, command: 'pause' })
  })

  it('refuses by name what is no command', () => {
    const refuse = (message: unknown) => expect(() => parseCommand(message))
    refuse('pause').toThrow('a message that is no command: pause')
    refuse(null).toThrow('a message that is no command: null')
    refuse(undefined).toThrow('a message that is no command')
    refuse({ command: 'pause' }).toThrow('a command without an id')
    refuse({ id: '1', command: 'pause' }).toThrow('a command without an id')
    refuse({ id: 1.5, command: 'status' }).toThrow('a command without an id')
    refuse({ id: 1, command: 'wipe' }).toThrow('unknown command: wipe')
    refuse({ id: 1 }).toThrow('unknown command: undefined')
    refuse({ id: 1, command: ['status'] }).toThrow('unknown command: status')
    refuse({ id: 1, command: { toString: 1 } }).toThrow('unknown command:')
  })

  it('gives the id of a refused message, to answer under it where there is one', () => {
    expect(idOf({ id: 3, command: 'wipe' })).toBe(3)
    expect(idOf({ command: 'wipe' })).toBeNull()
    expect(idOf({ id: '3', command: 'wipe' })).toBeNull()
    expect(idOf(undefined)).toBeNull()
  })

  it('says what went wrong, as text', () => {
    expect(messageOf(new Error('no route'))).toBe('no route')
    expect(messageOf('no route')).toBe('no route')
    expect(messageOf(42)).toBe('42')
  })
})

// What the agent asks of its parent — the session, and the hour's token
// (src/main/identity.ts holds the credential) — and how the answer is read.
describe('an ask, and its answer', () => {
  it('is read off the channel with its id — and nothing else is an ask', () => {
    expect(askOf({ ask: { id: 4, what: 'session' } })).toEqual({
      id: 4,
      what: 'session',
    })
    expect(askOf({ ask: { id: 5, what: 'token' }, extra: 1 })).toEqual({
      id: 5,
      what: 'token',
    })
    for (const notAnAsk of [
      null,
      'ask',
      { ask: 'token' },
      { ask: null },
      { ask: { id: 1 } },
      { ask: { id: 1, what: 'password' } },
      { ask: { what: 'token' } },
      { ask: { id: 1.5, what: 'token' } },
      { ask: { id: '1', what: 'token' } },
      { id: 1, command: 'status' },
    ]) {
      expect(askOf(notAnAsk)).toBeNull()
    }
  })

  it('is taken as the parent said it — with the cause only where it is the one there is', () => {
    const user = { id: 'u', email: 'me@example.com', name: 'Me' }
    expect(tellOf({ told: { id: 4, ok: true, result: user } })).toEqual({
      id: 4,
      told: { ok: true, result: user },
    })
    expect(
      tellOf({ told: { id: 4, ok: false, error: 'the auth server was not reached' } }),
    ).toEqual({ id: 4, told: { ok: false, error: 'the auth server was not reached' } })
    expect(
      tellOf({
        told: { id: 4, ok: false, error: 'You signed out here.', cause: 'signed-out' },
      }),
    ).toEqual({
      id: 4,
      told: { ok: false, error: 'You signed out here.', cause: 'signed-out' },
    })
    // another cause is no cause: the agent asks again later
    expect(
      tellOf({ told: { id: 4, ok: false, error: 'x', cause: 'revoked' } }),
    ).toEqual({ id: 4, told: { ok: false, error: 'x' } })
    for (const notATell of [
      null,
      'told',
      { told: null },
      { told: { ok: true } },
      { told: { id: 1 } },
      { told: { id: 1, ok: 'yes' } },
      { told: { id: 1, ok: false } },
      { told: { id: 1, ok: false, error: 7 } },
      { id: 1, command: 'status' },
      { id: 1, ok: true },
    ]) {
      expect(tellOf(notATell)).toBeNull()
    }
  })

  it('names the user as the parent said, and nothing more', () => {
    expect(
      userOf({ id: 'u', email: 'me@example.com', name: 'Me', extra: 'x' }),
    ).toEqual({ id: 'u', email: 'me@example.com', name: 'Me' })
    expect(userOf({ id: 'u', email: 'me@example.com' })).toEqual({
      id: 'u',
      email: 'me@example.com',
      name: '',
    })
    expect(userOf({ id: 'u' })).toBeNull()
    expect(userOf(undefined)).toBeNull()
  })
})

// What the parent shows comes off a channel: it is a status once every field
// of one is there — the window renders it, and a field missing ends in a
// blank page.
describe('a status as the agent reports one', () => {
  const status = aStatus()
  const without = (...path: string[]): unknown => {
    const copy: Record<string, unknown> = structuredClone(status)
    let at: Record<string, unknown> = copy
    for (const key of path.slice(0, -1)) {
      at = at[key] as Record<string, unknown>
    }
    delete at[path.at(-1)!]
    return copy
  }

  it('is one with every field in its place', () => {
    expect(isAgentStatus(status)).toBe(true)
    for (const changes of [
      { scope: null },
      { scope: { at: status.scope!.at, pruned: null } },
      {
        scope: {
          at: status.scope!.at,
          pruned: null,
          error: 'the service cannot be reached',
        },
      },
      {
        sync: {
          ...status.sync,
          lastError: 'the service cannot be reached',
          retryAt: 1_762_700_000,
        },
      },
      // the server refused a shape: said with its table
      { sync: { ...status.sync, refused: { table: 'actions' } } },
      {
        gate: {
          waitingSince: 1_762_700_000,
          failures: 1,
          lastFailure: 'no token',
        },
      },
    ]) {
      expect(isAgentStatus({ ...status, ...changes })).toBe(true)
    }
  })

  it('is no one of anything else', () => {
    for (const notAStatus of [
      null,
      undefined,
      42,
      'status',
      [],
      {},
      { ...status, pid: '4242' },
      { ...status, paused: 'false' },
      { ...status, port: null },
      // a refusal is a table's name, or nothing
      { ...status, sync: { ...status.sync, refused: 'actions' } },
      { ...status, sync: { ...status.sync, refused: {} } },
      { ...status, sync: { ...status.sync, refused: { table: 7 } } },
      { ...status, sync: { ...status.sync, refused: [] } },
    ]) {
      expect(isAgentStatus(notAStatus)).toBe(false)
    }
  })

  it('is none without any one of its fields', () => {
    const fields: string[][] = []
    const walk = (value: unknown, path: string[]) => {
      if (typeof value !== 'object' || value === null) return
      for (const [key, inner] of Object.entries(value)) {
        if (Array.isArray(value)) continue
        fields.push([...path, key])
        walk(inner, [...path, key])
      }
    }
    walk(status, [])
    expect(fields.length).toBeGreaterThan(30)
    for (const field of fields) {
      expect(isAgentStatus(without(...field)), field.join('.')).toBe(false)
    }
  })
})

describe('an overview as the agent answers one', () => {
  const edit: EditView = {
    id: AN_EDIT,
    table: 'places',
    rowId: ANOTHER,
    label: 'A point',
    state: 'rejected',
    message: 'permission denied',
    createdAt: '2026-12-05T10:00:03.000Z',
    sentAt: null,
    geojson: '{"type":"MultiPoint","coordinates":[[8.6,47.6]]}',
  }
  const overview: Overview = {
    present: true,
    bytes: 1234,
    projects: [{ id: AN_EDIT, name: 'A project', subprojects: 1, places: 3 }],
    edits: [edit],
    layers: [
      {
        name: 'apflora_migrated_abies_alba_mill_populations_points',
        key: 'place_id',
      },
    ],
  }

  it('is one with every field in its place', () => {
    expect(isOverview(overview)).toBe(true)
    // nothing there yet is an overview too
    expect(
      isOverview({
        present: false,
        bytes: 0,
        projects: [],
        edits: [],
        layers: [],
      }),
    ).toBe(true)
    expect(
      isOverview({
        ...overview,
        edits: [{ ...edit, state: 'sent', sentAt: edit.createdAt }],
      }),
    ).toBe(true)
  })

  it('is no one with a field not where it belongs', () => {
    for (const notAnOverview of [
      undefined,
      null,
      'overview',
      [],
      { ...overview, present: 'true' },
      { ...overview, bytes: null },
      { ...overview, projects: {} },
      { ...overview, edits: [null] },
      { ...overview, projects: [{ ...overview.projects[0], places: '3' }] },
      { ...overview, edits: [{ ...edit, table: 'users' }] },
      { ...overview, edits: [{ ...edit, state: 'accepted' }] },
      { ...overview, edits: [{ ...edit, label: 7 }] },
      { ...overview, edits: [{ ...edit, geojson: { type: 'MultiPoint' } }] },
      // a layer is a name and a key, in a list
      {
        ...overview,
        layers: 'apflora_migrated_abies_alba_mill_populations_points',
      },
      {
        ...overview,
        layers: [
          { name: 'apflora_migrated_abies_alba_mill_populations_points' },
        ],
      },
      { ...overview, layers: [{ name: 7, key: 'place_id' }] },
    ]) {
      expect(isOverview(notAnOverview)).toBe(false)
    }
  })

  it('is a data report with whose data it is, and how many edits the server has not accepted', () => {
    const owner = { userId: '42', email: 'me@example.com', name: 'Me' }
    expect(isDataReport({ ...overview, owner, unsent: 1 })).toBe(true)
    expect(
      isDataReport({
        present: false,
        bytes: 0,
        projects: [],
        edits: [],
        layers: [],
        owner: null,
        unsent: 0,
      }),
    ).toBe(true)
    for (const notAReport of [
      null,
      overview,
      { ...overview, unsent: 1 },
      { ...overview, owner },
      { ...overview, owner, unsent: '1' },
      { ...overview, owner: 'me', unsent: 1 },
      { ...overview, owner: { userId: '42' }, unsent: 1 },
    ]) {
      expect(isDataReport(notAReport)).toBe(false)
    }
  })
})

// What the agent says of its sync and its data for a diagnostics report
// (src/agent/diagnostics.ts) — read off the channel before anything is made
// of it.
describe('diagnostics as the agent answers', () => {
  const quiet = { count: 0, last: null }
  const cursors: Diagnostics['cursors'] = [
    {
      subscription: 'ps-sync-stage-1',
      shape: 'projects',
      handle: 'handle-projects',
      offset: '105_0',
      lastLsn: '105',
    },
  ]
  const diagnostics = (changes: Partial<Diagnostics> = {}): Diagnostics => ({
    cursors,
    lastAppliedAt: null,
    errors: { refused: quiet, apply: quiet, timeout: quiet, other: quiet },
    rows: [{ table: 'projects', rows: 2 }],
    edits: { pending: 1, sent: 0, rejected: 0 },
    ...changes,
  })

  it('is one with every field in its place', () => {
    expect(isDiagnostics(diagnostics())).toBe(true)
    // a fresh agent: nothing committed, nothing applied, no rows
    expect(isDiagnostics(diagnostics({ cursors: [], rows: [] }))).toBe(true)
    // a stream that committed nothing yet has no handle and no offset
    expect(
      isDiagnostics(
        diagnostics({
          cursors: [{ ...cursors[0]!, handle: null, offset: null }],
        }),
      ),
    ).toBe(true)
    expect(
      isDiagnostics(
        diagnostics({
          lastAppliedAt: '2026-12-08T00:00:00.000Z',
          errors: {
            refused: { count: 1, last: 'HTTP Error 403 at …' },
            apply: quiet,
            timeout: quiet,
            other: quiet,
          },
        }),
      ),
    ).toBe(true)
  })

  it('is no one with a field not where it belongs', () => {
    const first = cursors[0]!
    // a report with one field as it must not be — typed as nothing, for it is no report
    const broken = (changes: Record<string, unknown>): unknown => ({
      ...diagnostics(),
      ...changes,
    })
    for (const notDiagnostics of [
      null,
      undefined,
      'diagnostics',
      [],
      broken({ cursors: {} }),
      broken({ cursors: [null] }),
      broken({ cursors: [{ ...first, offset: 12 }] }),
      broken({ lastAppliedAt: 1_762_700_000 }),
      broken({ errors: {} }),
      broken({ errors: { refused: quiet, apply: quiet, timeout: quiet } }),
      broken({ errors: { ...diagnostics().errors, other: { count: '1', last: null } } }),
      broken({ rows: [{ table: 'projects', rows: -1 }] }),
      broken({ rows: [{ table: 'projects' }] }),
      broken({ edits: { pending: 1, sent: 0 } }),
    ]) {
      expect(isDiagnostics(notDiagnostics)).toBe(false)
    }
  })

  it('is none without any one of its fields', () => {
    const fields: string[][] = []
    // the first of a list stands for its kind: an empty list is a value of its own
    const walk = (value: unknown, path: string[]) => {
      if (typeof value !== 'object' || value === null) return
      if (Array.isArray(value)) {
        if (value.length > 0) walk(value[0], path)
        return
      }
      for (const [key, inner] of Object.entries(value)) {
        fields.push([...path, key])
        walk(inner, [...path, key])
      }
    }
    walk(diagnostics(), [])
    expect(fields.length).toBeGreaterThan(20)
    for (const field of fields) {
      const copy = structuredClone(diagnostics()) as unknown
      let at: unknown = copy
      for (const key of field.slice(0, -1)) {
        at = Array.isArray(at) ? at[0] : (at as Record<string, unknown>)[key]
      }
      // the field of a list's first element
      if (Array.isArray(at)) at = at[0]
      delete (at as Record<string, unknown>)[field.at(-1)!]
      expect(isDiagnostics(copy), field.join('.')).toBe(false)
    }
  })
})

// What the agent answers of kept edits (src/agent/keptEdits.ts) — read off
// the channel before the window is told a number.
describe('kept edits as the agent answers', () => {
  const edit: KeptEdit = {
    table: 'places',
    rowId: ANOTHER,
    label: 'A point',
    state: 'rejected',
    message: 'not yours',
    createdAt: '2026-12-05T10:00:03.000Z',
    baseUpdatedAt: '2026-12-05T09:00:00.000Z',
    geojson: { type: 'MultiPoint', coordinates: [[8.6, 47.6]] },
  }

  it('is a list of edits, each with every field in its place', () => {
    expect(isKeptEdits([])).toBe(true)
    expect(
      isKeptEdits([
        edit,
        { ...edit, state: 'pending', message: null, label: null },
      ]),
    ).toBe(true)
    for (const notKept of [
      null,
      undefined,
      'edits',
      {},
      { edits: [] },
      [null],
      ['places'],
      [{ ...edit, table: 'users' }],
      [{ ...edit, rowId: 'no-uuid' }],
      [{ ...edit, label: 7 }],
      [{ ...edit, state: 'sent' }],
      [{ ...edit, message: 42 }],
      [{ ...edit, createdAt: 1 }],
      [{ ...edit, geojson: '{"type":"Point"}' }],
      [{ ...edit, geojson: { coordinates: [[1, 2]] } }],
    ]) {
      expect(isKeptEdits(notKept)).toBe(false)
    }
  })

  it('is said how many came back, and how many could not be read', () => {
    expect(isBroughtBack({ kept: 2, broken: 0 })).toBe(true)
    expect(isBroughtBack({ kept: 0, broken: 3 })).toBe(true)
    for (const notBrought of [
      null,
      undefined,
      {},
      { kept: 1 },
      { kept: -1, broken: 0 },
      { kept: 1.5, broken: 0 },
      { kept: '1', broken: 0 },
      { kept: 1, broken: null },
    ]) {
      expect(isBroughtBack(notBrought)).toBe(false)
    }
  })
})
