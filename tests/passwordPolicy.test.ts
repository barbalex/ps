import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createSignInThrottle,
  isKnownBreachedPassword,
} from '../backend/auth/passwordPolicy.mjs'

// SHA-1 of the word "password": the lookup sends only the first five
// characters, the answer lists the rest
const SHA1_OF_PASSWORD = '5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8'

describe('isKnownBreachedPassword', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const stubRangeApi = (
    respond: (url: string) => Response | Promise<Response>,
  ) => {
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url)
        return respond(url)
      }),
    )
    return calls
  }

  it('recognises a password of the corpus', async () => {
    const calls = stubRangeApi(
      () =>
        new Response(
          `0000000000000000000000000000000000000:1\r\n${SHA1_OF_PASSWORD.slice(5)}:5658038\r\n`,
        ),
    )
    expect(await isKnownBreachedPassword('password')).toBe(true)
    // k-anonymity: only the first five characters of the hash leave the server
    expect(calls).toEqual([
      `https://api.pwnedpasswords.com/range/${SHA1_OF_PASSWORD.slice(0, 5)}`,
    ])
  })

  it('clears a password that is not in the corpus', async () => {
    stubRangeApi(() => new Response('FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:3\n'))
    expect(await isKnownBreachedPassword('correct horse battery staple')).toBe(
      false,
    )
  })

  it('does not fail a password when the service is unreachable', async () => {
    stubRangeApi(() => {
      throw new TypeError('fetch failed')
    })
    expect(await isKnownBreachedPassword('password')).toBeNull()
  })

  it('does not fail a password when the service answers with an error', async () => {
    stubRangeApi(() => new Response('unavailable', { status: 503 }))
    expect(await isKnownBreachedPassword('password')).toBeNull()
  })
})

describe('createSignInThrottle', () => {
  const MINUTE = 60_000
  let time = 0
  const now = () => time

  const fail = (
    throttle: ReturnType<typeof createSignInThrottle>,
    times: number,
    email = 'a@example.com',
    address = '203.0.113.7',
  ) => {
    // one failure per minute; the clock stops at the last one
    for (let index = 0; index < times; index += 1) {
      if (index > 0) time += MINUTE
      throttle.recordFailure(email, address)
    }
  }

  it('blocks an account from an address after five failures', () => {
    time = 0
    const throttle = createSignInThrottle({ now })
    fail(throttle, 4)
    expect(throttle.isBlocked('a@example.com', '203.0.113.7')).toBe(false)
    fail(throttle, 1)
    expect(throttle.isBlocked('a@example.com', '203.0.113.7')).toBe(true)
  })

  it('holds the block for fifteen minutes, then starts over', () => {
    time = 0
    const throttle = createSignInThrottle({ now })
    fail(throttle, 5)
    time += 14 * MINUTE
    expect(throttle.isBlocked('a@example.com', '203.0.113.7')).toBe(true)
    time += MINUTE + 1
    expect(throttle.isBlocked('a@example.com', '203.0.113.7')).toBe(false)
    // the failures that led to the block are spent
    fail(throttle, 1)
    expect(throttle.isBlocked('a@example.com', '203.0.113.7')).toBe(false)
  })

  it('counts only failures from the last ten minutes', () => {
    time = 0
    const throttle = createSignInThrottle({ now })
    fail(throttle, 4)
    time += 7 * MINUTE // the first failure is eleven minutes old now
    fail(throttle, 1)
    expect(throttle.isBlocked('a@example.com', '203.0.113.7')).toBe(false)
  })

  it('keeps accounts and addresses apart', () => {
    time = 0
    const throttle = createSignInThrottle({ now })
    fail(throttle, 5)
    expect(throttle.isBlocked('a@example.com', '198.51.100.9')).toBe(false)
    expect(throttle.isBlocked('b@example.com', '203.0.113.7')).toBe(false)
    expect(throttle.isBlocked('a@example.com', '203.0.113.7')).toBe(true)
  })

  it('forgets an address once it signed in successfully', () => {
    time = 0
    const throttle = createSignInThrottle({ now })
    fail(throttle, 4)
    throttle.reset('a@example.com', '203.0.113.7')
    fail(throttle, 1)
    expect(throttle.isBlocked('a@example.com', '203.0.113.7')).toBe(false)
  })
})
