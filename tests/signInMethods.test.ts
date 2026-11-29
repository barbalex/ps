import { describe, expect, it } from 'vitest'

import {
  countWaysIn,
  linkReturnUrls,
  readLinkResult,
} from '../src/modules/signInMethods.ts'

const password = { id: 'a1', providerId: 'credential' }
const google = { id: 'a2', providerId: 'google' }

describe('countWaysIn', () => {
  it('counts the password, every provider and the passkeys as one way each', () => {
    expect(countWaysIn([password, google], 0)).toBe(2)
    expect(countWaysIn([password], 3)).toBe(2)
    expect(countWaysIn([google], 1)).toBe(2)
  })

  it('ignores what cannot sign in', () => {
    expect(countWaysIn([{ id: 'x', providerId: 'something-else' }], 0)).toBe(0)
  })
})

describe('linkReturnUrls', () => {
  it('comes back to the same page, marked for success and for failure', () => {
    const urls = linkReturnUrls(
      'https://promote-species.app/data/projects?tree=1#x',
      'google',
    )
    expect(urls.callbackURL).toBe(
      'https://promote-species.app/data/projects?tree=1&linkSocial=google#x',
    )
    expect(urls.errorCallbackURL).toBe(
      'https://promote-species.app/data/projects?tree=1&linkSocial=google&linkSocialFailed=1#x',
    )
  })
})

describe('readLinkResult', () => {
  it('sees nothing without the marker', () => {
    expect(readLinkResult('https://x.app/data?error=account_not_linked')).toBe(
      null,
    )
  })

  it('a success keeps the rest of the address', () => {
    expect(
      readLinkResult('https://x.app/data/projects?tree=1&linkSocial=microsoft'),
    ).toEqual({
      provider: 'microsoft',
      failure: null,
      remaining: '/data/projects?tree=1',
    })
  })

  it('a failure names the code the server sent', () => {
    expect(
      readLinkResult(
        'https://x.app/data?linkSocial=google&linkSocialFailed=1&error=account_already_linked_to_different_user&error_description=x',
      ),
    ).toEqual({
      provider: 'google',
      failure: 'account_already_linked_to_different_user',
      remaining: '/data',
    })
  })

  it('a failure without a code is still a failure', () => {
    expect(
      readLinkResult(
        'https://x.app/data?linkSocial=google&linkSocialFailed=1#y',
      ).failure,
    ).toBe('failed')
  })
})
