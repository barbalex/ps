import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  createIdentity,
  SignedOutError,
  TOKEN_MARGIN_MS,
  type User,
} from '../../src/main/identity.ts'
import { firstLanguageOf, signedOutWhy, speak } from '../../src/main/state.ts'
import type { Vault } from '../../src/main/vault.ts'

// The sign-in as the companion plays it — local-postgis-sync-proposal.md, §8
// — against an auth server of the test's on a real port. The browser is
// played by hand: the address the companion opens is read, and its loopback
// address is called back. The vault is a map.

const START = 1_762_700_000_000
const me: User = {
  id: '00000000-0000-7000-8000-000000000042',
  email: 'me@example.com',
  name: 'Me',
}

/** the auth server's part, as far as the companion is concerned */
const fakeAuth = async () => {
  /** what the consent page read off the address the companion opened */
  let asked: { challenge: string; state: string; redirect: string } | null =
    null
  const valid = new Set<string>()
  let count = 0
  let mode: 'ok' | 'down' | 'broken' = 'ok'
  let codesRefused = false
  let user: User = { ...me }
  const requests: { path: string; body: Record<string, unknown> }[] = []
  const json = (response: ServerResponse, status: number, body: unknown) => {
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(JSON.stringify(body))
  }
  const server = createServer((request, response) => {
    if (mode === 'down') {
      request.socket.destroy()
      return
    }
    let text = ''
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => {
      text += chunk
    })
    request.on('end', () => {
      const path = request.url ?? ''
      const body = JSON.parse(text === '' ? '{}' : text) as Record<
        string,
        unknown
      >
      requests.push({ path, body })
      if (mode === 'broken') {
        return json(response, 500, { error: 'INTERNAL_ERROR' })
      }
      const grant = (refreshToken: string) =>
        json(response, 200, {
          access_token: `token-${count}`,
          expires_in: 3600,
          refresh_token: refreshToken,
          user,
        })
      if (
        path === '/auth/desktop/token' &&
        body.client_id === 'ps-companion' &&
        body.grant_type === 'authorization_code'
      ) {
        // the verifier's hash is the challenge the consent page saw
        if (
          asked === null ||
          codesRefused ||
          body.redirect_uri !== asked.redirect ||
          createHash('sha256').update(String(body.code_verifier)).digest('base64url') !==
            asked.challenge
        ) {
          return json(response, 400, { error: 'invalid_grant' })
        }
        asked = null
        count += 1
        valid.add(`credential-${count}`)
        return grant(`credential-${count}`)
      }
      if (
        path === '/auth/desktop/token' &&
        body.client_id === 'ps-companion' &&
        body.grant_type === 'refresh_token'
      ) {
        const presented = String(body.refresh_token)
        // renewed on every use: the one presented is spent
        if (!valid.has(presented)) {
          return json(response, 400, { error: 'invalid_grant' })
        }
        valid.delete(presented)
        count += 1
        valid.add(`credential-${count}`)
        return grant(`credential-${count}`)
      }
      if (path === '/auth/desktop/revoke' && body.client_id === 'ps-companion') {
        valid.delete(String(body.token))
        return json(response, 200, {})
      }
      return json(response, 404, { error: 'NOT_FOUND' })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    /** the consent page reads the companion's ask off the address it opened */
    read: (authorize: string) => {
      const params = new URL(authorize).searchParams
      asked = {
        challenge: params.get('code_challenge') ?? '',
        state: params.get('state') ?? '',
        redirect: params.get('redirect_uri') ?? '',
      }
    },
    /** a credential the server knows: what a last sign-in left */
    admit: (credential: string) => {
      valid.add(credential)
    },
    /** the server takes no code: the consent was withdrawn meanwhile */
    refuseCodes: () => {
      codesRefused = true
    },
    rename: (name: string) => {
      user = { ...user, name }
    },
    break: (next: 'ok' | 'down' | 'broken') => {
      mode = next
    },
    /** ended on the server: from the settings, by a password change */
    end: () => valid.clear(),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/** a vault that is a map — and may refuse to keep anything, or lose the key */
const fakeVault = (kind: 'os' | 'none' = 'os') => {
  let stored: string | null = null
  let refuses = false
  let keyLost = false
  const saves: string[] = []
  const vault = {
    kind,
    load: async () =>
      stored === null ? null
      : keyLost ? { unreadable: 'the key changed' }
      : { credential: stored },
    save: async (credential: string) => {
      saves.push(credential)
      if (refuses || kind === 'none') return false
      stored = credential
      return true
    },
    clear: async () => {
      stored = null
    },
  } satisfies Vault
  return {
    vault,
    saves,
    stored: () => stored,
    keep: (credential: string) => {
      stored = credential
    },
    refuse: () => {
      refuses = true
    },
    /** the operating system's key changed: what is kept cannot be read */
    lose: () => {
      keyLost = true
    },
  }
}

let dir = ''
let auth: Awaited<ReturnType<typeof fakeAuth>>

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ps-companion-identity-'))
  auth = await fakeAuth()
})
afterEach(async () => {
  await auth.close()
  await rm(dir, { recursive: true, force: true })
  // whatever language a test spoke: English, as every other test here expects
  speak('en')
})

const identityFile = () => join(dir, 'identity.json')
const remembered = async () =>
  (JSON.parse(await readFile(identityFile(), 'utf8')) as { user: User }).user
const gone = async () =>
  expect(stat(identityFile())).rejects.toMatchObject({ code: 'ENOENT' })

/**
 * A companion of the test's. `expiresAtOnce` makes every token expire as
 * soon as it is had, for tests that are about taking a new one.
 */
const companion = ({
  kind = 'os',
  expiresAtOnce = false,
  timeoutMs,
  openFails = false,
  authUrl = auth.url,
}: {
  kind?: 'os' | 'none'
  expiresAtOnce?: boolean
  timeoutMs?: number
  openFails?: boolean
  authUrl?: string
} = {}) => {
  const vault = fakeVault(kind)
  const clock = { at: START }
  let opened: string | null = null
  let sayOpened: (() => void) | null = null
  const browserOpened = new Promise<void>((resolve) => {
    sayOpened = resolve
  })
  const openExternal = vi.fn(async (url: string) => {
    if (openFails) throw new Error('no browser')
    opened = url
    auth.read(url)
    sayOpened?.()
  })
  const identity = createIdentity({
    authUrl,
    deviceName: 'test computer',
    vault: vault.vault,
    dir,
    openExternal,
    fetch: (url, init) => fetch(url, init),
    now: () =>
      expiresAtOnce ? (clock.at += 3_600_000) : clock.at,
    ...(timeoutMs === undefined ? {} : { signInTimeoutMs: timeoutMs }),
  })
  const states: string[] = []
  identity.onChange((view) => states.push(view.state))
  return {
    identity,
    vault,
    clock,
    states,
    /** once the browser was told to open the page: the page's address */
    opened: async () => {
      await browserOpened
      return opened!
    },
  }
}

type Companion = Awaited<ReturnType<typeof companion>>

/** the browser comes back from the consent page — saying what it reads, where it says it */
const comeBack = async (
  redirect: string,
  params: Record<string, string>,
  acceptLanguage?: string,
) => {
  const url = new URL(redirect)
  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, value)
  }
  const response = await fetch(
    url,
    acceptLanguage === undefined ? {} : { headers: { 'accept-language': acceptLanguage } },
  )
  return { status: response.status, page: await response.text() }
}

/** the sign-in, played through: the browser opens the page and comes back with a code */
const signInByHand = async (of: Companion) => {
  const signingIn = of.identity.signIn()
  const page = new URL(await of.opened())
  const back = await comeBack(page.searchParams.get('redirect_uri')!, {
    code: 'the-code',
    state: page.searchParams.get('state')!,
  })
  expect(back.status).toBe(200)
  await expect(signingIn).resolves.toBeUndefined()
}

describe('the sign-in', () => {
  it('opens the consent page, and is signed in once the browser comes back', async () => {
    const { identity, vault, states, opened } = companion()
    await identity.restore()
    expect(identity.view).toEqual({ state: 'signed-out', why: 'never' })
    states.length = 0

    const signingIn = identity.signIn()
    const page = new URL(await opened())
    // the page is the auth server's, and says all a consent needs
    expect(`${page.origin}${page.pathname}`).toBe(
      `${auth.url}/auth/desktop/authorize`,
    )
    expect(page.searchParams.get('client_id')).toBe('ps-companion')
    expect(page.searchParams.get('device_name')).toBe('test computer')
    expect(page.searchParams.get('code_challenge_method')).toBe('S256')
    expect(page.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const state = page.searchParams.get('state')!
    const redirect = page.searchParams.get('redirect_uri')!
    expect(redirect).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/)
    expect(identity.view).toEqual({ state: 'signing-in' })
    // nothing is asked of the auth server before the browser comes back
    expect(auth.requests).toEqual([])

    const back = await comeBack(redirect, { code: 'the-code', state })
    expect(back.status).toBe(200)
    expect(back.page).toContain('This page can be closed.')

    await expect(signingIn).resolves.toBeUndefined()
    expect(identity.view).toEqual({ state: 'signed-in', user: me, sessionOnly: false })
    expect(states).toEqual(['signing-in', 'signed-in'])
    // the code was exchanged with the verifier only this companion knows —
    // the auth server checked its hash against the challenge
    expect(auth.requests).toEqual([
      {
        path: '/auth/desktop/token',
        body: {
          client_id: 'ps-companion',
          grant_type: 'authorization_code',
          code: 'the-code',
          code_verifier: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
          redirect_uri: redirect,
        },
      },
    ])
    // the credential is in the vault, who is signed in next to it
    expect(vault.stored()).toBe('credential-1')
    expect(await remembered()).toEqual(me)
    expect(await identity.session()).toEqual(me)
    // the token of the exchange is good for a while: nothing is asked again
    expect(await identity.token()).toEqual({
      token: 'token-1',
      expiresAt: START + 3_600_000,
    })
    expect(auth.requests).toHaveLength(1)
  })

  it('is not finished by a browser that comes back with another state', async () => {
    const { identity, opened } = companion()
    const signingIn = identity.signIn()
    const page = new URL(await opened())
    const redirect = page.searchParams.get('redirect_uri')!

    // another sign-in's answer, or a page that put the address together
    const stranger = await comeBack(redirect, {
      code: 'someone-elses',
      state: 'not-the-state-this-companion-made',
    })
    expect(stranger.status).toBe(400)
    expect(identity.view).toEqual({ state: 'signing-in' })
    expect(auth.requests).toEqual([])

    // the real one still finishes it
    const back = await comeBack(redirect, {
      code: 'the-code',
      state: page.searchParams.get('state')!,
    })
    expect(back.status).toBe(200)
    await expect(signingIn).resolves.toBeUndefined()
    expect(identity.view.state).toBe('signed-in')
  })

  it('has the companion say in its own language why the sign-in did not come to be', async () => {
    speak('de')
    await expect(companion({ openFails: true }).identity.signIn()).rejects.toThrow(
      'der Browser konnte nicht geöffnet werden: no browser',
    )
    speak('fr')
    await expect(companion({ openFails: true }).identity.signIn()).rejects.toThrow(
      'le navigateur n’a pas pu être ouvert: no browser',
    )
  })

  it('is over where the user did not allow it', async () => {
    const { identity, vault, states, opened } = companion()
    const signingIn = identity.signIn()
    const notAllowed = expect(signingIn).rejects.toThrow(
      'the sign-in was not allowed',
    )
    const page = new URL(await opened())
    const back = await comeBack(page.searchParams.get('redirect_uri')!, {
      error: 'access_denied',
      state: page.searchParams.get('state')!,
    })
    expect(back.status).toBe(200)
    await notAllowed
    expect(identity.view).toEqual({ state: 'signed-out', why: 'never' })
    expect(states).toEqual(['signing-in', 'signed-out'])
    expect(vault.stored()).toBeNull()
    await gone()
  })

  it('gives up when the browser does not come back in time', async () => {
    const { identity, opened } = companion({ timeoutMs: 80 })
    const signingIn = identity.signIn()
    await opened()
    await expect(signingIn).rejects.toThrow(
      'the sign-in was not finished in the browser',
    )
    expect(identity.view).toEqual({ state: 'signed-out', why: 'never' })
  })

  it('is not started where the browser cannot be opened', async () => {
    const { identity } = companion({ openFails: true })
    await expect(identity.signIn()).rejects.toThrow(
      'the browser could not be opened: no browser',
    )
    expect(identity.view).toEqual({ state: 'signed-out', why: 'never' })
  })

  it('is not finished where the auth server refuses the code', async () => {
    const { identity, vault, opened } = companion()
    const signingIn = identity.signIn()
    const refused = expect(signingIn).rejects.toThrow(
      'the sign-in was not completed: the auth server answered 400',
    )
    const page = new URL(await opened())
    // a code that was issued already, or none: the server takes none but its own
    auth.refuseCodes()
    await comeBack(page.searchParams.get('redirect_uri')!, {
      code: 'the-code',
      state: page.searchParams.get('state')!,
    })
    await refused
    expect(identity.view).toEqual({ state: 'signed-out', why: 'never' })
    expect(vault.stored()).toBeNull()
  })

  it('is signed in for the session only where nothing can be kept', async () => {
    const of = companion({ kind: 'none' })
    await signInByHand(of)
    expect(of.identity.view).toEqual({
      state: 'signed-in',
      user: me,
      sessionOnly: true,
    })
    // the vault was asked and kept nothing; no file says who is signed in
    expect(of.vault.saves).toEqual(['credential-1'])
    expect(of.vault.stored()).toBeNull()
    await gone()
    // the credential is good as long as the companion runs
    expect((await of.identity.token()).token).toBe('token-1')
  })
})

// The pages the browser is shown on its way back speak the browser's
// language — the first of the companion's on the list it sends with every
// request, English otherwise —, as the consent page before them was chosen.
describe('the pages the browser is shown', () => {
  /** the sign-in, while the browser is out: where it comes back to */
  const whileOut = async () => {
    const of = companion()
    const signingIn = of.identity.signIn()
    const page = new URL(await of.opened())
    return {
      ...of,
      signingIn,
      redirect: page.searchParams.get('redirect_uri')!,
      state: page.searchParams.get('state')!,
    }
  }

  it('takes the first of its languages on the browser’s list', () => {
    expect(firstLanguageOf('de-CH,de;q=0.9,en;q=0.8')).toBe('de')
    expect(firstLanguageOf('fr-CH,fr;q=0.9,en;q=0.8,*;q=0.5')).toBe('fr')
    expect(firstLanguageOf('gsw-CH, de;q=0.8')).toBe('de')
    // not any later one, and nothing where it names none of the four
    expect(firstLanguageOf('es, en;q=0.8, de;q=0.5')).toBe('en')
    expect(firstLanguageOf('*')).toBe('en')
    expect(firstLanguageOf('')).toBe('en')
  })

  it.each([
    ['de-CH,de;q=0.9,en;q=0.8', 'de', 'Diese Seite kann geschlossen werden.'],
    ['fr-CH,fr;q=0.9', 'fr', 'Cette page peut être fermée.'],
    ['it', 'it', 'Questa pagina può essere chiusa.'],
    // the first of the companion's on the list, not one further down
    ['es, en;q=0.8, de;q=0.5', 'en', 'This page can be closed.'],
    // what a browser that says nothing reads
    ['*', 'en', 'This page can be closed.'],
  ])('speaks what the browser asks for: “%s”', async (acceptLanguage, language, text) => {
    const { signingIn, redirect, state } = await whileOut()
    const back = await comeBack(redirect, { code: 'the-code', state }, acceptLanguage)
    expect(back.status).toBe(200)
    expect(back.page).toContain(`<html lang="${language}">`)
    expect(back.page).toContain(text)
    await expect(signingIn).resolves.toBeUndefined()
  })

  it('says in the browser’s language why it is not signed in — in German and in French', async () => {
    const { identity, signingIn, redirect, state } = await whileOut()

    // another address than the sign-in's
    const elsewhere = new URL(redirect)
    elsewhere.pathname = '/elsewhere'
    const lost = await comeBack(elsewhere.toString(), {}, 'de-CH,de;q=0.9')
    expect(lost.status).toBe(404)
    expect(lost.page).toContain('<html lang="de">')
    expect(lost.page).toContain('Diese Adresse dient nur der Anmeldung.')

    // another sign-in's answer, or a page that put the address together
    const stranger = await comeBack(
      redirect,
      { state: 'not-the-state-this-companion-made' },
      'de',
    )
    expect(stranger.status).toBe(400)
    expect(stranger.page).toContain(
      'Das ist nicht die Anmeldung, die gestartet wurde',
    )
    expect(stranger.page).toContain(
      'Schliesse diese Seite und starte im Begleiter erneut.',
    )
    expect(identity.view).toEqual({ state: 'signing-in' })

    // not allowed: the page is the browser's French; the notice the
    // companion keeps is its own language (English here)
    const notAllowed = expect(signingIn).rejects.toThrow(
      'the sign-in was not allowed',
    )
    const denied = await comeBack(
      redirect,
      { error: 'access_denied', state },
      'fr',
    )
    expect(denied.status).toBe(200)
    expect(denied.page).toContain('<html lang="fr">')
    expect(denied.page).toContain('Pas connecté')
    expect(denied.page).toContain(
      'La connexion n’a pas été autorisée. Ferme cette page et reviens au compagnon.',
    )
    await notAllowed
    await gone()
  })

  it('says in Italian that the browser came back without a code', async () => {
    const { signingIn, redirect, state } = await whileOut()
    const noCode = expect(signingIn).rejects.toThrow(
      'the browser came back without a code',
    )
    const back = await comeBack(redirect, { state }, 'it-CH,it;q=0.9')
    expect(back.status).toBe(400)
    expect(back.page).toContain('<html lang="it">')
    expect(back.page).toContain(
      'Il browser è tornato senza codice. Ricomincia nel compagno.',
    )
    await noCode
  })
})

describe('the token', () => {
  it('is taken anew two minutes before it expires', async () => {
    const of = companion()
    await signInByHand(of)
    const { identity, clock } = of
    expect((await identity.token()).token).toBe('token-1')
    expect(auth.requests).toHaveLength(1)

    // still good two minutes and a second before it expires
    clock.at = START + 3_600_000 - TOKEN_MARGIN_MS - 1_000
    expect((await identity.token()).token).toBe('token-1')
    expect(auth.requests).toHaveLength(1)

    // two minutes before: bought with the credential
    clock.at = START + 3_600_000 - TOKEN_MARGIN_MS
    expect(await identity.token()).toEqual({
      token: 'token-2',
      expiresAt: clock.at + 3_600_000,
    })
    expect(auth.requests.at(-1)).toEqual({
      path: '/auth/desktop/token',
      body: {
        client_id: 'ps-companion',
        grant_type: 'refresh_token',
        refresh_token: 'credential-1',
      },
    })
  })

  it('renews the credential with every token, and keeps the new one', async () => {
    const of = companion({ expiresAtOnce: true })
    await signInByHand(of)
    const { identity, vault } = of
    expect((await identity.token()).token).toBe('token-2')
    expect(vault.stored()).toBe('credential-2')
    expect(vault.saves).toEqual(['credential-1', 'credential-2'])
    // the one before is spent on the server
    expect((await identity.token()).token).toBe('token-3')
    expect(vault.stored()).toBe('credential-3')
  })

  it('is asked of everyone at the same time with one request', async () => {
    const of = companion({ expiresAtOnce: true })
    await signInByHand(of)
    const taken = await Promise.all([
      of.identity.token(),
      of.identity.token(),
      of.identity.token(),
    ])
    expect(taken.map((had) => had.token)).toEqual([
      'token-2',
      'token-2',
      'token-2',
    ])
    expect(
      auth.requests.filter(
        (request) => request.body.grant_type === 'refresh_token',
      ),
    ).toHaveLength(1)
  })

  it('is had for this session only where the vault will not keep the credential', async () => {
    const of = companion({ expiresAtOnce: true })
    await signInByHand(of)
    of.vault.refuse()
    expect((await of.identity.token()).token).toBe('token-2')
    expect(of.identity.view).toEqual({
      state: 'signed-in',
      user: me,
      sessionOnly: true,
    })
  })
})

describe('an account that changed', () => {
  it('is known by its new name after the next token', async () => {
    const of = companion({ expiresAtOnce: true })
    await signInByHand(of)
    auth.rename('Renamed')
    await of.identity.token()
    expect(of.identity.view).toEqual({
      state: 'signed-in',
      user: { ...me, name: 'Renamed' },
      sessionOnly: false,
    })
    expect(await remembered()).toEqual({ ...me, name: 'Renamed' })
  })
})

describe('a sign-in that ended', () => {
  it('is given up where the auth server refuses the credential', async () => {
    const of = companion({ expiresAtOnce: true })
    await signInByHand(of)
    // ended on the server: from the app's settings, by a password change
    auth.end()

    const taking = of.identity.token()
    await expect(taking).rejects.toBeInstanceOf(SignedOutError)
    await expect(taking).rejects.toThrow(signedOutWhy('ended'))
    expect(of.identity.view).toEqual({ state: 'signed-out', why: 'ended' })
    // nothing is kept of it
    expect(of.vault.stored()).toBeNull()
    await gone()
    await expect(of.identity.session()).rejects.toThrow(
      signedOutWhy('ended'),
    )
  })

  it('is kept where the auth server cannot be reached — asked again later', async () => {
    const of = companion({ expiresAtOnce: true })
    await signInByHand(of)
    expect((await of.identity.token()).token).toBe('token-2')

    auth.break('down')
    await expect(of.identity.token()).rejects.toThrow(
      'the auth server was not reached',
    )
    auth.break('broken')
    await expect(of.identity.token()).rejects.toThrow(
      'no token: the auth server answered 500',
    )
    expect(of.identity.view.state).toBe('signed-in')
    expect(of.vault.stored()).toBe('credential-2')

    // nothing was spent there: the same credential asks again
    auth.break('ok')
    expect((await of.identity.token()).token).toBe('token-3')
  })

  it('is said by name where nobody is signed in', async () => {
    const of = companion()
    await of.identity.restore()
    await expect(of.identity.session()).rejects.toThrow(
      signedOutWhy('never'),
    )
    await expect(of.identity.token()).rejects.toBeInstanceOf(SignedOutError)
  })
})

describe('signing out', () => {
  it('ends the sign-in here and on the server', async () => {
    const of = companion()
    await signInByHand(of)
    of.states.length = 0

    await of.identity.signOut()
    expect(of.identity.view).toEqual({
      state: 'signed-out',
      why: 'signed-out',
    })
    expect(of.states).toEqual(['signed-out'])
    expect(auth.requests.at(-1)).toEqual({
      path: '/auth/desktop/revoke',
      body: { client_id: 'ps-companion', token: 'credential-1' },
    })
    expect(of.vault.stored()).toBeNull()
    await gone()
    await expect(of.identity.token()).rejects.toThrow(
      signedOutWhy('signed-out'),
    )

    // the auth server is asked for nothing more
    const asked = auth.requests.length
    await expect(of.identity.token()).rejects.toBeInstanceOf(SignedOutError)
    expect(auth.requests).toHaveLength(asked)
  })

  it('is signed out where nobody was, without asking the server', async () => {
    const of = companion()
    await of.identity.restore()
    await of.identity.signOut()
    expect(of.identity.view).toEqual({
      state: 'signed-out',
      why: 'signed-out',
    })
    expect(auth.requests).toEqual([])
  })
})

describe('the sign-in the companion comes back to', () => {
  it('is taken from the vault, with the memory of who is signed in', async () => {
    const of = companion()
    // what the last run left
    of.vault.keep('credential-7')
    auth.admit('credential-7')
    await writeFile(identityFile(), JSON.stringify({ user: me }))

    await of.identity.restore()
    expect(of.identity.view).toEqual({
      state: 'signed-in',
      user: me,
      sessionOnly: false,
    })
    // the auth server was not asked: a token is bought when one is needed
    expect(auth.requests).toEqual([])
    expect((await of.identity.token()).token).toBe('token-1')
    expect(auth.requests.at(-1)?.body).toMatchObject({
      refresh_token: 'credential-7',
    })
    // renewed, and kept
    expect(of.vault.stored()).toBe('credential-1')
  })

  it('is nobody’s where the vault is empty', async () => {
    const of = companion()
    await of.identity.restore()
    expect(of.identity.view).toEqual({ state: 'signed-out', why: 'never' })
  })

  it('is signed out again where the memory of whose it is went', async () => {
    const of = companion()
    of.vault.keep('credential-7')
    await of.identity.restore()
    expect(of.identity.view).toEqual({ state: 'signed-out', why: 'never' })
    // a credential alone is no sign-in: it is dropped
    expect(of.vault.stored()).toBeNull()
  })

  it('is signed out again where no key of this computer reads it', async () => {
    const of = companion()
    of.vault.keep('credential-7')
    of.vault.lose()
    await writeFile(identityFile(), JSON.stringify({ user: me }))
    await of.identity.restore()
    expect(of.identity.view).toEqual({
      state: 'signed-out',
      why: 'unreadable',
    })
    expect(of.vault.stored()).toBeNull()
    await gone()
  })
})

describe('the auth server’s address', () => {
  it('is https, or this computer', () => {
    const make = (authUrl: string) =>
      createIdentity({
        authUrl,
        deviceName: 'test computer',
        vault: fakeVault().vault,
        dir,
        openExternal: async () => undefined,
        fetch: (url, init) => fetch(url, init),
      })
    for (const refused of [
      'http://auth.example.com',
      'ftp://localhost',
      'http://user:secret@localhost:3003',
    ]) {
      expect(() => make(refused), refused).toThrow('must be https')
    }
    for (const taken of [
      'https://auth.example.com',
      'http://localhost:3003',
      'http://127.0.0.1:3003',
    ]) {
      expect(make(taken).view, taken).toEqual({
        state: 'signed-out',
        why: 'never',
      })
    }
  })
})
