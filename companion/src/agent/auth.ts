import type { Control } from './control.ts'
import { userOf, type AgentUser } from './protocol.ts'

/**
 * A signed-in user and the token its requests carry.
 */
export type Session = {
  readonly userId: string
  /** whose data the agent holds */
  readonly user: AgentUser
  /**
   * The `app_user` JWT the shapes and PostgREST take. The server signs it for
   * 3,600 seconds; a new one is taken before it expires.
   */
  token(): Promise<string>
  /** forget the token — the server answered 401 —; the next call takes a new one */
  invalidate(): void
}

/** a token is taken anew this long before it expires */
export const TOKEN_MARGIN_MS = 2 * 60_000

/**
 * The sign-in ended — the companion was signed out, its sign-in was ended on
 * the server, or a password changed. There is nothing to ask for until the
 * user signs in again: the agent gives up.
 */
export class SignedOut extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SignedOut'
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/**
 * The session as the Electron main process hands it over the channel
 * (src/main/identity.ts): the agent holds the hour's token and nothing else —
 * the device credential stays with the parent. A token is taken anew two
 * minutes before it expires; every shape asks when the one it has expired.
 *
 * When the parent says the sign-in ended, the agent is told so once through
 * `onSignedOut`: it shuts down, and tells the parent why (main.ts).
 */
export const sessionFromParent = async (
  control: Control,
): Promise<Session & { onSignedOut(handler: (message: string) => void): void }> => {
  const told = await control.ask('session')
  if (told === null) throw new Error('the companion said not who is signed in')
  if (!told.ok) throw new SignedOut(told.error)
  const handed = userOf(told.result)
  if (handed === null) {
    throw new Error('the companion said not who is signed in')
  }
  const user: AgentUser = handed

  let token: { token: string; expiresAt: number } | null = null
  // one request for all who ask at the same time: every shape asks when the
  // token has expired
  let inFlight: Promise<string> | null = null
  let tell: ((message: string) => void) | null = null
  let toldAlready = false

  const take = async (): Promise<string> => {
    if (token !== null && Date.now() < token.expiresAt - TOKEN_MARGIN_MS) {
      return token.token
    }
    inFlight ??= (async () => {
      const answer = await control.ask('token')
      // no answer in time: not signed out, but nothing to send now — asked again next time
      if (answer === null) throw new Error('the companion gave no token')
      if (!answer.ok) {
        if (answer.cause !== 'signed-out') throw new Error(answer.error)
        if (!toldAlready) {
          toldAlready = true
          tell?.(answer.error)
        }
        throw new SignedOut(answer.error)
      }
      const result = answer.result
      if (
        !isObject(result) ||
        typeof result.token !== 'string' ||
        typeof result.expiresAt !== 'number'
      ) {
        throw new Error('the companion gave no token')
      }
      token = { token: result.token, expiresAt: result.expiresAt }
      return token.token
    })().finally(() => {
      inFlight = null
    })
    return inFlight
  }
  // fail now where there is no token to be had — signed out included
  await take()

  return {
    userId: user.id,
    user,
    token: take,
    invalidate: () => {
      token = null
    },
    onSignedOut: (handler) => {
      tell = handler
    },
  }
}

/**
 * Signs in with e-mail and password and keeps an API token ready — the
 * script's sign-in (`npm start`), for the development stack's preview user.
 * Started by the Electron main process the agent takes the session from
 * there instead (sessionFromParent): the sign-in is the user's, made in the
 * browser (local-postgis-sync-proposal.md, §8).
 *
 * Two things of that server, found in step 0: a sign-in from a script needs
 * an Origin the auth server trusts, and /auth/postgrest-token reads the
 * session cookie only — a bearer session token is answered with 401.
 */
export const signInWithPassword = async ({
  authUrl,
  appOrigin,
  email,
  password,
}: {
  authUrl: string
  /** an Origin the auth server trusts, as a browser on the app would send */
  appOrigin: string
  email: string
  password: string
}): Promise<Session> => {
  let cookie = ''
  let user: AgentUser = { id: '', email, name: '' }
  let token: { token: string; expiresAt: number } | null = null
  // one request for all who ask at the same time: every shape asks when the
  // token has expired
  let inFlight: Promise<{ token: string; expiresAt: number }> | null = null

  const signIn = async () => {
    const response = await fetch(`${authUrl}/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: appOrigin },
      body: JSON.stringify({ email, password }),
    })
    if (!response.ok) {
      throw new Error(
        `sign-in failed: ${response.status} ${await response.text()}`,
      )
    }
    const body = (await response.json()) as {
      user?: { id?: string; email?: string; name?: string | null }
    }
    const signedInAs = userOf(body.user)
    if (body.user === undefined || signedInAs === null) {
      throw new Error('sign-in gave no user')
    }
    cookie = response.headers
      .getSetCookie()
      .map((line) => line.split(';')[0])
      .join('; ')
    if (!cookie) throw new Error('sign-in set no session cookie')
    user = signedInAs
  }

  const fetchToken = async (): Promise<{ token: string; expiresAt: number }> => {
    const request = () =>
      fetch(`${authUrl}/auth/postgrest-token`, {
        headers: { Cookie: cookie, Origin: appOrigin },
      })
    let response = await request()
    if (response.status === 401) {
      // the session ended: sign in anew, once
      await signIn()
      response = await request()
    }
    if (!response.ok) {
      throw new Error(
        `no API token: ${response.status} ${await response.text()}`,
      )
    }
    const body = (await response.json()) as { token?: string }
    if (!body.token) throw new Error('no API token: the auth server gave none')
    // the server signs it for 3,600 seconds (postgrestToken.mjs)
    token = {
      token: body.token,
      expiresAt: Date.now() + 3_600 * 1000,
    }
    return token
  }

  await signIn()
  // fail now if the token endpoint does not answer
  const session: Session = {
    get userId() {
      return user.id
    },
    get user() {
      return user
    },
    token: async () => {
      if (token !== null && Date.now() < token.expiresAt - TOKEN_MARGIN_MS) {
        return token.token
      }
      inFlight ??= fetchToken().finally(() => {
        inFlight = null
      })
      return (await inFlight).token
    },
    invalidate: () => {
      token = null
    },
  }
  await session.token()
  return session
}
