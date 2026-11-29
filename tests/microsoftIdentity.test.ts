import { describe, expect, it } from 'vitest'

import {
  getMicrosoftUserInfo,
  microsoftIdentity,
} from '../backend/auth/microsoftIdentity.mjs'

const PERSONAL_ACCOUNT_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad'
const ORGANISATION_TENANT = '11111111-2222-3333-4444-555555555555'

const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString('base64url')
const tokenWith = (claims: object) => ({
  idToken: `${encode({ alg: 'RS256' })}.${encode(claims)}.signature`,
})

describe('microsoftIdentity', () => {
  it('takes the e-mail of a personal account', () => {
    expect(
      microsoftIdentity({
        tid: PERSONAL_ACCOUNT_TENANT,
        email: 'Bob@Outlook.com',
        preferred_username: 'bob@outlook.com',
      }),
    ).toEqual({ email: 'bob@outlook.com' })
  })

  it('takes the sign-in name of a work account, never its e-mail attribute', () => {
    expect(
      microsoftIdentity({
        tid: ORGANISATION_TENANT,
        preferred_username: ' Alice@Organisation.ch ',
        email: 'somebody.else@victim.ch',
      }),
    ).toEqual({ email: 'alice@organisation.ch' })
  })

  it('refuses a work account whose sign-in name is no e-mail address', () => {
    // the organisation's default domain: nobody reads mail there
    expect(
      microsoftIdentity({
        tid: ORGANISATION_TENANT,
        preferred_username: 'alice@contoso.onmicrosoft.com',
        email: 'alice@contoso.ch',
      }),
    ).toBeNull()
    // a guest of the organisation
    expect(
      microsoftIdentity({
        tid: ORGANISATION_TENANT,
        preferred_username: 'alice_other.ch#EXT#@contoso.onmicrosoft.com',
        email: 'alice@other.ch',
      }),
    ).toBeNull()
    // an old account name without a domain
    expect(
      microsoftIdentity({
        tid: ORGANISATION_TENANT,
        preferred_username: 'CONTOSO\\alice',
        email: 'alice@contoso.ch',
      }),
    ).toBeNull()
  })

  it('refuses a personal account without an e-mail address', () => {
    expect(microsoftIdentity({ tid: PERSONAL_ACCOUNT_TENANT })).toBeNull()
    expect(microsoftIdentity({ tid: ORGANISATION_TENANT })).toBeNull()
    expect(microsoftIdentity({})).toBeNull()
  })
})

describe('getMicrosoftUserInfo', () => {
  it('describes the user behind a token that vouches for an e-mail', () => {
    const result = getMicrosoftUserInfo(
      tokenWith({
        tid: ORGANISATION_TENANT,
        oid: 'user-1',
        name: 'Alice Example',
        preferred_username: 'alice@organisation.ch',
      }),
    )
    expect(result?.user).toEqual({
      name: 'Alice Example',
      email: 'alice@organisation.ch',
      emailVerified: true,
    })
    // the library takes the account's identifier from the profile
    expect(result?.data.oid).toBe('user-1')
  })

  it('falls back to the e-mail when the account has no name', () => {
    expect(
      getMicrosoftUserInfo(
        tokenWith({
          tid: PERSONAL_ACCOUNT_TENANT,
          oid: 'user-2',
          email: 'bob@outlook.com',
        }),
      )?.user.name,
    ).toBe('bob')
  })

  it('answers with nothing when the token vouches for no e-mail', () => {
    expect(
      getMicrosoftUserInfo(
        tokenWith({
          tid: ORGANISATION_TENANT,
          oid: 'user-3',
          preferred_username: 'alice@contoso.onmicrosoft.com',
          email: 'alice@contoso.ch',
        }),
      ),
    ).toBeNull()
  })

  it('answers with nothing without a token or without an account id', () => {
    expect(getMicrosoftUserInfo({ idToken: 'not-a-token' })).toBeNull()
    expect(getMicrosoftUserInfo({})).toBeNull()
    expect(
      getMicrosoftUserInfo(
        tokenWith({
          tid: ORGANISATION_TENANT,
          preferred_username: 'alice@organisation.ch',
        }),
      ),
    ).toBeNull()
  })
})
