import { describe, expect, it } from 'vitest'

import {
  getOAuthErrorKind,
  getSignInErrorKind,
  isExistingAccountError,
} from '../src/modules/signInError.ts'

describe('getOAuthErrorKind', () => {
  it('tells an existing account apart from a missing e-mail', () => {
    expect(getOAuthErrorKind('account_not_linked')).toBe('accountNotLinked')
    expect(getOAuthErrorKind('unable_to_get_user_info')).toBe('noVerifiedEmail')
    expect(getOAuthErrorKind('EMAIL_NOT_FOUND')).toBe('noVerifiedEmail')
  })

  it('needs no words for a sign-in given up', () => {
    expect(getOAuthErrorKind('access_denied')).toBe('cancelled')
  })

  it('leaves everything else to a general message', () => {
    expect(getOAuthErrorKind('invalid_code')).toBe('failed')
    expect(getOAuthErrorKind('')).toBe('failed')
    expect(getOAuthErrorKind(undefined)).toBe('failed')
  })
})

describe('getSignInErrorKind', () => {
  it('treats an unknown email and a wrong password alike', () => {
    expect(
      getSignInErrorKind({
        code: 'INVALID_EMAIL_OR_PASSWORD',
        message: 'Invalid email or password',
      }),
    ).toBe('credentials')
    expect(getSignInErrorKind({ message: 'Invalid email or password' })).toBe(
      'credentials',
    )
  })

  it('recognises an address that was not confirmed yet', () => {
    expect(
      getSignInErrorKind({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Email is not verified',
      }),
    ).toBe('unverified')
    expect(getSignInErrorKind({ message: 'Email is not verified' })).toBe(
      'unverified',
    )
  })

  it('recognises an address that has to wait after too many attempts', () => {
    expect(
      getSignInErrorKind({
        body: { code: 'TOO_MANY_ATTEMPTS' },
        message: 'Too many failed sign-in attempts. Try again in 15 minutes.',
      }),
    ).toBe('throttled')
    expect(getSignInErrorKind({ code: 'TOO_MANY_ATTEMPTS' })).toBe('throttled')
    expect(
      getSignInErrorKind({
        message: 'Too many failed sign-in attempts. Try again in 15 minutes.',
      }),
    ).toBe('throttled')
  })

  it('reads the code the auth client keeps in the body', () => {
    expect(
      getSignInErrorKind({
        body: { code: 'EMAIL_NOT_VERIFIED' },
        message: 'Forbidden',
      }),
    ).toBe('unverified')
    expect(
      getSignInErrorKind({
        body: { code: 'INVALID_EMAIL_OR_PASSWORD' },
        message: 'Unauthorized',
      }),
    ).toBe('credentials')
  })

  it('leaves everything else to the server message', () => {
    expect(
      getSignInErrorKind({
        code: 'RATE_LIMITED',
        message: 'Too many requests',
      }),
    ).toBe('other')
    expect(getSignInErrorKind(null)).toBe('other')
    expect(getSignInErrorKind(undefined)).toBe('other')
  })
})

describe('isExistingAccountError', () => {
  it('recognises the library answer for an address that has an account', () => {
    expect(
      isExistingAccountError({
        body: { code: 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL' },
        message: 'User already exists. Use another email.',
      }),
    ).toBe(true)
    expect(isExistingAccountError({ message: 'User already exists' })).toBe(
      true,
    )
  })

  it('is false for every other failure', () => {
    expect(
      isExistingAccountError({ body: { code: 'PASSWORD_COMPROMISED' } }),
    ).toBe(false)
    expect(isExistingAccountError(null)).toBe(false)
  })
})
