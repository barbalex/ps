import { expect, it, vi } from 'vitest'
import { shouldReloadAfterOwnLayerRepair } from '../src/modules/ownLayerRepair.ts'

// the token fetch needs only the auth server's base url — better-auth's
// client (and the store it pulls in) stays out of the test
vi.mock('../src/modules/authClient.ts', () => ({
  getAuthBaseUrl: () => 'http://auth.test',
}))

/**
 * A leftover own layer keeps the server's layer of its name from arriving,
 * so the sync stopped on it. Once it is gone the page starts over — unless
 * there is nothing to start over.
 */

const repair = (
  overrides: Partial<Parameters<typeof shouldReloadAfterOwnLayerRepair>[0]>,
) =>
  shouldReloadAfterOwnLayerRepair({
    removed: 1,
    syncApplied: false,
    reloadedBefore: false,
    ...overrides,
  })

it('starts over when a leftover was removed from a sync that did not apply', () => {
  expect(repair({})).toBe(true)
})

it('stays when nothing was removed', () => {
  expect(repair({ removed: 0 })).toBe(false)
})

it('stays when the initial sync had applied: it is live, nothing stopped', () => {
  expect(repair({ syncApplied: true })).toBe(false)
})

it('starts over once per session', () => {
  expect(repair({ reloadedBefore: true })).toBe(false)
})
