import { describe, expect, it } from 'vitest'

import {
  askOf,
  idOf,
  isAgentStatus,
  messageOf,
  parseCommand,
  tellOf,
  userOf,
} from '../src/agent/protocol.ts'
import { aStatus } from './statusFixture.ts'

// The messages of the local protocol as the agent reads them. What a channel
// makes the agent do is companion/test/control.test.ts.

describe('the local protocol of the agent', () => {
  it('reads the four commands', () => {
    for (const command of ['status', 'pause', 'resume', 'stop']) {
      expect(parseCommand({ id: 1, command })).toEqual({ id: 1, command })
    }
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
