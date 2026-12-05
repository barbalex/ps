import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  firstLanguageOf,
  inLanguage,
  signedOutWhy,
  type InLanguages,
  type Language,
} from './state.ts'
import type { Vault } from './vault.ts'

/**
 * Who the companion is signed in as, and the token its requests carry —
 * local-postgis-sync-proposal.md, §8.
 *
 * The sign-in is the browser's (backend/auth/desktopSignInCore.mjs): signIn
 * opens the auth server's consent page, waits on this computer's loopback
 * address for the answer, and exchanges the code it brings for the hour's
 * token and the companion's device credential. The credential lives in the
 * vault (vault.ts); every token is bought with it, and each time the auth
 * server hands a new one.
 *
 * Without Electron, so that a test can open no browser, reach no server and
 * keep nothing: `openExternal`, `fetch`, the vault and the clock are given.
 * index.ts binds them to the real ones.
 */

/** the one client the auth server knows for a companion */
export const CLIENT_ID = 'ps-companion'
/** how long the browser has to finish the sign-in */
export const SIGN_IN_TIMEOUT_MS = 5 * 60_000
/** a token is taken anew this long before it expires */
export const TOKEN_MARGIN_MS = 2 * 60_000
/** how long a request to the auth server may take */
export const REQUEST_TIMEOUT_MS = 15_000

export type User = { id: string; email: string; name: string }

/** the token the shapes and PostgREST take, and when it stops being good */
export type Token = { token: string; expiresAt: number }

export type SignedOutWhy =
  /** nobody signed in on this computer */
  | 'never'
  /** the user signed out here */
  | 'signed-out'
  /** ended on the server: from the app's settings, by a password change, or ninety days without use */
  | 'ended'
  /** a credential was kept, and no key of this computer reads it */
  | 'unreadable'

export type IdentityState =
  | { state: 'signed-out'; why: SignedOutWhy }
  /** the browser is open on the consent page, or is about to be */
  | { state: 'signing-in' }
  /**
   * Signed in. For this session only where nothing could be kept: the
   * companion is signed out again when it ends.
   */
  | { state: 'signed-in'; user: User; sessionOnly: boolean }

/** asked of a companion that is signed out */
export class SignedOutError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SignedOutError'
  }
}

export type Identity = {
  readonly view: IdentityState
  /** tells whenever the view changed */
  onChange(listener: (view: IdentityState) => void): () => void
  /** what the vault and the last sign-in left, if anything: at the start of the companion */
  restore(): Promise<void>
  /**
   * Opens the browser for the sign-in; resolved once the companion is signed
   * in. Rejected when the browser could not be opened, the sign-in was not
   * allowed, or was not finished in time.
   */
  signIn(): Promise<void>
  /** ends this companion's sign-in — here, and on the server. What is on disk stays */
  signOut(): Promise<void>
  /** who is signed in; throws SignedOutError where nobody is */
  session(): Promise<User>
  /**
   * The token the shapes and PostgREST take, good for a while. Throws
   * SignedOutError where the sign-in ended — the caller gives up —, and
   * another error where the auth server was not reached: that one is tried
   * again later.
   */
  token(): Promise<Token>
}

export type IdentityOptions = {
  /** the auth server (PS_AUTH_URL): https, or http on this computer */
  authUrl: string
  /** what the computer says it is — said to the user on the consent page */
  deviceName: string
  vault: Vault
  /** where who is signed in is remembered — nothing secret */
  dir: string
  openExternal(url: string): Promise<unknown>
  fetch(url: string, init: RequestInit): Promise<Response>
  now?(): number
  /** the loopback port the browser is sent back to; any free one by default */
  port?: number
  signInTimeoutMs?: number
}

/** what the auth server answers a code or a credential with */
type Granted = {
  access_token: string
  expires_in: number
  refresh_token: string
  user: User | null
}

type Answer = { ok: boolean; status: number; body: unknown }

/** what the browser's return brought: a code, or why there is none */
type Reply = { code: string } | { problem: string }

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

/**
 * What the sign-in says when it did not come to be — the notice the window
 * shows (App.tsx). The auth server's and the browser's own words pass as
 * they came. Said in the language the process speaks (state.ts).
 */
const said = {
  browserNotOpened: {
    en: (why: string) => `the browser could not be opened: ${why}`,
    de: (why: string) => `der Browser konnte nicht geöffnet werden: ${why}`,
    fr: (why: string) => `le navigateur n’a pas pu être ouvert: ${why}`,
    it: (why: string) => `non è stato possibile aprire il browser: ${why}`,
  } satisfies InLanguages<(why: string) => string>,
  notFinished: {
    en: 'the sign-in was not finished in the browser',
    de: 'die Anmeldung wurde im Browser nicht abgeschlossen',
    fr: 'la connexion n’a pas été terminée dans le navigateur',
    it: 'l’accesso non è stato completato nel browser',
  } satisfies InLanguages,
  notAllowed: {
    en: 'the sign-in was not allowed',
    de: 'die Anmeldung wurde nicht erlaubt',
    fr: 'la connexion n’a pas été autorisée',
    it: 'l’accesso non è stato consentito',
  } satisfies InLanguages,
  serverSaid: {
    en: (what: string) => `the auth server said: ${what}`,
    de: (what: string) => `der Authentifizierungsserver sagte: ${what}`,
    fr: (what: string) => `le serveur d’authentification a dit: ${what}`,
    it: (what: string) => `il server di autenticazione ha detto: ${what}`,
  } satisfies InLanguages<(what: string) => string>,
  noCode: {
    en: 'the browser came back without a code',
    de: 'der Browser kam ohne Code zurück',
    fr: 'le navigateur est revenu sans code',
    it: 'il browser è tornato senza codice',
  } satisfies InLanguages,
  notCompleted: {
    en: (status: number) =>
      `the sign-in was not completed: the auth server answered ${status}`,
    de: (status: number) =>
      `die Anmeldung wurde nicht abgeschlossen: der Authentifizierungsserver antwortete ${status}`,
    fr: (status: number) =>
      `la connexion n’a pas été terminée: le serveur d’authentification a répondu ${status}`,
    it: (status: number) =>
      `l’accesso non è stato completato: il server di autenticazione ha risposto ${status}`,
  } satisfies InLanguages<(status: number) => string>,
  noToken: {
    en: 'the auth server gave no token',
    de: 'der Authentifizierungsserver gab kein Token',
    fr: 'le serveur d’authentification n’a pas donné de jeton',
    it: 'il server di autenticazione non ha dato alcun token',
  } satisfies InLanguages,
  notWho: {
    en: 'the auth server said not who is signed in',
    de: 'der Authentifizierungsserver sagte nicht, wer angemeldet ist',
    fr: 'le serveur d’authentification n’a pas dit qui est connecté',
    it: 'il server di autenticazione non ha detto chi è connesso',
  } satisfies InLanguages,
  notReached: {
    en: (why: string) => `the auth server was not reached: ${why}`,
    de: (why: string) => `der Authentifizierungsserver wurde nicht erreicht: ${why}`,
    fr: (why: string) => `le serveur d’authentification n’a pas été atteint: ${why}`,
    it: (why: string) =>
      `il server di autenticazione non è stato raggiunto: ${why}`,
  } satisfies InLanguages<(why: string) => string>,
}

const isUser = (value: unknown): value is User => {
  if (typeof value !== 'object' || value === null) return false
  const { id, email, name } = value as Partial<User>
  return (
    typeof id === 'string' &&
    typeof email === 'string' &&
    typeof name === 'string'
  )
}

const grantedOf = (body: unknown): Granted => {
  if (typeof body !== 'object' || body === null) {
    throw new Error(inLanguage(said.noToken))
  }
  const { access_token, expires_in, refresh_token, user } = body as Record<
    string,
    unknown
  >
  if (typeof access_token !== 'string' || typeof refresh_token !== 'string') {
    throw new Error(inLanguage(said.noToken))
  }
  return {
    access_token,
    expires_in: typeof expires_in === 'number' ? expires_in : 3600,
    refresh_token,
    user: isUser(user) ? user : null,
  }
}

const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

/** the page the browser is left on: it carries nothing but its own style, and speaks the browser's language */
const page = (language: Language, title: string, text: string) => `<!doctype html>
<html lang="${language}">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(title)}</title>
  </head>
  <body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f6f8fb;color:#1f2937;margin:0;padding:24px;">
    <main style="max-width:480px;margin:0 auto;background:white;border:1px solid #dbe1ea;border-radius:12px;padding:24px;">
      <h1 style="margin:0 0 8px;font-size:20px;">${escapeHtml(title)}</h1>
      <p style="margin:0;line-height:1.5;">${escapeHtml(text)}</p>
    </main>
  </body>
</html>`

/** a page's words, in every language */
type PageWords = { title: InLanguages; text: InLanguages }

/**
 * What the browser is shown on its way back — in the browser's own language,
 * as it names it for every page (Accept-Language): the first of the
 * companion's on its list, English otherwise, as the consent page before it
 * was chosen (desktopSignInCore.mjs).
 */
const PAGES = {
  notFound: {
    title: {
      en: 'Not found',
      de: 'Nicht gefunden',
      fr: 'Introuvable',
      it: 'Non trovato',
    },
    text: {
      en: 'This address serves the sign-in only.',
      de: 'Diese Adresse dient nur der Anmeldung.',
      fr: 'Cette adresse ne sert qu’à la connexion.',
      it: 'Questo indirizzo serve solo all’accesso.',
    },
  },
  notThisSignIn: {
    title: {
      en: 'This is not the sign-in that was started',
      de: 'Das ist nicht die Anmeldung, die gestartet wurde',
      fr: 'Ce n’est pas la connexion qui a été commencée',
      it: 'Questa non è l’accesso che è stato avviato',
    },
    text: {
      en: 'Close this page and start again in the companion.',
      de: 'Schliesse diese Seite und starte im Begleiter erneut.',
      fr: 'Ferme cette page et recommence dans le compagnon.',
      it: 'Chiudi questa pagina e ricomincia nel compagno.',
    },
  },
  notAllowed: {
    title: {
      en: 'Not signed in',
      de: 'Nicht angemeldet',
      fr: 'Pas connecté',
      it: 'Non connesso',
    },
    text: {
      en: 'The sign-in was not allowed. Close this page and go back to the companion.',
      de: 'Die Anmeldung wurde nicht erlaubt. Schliesse diese Seite und kehre zum Begleiter zurück.',
      fr: 'La connexion n’a pas été autorisée. Ferme cette page et reviens au compagnon.',
      it: 'L’accesso non è stato consentito. Chiudi questa pagina e torna al compagno.',
    },
  },
  noCode: {
    title: {
      en: 'Not signed in',
      de: 'Nicht angemeldet',
      fr: 'Pas connecté',
      it: 'Non connesso',
    },
    text: {
      en: 'The browser came back without a code. Start again in the companion.',
      de: 'Der Browser kam ohne Code zurück. Starte im Begleiter erneut.',
      fr: 'Le navigateur est revenu sans code. Recommence dans le compagnon.',
      it: 'Il browser è tornato senza codice. Ricomincia nel compagno.',
    },
  },
  done: {
    title: {
      en: 'The companion has what it needs',
      de: 'Der Begleiter hat, was er braucht',
      fr: 'Le compagnon a ce qu’il lui faut',
      it: 'Il compagno ha ciò che gli serve',
    },
    text: {
      en: 'This page can be closed.',
      de: 'Diese Seite kann geschlossen werden.',
      fr: 'Cette page peut être fermée.',
      it: 'Questa pagina può essere chiusa.',
    },
  },
} satisfies Record<string, PageWords>

const show = (
  response: ServerResponse,
  status: number,
  language: Language,
  words: PageWords,
) => {
  response.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
  })
  response.end(page(language, words.title[language], words.text[language]))
}

const close = (server: Server) => {
  server.close()
  server.closeAllConnections()
}

/**
 * Listens once for the browser's return. The first request on /callback
 * with the right state is the answer; a wrong state is turned away, and
 * nothing else is read.
 */
const waitForReply = (
  server: Server,
  expectedState: string,
  timeoutMs: number,
): Promise<Reply> =>
  new Promise((resolve) => {
    let done = false
    const finish = (reply: Reply) => {
      if (done) return
      done = true
      clearTimeout(timer)
      close(server)
      resolve(reply)
    }
    const timer = setTimeout(
      () => finish({ problem: inLanguage(said.notFinished) }),
      timeoutMs,
    )
    server.on('request', (request, response) => {
      // the browser's language, as the consent page before it took it
      const language = firstLanguageOf(
        String(request.headers['accept-language'] ?? ''),
      )
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (url.pathname !== '/callback') {
        show(response, 404, language, PAGES.notFound)
        return
      }
      if (url.searchParams.get('state') !== expectedState) {
        show(response, 400, language, PAGES.notThisSignIn)
        return
      }
      const error = url.searchParams.get('error')
      const code = url.searchParams.get('code')
      if (error !== null) {
        show(response, 200, language, PAGES.notAllowed)
        finish({
          problem:
            error === 'access_denied' ?
              inLanguage(said.notAllowed)
            : inLanguage(said.serverSaid)(error),
        })
        return
      }
      if (code === null) {
        show(response, 400, language, PAGES.noCode)
        finish({ problem: inLanguage(said.noCode) })
        return
      }
      show(response, 200, language, PAGES.done)
      finish({ code })
    })
  })

export const createIdentity = ({
  authUrl,
  deviceName,
  vault,
  dir,
  openExternal,
  fetch,
  now = Date.now,
  port = 0,
  signInTimeoutMs = SIGN_IN_TIMEOUT_MS,
}: IdentityOptions): Identity => {
  const base = new URL(authUrl)
  if (
    (base.protocol !== 'https:' && base.protocol !== 'http:') ||
    (base.protocol === 'http:' && !LOOPBACK.has(base.hostname)) ||
    base.username !== '' ||
    base.password !== ''
  ) {
    throw new Error(
      `the auth server's address must be https, or http on this computer: ${authUrl}`,
    )
  }
  const identityFile = join(dir, 'identity.json')

  let state: IdentityState = { state: 'signed-out', why: 'never' }
  /** the device credential: in the vault, and here while the companion runs */
  let credential: string | null = null
  let user: User | null = null
  let sessionOnly = false
  let token: Token | null = null
  /** one request for all who ask at the same time: the credential changes with every one */
  let refreshing: Promise<Token> | null = null
  let signingIn: Promise<void> | null = null
  /** changes with every sign-out: what was asked for before is not good after */
  let generation = 0
  const listeners = new Set<(view: IdentityState) => void>()

  const set = (next: IdentityState) => {
    state = next
    for (const listener of [...listeners]) listener(next)
  }
  const signedOut = (why: SignedOutWhy) => set({ state: 'signed-out', why })
  const signedOutNow = () =>
    new SignedOutError(
      signedOutWhy(state.state === 'signed-out' ? state.why : 'signed-out'),
    )

  const post = async (path: string, body: unknown): Promise<Answer> => {
    let response: Response
    try {
      response = await fetch(new URL(path, base).toString(), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch (error) {
      throw new Error(
        inLanguage(said.notReached)(messageOf(error)),
        {
          cause: error,
        },
      )
    }
    const text = await response.text()
    return {
      ok: response.ok,
      status: response.status,
      body: (() => {
        try {
          return JSON.parse(text)
        } catch {
          // no JSON: the status says enough
          return null
        }
      })(),
    }
  }

  /** a credential the auth server just handed: in the vault — or for this session only, where nothing can be kept */
  const keep = async (next: string) => {
    const stored = await vault.save(next)
    credential = next
    sessionOnly = vault.kind === 'none' || !stored
  }
  const forget = async () => {
    credential = null
    token = null
    await vault.clear()
    await rm(identityFile, { force: true })
  }
  /** who is signed in, for the next start: the credential alone does not say */
  const remember = async () => {
    if (user === null || sessionOnly) return
    try {
      await mkdir(dir, { recursive: true })
      await writeFile(
        `${identityFile}.tmp`,
        `${JSON.stringify({ user }, null, 2)}\n`,
      )
      await rename(`${identityFile}.tmp`, identityFile)
    } catch {
      // a convenience: the credential is the sign-in
    }
  }

  /**
   * Buys a token with the credential. The auth server hands a new credential
   * with every token — it is kept before the token is handed on, and the one
   * before stays good for ten minutes (desktopSignInCore.mjs): a companion
   * that ends in between asks again with it.
   */
  const refresh = async (): Promise<Token> => {
    if (credential === null || user === null) throw signedOutNow()
    const mine = generation
    const withIt = credential
    const answer = await post('/auth/desktop/token', {
      client_id: CLIENT_ID,
      grant_type: 'refresh_token',
      refresh_token: withIt,
    })
    if (mine !== generation) throw signedOutNow()
    if (!answer.ok) {
      const body = answer.body as { error?: unknown } | null
      if (answer.status === 400 && body?.error === 'invalid_grant') {
        // ended on the server: from the app's settings, by a password change, or ninety days without use
        await forget()
        user = null
        sessionOnly = false
        signedOut('ended')
        throw new SignedOutError(signedOutWhy('ended'))
      }
      throw new Error(
        `no token: the auth server answered ${answer.status} ${JSON.stringify(answer.body ?? '').slice(0, 200)}`,
      )
    }
    const granted = grantedOf(answer.body)
    await keep(granted.refresh_token)
    token = {
      token: granted.access_token,
      expiresAt: now() + granted.expires_in * 1000,
    }
    // told where something changed: the account's name or address since the
    // sign-in — or that nothing could be kept of the credential
    const renamed =
      granted.user !== null &&
      JSON.stringify(granted.user) !== JSON.stringify(user)
    if (granted.user !== null && renamed) user = granted.user
    const shown = state.state === 'signed-in' ? state : null
    if (renamed || shown === null || shown.sessionOnly !== sessionOnly) {
      if (renamed) await remember()
      set({ state: 'signed-in', user, sessionOnly })
    }
    return token
  }

  const signInNow = async () => {
    const before: SignedOutWhy =
      state.state === 'signed-out' ? state.why : 'never'
    set({ state: 'signing-in' })
    const own = randomBytes(24).toString('base64url')
    const verifier = randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')

    // this computer's address, any free port: the code never leaves it
    const listening = await new Promise<Server>((resolve, reject) => {
      const server = createServer()
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => resolve(server))
    })
    const address = listening.address()
    const redirectUri = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}/callback`
    const reply = waitForReply(listening, own, signInTimeoutMs)

    const authorize = new URL('/auth/desktop/authorize', base)
    authorize.search = new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: redirectUri,
      state: own,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      device_name: deviceName,
    }).toString()
    const gaveUp = async (error: unknown): Promise<never> => {
      close(listening)
      signedOut(before)
      throw error instanceof Error ? error : new Error(String(error))
    }
    try {
      await openExternal(authorize.toString())
    } catch (error) {
      return gaveUp(
        new Error(inLanguage(said.browserNotOpened)(messageOf(error))),
      )
    }
    const answer = await reply
    if ('problem' in answer) return gaveUp(new Error(answer.problem))

    let granted: Answer
    try {
      granted = await post('/auth/desktop/token', {
        client_id: CLIENT_ID,
        grant_type: 'authorization_code',
        code: answer.code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
      })
    } catch (error) {
      return gaveUp(error)
    }
    if (!granted.ok) {
      return gaveUp(
        new Error(inLanguage(said.notCompleted)(granted.status)),
      )
    }
    let bought: Granted
    try {
      bought = grantedOf(granted.body)
    } catch (error) {
      return gaveUp(error)
    }
    if (bought.user === null) {
      return gaveUp(new Error(inLanguage(said.notWho)))
    }
    await keep(bought.refresh_token)
    user = bought.user
    token = {
      token: bought.access_token,
      expiresAt: now() + bought.expires_in * 1000,
    }
    await remember()
    set({ state: 'signed-in', user, sessionOnly })
  }

  return {
    get view() {
      return state
    },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async restore() {
      const loaded = await vault.load()
      if (loaded === null) {
        signedOut('never')
        return
      }
      if ('unreadable' in loaded) {
        // the operating system's key changed: what is kept is nothing now
        await forget()
        user = null
        signedOut('unreadable')
        return
      }
      const remembered = await readFile(identityFile, 'utf8')
        .then((text) => {
          const value = JSON.parse(text) as { user?: unknown }
          return isUser(value.user) ? value.user : null
        })
        .catch(() => null)
      if (remembered === null) {
        // a credential without the memory of whose it is is no sign-in
        await forget()
        signedOut('never')
        return
      }
      credential = loaded.credential
      user = remembered
      sessionOnly = false
      set({ state: 'signed-in', user, sessionOnly: false })
    },
    signIn() {
      if (state.state === 'signed-in') return Promise.resolve()
      signingIn ??= signInNow().finally(() => {
        signingIn = null
      })
      return signingIn
    },
    async signOut() {
      const had = credential
      generation += 1
      await forget()
      user = null
      sessionOnly = false
      signedOut('signed-out')
      // ended on the server too; where it is not reached it ends by itself —
      // unused for ninety days
      if (had !== null) {
        await post('/auth/desktop/revoke', {
          client_id: CLIENT_ID,
          token: had,
        }).catch(() => undefined)
      }
    },
    async session() {
      if (state.state !== 'signed-in' || user === null) throw signedOutNow()
      return user
    },
    async token() {
      if (state.state !== 'signed-in') throw signedOutNow()
      if (token !== null && now() < token.expiresAt - TOKEN_MARGIN_MS) {
        return token
      }
      refreshing ??= refresh().finally(() => {
        refreshing = null
      })
      return refreshing
    },
  }
}
