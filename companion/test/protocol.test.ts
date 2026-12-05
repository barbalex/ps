import { describe, expect, it } from 'vitest'

import {
  idOf,
  isAgentStatus,
  messageOf,
  parseCommand,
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
