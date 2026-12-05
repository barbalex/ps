// The sign-in of the desktop companions (local-postgis-sync-proposal.md, §8):
// an authorization code with PKCE and state, sent to the companion on its own
// machine, and exchanged without any client secret for the token PostgREST
// and Electric take and for a device credential. The credential is renewed on
// every use, is stored hashed, and ends with a revocation, a password change
// or ninety days without use.
//
// This is the flow itself. Nothing here needs Express or a pool: the store
// runs on anything with `query` (PGlite in the tests), and the service
// answers requests described as plain objects with fetch Responses.
// desktopSignIn.mjs gives it HTTP. Server only.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

import { postgrestTokenLifetimeSeconds } from './postgrestToken.mjs'

/** the one client this flow knows: a companion has no secret to prove it by */
export const CLIENT_ID = 'ps-companion'
/** how long a companion has to complete its sign-in */
export const CODE_LIFETIME_SECONDS = 60
/** how long the credential before a renewal is still good */
export const PREVIOUS_GOOD_FOR_SECONDS = 10 * 60
/** a companion that asked for no token for this long signs in again */
export const UNUSED_FOR_SECONDS = 90 * 24 * 60 * 60
/** beyond this a companion's name is not a name */
const DEVICE_NAME_MAX_CHARACTERS = 60
/** the path every companion is called back on; the port is its own */
const CALLBACK_PATH = '/callback'
const LOOPBACK_HOSTS = ['127.0.0.1', '[::1]']
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** 32 random bytes as base64url: a code, a credential, a PKCE challenge */
const SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/

// ─── What a companion sends ────────────────────────────────────────────────

/**
 * The address a companion is called back on: http, a loopback address, any
 * port, the path /callback (RFC 8252, §7.3). Nothing else — a code must never
 * leave the computer that asked for it.
 */
export const isValidRedirectUri = (value) => {
  if (typeof value !== 'string' || value.length > 100) return false
  let url
  try {
    url = new URL(value)
  } catch {
    return false
  }
  return (
    url.protocol === 'http:' &&
    LOOPBACK_HOSTS.includes(url.hostname) &&
    url.port !== '' &&
    url.pathname === CALLBACK_PATH &&
    url.search === '' &&
    url.hash === '' &&
    url.username === '' &&
    url.password === ''
  )
}

/** the companion's own unguessable value, which it gets back: proof that the answer is to its request */
const isValidState = (value) =>
  typeof value === 'string' && /^[A-Za-z0-9._~-]{16,256}$/.test(value)

/** RFC 7636 allows 43 to 128 characters of this alphabet; the companion sends 43 */
const isValidVerifier = (value) =>
  typeof value === 'string' && /^[A-Za-z0-9._~-]{43,128}$/.test(value)

const isSecret = (value) =>
  typeof value === 'string' && SECRET_PATTERN.test(value)

/**
 * The name a companion gives itself, which the user is shown as what the
 * computer says it is: a line break or a tab between words is a space, every
 * other control character out (a bidi override in a name would pass for
 * another one), one space between words, sixty characters.
 */
export const cleanDeviceName = (value) => {
  if (typeof value !== 'string') return null
  const name = value
    .replace(/\s+/g, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
  return name.length > 0 && name.length <= DEVICE_NAME_MAX_CHARACTERS ?
      name
    : null
}

/**
 * What a companion asks with: each parameter once, and each as it has to be.
 * Null when anything about it is off — then there is nothing to answer but no.
 */
export const parseAuthorizeRequest = (searchParams) => {
  const single = (name) => {
    const values = searchParams.getAll(name)
    return values.length === 1 ? values[0] : null
  }
  if (
    single('client_id') !== CLIENT_ID ||
    single('code_challenge_method') !== 'S256'
  )
    return null
  const redirectUri = single('redirect_uri')
  const state = single('state')
  const codeChallenge = single('code_challenge')
  const deviceName = cleanDeviceName(single('device_name'))
  if (!(
    isValidRedirectUri(redirectUri) &&
    isValidState(state) &&
    isSecret(codeChallenge) &&
    deviceName
  ))
    return null
  return { redirectUri, state, codeChallenge, deviceName }
}

/** the same request, in the one form it is passed on in */
const authorizeQuery = (asked) =>
  new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: asked.redirectUri,
    state: asked.state,
    code_challenge: asked.codeChallenge,
    code_challenge_method: 'S256',
    device_name: asked.deviceName,
  }).toString()

/**
 * The request comes from a page this server sent. Every browser since 2023
 * says where a request comes from in `Sec-Fetch-Site`, which no page of
 * another site can bend: where it is sent, it decides — the page is this
 * server's own, so "same-origin" is what its form says, and nothing else. A
 * browser that sends none is held to the origin it names for the page. An
 * origin that is named and is another's refuses the answer in any case.
 *
 * Found with a real browser, after the tests had passed on requests made by
 * hand: under a policy of no referrer a browser names no origin for a form's
 * POST — it says "null" —, so these pages send another (Responses). Behind
 * all of it stands the page's own secret, the code in its form, which a page
 * of another site cannot know.
 */
export const isSameSite = ({ url, headers }) => {
  // "null": the browser names none
  const named =
    typeof headers.origin === 'string' && headers.origin !== 'null' ?
      headers.origin
    : null
  if (named !== null) {
    try {
      if (new URL(named).host !== new URL(url).host) return false
    } catch {
      return false
    }
  }
  if (headers['sec-fetch-site'] !== undefined) {
    return headers['sec-fetch-site'] === 'same-origin'
  }
  return named !== null
}

// ─── Codes and credentials ─────────────────────────────────────────────────

const sha256 = (text) => createHash('sha256').update(text).digest()

export const newSecret = () => randomBytes(32).toString('base64url')

/** what is kept of a code or a credential: never the thing itself */
export const hashOf = (secret) => sha256(secret).toString('base64url')

/** S256: the hash of the verifier is the challenge (RFC 7636, §4.6) */
const matchesChallenge = (verifier, challenge) =>
  isValidVerifier(verifier) &&
  isSecret(challenge) &&
  timingSafeEqual(sha256(verifier), Buffer.from(challenge, 'base64url'))

/** a code against the hash that was kept of it */
const isTheSecret = (secret, hash) =>
  isSecret(secret) &&
  isSecret(hash) &&
  timingSafeEqual(sha256(secret), Buffer.from(hash, 'base64url'))

// ─── The store ─────────────────────────────────────────────────────────────

/**
 * The companions of every account, and the sign-ins waiting to be completed.
 * One row is first the one, then the other.
 * @param {{
 *   query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }>,
 *   codeLifetimeSeconds?: number,
 *   previousGoodForSeconds?: number,
 *   unusedForSeconds?: number,
 * }} options
 */
export const createDesktopSignInStore = ({
  query,
  codeLifetimeSeconds = CODE_LIFETIME_SECONDS,
  previousGoodForSeconds = PREVIOUS_GOOD_FOR_SECONDS,
  unusedForSeconds = UNUSED_FOR_SECONDS,
}) => ({
  /** a sign-in begins: the row keeps the code's hash until the companion exchanges it */
  async begin({ userId, name, codeHash, codeChallenge, redirectUri }) {
    // the beginnings nobody completed are dropped after a day
    await query(
      `DELETE FROM auth_desktop_devices
       WHERE credential_hash IS NULL AND code_expires_at < now() - interval '1 day'`,
    )
    const { rows } = await query(
      `INSERT INTO auth_desktop_devices
         (user_id, name, code_hash, code_challenge, redirect_uri, code_expires_at)
       VALUES ($1::uuid, $2, $3, $4, $5, now() + make_interval(secs => $6::float8))
       RETURNING device_id AS "deviceId"`,
      [userId, name, codeHash, codeChallenge, redirectUri, codeLifetimeSeconds],
    )
    return rows[0].deviceId
  },

  /** the sign-in that waits on a device, while its code is still good */
  async pending(deviceId) {
    if (typeof deviceId !== 'string' || !UUID_PATTERN.test(deviceId))
      return null
    const { rows } = await query(
      `SELECT device_id AS "deviceId", user_id AS "userId", code_hash AS "codeHash",
              redirect_uri AS "redirectUri", code_expires_at > now() AS "open"
       FROM auth_desktop_devices
       WHERE device_id = $1::uuid AND code_hash IS NOT NULL AND revoked_at IS NULL`,
      [deviceId],
    )
    return rows[0] ?? null
  },

  /** the user did not allow it: the sign-in is forgotten */
  async cancel(deviceId) {
    await query(
      `DELETE FROM auth_desktop_devices
       WHERE device_id = $1::uuid AND credential_hash IS NULL`,
      [deviceId],
    )
  },

  /**
   * The code becomes a credential: once, within its minute, to the verifier
   * it was issued for and the address it was issued to. Null for every
   * failure — the answer is the same whether the code exists or not.
   */
  async complete({ codeHash, verifier, redirectUri }) {
    const { rows } = await query(
      `SELECT device_id AS "deviceId", user_id AS "userId", code_challenge AS "codeChallenge",
              redirect_uri AS "redirectUri", code_expires_at > now() AS "open"
       FROM auth_desktop_devices
       WHERE code_hash = $1`,
      [codeHash],
    )
    const waiting = rows[0]
    if (
      !waiting ||
      !waiting.open ||
      waiting.redirectUri !== redirectUri ||
      !matchesChallenge(verifier, waiting.codeChallenge)
    )
      return null
    const credential = newSecret()
    const { rows: renewed } = await query(
      `UPDATE auth_desktop_devices
       SET credential_hash = $2, previous_hash = NULL, rotated_at = NULL, last_used_at = now(),
           code_hash = NULL, code_challenge = NULL, redirect_uri = NULL, code_expires_at = NULL
       WHERE device_id = $1::uuid AND code_hash = $3 AND revoked_at IS NULL
       RETURNING device_id`,
      [waiting.deviceId, hashOf(credential), codeHash],
    )
    // used meanwhile: this exchange came second
    if (renewed.length === 0) return null
    return {
      deviceId: waiting.deviceId,
      userId: waiting.userId,
      credential,
    }
  },

  /**
   * The companion a credential belongs to. The current one, or the one before
   * the last renewal within its ten minutes; neither one after a revocation
   * or ninety days without use.
   */
  async findByCredential(credentialHash) {
    const { rows } = await query(
      `SELECT device_id AS "deviceId", user_id AS "userId", name,
              revoked_at IS NOT NULL AS "revoked",
              COALESCE(last_used_at, created_at) > now() - make_interval(secs => $2::float8) AS "in_use",
              previous_hash = $1 AS "previous",
              rotated_at > now() - make_interval(secs => $3::float8) AS "in_grace"
       FROM auth_desktop_devices
       WHERE credential_hash = $1
          OR (previous_hash = $1 AND rotated_at > now() - make_interval(secs => $3::float8))`,
      [credentialHash, unusedForSeconds, previousGoodForSeconds],
    )
    const device = rows[0]
    if (!device || device.revoked || !device.in_use) return null
    // a credential before the last renewal is good within its ten minutes only
    if (device.previous && !device.in_grace) return null
    return {
      deviceId: device.deviceId,
      userId: device.userId,
      name: device.name,
    }
  },

  /** the credential becomes the one before it; false when the companion was ended meanwhile */
  async renew(deviceId, credentialHash) {
    const { rows } = await query(
      `UPDATE auth_desktop_devices
       SET previous_hash = credential_hash, credential_hash = $2, rotated_at = now(), last_used_at = now()
       WHERE device_id = $1::uuid AND revoked_at IS NULL
       RETURNING device_id`,
      [deviceId, credentialHash],
    )
    return rows.length > 0
  },

  /** ends the companion a credential belongs to, current or just replaced */
  async revokeByCredential(credentialHash) {
    await query(
      `UPDATE auth_desktop_devices SET revoked_at = now()
       WHERE (credential_hash = $1 OR previous_hash = $1) AND revoked_at IS NULL`,
      [credentialHash],
    )
  },

  /** the companions of an account, the last used first */
  async list(userId) {
    const { rows } = await query(
      `SELECT device_id AS "id", name, created_at AS "createdAt", last_used_at AS "lastUsedAt"
       FROM auth_desktop_devices
       WHERE user_id = $1::uuid AND credential_hash IS NOT NULL AND revoked_at IS NULL
       ORDER BY last_used_at DESC NULLS LAST, created_at DESC`,
      [userId],
    )
    return rows
  },

  /** ends one companion of an account; false when the account has none such */
  async revoke(userId, deviceId) {
    if (typeof deviceId !== 'string' || !UUID_PATTERN.test(deviceId))
      return false
    const { rows } = await query(
      `UPDATE auth_desktop_devices SET revoked_at = now()
       WHERE device_id = $1::uuid AND user_id = $2::uuid AND revoked_at IS NULL
       RETURNING device_id`,
      [deviceId, userId],
    )
    return rows.length > 0
  },

  /** the account a token is for: its email says whether it is an app admin's */
  async account(userId) {
    const { rows } = await query(
      `SELECT user_id AS "userId", email, name FROM users WHERE user_id = $1::uuid`,
      [userId],
    )
    return rows[0] ?? null
  },
})

/**
 * The table is the auth server's alone. The API role is granted its share of
 * every table by default (00_roles.sql), and a row written through PostgREST
 * would be a credential its writer knows — for any account. 31_rolePolicies.sql
 * withdraws the grant from every auth_* table, but init scripts do not run on
 * existing databases, where the table is applied by hand: so the auth server
 * withdraws it at every start. The trigger function goes with it: functions
 * are public to call unless 18_hardenFunctionPrivileges.sql made them private
 * by default, which a database initialised before it does not have. Fails
 * when the table is not there.
 */
export const closeDesktopDevicesToApi = async (query) => {
  await query(`REVOKE ALL ON TABLE public.auth_desktop_devices FROM app_user`)
  await query(
    `REVOKE EXECUTE ON FUNCTION public.revoke_desktop_devices_on_password_change() FROM PUBLIC`,
  )
}

// ─── Pages ─────────────────────────────────────────────────────────────────

/**
 * These pages carry nothing but their own text and style. A page with a form
 * names, beside itself, the one origin the form may end at: Chromium holds a
 * form to `form-action` on the way back too, and the consent's answer is a
 * redirect — to the companion's own address, which is another origin (found
 * with a real browser). It is the loopback this sign-in asked for, validated
 * (isValidRedirectUri), and nothing else.
 */
export const pagePolicy = (mayEndAt = []) =>
  `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'${mayEndAt.map((origin) => ` ${origin}`).join('')}; base-uri 'none'; frame-ancestors 'none'`

const LANGUAGES = ['de', 'en', 'fr', 'it']

/** the first of the browser's languages these pages speak; English otherwise */
export const languageOf = (acceptLanguage) => {
  for (const part of String(acceptLanguage ?? '').split(',')) {
    const language = part.split(';')[0].trim().toLowerCase().split('-')[0]
    if (LANGUAGES.includes(language)) return language
  }
  return 'en'
}

const TEXT = {
  en: {
    title: 'Sign in on a desktop computer',
    asks: 'A computer that says it is “{name}” asks to sign in as {email}.',
    what: 'It keeps a local copy of the data it may see, and edits made there are written back. It stays signed in until you sign out on that computer, or end it here under Settings → Desktop companions.',
    allow: 'Sign in this computer',
    cancel: 'Cancel',
    onlyIfAsked:
      'Allow this only if the companion on that computer asked you to.',
    invalid: {
      title: 'This sign-in request is not valid',
      text: 'Start it again in the companion.',
    },
    expired: {
      title: 'This sign-in is no longer open',
      text: 'It was already answered, or it took longer than a minute. Start it again in the companion.',
    },
    refused: {
      title: 'The answer did not come from this page',
      text: 'Start it again in the companion, and answer on the page it opens.',
    },
    failed: {
      title: 'The sign-in could not be completed',
      text: 'Try again in a moment.',
    },
    back: 'Back to promote-species.app',
  },
  de: {
    title: 'Auf einem Desktop-Computer anmelden',
    asks: 'Ein Computer, der sich „{name}“ nennt, möchte sich als {email} anmelden.',
    what: 'Er behält eine lokale Kopie der Daten, die er sehen darf, und Änderungen, die dort gemacht werden, werden zurückgeschrieben. Er bleibt angemeldet, bis du dich auf diesem Computer abmeldest oder es hier unter Einstellungen → Desktop-Companions beendest.',
    allow: 'Diesen Computer anmelden',
    cancel: 'Abbrechen',
    onlyIfAsked:
      'Erlaube das nur, wenn das Companion auf diesem Computer dich darum gebeten hat.',
    invalid: {
      title: 'Diese Anmeldeanfrage ist ungültig',
      text: 'Starte sie im Companion neu.',
    },
    expired: {
      title: 'Diese Anmeldung ist nicht mehr offen',
      text: 'Sie wurde bereits beantwortet oder hat länger als eine Minute gedauert. Starte sie im Companion neu.',
    },
    refused: {
      title: 'Die Antwort kam nicht von dieser Seite',
      text: 'Starte sie im Companion neu und antworte auf der Seite, die sich öffnet.',
    },
    failed: {
      title: 'Die Anmeldung konnte nicht abgeschlossen werden',
      text: 'Versuche es gleich noch einmal.',
    },
    back: 'Zurück zu promote-species.app',
  },
  fr: {
    title: 'Connecter un ordinateur de bureau',
    asks: 'Un ordinateur qui se présente comme « {name} » demande à se connecter en tant que {email}.',
    what: 'Il garde une copie locale des données qu’il peut voir, et les modifications faites là-bas sont réécrites. Il reste connecté jusqu’à ce que tu te déconnectes sur cet ordinateur, ou que tu y mettes fin ici, sous Paramètres → Compagnons de bureau.',
    allow: 'Connecter cet ordinateur',
    cancel: 'Annuler',
    onlyIfAsked:
      'N’accepte que si le compagnon de cet ordinateur te l’a demandé.',
    invalid: {
      title: 'Cette demande de connexion n’est pas valable',
      text: 'Relance-la depuis le compagnon.',
    },
    expired: {
      title: 'Cette connexion n’est plus ouverte',
      text: 'Elle a déjà reçu une réponse, ou elle a pris plus d’une minute. Relance-la depuis le compagnon.',
    },
    refused: {
      title: 'La réponse ne vient pas de cette page',
      text: 'Relance-la depuis le compagnon et réponds sur la page qui s’ouvre.',
    },
    failed: {
      title: 'La connexion n’a pas pu être terminée',
      text: 'Réessaie dans un instant.',
    },
    back: 'Retour à promote-species.app',
  },
  it: {
    title: 'Connettere un computer desktop',
    asks: 'Un computer che dice di chiamarsi «{name}» chiede di connettersi come {email}.',
    what: 'Conserva una copia locale dei dati che può vedere e le modifiche fatte lì vengono riscritte. Resta connesso finché non ti disconnetti su quel computer o non lo termini qui, sotto Impostazioni → Compagni desktop.',
    allow: 'Connetti questo computer',
    cancel: 'Annulla',
    onlyIfAsked:
      'Consenti solo se il compagno su quel computer te l’ha chiesto.',
    invalid: {
      title: 'Questa richiesta di accesso non è valida',
      text: 'Riavviala dal compagno.',
    },
    expired: {
      title: 'Questo accesso non è più aperto',
      text: 'Ha già ricevuto una risposta oppure è passato più di un minuto. Riavvialo dal compagno.',
    },
    refused: {
      title: 'La risposta non viene da questa pagina',
      text: 'Riavviala dal compagno e rispondi sulla pagina che si apre.',
    },
    failed: {
      title: 'L’accesso non può essere completato',
      text: 'Riprova tra poco.',
    },
    back: 'Torna a promote-species.app',
  },
}

const escapeHtml = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

/** a page in the look of the auth server's error page: nothing in it but its own text and style */
const renderPage = ({ language, title, content, appUrl }) => `<!doctype html>
<html lang="${escapeHtml(language)}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>${escapeHtml(title)}</title>
  </head>
  <body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f6f8fb;color:#1f2937;margin:0;padding:24px;">
    <main style="max-width:560px;margin:0 auto;background:white;border:1px solid #dbe1ea;border-radius:12px;padding:24px;">
      ${content}
      <p style="margin:24px 0 0;font-size:13px;">
        <a href="${escapeHtml(appUrl)}" style="color:#0b5fff;">${escapeHtml(TEXT[language].back)}</a>
      </p>
    </main>
  </body>
</html>`

/**
 * What asks the signed-in user to allow a companion: what the computer says
 * it is, as which account, and what allowing means. The code travels through
 * the page — the page is the user's — and comes back with the answer. Cancel
 * comes first: it is what the Enter key answers.
 */
const consentContent = ({
  deviceId,
  code,
  state,
  deviceName,
  email,
  language,
}) => {
  const text = TEXT[language]
  // one pass: a name that happens to read "{email}" stays as it is
  const lead = text.asks.replace(/\{(name|email)\}/g, (_match, key) =>
    key === 'name' ? deviceName : email,
  )
  return `<h1 style="margin:0 0 12px;font-size:22px;">${escapeHtml(text.title)}</h1>
      <p style="margin:0 0 12px;font-size:17px;">${escapeHtml(lead)}</p>
      <p style="margin:0;line-height:1.5;">${escapeHtml(text.what)}</p>
      <form method="post" action="authorize" style="display:flex;gap:12px;flex-wrap:wrap;margin-top:20px;">
        <input type="hidden" name="device_id" value="${escapeHtml(deviceId)}" />
        <input type="hidden" name="code" value="${escapeHtml(code)}" />
        <input type="hidden" name="state" value="${escapeHtml(state)}" />
        <button type="submit" name="choice" value="deny" style="cursor:pointer;background:white;color:#1f2937;border:1px solid #c7d0dd;border-radius:8px;padding:10px 18px;font-size:15px;">${escapeHtml(text.cancel)}</button>
        <button type="submit" name="choice" value="allow" style="order:-1;cursor:pointer;background:#0b5fff;color:white;border:0;border-radius:8px;padding:10px 18px;font-size:15px;">${escapeHtml(text.allow)}</button>
      </form>
      <p style="margin:16px 0 0;font-size:13px;color:#4b5563;">${escapeHtml(text.onlyIfAsked)}</p>`
}

/** a page that says why there is nothing to allow here */
const noticeContent = (kind, language) => {
  const notice = TEXT[language][kind] ?? TEXT[language].failed
  return `<h1 style="margin:0 0 12px;font-size:22px;">${escapeHtml(notice.title)}</h1>
      <p style="margin:0;line-height:1.5;">${escapeHtml(notice.text)}</p>`
}

// ─── Responses ─────────────────────────────────────────────────────────────

/** `mayEndAt`: the origins a form on the page may be sent on to (pagePolicy) */
const html = (language, title, content, status, appUrl, mayEndAt = []) =>
  new Response(renderPage({ language, title, content, appUrl }), {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': pagePolicy(mayEndAt),
      'Cache-Control': 'no-store',
      // the browser's own default, said: the address of the page goes to its
      // own server only, as the full address — and a browser names an origin
      // for its form. Not "no-referrer": that makes it name "null"
      // (isSameSite)
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Content-Type-Options': 'nosniff',
    },
  })

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    },
  })

const redirect = (location) =>
  new Response(null, {
    status: 302,
    headers: {
      Location: location,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  })

/** the JSON of a request that carries JSON; null otherwise */
const jsonOf = (headers, body) => {
  if (
    typeof body !== 'string' ||
    !String(headers['content-type'] ?? '')
      .toLowerCase()
      .startsWith('application/json')
  )
    return null
  try {
    const value = JSON.parse(body)
    return value && typeof value === 'object' && !Array.isArray(value) ?
        value
      : null
  } catch {
    return null
  }
}

// ─── The service ───────────────────────────────────────────────────────────

/**
 * A request as it reaches the flow: the path below where it is mounted, and
 * the absolute URL it was sent to — the consent is bound to that address.
 *
 * @typedef {{
 *   method: string,
 *   path: string,
 *   searchParams: URLSearchParams,
 *   url: string,
 *   headers: import('node:http').IncomingHttpHeaders,
 *   body?: string | null,
 * }} Request
 */

/**
 * The sign-in, request by request.
 * @param {{
 *   store: ReturnType<typeof createDesktopSignInStore>,
 *   getSession: (headers: import('node:http').IncomingHttpHeaders) => Promise<{ user?: { id: string, email?: string | null } } | null>,
 *   signToken: (account: { userId: string, email: string, name: string }) => string,
 *   appUrl: string,
 *   trustedOrigins: string[],
 *   tokenLifetimeSeconds?: number,
 *   log?: (error: unknown, message: string) => void,
 * }} options
 * @returns {(request: Request) => Promise<Response>}
 */
export const createDesktopSignInService = ({
  store,
  getSession,
  signToken,
  appUrl,
  trustedOrigins,
  tokenLifetimeSeconds = postgrestTokenLifetimeSeconds,
  log = () => {},
}) => {
  const app = appUrl.replace(/\/+$/, '')
  /** said once per process: the table's statement is applied by hand */
  let saidNoTable = false

  /** a page that says why there is nothing to allow here */
  const notice = (request, status, kind) => {
    const language = languageOf(request.headers['accept-language'])
    const text = TEXT[language][kind] ?? TEXT[language].failed
    return html(
      language,
      text.title,
      noticeContent(kind, language),
      status,
      app,
    )
  }

  /** GET /authorize: the page that asks for consent — or, signed out, the app's sign-in with the way back */
  const consent = async (request) => {
    const asked = parseAuthorizeRequest(request.searchParams)
    if (!asked) return notice(request, 400, 'invalid')
    const session = await getSession(request.headers)
    if (!session?.user?.id) {
      const again = `${request.url.split('?')[0]}?${authorizeQuery(asked)}`
      return redirect(`${app}/auth?redirect=${encodeURIComponent(again)}`)
    }
    // the code exists here and in the user's page; the store keeps its hash
    const code = newSecret()
    const deviceId = await store.begin({
      userId: session.user.id,
      name: asked.deviceName,
      codeHash: hashOf(code),
      codeChallenge: asked.codeChallenge,
      redirectUri: asked.redirectUri,
    })
    const language = languageOf(request.headers['accept-language'])
    return html(
      language,
      TEXT[language].title,
      consentContent({
        deviceId,
        code,
        state: asked.state,
        deviceName: asked.deviceName,
        email: session.user.email ?? '',
        language,
      }),
      200,
      app,
      // the form's answer goes on to the companion (pagePolicy)
      [new URL(asked.redirectUri).origin],
    )
  }

  /** POST /authorize: the user's answer, back to the companion */
  const consentAnswer = async (request) => {
    if (!isSameSite(request)) return notice(request, 403, 'refused')
    const form = new URLSearchParams(request.body ?? '')
    const single = (name) => {
      const values = form.getAll(name)
      return values.length === 1 ? values[0] : null
    }
    const deviceId = single('device_id')
    const code = single('code')
    const state = single('state')
    const choice = single('choice')
    if (!isValidState(state) || !['allow', 'deny'].includes(choice))
      return notice(request, 400, 'invalid')
    const waiting = await store.pending(deviceId)
    // the answer is to the sign-in the page was rendered for
    if (!waiting?.open || !isTheSecret(code, waiting.codeHash))
      return notice(request, 400, 'expired')
    const back = `${waiting.redirectUri}?state=${encodeURIComponent(state)}&`
    if (choice === 'deny') {
      await store.cancel(deviceId)
      return redirect(`${back}error=access_denied`)
    }
    return redirect(`${back}code=${encodeURIComponent(code)}`)
  }

  /** POST /token: a code, or the credential, becomes the hour's token — and a credential */
  const token = async (request) => {
    const grant = jsonOf(request.headers, request.body)
    if (!grant || grant.client_id !== CLIENT_ID)
      return json(400, { error: 'invalid_client' })

    /** the account a token is for; null when it is gone */
    const accountOf = async (userId) => {
      const account = await store.account(userId)
      if (!account) return null
      return {
        userId: account.userId,
        email: account.email ?? '',
        name: account.name ?? '',
      }
    }
    /**
     * An hour's token, the credential to ask with again, and whose they are
     * — the account's address or name may have changed since the sign-in.
     */
    const issued = (account, credential) => ({
      access_token: signToken(account),
      token_type: 'Bearer',
      expires_in: tokenLifetimeSeconds,
      refresh_token: credential,
      user: { id: account.userId, email: account.email, name: account.name },
    })
    // one answer for every failure: whether a code or a credential exists is nobody's information
    const refused = () => json(400, { error: 'invalid_grant' })

    if (grant.grant_type === 'authorization_code') {
      if (
        !isSecret(grant.code) ||
        !isValidRedirectUri(grant.redirect_uri) ||
        typeof grant.code_verifier !== 'string'
      )
        return refused()
      const done = await store.complete({
        codeHash: hashOf(grant.code),
        verifier: grant.code_verifier,
        redirectUri: grant.redirect_uri,
      })
      const account = done ? await accountOf(done.userId) : null
      if (!account) return refused()
      return json(200, issued(account, done.credential))
    }
    if (grant.grant_type === 'refresh_token') {
      if (!isSecret(grant.refresh_token)) return refused()
      const device = await store.findByCredential(hashOf(grant.refresh_token))
      const account = device ? await accountOf(device.userId) : null
      if (!device || !account) return refused()
      // renewed on every use; the one before stays good for ten minutes
      const credential = newSecret()
      if (!(await store.renew(device.deviceId, hashOf(credential))))
        return refused()
      return json(200, issued(account, credential))
    }
    return json(400, { error: 'unsupported_grant_type' })
  }

  /** POST /revoke: the companion's sign-out. Said either way — whether the credential existed is nobody's information */
  const revoke = async (request) => {
    const grant = jsonOf(request.headers, request.body)
    if (grant?.client_id === CLIENT_ID && isSecret(grant.token))
      await store.revokeByCredential(hashOf(grant.token))
    return json(200, {})
  }

  /** the signed-in user of a settings request, or the answer to send instead */
  const userOf = async (request, needsTrustedOrigin) => {
    const session = await getSession(request.headers)
    if (!session?.user?.id)
      return { response: json(401, { error: 'UNAUTHORIZED' }) }
    // the web app ends a companion; a page of another site does not make it
    if (needsTrustedOrigin && !trustedOrigins.includes(request.headers.origin))
      return { response: json(403, { error: 'FORBIDDEN' }) }
    return { userId: session.user.id }
  }

  /** GET /devices: the companions of the signed-in account */
  const devices = async (request) => {
    const { userId, response } = await userOf(request, false)
    if (response) return response
    return json(200, { devices: await store.list(userId) })
  }

  /** POST /devices/:id/revoke: ends one of them */
  const revokeDevice = async (request, deviceId) => {
    const { userId, response } = await userOf(request, true)
    if (response) return response
    return json(200, { revoked: await store.revoke(userId, deviceId) })
  }

  const routes = [
    ['GET', /^\/authorize$/, consent],
    ['POST', /^\/authorize$/, consentAnswer],
    ['POST', /^\/token$/, token],
    ['POST', /^\/revoke$/, revoke],
    ['GET', /^\/devices$/, devices],
    ['POST', /^\/devices\/([^/]+)\/revoke$/, revokeDevice],
  ]

  return async (request) => {
    const path = request.path.replace(/\/+$/, '') || '/'
    // the two consent pages speak HTML, the rest JSON — in failure too
    const speaksPages = path === '/authorize'
    try {
      const route = routes.find(
        ([method, pattern]) => method === request.method && pattern.test(path),
      )
      if (route) return await route[2](request, ...route[1].exec(path).slice(1))
      const others = routes.filter(([, pattern]) => pattern.test(path))
      if (others.length > 0)
        return json(
          405,
          { error: 'METHOD_NOT_ALLOWED' },
          { Allow: others.map(([method]) => method).join(', ') },
        )
      return json(404, { error: 'NOT_FOUND' })
    } catch (error) {
      const noTable =
        error?.code === '42P01' &&
        String(error?.message ?? '').includes('auth_desktop_devices')
      if (noTable) {
        if (!saidNoTable)
          log(
            error,
            'desktop sign-in: the table auth_desktop_devices is missing (backend/db/init/04_createTables.sql)',
          )
        saidNoTable = true
      } else log(error, 'desktop sign-in: a request failed')
      const status = noTable ? 503 : 500
      return speaksPages ?
          notice(request, status, 'failed')
        : json(status, { error: noTable ? 'NOT_CONFIGURED' : 'INTERNAL_ERROR' })
    }
  }
}
