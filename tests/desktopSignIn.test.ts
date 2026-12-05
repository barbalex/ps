import { createHash, createHmac, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  CLIENT_ID,
  cleanDeviceName,
  closeDesktopDevicesToApi,
  createDesktopSignInService,
  createDesktopSignInStore,
  isValidRedirectUri,
  languageOf,
  parseAuthorizeRequest,
} from '../backend/auth/desktopSignInCore.mjs'
import {
  postgrestTokenLifetimeSeconds,
  signPostgrestToken,
} from '../backend/auth/postgrestToken.mjs'
import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'

// The sign-in of the desktop companions, request by request, on the real
// schema: what a companion may ask with, the consent of its user, the code
// that becomes a credential, and the credential that is renewed and ends.

const AUTH = 'http://auth.test'
const APP = 'http://app.test'
const CALLBACK = 'http://127.0.0.1:43123/callback'
const jwtSecret = 'the-secret-postgrest-knows-in-this-test'
const me = '00000000-0000-7000-8000-000000000011'
const another = '00000000-0000-7000-8000-000000000012'
const gone = '00000000-0000-7000-8000-000000000013'
const accounts: Record<string, { id: string; email: string }> = {
  me: { id: me, email: 'me@example.com' },
  another: { id: another, email: 'another@example.com' },
  gone: { id: gone, email: 'gone@example.com' },
}

let fixture: TestFixture
const query = (text: string, params?: unknown[]) =>
  fixture.db.query(text, params as never)
const logged: string[] = []
let service: ReturnType<typeof createDesktopSignInService>

type Ask = {
  /** whose session cookie the request carries */
  as?: string
  search?: Record<string, string>
  body?: unknown
  headers?: Record<string, string>
}

/** a request to the flow, mounted where the auth server mounts it */
const call = (method: string, path: string, ask: Ask = {}) => {
  const search = new URLSearchParams(ask.search)
  const body =
    ask.body === undefined ? null
    : typeof ask.body === 'string' ? ask.body
    : JSON.stringify(ask.body)
  return service({
    method,
    path,
    searchParams: search,
    url: `${AUTH}/auth/desktop${path}${[...search.keys()].length ? `?${search}` : ''}`,
    headers: {
      ...(ask.as ? { cookie: `session=${ask.as}` } : {}),
      ...(body === null ?
        {}
      : {
          'content-type':
            typeof ask.body === 'string' ?
              'application/x-www-form-urlencoded'
            : 'application/json',
        }),
      ...ask.headers,
    },
    body,
  })
}

/** what a companion makes before it opens the browser */
const begin = async (
  deviceName = 'Workstation <b>Zürich</b>',
  callback = CALLBACK,
) => {
  const verifier = randomBytes(32).toString('base64url')
  const state = randomBytes(24).toString('base64url')
  return {
    verifier,
    state,
    search: {
      client_id: CLIENT_ID,
      redirect_uri: callback,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      device_name: deviceName,
    },
  }
}

/** the consent page's form, as the browser would send it */
const formOf = (html: string) =>
  new URLSearchParams(
    [...html.matchAll(/name="(device_id|code|state)" value="([^"]*)"/g)].map(
      ([, name, value]) => [name, value],
    ),
  )

/** the signed-in user answers the consent page */
const answerConsent = (
  form: URLSearchParams,
  choice: 'allow' | 'deny',
  headers: Record<string, string> = {},
) =>
  call('POST', '/authorize', {
    body: new URLSearchParams([...form, ['choice', choice]]).toString(),
    headers: { origin: AUTH, 'sec-fetch-site': 'same-origin', ...headers },
  })

const askToken = (body: Record<string, unknown>) =>
  call('POST', '/token', { body: { client_id: CLIENT_ID, ...body } })

const refresh = (refreshToken: string) =>
  askToken({ grant_type: 'refresh_token', refresh_token: refreshToken })

/** a companion that is signed in: its credential, and the code it came from */
const signIn = async (as = 'me', deviceName?: string) => {
  const proof = await begin(deviceName)
  const page = await call('GET', '/authorize', { as, search: proof.search })
  const form = formOf(await page.text())
  const allowed = await answerConsent(form, 'allow')
  const code = new URL(allowed.headers.get('location')!).searchParams.get(
    'code',
  )!
  const answer = await askToken({
    grant_type: 'authorization_code',
    code,
    code_verifier: proof.verifier,
    redirect_uri: CALLBACK,
  })
  return { ...proof, form, code, answer, token: await answer.json() }
}

const devicesOf = async (as: string) =>
  (await (await call('GET', '/devices', { as })).json()).devices as {
    id: string
    name: string
    createdAt: string
    lastUsedAt: string
  }[]

beforeAll(async () => {
  fixture = await createTestDb()
  await query(
    `INSERT INTO users (user_id, email, name)
     VALUES ($1, 'me@example.com', 'Me'), ($2, 'another@example.com', 'Another'), ($3, 'gone@example.com', 'Gone')`,
    [me, another, gone],
  )
  service = createDesktopSignInService({
    store: createDesktopSignInStore({ query }),
    getSession: async (headers) => {
      const account =
        accounts[String(headers.cookie ?? '').replace(/^session=/, '')]
      return account ? { user: account } : null
    },
    signToken: ({ userId, email }) =>
      signPostgrestToken({
        userId,
        secret: jwtSecret,
        isAdmin: email === 'admin@example.com',
      }),
    appUrl: APP,
    trustedOrigins: [APP],
    log: (_error, message) => logged.push(message),
  })
})
afterAll(async () => {
  await fixture?.db.close()
})

describe('what a companion may ask with', () => {
  it('takes loopback addresses only', () => {
    expect(isValidRedirectUri('http://127.0.0.1:43123/callback')).toBe(true)
    expect(isValidRedirectUri('http://[::1]:43123/callback')).toBe(true)
    // the address in another spelling
    expect(isValidRedirectUri('http://127.1:43123/callback')).toBe(true)
    for (const other of [
      'https://127.0.0.1:43123/callback',
      // a name, not an address (RFC 8252, §7.3)
      'http://localhost:43123/callback',
      'http://127.0.0.1/callback',
      'http://127.0.0.1:43123/elsewhere',
      'http://127.0.0.1:43123/callback?x=1',
      'http://user@127.0.0.1:43123/callback',
      'http://192.168.1.4:43123/callback',
      'not a url',
    ])
      expect(isValidRedirectUri(other)).toBe(false)
  })

  it('wants each parameter once, and S256', () => {
    const search = (over: Record<string, string> = {}, drop?: string) =>
      new URLSearchParams(
        Object.entries({
          client_id: CLIENT_ID,
          redirect_uri: CALLBACK,
          state: 'a'.repeat(43),
          code_challenge: 'b'.repeat(43),
          code_challenge_method: 'S256',
          device_name: 'Workstation',
          ...over,
        }).filter(([name]) => name !== drop),
      )
    expect(parseAuthorizeRequest(search())).toEqual({
      redirectUri: CALLBACK,
      state: 'a'.repeat(43),
      codeChallenge: 'b'.repeat(43),
      deviceName: 'Workstation',
    })
    for (const bad of [
      search({ client_id: 'other' }),
      search({ code_challenge_method: 'plain' }),
      search({ device_name: '   ' }),
      search({ device_name: 'x'.repeat(61) }),
      search({ redirect_uri: 'https://evil.example/callback' }),
      search({ state: 'short' }),
      search({}, 'device_name'),
      search({}, 'code_challenge'),
    ])
      expect(parseAuthorizeRequest(bad)).toBeNull()
    const twice = search()
    twice.append('state', 'another')
    expect(parseAuthorizeRequest(twice)).toBeNull()
  })

  it('cleans the name a companion gives itself', () => {
    // a right-to-left override would let a name pass for another one
    expect(cleanDeviceName('  alex\u202e-desktop  ')).toBe('alex-desktop')
    expect(cleanDeviceName('a\nb\tc')).toBe('a b c')
    expect(cleanDeviceName('x'.repeat(60))).toHaveLength(60)
    expect(cleanDeviceName('x'.repeat(61))).toBeNull()
    expect(cleanDeviceName('   ')).toBeNull()
    expect(cleanDeviceName(undefined)).toBeNull()
  })

  it("speaks the browser's first language it knows", () => {
    expect(languageOf('fr-CH,fr;q=0.9,en;q=0.8')).toBe('fr')
    expect(languageOf('de')).toBe('de')
    expect(languageOf('es, en')).toBe('en')
    expect(languageOf('*')).toBe('en')
    expect(languageOf(undefined)).toBe('en')
  })
})

describe('the consent page', () => {
  it("sends a signed-out browser to the app's sign-in, with the way back", async () => {
    const proof = await begin()
    const page = await call('GET', '/authorize', { search: proof.search })
    expect(page.status).toBe(302)
    const location = new URL(page.headers.get('location')!)
    expect(`${location.origin}${location.pathname}`).toBe(`${APP}/auth`)
    // the way back is this request, in the one form it is passed on in
    const back = new URL(location.searchParams.get('redirect')!)
    expect(`${back.origin}${back.pathname}`).toBe(
      `${AUTH}/auth/desktop/authorize`,
    )
    expect(parseAuthorizeRequest(back.searchParams)).toEqual({
      redirectUri: CALLBACK,
      state: proof.state,
      codeChallenge: proof.search.code_challenge,
      deviceName: 'Workstation <b>Zürich</b>',
    })
    // nothing waits yet
    expect(
      (await query('SELECT count(*)::int AS n FROM auth_desktop_devices')).rows,
    ).toEqual([{ n: 0 }])
  })

  it('asks the signed-in user, in their language, with the name as the computer gives it', async () => {
    const proof = await begin()
    const page = await call('GET', '/authorize', {
      as: 'me',
      search: proof.search,
      headers: { 'accept-language': 'it-IT,it;q=0.9' },
    })
    expect(page.status).toBe(200)
    // the form may end at this sign-in's own address, and nowhere else:
    // Chromium holds a form to form-action on the way back too
    expect(page.headers.get('content-security-policy')).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' http://127.0.0.1:43123; base-uri 'none'; frame-ancestors 'none'",
    )
    expect(page.headers.get('cache-control')).toBe('no-store')
    // not no-referrer: under it a browser names no origin for the form's POST
    expect(page.headers.get('referrer-policy')).toBe(
      'strict-origin-when-cross-origin',
    )
    const html = await page.text()
    expect(html).toContain('<html lang="it">')
    expect(html).toContain('Connettere un computer desktop')
    expect(html).toContain('«Workstation &lt;b&gt;Zürich&lt;/b&gt;»')
    expect(html).toContain('me@example.com')
    expect(html).not.toContain('<b>Zürich')
    expect(html).not.toContain('<script')
    // it posts to itself, and nowhere else
    expect(html).toMatch(/<form method="post" action="authorize"/)
    expect(html).not.toMatch(/action="https?:/)
    const form = formOf(html)
    expect(form.get('state')).toBe(proof.state)
    expect(form.get('code')).toMatch(/^[A-Za-z0-9_-]{43}$/)

    const german = await call('GET', '/authorize', {
      as: 'me',
      search: proof.search,
      headers: { 'accept-language': 'de-DE' },
    })
    expect(await german.text()).toContain('Auf einem Desktop-Computer anmelden')
  })

  it('keeps nothing of the code but its hash', async () => {
    const proof = await begin()
    const html = await (
      await call('GET', '/authorize', { as: 'me', search: proof.search })
    ).text()
    const form = formOf(html)
    const code = form.get('code')!
    const { rows } = await query(
      'SELECT code_hash, credential_hash FROM auth_desktop_devices WHERE device_id = $1',
      [form.get('device_id')],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].code_hash).not.toContain(code)
    expect(rows[0].credential_hash).toBeNull()
  })

  it('names the one address the form may end at: the one this sign-in asked for', async () => {
    // found with a real browser: Chromium blocks the way back to the
    // companion under form-action 'self' alone
    const proof = await begin(undefined, 'http://[::1]:43123/callback')
    const page = await call('GET', '/authorize', {
      as: 'me',
      search: proof.search,
    })
    expect(page.headers.get('content-security-policy')).toContain(
      "form-action 'self' http://[::1]:43123;",
    )
  })

  it('says no to a request that is not valid', async () => {
    const page = await call('GET', '/authorize', {
      as: 'me',
      search: { client_id: 'other' },
    })
    expect(page.status).toBe(400)
    expect(await page.text()).toContain('This sign-in request is not valid')
    // no form on it: the policy as it is
    expect(page.headers.get('content-security-policy')).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    )
  })
})

describe('the answer of the consent page', () => {
  const open = async () => {
    const proof = await begin()
    const page = await call('GET', '/authorize', {
      as: 'me',
      search: proof.search,
    })
    return { proof, form: formOf(await page.text()) }
  }

  it('allows: the code goes back to the companion, with its state', async () => {
    const { proof, form } = await open()
    const answer = await answerConsent(form, 'allow')
    expect(answer.status).toBe(302)
    const back = new URL(answer.headers.get('location')!)
    expect(`${back.origin}${back.pathname}`).toBe(CALLBACK)
    expect(back.searchParams.get('code')).toBe(form.get('code'))
    expect(back.searchParams.get('state')).toBe(proof.state)
  })

  it('denies: the companion hears it, and the sign-in is forgotten', async () => {
    const { proof, form } = await open()
    const answer = await answerConsent(form, 'deny')
    const back = new URL(answer.headers.get('location')!)
    expect(back.origin + back.pathname).toBe(CALLBACK)
    expect(back.searchParams.get('error')).toBe('access_denied')
    expect(back.searchParams.get('state')).toBe(proof.state)
    expect(back.searchParams.has('code')).toBe(false)
    const { rows } = await query(
      'SELECT count(*)::int AS n FROM auth_desktop_devices WHERE device_id = $1',
      [form.get('device_id')],
    )
    expect(rows).toEqual([{ n: 0 }])
  })

  it('is not taken from a page of another site', async () => {
    const { form } = await open()
    const elsewhere = await answerConsent(form, 'allow', {
      origin: 'https://evil.example',
    })
    expect(elsewhere.status).toBe(403)
    expect(await elsewhere.text()).toContain(
      'The answer did not come from this page',
    )
    const crossSite = await answerConsent(form, 'allow', {
      'sec-fetch-site': 'cross-site',
    })
    expect(crossSite.status).toBe(403)
    const unsigned = await call('POST', '/authorize', {
      body: new URLSearchParams([...form, ['choice', 'allow']]).toString(),
    })
    expect(unsigned.status).toBe(403)
    // nothing was answered: the sign-in still waits
    expect((await answerConsent(form, 'allow')).status).toBe(302)
  })

  it('is taken from a real browser, which may name no origin', async () => {
    const answer = async (headers: Record<string, string>) => {
      const { proof, form } = await open()
      const response = await call('POST', '/authorize', {
        body: new URLSearchParams([...form, ['choice', 'deny']]).toString(),
        headers,
      })
      const back = new URL(response.headers.get('location') ?? '/')
      return {
        status: response.status,
        error: back.searchParams.get('error'),
        state: back.searchParams.get('state') === proof.state,
      }
    }
    // what Chromium sent for this form while the page had no referrer: Fetch
    // Metadata, and "null" for the origin. Found with the real browser, after
    // the tests here had passed on requests made by hand
    expect(
      await answer({
        origin: 'null',
        'sec-fetch-site': 'same-origin',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
      }),
    ).toEqual({ status: 302, error: 'access_denied', state: true })
    // as the page is now, the browser names its origin too
    expect(
      await answer({ origin: AUTH, 'sec-fetch-site': 'same-origin' }),
    ).toEqual({ status: 302, error: 'access_denied', state: true })
    // a browser without Fetch Metadata, from before 2023: it names the origin
    expect(await answer({ origin: AUTH })).toEqual({
      status: 302,
      error: 'access_denied',
      state: true,
    })
  })

  it('is not taken from another page of the same site, nor from a browser that names neither', async () => {
    const { form } = await open()
    // the web app's own origin is of the same site as the auth server, and not its page
    for (const site of ['same-site', 'none', 'cross-site']) {
      expect(
        (await answerConsent(form, 'allow', { 'sec-fetch-site': site })).status,
      ).toBe(403)
    }
    // no Fetch Metadata, and no origin named
    const nameless = await call('POST', '/authorize', {
      body: new URLSearchParams([...form, ['choice', 'allow']]).toString(),
      headers: { origin: 'null' },
    })
    expect(nameless.status).toBe(403)
    // nothing was answered: the sign-in still waits
    expect((await answerConsent(form, 'allow')).status).toBe(302)
  })

  it('leads to the same code while the sign-in is open, and to nothing once the code is exchanged', async () => {
    const { proof, form } = await open()
    const first = await answerConsent(form, 'allow')
    // the browser sends the form again: the companion gets the same code
    const again = await answerConsent(form, 'allow')
    expect(again.headers.get('location')).toBe(first.headers.get('location'))
    const exchanged = await askToken({
      grant_type: 'authorization_code',
      code: form.get('code'),
      code_verifier: proof.verifier,
      redirect_uri: CALLBACK,
    })
    expect(exchanged.status).toBe(200)
    const late = await answerConsent(form, 'allow')
    expect(late.status).toBe(400)
    expect(await late.text()).toContain('This sign-in is no longer open')
  })

  it('is not taken with another sign-in’s code', async () => {
    const { form } = await open()
    const other = await open()
    const tampered = new URLSearchParams(form)
    tampered.set('code', other.form.get('code')!)
    expect((await answerConsent(tampered, 'allow')).status).toBe(400)
    expect((await answerConsent(other.form, 'allow')).status).toBe(302)
  })

  it('finds nothing once the minute is over', async () => {
    const { form } = await open()
    await query(
      `UPDATE auth_desktop_devices SET code_expires_at = now() - interval '1 second' WHERE device_id = $1`,
      [form.get('device_id')],
    )
    expect((await answerConsent(form, 'allow')).status).toBe(400)
  })
})

describe('the code becomes the hour’s token and a credential', () => {
  it('answers the companion that asked, once', async () => {
    const { verifier, form, code, answer, token } = await signIn()
    expect(answer.status).toBe(200)
    // the token is the one PostgREST and Electric take
    const [header, payload, signature] = token.access_token.split('.')
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({
      alg: 'HS256',
      typ: 'JWT',
    })
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString())
    expect(claims).toEqual({
      role: 'app_user',
      user_id: me,
      exp: expect.any(Number),
    })
    expect(claims.exp - Date.now() / 1000).toBeGreaterThan(3500)
    expect(
      createHmac('sha256', jwtSecret)
        .update(`${header}.${payload}`)
        .digest('base64url'),
    ).toBe(signature)
    expect(token).toMatchObject({
      token_type: 'Bearer',
      expires_in: postgrestTokenLifetimeSeconds,
      user: { id: me, email: 'me@example.com', name: 'Me' },
    })
    expect(token.refresh_token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    // the code is spent
    const replay = await askToken({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: CALLBACK,
    })
    expect(replay.status).toBe(400)
    expect(await replay.json()).toEqual({ error: 'invalid_grant' })
    // nothing is kept but hashes
    const { rows } = await query(
      'SELECT credential_hash, code_hash FROM auth_desktop_devices WHERE device_id = $1',
      [form.get('device_id')],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].code_hash).toBeNull()
    expect(rows[0].credential_hash).not.toContain(token.refresh_token)
    expect(rows[0].credential_hash).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('is refused to anyone but the companion that asked', async () => {
    // a code that was not exchanged yet
    const proof = await begin()
    const page = await call('GET', '/authorize', {
      as: 'me',
      search: proof.search,
    })
    const allowed = await answerConsent(formOf(await page.text()), 'allow')
    const code = new URL(allowed.headers.get('location')!).searchParams.get(
      'code',
    )!
    const ask = (over: Record<string, unknown>) =>
      askToken({
        grant_type: 'authorization_code',
        code,
        code_verifier: proof.verifier,
        redirect_uri: CALLBACK,
        ...over,
      })
    // without the verifier
    expect(
      (await ask({ code_verifier: randomBytes(32).toString('base64url') }))
        .status,
    ).toBe(400)
    // to another address
    expect(
      (await ask({ redirect_uri: 'http://127.0.0.1:9999/callback' })).status,
    ).toBe(400)
    // for another code
    expect(
      (await ask({ code: randomBytes(32).toString('base64url') })).status,
    ).toBe(400)
    // none of it spent the code
    expect((await ask({})).status).toBe(200)
  })

  it('is refused once the minute is over', async () => {
    const proof = await begin()
    const page = await call('GET', '/authorize', {
      as: 'me',
      search: proof.search,
    })
    const form = formOf(await page.text())
    await query(
      `UPDATE auth_desktop_devices SET code_expires_at = now() - interval '1 second' WHERE device_id = $1`,
      [form.get('device_id')],
    )
    // the consent page still holds the code; it leads nowhere now
    const expired = await answerConsent(form, 'allow')
    expect(expired.status).toBe(400)
    expect(
      (
        await askToken({
          grant_type: 'authorization_code',
          code: form.get('code'),
          code_verifier: proof.verifier,
          redirect_uri: CALLBACK,
        })
      ).status,
    ).toBe(400)
  })

  it('takes no other client, and no other grant', async () => {
    const nobody = await call('POST', '/token', {
      body: {
        client_id: 'other',
        grant_type: 'refresh_token',
        refresh_token: 'x'.repeat(43),
      },
    })
    expect(nobody.status).toBe(400)
    expect(await nobody.json()).toEqual({ error: 'invalid_client' })
    const grant = await askToken({ grant_type: 'password', username: 'me' })
    expect(grant.status).toBe(400)
    expect(await grant.json()).toEqual({ error: 'unsupported_grant_type' })
    // a body that is not JSON
    const form = await call('POST', '/token', {
      body: 'grant_type=refresh_token',
    })
    expect(form.status).toBe(400)
  })
})

describe('the credential is renewed on every use', () => {
  it('gives a new token and a new credential; the one before stays good for ten minutes', async () => {
    const { token } = await signIn()
    const first = await refresh(token.refresh_token)
    expect(first.status).toBe(200)
    const renewed = await first.json()
    expect(renewed.access_token.split('.')).toHaveLength(3)
    expect(renewed).toMatchObject({
      token_type: 'Bearer',
      expires_in: postgrestTokenLifetimeSeconds,
      // whose it is, as on the sign-in: the companion shows it, and the
      // account's address or name may have changed since
      user: { id: me, email: 'me@example.com', name: 'Me' },
    })
    expect(renewed.refresh_token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(renewed.refresh_token).not.toBe(token.refresh_token)
    // a companion that was handed the new credential and ended before it could store it
    const late = await refresh(token.refresh_token)
    expect(late.status).toBe(200)
    expect((await late.json()).refresh_token).not.toBe(renewed.refresh_token)
  })

  it('is not good ten minutes later', async () => {
    const { token } = await signIn()
    const renewed = await (await refresh(token.refresh_token)).json()
    await query(
      `UPDATE auth_desktop_devices SET rotated_at = now() - interval '11 minutes'`,
    )
    expect((await refresh(token.refresh_token)).status).toBe(400)
    expect((await refresh(renewed.refresh_token)).status).toBe(200)
  })

  it('is refused after ninety days without use', async () => {
    const { token } = await signIn()
    await query(
      `UPDATE auth_desktop_devices SET last_used_at = now() - interval '91 days'`,
    )
    const answer = await refresh(token.refresh_token)
    expect(answer.status).toBe(400)
    expect(await answer.json()).toEqual({ error: 'invalid_grant' })
  })

  it('is refused once revoked, current or just replaced', async () => {
    const { token } = await signIn()
    const renewed = await (await refresh(token.refresh_token)).json()
    const revoked = await call('POST', '/revoke', {
      body: { client_id: CLIENT_ID, token: token.refresh_token },
    })
    expect(revoked.status).toBe(200)
    for (const credential of [token.refresh_token, renewed.refresh_token])
      expect((await refresh(credential)).status).toBe(400)
    // saying it again is fine, and so is saying it of nothing
    expect(
      (
        await call('POST', '/revoke', {
          body: { client_id: CLIENT_ID, token: 'x'.repeat(43) },
        })
      ).status,
    ).toBe(200)
  })

  it('is refused when the account is gone', async () => {
    const { token } = await signIn('gone')
    await query('DELETE FROM users WHERE user_id = $1', [gone])
    expect((await refresh(token.refresh_token)).status).toBe(400)
  })
})

describe('the settings of the account', () => {
  it('list its companions, the last used first, and none of another account', async () => {
    const older = await signIn('me', 'Laptop')
    await signIn('me', 'Tower')
    await signIn('another', 'Theirs')
    await query(
      `UPDATE auth_desktop_devices SET last_used_at = now() - interval '2 hours' WHERE device_id = $1`,
      [older.form.get('device_id')],
    )
    const devices = await devicesOf('me')
    // the companions signed in before them follow
    expect(devices.slice(0, 2).map((device) => device.name)).toEqual([
      'Tower',
      'Laptop',
    ])
    expect(devices.map((device) => device.name)).not.toContain('Theirs')
    for (const device of devices)
      expect(Object.keys(device).sort()).toEqual([
        'createdAt',
        'id',
        'lastUsedAt',
        'name',
      ])
  })

  it('need a session', async () => {
    expect((await call('GET', '/devices')).status).toBe(401)
    expect(
      (
        await call(
          'POST',
          '/devices/00000000-0000-7000-8000-000000000001/revoke',
          { body: {} },
        )
      ).status,
    ).toBe(401)
  })

  it('end one companion, from the web app only', async () => {
    const { token } = await signIn('me')
    const [device] = await devicesOf('me')
    const path = `/devices/${device.id}/revoke`
    // without the web app's origin — a page of another site does not end companions
    expect((await call('POST', path, { as: 'me', body: {} })).status).toBe(403)
    expect(
      (
        await call('POST', path, {
          as: 'me',
          body: {},
          headers: { origin: 'https://evil.example' },
        })
      ).status,
    ).toBe(403)
    // not one of another account's
    const theirs = await call('POST', path, {
      as: 'another',
      body: {},
      headers: { origin: APP },
    })
    expect(await theirs.json()).toEqual({ revoked: false })
    expect((await refresh(token.refresh_token)).status).toBe(200)

    const ended = await call('POST', path, {
      as: 'me',
      body: {},
      headers: { origin: APP },
    })
    expect(await ended.json()).toEqual({ revoked: true })
    expect((await refresh(token.refresh_token)).status).toBe(400)
    expect((await devicesOf('me')).some((one) => one.id === device.id)).toBe(
      false,
    )
    // once
    const again = await call('POST', path, {
      as: 'me',
      body: {},
      headers: { origin: APP },
    })
    expect(await again.json()).toEqual({ revoked: false })
    const nonsense = await call('POST', '/devices/not-a-device/revoke', {
      as: 'me',
      body: {},
      headers: { origin: APP },
    })
    expect(await nonsense.json()).toEqual({ revoked: false })
  })
})

describe('a password that changes', () => {
  it('ends the account’s companions, as it ends its sessions', async () => {
    const mine = await signIn('me')
    const theirs = await signIn('another')
    await query(
      `INSERT INTO auth_accounts (user_id, provider_id, password) VALUES ($1, 'credential', 'the old hash')`,
      [me],
    )
    await query(
      `UPDATE auth_accounts SET password = 'the new hash' WHERE user_id = $1`,
      [me],
    )
    expect((await refresh(mine.token.refresh_token)).status).toBe(400)
    expect((await refresh(theirs.token.refresh_token)).status).toBe(200)
    expect(await devicesOf('me')).toEqual([])
  })

  it('does not, when it stays', async () => {
    const { token } = await signIn('me')
    await query(
      `UPDATE auth_accounts SET password = password WHERE user_id = $1`,
      [me],
    )
    expect((await refresh(token.refresh_token)).status).toBe(200)
  })
})

describe('the table is the auth server’s alone', () => {
  it('withdraws the API role’s access, which every new table gets by default', async () => {
    // a row written through PostgREST would be a credential its writer knows, for any account
    const maySelect = async () =>
      (
        await query(
          `SELECT has_table_privilege('app_user', 'auth_desktop_devices', 'SELECT') AS allowed`,
        )
      ).rows[0].allowed
    await query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON auth_desktop_devices TO app_user`,
    )
    expect(await maySelect()).toBe(true)
    await closeDesktopDevicesToApi(query)
    expect(await maySelect()).toBe(false)
    // saying it again is fine
    await closeDesktopDevicesToApi(query)
  })

  it('and takes the trigger function from the public, which can call every function by default', async () => {
    // this database has no 18_hardenFunctionPrivileges.sql: the browser's schema
    // does not know roles — as a production database initialised before it
    const publicMayExecute = async () =>
      (
        await query(
          `SELECT EXISTS (
             SELECT FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner)))
             WHERE grantee = 0
           ) AS allowed
           FROM pg_proc p
           WHERE p.oid = 'public.revoke_desktop_devices_on_password_change()'::regprocedure`,
        )
      ).rows[0].allowed
    // as a database makes it whose default is still the public's
    await query(
      `GRANT EXECUTE ON FUNCTION public.revoke_desktop_devices_on_password_change() TO PUBLIC`,
    )
    expect(await publicMayExecute()).toBe(true)
    await closeDesktopDevicesToApi(query)
    expect(await publicMayExecute()).toBe(false)
    // the trigger still fires: its owner calls it
    const { token } = await signIn('me')
    await query(
      `UPDATE auth_accounts SET password = 'changed-in-the-test' WHERE user_id = $1`,
      [me],
    )
    expect((await refresh(token.refresh_token)).status).toBe(400)
  })
})

describe('when the table is not in place', () => {
  it('answers 503, and says so once', async () => {
    await query(
      `ALTER TABLE auth_desktop_devices RENAME TO auth_desktop_devices_away`,
    )
    try {
      const page = await call('GET', '/authorize', {
        as: 'me',
        search: (await begin()).search,
      })
      expect(page.status).toBe(503)
      expect(await page.text()).toContain('The sign-in could not be completed')
      const list = await call('GET', '/devices', { as: 'me' })
      expect(list.status).toBe(503)
      expect(await list.json()).toEqual({ error: 'NOT_CONFIGURED' })
      const token = await askToken({
        grant_type: 'refresh_token',
        refresh_token: 'x'.repeat(43),
      })
      expect(token.status).toBe(503)
      expect(
        logged.filter((message) =>
          message.includes('auth_desktop_devices is missing'),
        ),
      ).toHaveLength(1)
    } finally {
      await query(
        `ALTER TABLE auth_desktop_devices_away RENAME TO auth_desktop_devices`,
      )
    }
  })
})

describe('the paths it does not have', () => {
  it('are not found, or not by that method', async () => {
    expect((await call('GET', '/elsewhere')).status).toBe(404)
    const get = await call('GET', '/token')
    expect(get.status).toBe(405)
    expect(get.headers.get('allow')).toBe('POST')
    const post = await call('POST', '/devices', { as: 'me', body: '{}' })
    expect(post.status).toBe(405)
    expect(post.headers.get('allow')).toBe('GET')
  })
})
