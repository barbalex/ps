import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import {
  isAppAdminEmail,
  parseAppAdminEmails,
  signPostgrestToken,
} from '../backend/auth/postgrestToken.mjs'

const claimsOf = (token: string) =>
  JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())

describe('app admins', () => {
  it('are found like the client finds them: trimmed, lower-cased, gaps ignored', () => {
    const admins = parseAppAdminEmails(' Alex@Example.com , bob@example.com,,')
    expect(isAppAdminEmail(admins, 'alex@example.com')).toBe(true)
    expect(isAppAdminEmail(admins, '  ALEX@EXAMPLE.COM ')).toBe(true)
    expect(isAppAdminEmail(admins, 'bob@example.com')).toBe(true)
    expect(isAppAdminEmail(admins, 'carol@example.com')).toBe(false)
    expect(isAppAdminEmail(admins, undefined)).toBe(false)
  })
  it('are nobody without the setting', () => {
    expect(isAppAdminEmail(parseAppAdminEmails(undefined), 'a@b.ch')).toBe(
      false,
    )
  })
})

describe('the PostgREST token', () => {
  const secret = 'test-secret'
  const now = Date.UTC(2026, 10, 30, 12, 0, 0)
  const signatureOf = (token: string) => {
    const [header, payload, signature] = token.split('.')
    expect(signature).toBe(
      createHmac('sha256', secret)
        .update(`${header}.${payload}`)
        .digest('base64url'),
    )
  }

  it('is the token it was for everyone else', () => {
    const token = signPostgrestToken({ userId: 'u1', secret, now })
    expect(claimsOf(token)).toEqual({
      role: 'app_user',
      user_id: 'u1',
      exp: now / 1000 + 3600,
    })
    signatureOf(token)
  })
  it('carries the admin claim for an admin, signed the same way', () => {
    const token = signPostgrestToken({
      userId: 'u2',
      secret,
      isAdmin: true,
      now,
    })
    expect(claimsOf(token)).toEqual({
      role: 'app_user',
      user_id: 'u2',
      exp: now / 1000 + 3600,
      admin: true,
    })
    signatureOf(token)
  })
})
