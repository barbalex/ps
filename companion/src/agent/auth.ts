/**
 * A signed-in user and the token its requests carry.
 */
export type Session = {
  readonly userId: string
  /**
   * The `app_user` JWT the shapes and PostgREST take. The server signs it for
   * 3,600 seconds; a new one is taken after 50 minutes.
   */
  token(): Promise<string>
  /** forget the token — the server answered 401 —; the next call takes a new one */
  invalidate(): void
}

/**
 * Signs in with e-mail and password and keeps an API token ready.
 *
 * The stand-in for the desktop sign-in of local-postgis-sync-proposal.md, §8,
 * which phase B builds: an authorization code with PKCE and a device
 * credential in the OS credential store. It exists for the development
 * stack, whose preview user it takes, and is not for a release.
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
  let userId = ''
  let token: { value: string; fetchedAt: number } | null = null
  // one request for all who ask at the same time: every shape asks when the
  // token has expired
  let inFlight: Promise<string> | null = null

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
    const body = (await response.json()) as { user?: { id?: string } }
    if (!body.user?.id) throw new Error('sign-in gave no user')
    cookie = response.headers
      .getSetCookie()
      .map((line) => line.split(';')[0])
      .join('; ')
    if (!cookie) throw new Error('sign-in set no session cookie')
    userId = body.user.id
  }

  const fetchToken = async (): Promise<string> => {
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
    token = { value: body.token, fetchedAt: Date.now() }
    return body.token
  }

  await signIn()
  // fail now if the token endpoint does not answer
  const session: Session = {
    get userId() {
      return userId
    },
    token: async () => {
      if (token && Date.now() - token.fetchedAt < 50 * 60_000)
        return token.value
      inFlight ??= fetchToken().finally(() => {
        inFlight = null
      })
      return inFlight
    },
    invalidate: () => {
      token = null
    },
  }
  await session.token()
  return session
}
