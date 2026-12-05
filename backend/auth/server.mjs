// https://www.better-auth.com/docs/integrations/fastify
import express from 'express'
import cors from 'cors'
import { rateLimit } from 'express-rate-limit'
import { createHmac, timingSafeEqual } from 'crypto'
import pg from 'pg'
import { toNodeHandler, fromNodeHeaders } from 'better-auth/node'
import { hashPassword } from '@better-auth/utils/password'
import { auth, pool } from './auth.mjs' // Your configured Better Auth instance
import { authorizeShapeRequest } from './shapeDefinitions.mjs'
import {
  MIN_PASSWORD_LENGTH,
  isKnownBreachedPassword,
} from './passwordPolicy.mjs'
import {
  isAppAdminEmail,
  parseAppAdminEmails,
  signPostgrestToken,
} from './postgrestToken.mjs'
import { startPdfThumbnails } from './pdfThumbnails.mjs'
import { closeDesktopDevicesToApi } from './desktopSignInCore.mjs'
import { createDesktopSignInRouter } from './desktopSignIn.mjs'
import {
  createOapifRouters,
  ensureReaderPassword,
  readerConnection,
} from './oapif.mjs'

const app = express()

// Trust exactly the proxy hops we control — the local dev Caddy and the
// production caddy container on the docker network (same list as
// advanced.ipAddress.trustedProxies in auth.mjs) — so req.ip resolves to the
// real client address for the rate limiters below instead of the proxy's.
// Client-supplied X-Forwarded-For from untrusted sources is ignored.
app.set('trust proxy', ['loopback', '172.16.0.0/12'])

const port = Number(process.env.PORT ?? 3003)
// app admins: the API token carries the claim the database's policies trust
// for rows that belong to no project (31_rolePolicies.sql)
const appAdminEmails = parseAppAdminEmails(process.env.APP_ADMIN_EMAILS)
const appUrls = ['https://promote-species.app']
const requiredCorsOrigins = [
  'http://localhost:5176',
  'https://promote-species.app',
]
const configuredCorsOrigins = (process.env.CORS_ORIGINS ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)
const corsOrigins = [
  ...new Set([...configuredCorsOrigins, ...requiredCorsOrigins]),
]

const escapeHtml = (value = '') =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

const renderAuthErrorPage = ({ error }) => {
  const safeError = escapeHtml(error || 'unknown_error')
  const links = appUrls
    .map(
      (url) =>
        `<li><a href="${url}" style="color:#0b5fff">${escapeHtml(url)}</a></li>`,
    )
    .join('')

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Authentication Error</title>
  </head>
  <body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f6f8fb;color:#1f2937;margin:0;padding:24px;">
    <main style="max-width:640px;margin:0 auto;background:white;border:1px solid #dbe1ea;border-radius:12px;padding:20px;">
      <h1 style="margin:0 0 12px 0;font-size:24px;">Sign-in could not be completed</h1>
      <p style="margin:0 0 8px 0;">Auth error code: <strong>${safeError}</strong></p>
      <p style="margin:0 0 16px 0;">Please retry sign-in from one of these app URLs:</p>
      <ul style="margin:0 0 16px 18px;padding:0;">${links}</ul>
      <p style="margin:0;font-size:14px;color:#4b5563;">If this keeps happening, clear site cookies for the auth/app domains and try again.</p>
    </main>
  </body>
</html>`
}

// Configure CORS middleware
app.use(
  cors({
    origin: (origin, callback) => {
      // Allow non-browser requests (no origin header), e.g. health checks.
      if (!origin) return callback(null, true)
      if (corsOrigins.includes(origin)) return callback(null, true)
      return callback(null, false)
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE'], // Specify allowed HTTP methods
    allowedHeaders: ['Content-Type', 'Authorization', 'x-app-language'],
    credentials: true, // Allow credentials (cookies, authorization headers, etc.)
  }),
)

// Session cookies and user data pass through these routes: no cache, in the
// browser or anywhere in between, may keep a copy
app.use(['/auth', '/api'], (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store')
  next()
})

// Rate limiting for the custom endpoints. better-auth's built-in limiter
// (see auth.mjs) only covers the routes handled by better-auth itself; the
// endpoints below bypass it. Buckets are per client IP and in-memory, which
// is fine for the single auth instance.
const rateLimitHandler = (_req, res) => {
  res.status(429).json({ error: { code: 'RATE_LIMITED' } })
}

// Session-backed, low-frequency endpoints called by the UI (set-password,
// two-factor status, postgrest-token). The ceiling is a hammering backstop —
// generous enough that the e2e suite (all requests from localhost) and
// users behind a shared NAT never hit it.
const authActionRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitHandler,
})

// The desktop companions' sign-in (desktopSignIn.mjs): its consent pages open
// once per sign-in, and a companion asks for a token about once an hour.
// The same backstop in mind — the e2e suite signs in from one address.
const desktopPageRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitHandler,
})
const desktopTokenRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 600,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitHandler,
})

// Caddy's forward_auth calls this endpoint for EVERY Electric shape request:
// ~66 shapes per client, chunked initial snapshots and SSE reconnects, with
// whole organizations possibly behind one NAT IP. Purely a flood backstop —
// tripping it on legitimate traffic stalls syncs until the window refills,
// hence the very generous limit.
const electricCheckRateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 10_000,
  standardHeaders: true,
  legacyHeaders: false,
  handler: rateLimitHandler,
})

// Custom endpoint for OAuth-only users to set a password
app.post(
  '/auth/set-password',
  authActionRateLimiter,
  express.json(),
  async (req, res) => {
    try {
      const { newPassword } = req.body

      const session = await auth.api.getSession({
        headers: fromNodeHeaders(req.headers),
      })
      const userId = session?.user?.id

      if (!userId) {
        return res.status(401).json({ error: { code: 'SESSION_INVALID' } })
      }

      // Setting a password turns a session into a lasting login. Only a
      // session from a recent sign-in may do it — the rule the library applies
      // to deleting an account or changing the email.
      const freshAgeSeconds =
        auth.options.session?.freshAge ?? 24 * 60 * 60
      const signedInAt = new Date(session.session?.createdAt ?? '').getTime()
      const notFresh =
        freshAgeSeconds !== 0 &&
        (Number.isNaN(signedInAt) ||
          Date.now() - signedInAt >= freshAgeSeconds * 1000)
      if (notFresh) {
        return res.status(403).json({ error: { code: 'SESSION_NOT_FRESH' } })
      }

      // Check if user has credential account already.
      const accountsResult = await pool.query(
        'SELECT auth_account_id, password FROM auth_accounts WHERE user_id = $1 AND provider_id = $2 ORDER BY created_at DESC LIMIT 1',
        [userId, 'credential'],
      )

      // Check password requirements
      if (
        typeof newPassword !== 'string' ||
        newPassword.length < MIN_PASSWORD_LENGTH
      ) {
        return res.status(400).json({
          error: { code: 'INVALID_PASSWORD' },
        })
      }

      // same rule as sign-up, change and reset: no password from a known data
      // breach (the lookup sends only a hash prefix; when the service is
      // unreachable the password is accepted)
      if (await isKnownBreachedPassword(newPassword)) {
        return res.status(400).json({
          error: { code: 'PASSWORD_COMPROMISED' },
        })
      }

      const hashedPassword = await hashPassword(newPassword)

      if (accountsResult.rows.length > 0) {
        const existing = accountsResult.rows[0]
        const existingHash = String(existing.password ?? '')
        const looksLikeBetterAuthHash = /^[a-f0-9]{32}:[a-f0-9]{128}$/i.test(
          existingHash,
        )

        if (looksLikeBetterAuthHash) {
          return res.status(400).json({
            error: { code: 'PASSWORD_ALREADY_EXISTS' },
          })
        }

        // Repair malformed legacy hash created by older custom endpoint implementation.
        await pool.query(
          `UPDATE auth_accounts
           SET password = $2, updated_at = NOW()
           WHERE auth_account_id = $1`,
          [existing.auth_account_id, hashedPassword],
        )

        return res.json({ ok: true, repaired: true })
      }

      await pool.query(
        `INSERT INTO auth_accounts
         (user_id, provider_id, sso_account_id, password, created_at, updated_at)
         VALUES ($1, $2, $3, $4, NOW(), NOW())`,
        [userId, 'credential', userId, hashedPassword],
      )

      res.json({ ok: true })
    } catch (error) {
      console.error('Set password error:', error)
      res.status(500).json({ error: { code: 'INTERNAL_ERROR' } })
    }
  },
)

// which sign-in providers this server has credentials for; the login page
// offers a provider only when it is in this list
app.get('/auth/sso-providers', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.json({ providers: Object.keys(auth.options.socialProviders ?? {}) })
})

app.get('/auth/two-factor/status', authActionRateLimiter, async (req, res) => {
  try {
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    })
    const userId = session?.user?.id

    if (!userId) {
      return res.status(401).json({ error: { code: 'SESSION_INVALID' } })
    }

    const statusResult = await pool.query(
      `SELECT
         COALESCE(u.two_factor_enabled, FALSE) AS enabled,
         EXISTS(
           SELECT 1
           FROM auth_accounts a
           WHERE a.user_id = u.user_id
             AND a.provider_id = 'credential'
             AND a.password IS NOT NULL
             AND a.password <> ''
         ) AS has_password,
         EXISTS(
           SELECT 1
           FROM auth_two_factors t
           WHERE t.user_id = u.user_id
             AND COALESCE(t.verified, TRUE) = TRUE
         ) AS has_configured
       FROM users u
       WHERE u.user_id = $1
       LIMIT 1`,
      [userId],
    )

    const status = statusResult.rows[0]
    if (!status) {
      return res.status(404).json({ error: { code: 'USER_NOT_FOUND' } })
    }

    const enabled = status.enabled === true
    const hasPassword = status.has_password === true
    const hasConfigured = status.has_configured === true
    const effectiveEnabled = enabled && hasConfigured

    if (enabled && !hasConfigured) {
      await pool.query(
        'UPDATE users SET two_factor_enabled = FALSE, updated_at = NOW() WHERE user_id = $1',
        [userId],
      )
    }

    return res.json({ enabled: effectiveEnabled, hasConfigured, hasPassword })
  } catch (error) {
    console.error('Two-factor status error:', error)
    return res.status(500).json({ error: { code: 'INTERNAL_ERROR' } })
  }
})

// Stateless JWT signature check used by the Caddy forward_auth for Electric.
// Reads Authorization: Bearer <token>, verifies HMAC-SHA256 signature and exp
// using the same PGRST_JWT_SECRET as PostgREST.  No DB lookup.
// Returns the payload when valid, null otherwise.
const verifyJwt = (token, secret) => {
  const parts = token?.split('.')
  if (!Array.isArray(parts) || parts.length !== 3) return null
  const [header, payload, sig] = parts
  const expected = createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url')
  if (
    sig.length !== expected.length ||
    !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
  ) {
    return null
  }
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString())
    const valid =
      typeof claims.exp === 'number' &&
      claims.exp > Date.now() / 1000 &&
      typeof claims.user_id === 'string'
    return valid ? claims : null
  } catch {
    return null
  }
}

// Electric itself does not know who the caller is: it serves whatever
// table/where the request names. The shape request must therefore match one
// of the client's shape definitions with $1 bound to the caller's own user id.
app.get(
  '/auth/electric/check',
  electricCheckRateLimiter,
  (req, res) => {
    const jwtSecret = process.env.PGRST_JWT_SECRET
    if (!jwtSecret) {
      console.error('/auth/electric/check: PGRST_JWT_SECRET not configured')
      return res.status(500).end()
    }
    const authHeader = req.headers.authorization ?? ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : ''
    const claims = token ? verifyJwt(token, jwtSecret) : null
    if (!claims) {
      return res.status(401).json({ error: 'UNAUTHORIZED' })
    }
    const result = authorizeShapeRequest({
      method: req.headers['x-forwarded-method'],
      forwardedUri: req.headers['x-forwarded-uri'],
      userId: claims.user_id,
    })
    if (!result.ok) {
      console.warn(`/auth/electric/check: rejected shape request: ${result.reason}`)
      return res.status(403).json({ error: 'FORBIDDEN' })
    }
    return res.status(200).end()
  },
)

app.get(
  '/auth/postgrest-token',
  authActionRateLimiter,
  async (req, res) => {
    const jwtSecret = process.env.PGRST_JWT_SECRET
    if (!jwtSecret) {
      console.error('/auth/postgrest-token: PGRST_JWT_SECRET not configured')
      return res.status(500).json({ error: 'JWT secret not configured' })
    }
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    })
    if (!session?.user?.id)
      return res.status(401).json({ error: 'UNAUTHORIZED' })
    const token = signPostgrestToken({
      userId: session.user.id,
      secret: jwtSecret,
      isAdmin: isAppAdminEmail(appAdminEmails, session.user.email),
    })
    // the client caches the token in memory per user; an HTTP cache entry
    // would outlive an account switch and hand out the previous user's token
    res.setHeader('Cache-Control', 'no-store')
    return res.json({ token })
  },
)

// The OGC API – Features service (oapif.mjs, oapifCore.mjs): /ogc for GIS
// clients, /auth/oapif/credentials for the designers who hand out a
// project's service credentials. It is on only with the password of its own
// database role, which reads the published layers and nothing else
// (27_oapif.sql). Before better-auth's catch-all, which would take /auth/*.
const oapifReaderPassword = process.env.OAPIF_READER_PASSWORD
const oapifReaderUrl = readerConnection(
  process.env.DATABASE_URL,
  oapifReaderPassword,
)
const oapif = createOapifRouters({
  pool,
  reader: oapifReaderUrl ? new pg.Pool({ connectionString: oapifReaderUrl, max: 5 }) : null,
  baseUrl: process.env.OAPIF_BASE_URL ?? 'http://localhost:3003/ogc',
  getSession: (headers) => auth.api.getSession({ headers: fromNodeHeaders(headers) }),
  actionLimiter: authActionRateLimiter,
})
if (oapif) {
  app.use('/ogc', oapif.service)
  app.use('/auth/oapif/credentials', oapif.credentials)
  // the role gets its password at every start: it changed, or this is the first
  ensureReaderPassword(
    (text, params) => pool.query(text, params),
    oapifReaderPassword,
  ).catch((error) =>
    console.error(
      'OGC API – Features: could not give oapif_reader its password (is 27_oapif.sql applied?)',
      error,
    ),
  )
} else {
  console.warn('OGC API – Features is off: OAPIF_READER_PASSWORD is not set')
}

// The desktop companions' sign-in (desktopSignIn.mjs): a companion sends its
// user through the browser and is answered on its own machine; the settings
// list and end the companions of an account. Its token is the one
// /auth/postgrest-token hands the web app. Before better-auth's catch-all,
// which would take /auth/*.
app.use(
  '/auth/desktop',
  createDesktopSignInRouter({
    query: (text, params) => pool.query(text, params),
    getSession: (headers) => auth.api.getSession({ headers: fromNodeHeaders(headers) }),
    signToken: ({ userId, email }) => {
      const jwtSecret = process.env.PGRST_JWT_SECRET
      if (!jwtSecret) throw new Error('PGRST_JWT_SECRET is not configured')
      return signPostgrestToken({
        userId,
        secret: jwtSecret,
        isAdmin: isAppAdminEmail(appAdminEmails, email),
      })
    },
    // where a signed-out browser signs in, with the way back
    appUrl: process.env.CLIENT_ORIGIN?.trim() || 'https://promote-species.app',
    trustedOrigins: corsOrigins,
    limiters: {
      page: desktopPageRateLimiter,
      token: desktopTokenRateLimiter,
      settings: authActionRateLimiter,
    },
  }),
)
// The table is the auth server's alone. The API role's default grant on it is
// withdrawn here, as 31_rolePolicies.sql does on a fresh build — which is not
// what a database got whose table was applied by hand.
closeDesktopDevicesToApi((text, params) =>
  pool.query(text, params),
).catch((error) =>
  console.error(
    'Desktop sign-in: could not withdraw the API role’s access to auth_desktop_devices (is the table created?)',
    error,
  ),
)

app.all('/auth/*splat', toNodeHandler(auth))

app.get('/', (req, res, next) => {
  const error = req.query?.error
  if (!error) return next()
  res.status(400).type('html').send(renderAuthErrorPage({ error }))
})

app.get('/auth/error', (req, res) => {
  res
    .status(400)
    .type('html')
    .send(renderAuthErrorPage({ error: req.query?.error }))
})

app.get('/health', (_req, res) => {
  res.status(200).json({ ok: true })
})

// Mount express json middleware after Better Auth handler
// or only apply it to routes that don't interact with Better Auth
app.use(express.json())

const PREVIEW_TEST_EMAIL = process.env.PREVIEW_TEST_EMAIL ?? 'test@test.ch'
const PREVIEW_TEST_PASSWORD =
  process.env.PREVIEW_TEST_PASSWORD ?? 'test-test-2026'
const PREVIEW_TEST_NAME = process.env.PREVIEW_TEST_NAME ?? 'Preview Test User'
const PREVIEW_TRUSTED_ORIGIN =
  process.env.PREVIEW_TRUSTED_ORIGIN ??
  corsOrigins[0] ??
  'http://localhost:5176'

const postAuthJson = async (path, payload) => {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: PREVIEW_TRUSTED_ORIGIN,
    },
    body: JSON.stringify(payload),
  })
  const bodyText = await response.text()
  return { ok: response.ok, status: response.status, bodyText }
}

const signInPreviewUser = async () => {
  const result = await postAuthJson('/auth/sign-in/email', {
    email: PREVIEW_TEST_EMAIL,
    password: PREVIEW_TEST_PASSWORD,
    rememberMe: false,
  })
  return result
}

const signUpPreviewUser = async () => {
  const result = await postAuthJson('/auth/sign-up/email', {
    email: PREVIEW_TEST_EMAIL,
    password: PREVIEW_TEST_PASSWORD,
    name: PREVIEW_TEST_NAME,
  })
  return result
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const resetPreviewUser = async () => {
  const userResult = await pool.query(
    'SELECT user_id FROM users WHERE email = $1 LIMIT 1',
    [PREVIEW_TEST_EMAIL],
  )
  const userId = userResult.rows?.[0]?.user_id
  if (!userId) return

  await pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [userId])
  await pool.query('DELETE FROM auth_accounts WHERE user_id = $1', [userId])
  await pool.query('DELETE FROM users WHERE user_id = $1', [userId])
}

const hasCredentialAccount = async () => {
  const userResult = await pool.query(
    'SELECT user_id FROM users WHERE email = $1 LIMIT 1',
    [PREVIEW_TEST_EMAIL],
  )
  const userId = userResult.rows?.[0]?.user_id
  if (!userId) return false

  const accountResult = await pool.query(
    `SELECT 1
     FROM auth_accounts
     WHERE user_id = $1
       AND provider_id = 'credential'
       AND password IS NOT NULL
     LIMIT 1`,
    [userId],
  )

  return (accountResult.rowCount ?? 0) > 0
}

// A backend rebuild recreates the preview user from scratch: new user id,
// email_verified false, and no roles — the app would be empty for it. This
// restores all of that after every (re-)provisioning, idempotently.
const grantPreviewUserAccess = async () => {
  const userResult = await pool.query(
    'SELECT user_id FROM users WHERE email = $1 LIMIT 1',
    [PREVIEW_TEST_EMAIL],
  )
  const userId = userResult.rows?.[0]?.user_id
  if (!userId) return

  // the preview user cannot complete the email-verification OTP flow; the
  // flag update in ensurePreviewUser runs BEFORE a possible sign-up, so a
  // freshly created account is still unverified here
  await pool.query(
    'UPDATE users SET email_verified = TRUE, updated_at = NOW() WHERE email = $1 AND email_verified = FALSE',
    [PREVIEW_TEST_EMAIL],
  )

  // direct write on a dedicated client: session-level GUC, so the whole
  // grant must run on one connection. session_replication_role = replica
  // bypasses the write-permission and sync-ignore triggers (the preview user
  // cannot bootstrap its own roles through them), while the changes still
  // reach logical replication — Electric must see them, or every subquery
  // shape snapshotted before the grant keeps serving an empty result
  // (electric.syncing would hide the writes from Electric; clients that
  // synced meanwhile stay on their up-to-date-but-empty handles forever).
  // The label and role-cascade triggers skipped here are replicated by hand
  // (same pattern as scripts/import-apflora.mjs)
  const client = await pool.connect()
  try {
    await client.query('SET session_replication_role = replica')
    await client.query('BEGIN')
    await client.query(
      `INSERT INTO project_users(project_id, email, auth_user_id, sys_period)
       SELECT project_id, $1, $2, tstzrange(now(), NULL) FROM projects
       WHERE project_id IN ('018cfcf7-6424-7000-a100-851c5cc2c878','0195a101-0000-7000-8000-000000000001')
       ON CONFLICT (project_id, email) DO NOTHING`,
      [PREVIEW_TEST_EMAIL, userId],
    )
    // separate UPDATE: the sync-ignore trigger suppresses ON CONFLICT DO UPDATE
    await client.query(
      `UPDATE project_users SET auth_user_id = $2
       WHERE email = $1 AND auth_user_id IS DISTINCT FROM $2`,
      [PREVIEW_TEST_EMAIL, userId],
    )
    // apflora: design, so testers can try the designer features. The role has
    // to sit on the project (user_can_design_project knows no subproject-level
    // form); not own — the shared login must not hand out designer roles. The
    // rows below stay pinned to the allowlisted Abies alba subtree — its id is
    // the example project's derived one (backend/db/public-preview-scope.sql)
    // — and so does what the login syncs — but only because the project holds
    // nothing else: with design on the project the login may write role rows
    // for any subproject of apflora (user_can_manage_subproject_roles) and
    // publish project-wide collections. public_apflora_abies_only is what
    // makes that harmless; a private species in this project needs those
    // paths closed first (see CLAUDE.md)
    await client.query(
      `INSERT INTO project_roles(project_id, project_user_id, role, label, sys_period)
       SELECT p.project_id, pu.project_user_id, r.role, roles_label(pu.project_user_id, r.role), tstzrange(now(), NULL)
       FROM projects p
       JOIN (VALUES
         ('018cfcf7-6424-7000-a100-851c5cc2c878'::uuid, 'own'::user_roles_enum),
         ('0195a101-0000-7000-8000-000000000001'::uuid, 'design'::user_roles_enum)
       ) r(project_id,role) USING(project_id)
       JOIN project_users pu ON pu.project_id = p.project_id AND pu.email = $1
       ON CONFLICT (project_user_id, project_id) DO UPDATE SET role=EXCLUDED.role, label=EXCLUDED.label
       WHERE project_roles.role IS DISTINCT FROM EXCLUDED.role`,
      [PREVIEW_TEST_EMAIL],
    )
    await client.query(
      `INSERT INTO subproject_roles(subproject_id, project_user_id, role, label, sys_period)
       SELECT s.subproject_id, pr.project_user_id, pr.role, roles_label(pr.project_user_id, pr.role), tstzrange(now(), NULL)
       FROM project_roles pr
       JOIN project_users pu ON pu.project_user_id = pr.project_user_id AND pu.email = $1
       JOIN subprojects s ON s.project_id = pr.project_id
       WHERE s.project_id='018cfcf7-6424-7000-a100-851c5cc2c878'
          OR (s.project_id='0195a101-0000-7000-8000-000000000001' AND s.subproject_id='69bffb2f-5431-758a-8014-c43b930cb552')
       ON CONFLICT (project_user_id, subproject_id) DO UPDATE SET role=EXCLUDED.role,label=EXCLUDED.label
       WHERE subproject_roles.role IS DISTINCT FROM EXCLUDED.role`,
      [PREVIEW_TEST_EMAIL],
    )
    await client.query(
      `INSERT INTO place_roles(place_id, project_user_id, role, label, sys_period)
       SELECT p.place_id, pr.project_user_id, pr.role, roles_label(pr.project_user_id, pr.role), tstzrange(now(), NULL)
       FROM subproject_roles pr
       JOIN project_users pu ON pu.project_user_id = pr.project_user_id AND pu.email = $1
       JOIN subprojects s ON s.subproject_id = pr.subproject_id
       JOIN places p ON p.subproject_id = s.subproject_id
       WHERE s.project_id='018cfcf7-6424-7000-a100-851c5cc2c878'
          OR (s.project_id='0195a101-0000-7000-8000-000000000001' AND s.subproject_id='69bffb2f-5431-758a-8014-c43b930cb552')
       ON CONFLICT (project_user_id, place_id) DO UPDATE SET role=EXCLUDED.role,label=EXCLUDED.label
       WHERE place_roles.role IS DISTINCT FROM EXCLUDED.role`,
      [PREVIEW_TEST_EMAIL],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    await client.query('SET session_replication_role TO DEFAULT')
    client.release()
  }
}

const ensurePreviewUser = async () => {
  const maxAttempts = 5
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const hasCredential = await hasCredentialAccount()
      if (!hasCredential) {
        await resetPreviewUser()
      }

      // The preview user cannot complete the email-verification OTP flow;
      // without this flag sign-in breaks once the sign-up verification
      // window (1 hour) expires
      await pool.query(
        'UPDATE users SET email_verified = TRUE, updated_at = NOW() WHERE email = $1 AND email_verified = FALSE',
        [PREVIEW_TEST_EMAIL],
      )

      const signInResult = await signInPreviewUser()
      if (signInResult.ok) {
        await grantPreviewUserAccess()
        console.log('Preview test user is ready')
        return true
      }

      const signUpResult = await signUpPreviewUser()
      if (signUpResult.ok) {
        const signInAfterCreate = await signInPreviewUser()
        if (signInAfterCreate.ok) {
          await grantPreviewUserAccess()
          console.log('Preview test user created')
          return true
        }
      }

      console.warn(
        `Preview test user ensure attempt ${attempt} failed (sign-in: ${signInResult.status}, sign-up: ${signUpResult.status}, sign-in-body: ${signInResult.bodyText}, sign-up-body: ${signUpResult.bodyText})`,
      )
    } catch (error) {
      console.warn(
        `Preview test user ensure attempt ${attempt} errored:`,
        error,
      )
    }

    if (attempt < maxAttempts) {
      await delay(1000 * attempt)
    }
  }

  console.warn('Could not ensure preview test user after retries')
  return false
}

const startPreviewUserProvisioning = () => {
  const retryDelayMs = 30_000

  const run = async () => {
    const ensured = await ensurePreviewUser()
    if (!ensured) {
      console.warn(
        `Retrying preview test user provisioning in ${retryDelayMs / 1000}s`,
      )
      setTimeout(run, retryDelayMs)
    }
  }

  run()
}

app.listen(port, () => {
  console.log(`Auth app listening on port ${port}`)
  startPdfThumbnails(pool)
  startPreviewUserProvisioning()
})

app.get('/api/me', async (req, res) => {
  const session = await auth.api.getSession({
    headers: fromNodeHeaders(req.headers),
  })
  return res.json(session)
})
