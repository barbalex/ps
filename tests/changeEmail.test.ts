import { describe, expect, it } from 'vitest'

import {
  getEmailChangeErrorKind,
  newEmailProblem,
} from '../src/modules/changeEmail.ts'

describe('a new login e-mail address', () => {
  it('is taken as it is typed, apart from case and space', () => {
    expect(newEmailProblem(' New@Example.com ', 'old@example.com')).toBeNull()
    expect(newEmailProblem('new@example.com', undefined)).toBeNull()
  })

  it('is refused when it is the current one', () => {
    expect(newEmailProblem(' Old@Example.com ', 'old@example.com')).toBe('same')
  })

  it('is refused when it is no address', () => {
    for (const address of [
      '',
      '   ',
      'old',
      'old@',
      'old@example',
      'a@b.c d',
      'old@new@example.com',
    ]) {
      expect(newEmailProblem(address, 'old@example.com'), address).toBe(
        'invalid',
      )
    }
  })
})

describe('what the auth server answers to a change', () => {
  it('a wrong or expired code', () => {
    expect(getEmailChangeErrorKind({ body: { code: 'INVALID_OTP' } })).toBe(
      'code',
    )
    expect(getEmailChangeErrorKind({ code: 'otp_expired' })).toBe('code')
  })

  it('too many tries with a code', () => {
    expect(
      getEmailChangeErrorKind({ body: { code: 'TOO_MANY_ATTEMPTS' } }),
    ).toBe('attempts')
  })

  it('the limiter, which comes as a status alone', () => {
    expect(
      getEmailChangeErrorKind({ status: 429, message: 'Too many requests' }),
    ).toBe('rateLimited')
    expect(getEmailChangeErrorKind({ code: 'TOO_MANY_REQUESTS' })).toBe(
      'rateLimited',
    )
  })

  it('an address the server does not accept', () => {
    expect(getEmailChangeErrorKind({ body: { code: 'INVALID_EMAIL' } })).toBe(
      'invalid',
    )
  })

  it('anything else, and nothing at all', () => {
    expect(getEmailChangeErrorKind({ message: 'Email already in use' })).toBe(
      'other',
    )
    expect(getEmailChangeErrorKind(null)).toBe('other')
  })
})
