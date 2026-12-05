import { vi } from 'vitest'

import type {
  Identity,
  IdentityState,
} from '../../src/main/identity.ts'
import { SignedOutError } from '../../src/main/identity.ts'

/**
 * An identity of the test's: what identity.ts goes through, by hand. The
 * vault, the browser and the auth server are nowhere — identity.test.ts has
 * them; here only the states matter.
 */

export const signedIn: IdentityState = {
  state: 'signed-in',
  user: { id: '00000000-0000-7000-8000-000000000042', email: 'me@example.com', name: 'Me' },
  sessionOnly: false,
}

export const signedOut: IdentityState = { state: 'signed-out', why: 'never' }

export const fakeIdentity = (state: IdentityState = signedIn) => {
  let view = state
  const listeners = new Set<(view: IdentityState) => void>()
  const set = (next: IdentityState) => {
    view = next
    for (const listener of [...listeners]) listener(next)
  }
  /** what restore() leaves: signed in unless the test says else */
  let restored: IdentityState = state
  const restore = vi.fn(async () => {
    set(restored)
  })
  const identity: Identity = {
    get view() {
      return view
    },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    restore,
    signIn: vi.fn(async () => {
      set({ state: 'signing-in' })
      set(signedIn)
    }),
    signOut: vi.fn(async () => {
      set({ state: 'signed-out', why: 'signed-out' })
    }),
    session: vi.fn(async () => {
      if (view.state !== 'signed-in') {
        throw new SignedOutError('Nobody is signed in on this computer.')
      }
      return view.user
    }),
    token: vi.fn(async () => {
      if (view.state !== 'signed-in') {
        throw new SignedOutError('Nobody is signed in on this computer.')
      }
      return { token: 'the-hour’s token', expiresAt: Date.now() + 3_600_000 }
    }),
  }
  return {
    identity,
    set,
    restore,
    /** what the next restore() finds */
    leftBy: (next: IdentityState) => {
      restored = next
    },
  }
}
