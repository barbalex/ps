import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  sessionFromParent,
  SignedOut,
  TOKEN_MARGIN_MS,
} from '../src/agent/auth.ts'
import type { Control } from '../src/agent/control.ts'
import type { AskWhat, ToldResult } from '../src/agent/protocol.ts'

// The session the agent takes from its parent over the channel: who is
// signed in comes from there, and so does every token — the agent holds the
// hour's token and nothing else (src/main/identity.ts holds the credential).

const START = 1_762_700_000_000
const me = {
  id: '00000000-0000-7000-8000-000000000042',
  email: 'me@example.com',
  name: 'Me',
}

/** a parent of the test's: what it answers, with every ask noted */
const parent = ({
  session,
  token,
}: {
  session?: () => Promise<ToldResult | null>
  token?: () => Promise<ToldResult | null>
} = {}) => {
  const asked: AskWhat[] = []
  let tokens = 0
  const control: Control = {
    serve: () => undefined,
    statusChanged: () => undefined,
    fatal: vi.fn(async () => undefined),
    ask: vi.fn(async (what: AskWhat): Promise<ToldResult | null> => {
      asked.push(what)
      if (what === 'session') {
        return session ? session() : { ok: true, result: me }
      }
      if (token) return token()
      tokens += 1
      return {
        ok: true,
        result: { token: `token-${tokens}`, expiresAt: Date.now() + 3_600_000 },
      }
    }),
  }
  return { control, asked }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(START)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('the session the parent hands over', () => {
  it('is asked for first — then a token, and the next one only when due', async () => {
    const { control, asked } = parent()
    const session = await sessionFromParent(control)
    expect(asked).toEqual(['session', 'token'])
    expect(session.userId).toBe(me.id)
    expect(session.user).toEqual(me)

    // good for an hour: asked of nobody two minutes and a second before
    vi.setSystemTime(START + 3_600_000 - TOKEN_MARGIN_MS - 1_000)
    expect(await session.token()).toBe('token-1')
    expect(asked).toEqual(['session', 'token'])

    // two minutes before it expires: a new one
    vi.setSystemTime(START + 3_600_000 - TOKEN_MARGIN_MS)
    expect(await session.token()).toBe('token-2')
    expect(asked).toEqual(['session', 'token', 'token'])
  })

  it('is one ask for all who ask at the same time', async () => {
    const { control, asked } = parent()
    const session = await sessionFromParent(control)
    vi.setSystemTime(START + 3_600_000)
    const tokens = await Promise.all([
      session.token(),
      session.token(),
      session.token(),
    ])
    expect(tokens).toEqual(['token-2', 'token-2', 'token-2'])
    expect(asked).toEqual(['session', 'token', 'token'])
  })

  it('is forgotten on invalidate — the server said 401', async () => {
    const { control, asked } = parent()
    const session = await sessionFromParent(control)
    session.invalidate()
    expect(await session.token()).toBe('token-2')
    expect(asked).toEqual(['session', 'token', 'token'])
  })

  it('is not had where nobody is signed in: given up at once', async () => {
    const { control, asked } = parent({
      session: async () => ({
        ok: false,
        error: 'Nobody is signed in on this computer.',
        cause: 'signed-out',
      }),
    })
    await expect(sessionFromParent(control)).rejects.toBeInstanceOf(SignedOut)
    // no token is asked for without a session
    expect(asked).toEqual(['session'])
  })

  it('is not taken from an answer that is no session', async () => {
    for (const answer of [
      { ok: true, result: { id: 'u' } },
      { ok: true, result: 'me' },
      null,
    ] as const) {
      const { control, asked } = parent({ session: async () => answer })
      await expect(sessionFromParent(control)).rejects.toThrow(
        'the companion said not who is signed in',
      )
      expect(asked).toEqual(['session'])
    }
  })
})

describe('a sign-in that ended while the agent ran', () => {
  it('is told once, and every token asked for after is refused alike', async () => {
    let tokens = 0
    const { control, asked } = parent({
      token: async () =>
        ++tokens === 1 ?
          { ok: true, result: { token: 'token-1', expiresAt: Date.now() + 3_600_000 } }
        : {
            ok: false,
            error: 'You signed out here.',
            cause: 'signed-out',
          },
    })
    const session = await sessionFromParent(control)
    const told: string[] = []
    session.onSignedOut((message) => told.push(message))

    vi.setSystemTime(START + 3_600_000)
    await expect(session.token()).rejects.toBeInstanceOf(SignedOut)
    await expect(session.token()).rejects.toThrow('You signed out here.')
    expect(told).toEqual(['You signed out here.'])
    expect(asked).toEqual(['session', 'token', 'token', 'token'])
  })

  it('is not taken for one where the parent could not be reached', async () => {
    let tokens = 0
    const { control } = parent({
      token: async () =>
        ++tokens === 1 ?
          {
            ok: true,
            result: { token: 'token-1', expiresAt: Date.now() + 3_600_000 },
          }
        : { ok: false, error: 'the auth server was not reached' },
    })
    const session = await sessionFromParent(control)
    const told: string[] = []
    session.onSignedOut((message) => told.push(message))

    // no token to be had — but not given up: asked again next time
    vi.setSystemTime(START + 3_600_000)
    await expect(session.token()).rejects.toThrow(
      'the auth server was not reached',
    )
    await expect(session.token()).rejects.not.toBeInstanceOf(SignedOut)
    expect(told).toEqual([])
  })

  it('is not taken for one where the answer says nothing', async () => {
    for (const answer of [
      null,
      { ok: true, result: {} },
      { ok: true, result: { token: 't', expiresAt: 'soon' } },
    ] as const) {
      const { control } = parent({ token: async () => answer })
      await expect(sessionFromParent(control)).rejects.toThrow(
        'the companion gave no token',
      )
    }
  })
})
