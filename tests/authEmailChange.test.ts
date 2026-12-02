import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { emailOTP } from 'better-auth/plugins'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// mailgun.js is installed for the auth server alone (backend/auth/node_modules),
// not for the repository's own tests. Without a mail key the instance built
// at import never calls it
vi.mock('mailgun.js', () => ({ default: class Mailgun {} }))

// the production instance is built at import: give it a secret and no mail
// key, like the auth server has neither in a test
vi.hoisted(() => {
  process.env.BETTER_AUTH_SECRET ??= 'test-secret-of-the-imported-instance'
  process.env.MAILGUN_API_KEY = ''
})

import { buildOtpMessage, emailOtpOptions } from '../backend/auth/auth.mjs'

/**
 * A signed-in user changes the login address with two one-time codes: one to
 * the current address, then one to the new one. That is the e-mail code
 * plugin's own change (emailOtpOptions in backend/auth/auth.mjs), run here
 * on the very same options — in a process, on better-auth's in-memory
 * adapter. Without a mail key the server logs each code instead of sending
 * it; the tests read them from that line. Through the real stack:
 * e2e/settings-email-change.spec.ts.
 */

const PASSWORD = 'a-long-test-password'

// "OTP for <address> (<type>): <code>" — the line of a server without Mailgun
const LOGGED_CODE = /OTP for (\S+) \(([\w-]+)\): (\d+)/

type SentCode = { email: string; type: string; otp: string }

const sentCodes: SentCode[] = []

const currentCode = (email: string) => {
  const code = sentCodes.find(
    (sent) => sent.type === 'email-verification' && sent.email === email,
  )
  if (!code) throw new Error(`no code was logged for ${email}`)
  return code.otp
}

const newAddressCode = (email: string) => {
  const code = sentCodes.find(
    (sent) => sent.type === 'change-email' && sent.email === email,
  )
  if (!code) throw new Error(`no change code was logged for ${email}`)
  return code.otp
}

/**
 * A server of its own per test, on an empty in-memory database (the adapter
 * wants its tables declared). The models keep better-auth's own column
 * names here: what is under test is the plugin's configuration, and the
 * change reads and writes one column, email, under that name in either case.
 */
const startServer = () =>
  betterAuth({
    secret: 'test-secret-of-the-email-change-flow-0123456789',
    baseURL: 'http://localhost:3003',
    emailAndPassword: { enabled: true },
    database: memoryAdapter({
      user: [],
      account: [],
      session: [],
      verification: [],
    }),
    plugins: [emailOTP(emailOtpOptions)],
  })

type Server = ReturnType<typeof startServer>
/** the headers of a signed-in request: the session cookie */
type SignedIn = Headers

/**
 * signs up and returns the headers of a signed-in request: the session
 * cookie the sign-up set, as a request carries it
 */
const signUpSignedIn = async (server: Server, email: string) => {
  const { headers } = await server.api.signUpEmail({
    body: { email, password: PASSWORD, name: 'Test' },
    returnHeaders: true,
  })
  const signedIn = new Headers()
  for (const cookie of headers.getSetCookie()) {
    signedIn.append('cookie', cookie.split(';')[0])
  }
  return signedIn
}

const emailOf = async (server: Server, headers: SignedIn) =>
  (await server.api.getSession({ headers }))?.user.email

beforeEach(() => {
  sentCodes.length = 0
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
    const match = LOGGED_CODE.exec(String(args[0]))
    if (match) {
      sentCodes.push({ email: match[1], type: match[2], otp: match[3] })
    }
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the e-mail code plugin changes the login address', () => {
  it('asks for a code to the current address first, and for one to the new one', () => {
    expect(emailOtpOptions.changeEmail).toEqual({
      enabled: true,
      verifyCurrentEmail: true,
    })
  })

  it('sends nothing to the new address before the current one was proved', async () => {
    const server = startServer()
    const headers = await signUpSignedIn(server, 'old@example.com')

    await expect(
      server.api.requestEmailChangeEmailOTP({
        body: { newEmail: 'new@example.com' },
        headers,
      }),
    ).rejects.toMatchObject({
      status: 'BAD_REQUEST',
      body: { message: 'OTP is required to verify current email' },
    })
    expect(sentCodes).toEqual([])
    expect(await emailOf(server, headers)).toBe('old@example.com')
  })

  it('writes the new address once its code was entered, not before', async () => {
    const server = startServer()
    const headers = await signUpSignedIn(server, 'old@example.com')

    // the current address proves itself with its code …
    await server.api.sendVerificationOTP({
      body: { email: 'old@example.com', type: 'email-verification' },
      headers,
    })
    await server.api.requestEmailChangeEmailOTP({
      body: {
        newEmail: 'new@example.com',
        otp: currentCode('old@example.com'),
      },
      headers,
    })
    // … which sends the new address its own; the account is unchanged so far
    expect(sentCodes.map(({ email, type }) => ({ email, type }))).toEqual([
      { email: 'old@example.com', type: 'email-verification' },
      { email: 'new@example.com', type: 'change-email' },
    ])
    expect(await emailOf(server, headers)).toBe('old@example.com')

    // a wrong code leaves it that way …
    await expect(
      server.api.changeEmailEmailOTP({
        body: { newEmail: 'new@example.com', otp: '000000' },
        headers,
      }),
    ).rejects.toMatchObject({ status: 'BAD_REQUEST' })
    expect(await emailOf(server, headers)).toBe('old@example.com')

    // … the right one changes it, verified
    await server.api.changeEmailEmailOTP({
      body: {
        newEmail: 'new@example.com',
        otp: newAddressCode('new@example.com'),
      },
      headers,
    })
    const session = await server.api.getSession({ headers })
    expect(session?.user.email).toBe('new@example.com')
    expect(session?.user.emailVerified).toBe(true)
  })

  it('sends no code to an address that has an account of its own', async () => {
    const server = startServer()
    await signUpSignedIn(server, 'taken@example.com')
    const headers = await signUpSignedIn(server, 'old@example.com')

    await server.api.sendVerificationOTP({
      body: { email: 'old@example.com', type: 'email-verification' },
      headers,
    })
    // answered like any other, so that nobody learns the address is taken
    await server.api.requestEmailChangeEmailOTP({
      body: {
        newEmail: 'taken@example.com',
        otp: currentCode('old@example.com'),
      },
      headers,
    })
    expect(sentCodes.filter((sent) => sent.type === 'change-email')).toEqual([])
    await expect(
      server.api.changeEmailEmailOTP({
        body: { newEmail: 'taken@example.com', otp: '123456' },
        headers,
      }),
    ).rejects.toMatchObject({ status: 'BAD_REQUEST' })
    expect(await emailOf(server, headers)).toBe('old@example.com')
  })
})

describe('the mail of a change code', () => {
  it('says the code changes the e-mail address, in every language', () => {
    const actions: [string, string][] = [
      ['de', 'um deine E-Mail-Adresse zu ändern'],
      ['en', 'to change your email address'],
      ['fr', 'changer votre adresse e-mail'],
      ['it', 'cambiare il tuo indirizzo e-mail'],
    ]
    for (const [language, action] of actions) {
      const { subject, text } = buildOtpMessage({
        otp: '246810',
        type: 'change-email',
        source: { headers: new Headers({ 'x-app-language': language }) },
      })
      expect(subject, language).toContain(action)
      expect(text, language).toContain('246810')
      expect(text, language).toContain(action)
    }
  })
})
