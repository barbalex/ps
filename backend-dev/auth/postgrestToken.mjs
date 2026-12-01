// The token the client sends to PostgREST and to Caddy's forward_auth for
// Electric. Source: backend/auth/postgrestToken.mjs — mirrored by
// `npm run sync-sql` to backend-dev/auth/, so both auth servers sign alike.
import { createHmac } from 'crypto'

/** how long a token is accepted: the client refreshes two minutes before */
export const postgrestTokenLifetimeSeconds = 3600

/**
 * App admins, from the comma-separated APP_ADMIN_EMAILS: the same list the
 * client reads from VITE_APP_ADMIN_EMAILS (src/modules/appAdmins.ts).
 * The database trusts the `admin` claim for rows that belong to no project
 * (users, accounts, messages: 31_rolePolicies.sql).
 * @param {string | undefined} appAdminEmails
 * @returns {Set<string>}
 */
export const parseAppAdminEmails = (appAdminEmails) =>
  new Set(
    (appAdminEmails ?? '')
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  )

/**
 * @param {Set<string>} appAdminEmails
 * @param {string | null | undefined} email
 * @returns {boolean}
 */
export const isAppAdminEmail = (appAdminEmails, email) => {
  const normalizedEmail = email?.trim().toLowerCase()
  return Boolean(normalizedEmail && appAdminEmails.has(normalizedEmail))
}

const base64url = (str) => Buffer.from(str).toString('base64url')

/**
 * HS256, verified by PostgREST (PGRST_JWT_SECRET) and by the auth server's
 * /auth/electric/check. The admin claim is set for admins only, so that
 * everyone else's token stays what it was.
 * @param {{ userId: string, secret: string, isAdmin?: boolean, now?: number }} options
 * @returns {string}
 */
export const signPostgrestToken = ({
  userId,
  secret,
  isAdmin = false,
  now = Date.now(),
}) => {
  const exp = Math.floor(now / 1000) + postgrestTokenLifetimeSeconds
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = base64url(
    JSON.stringify({
      role: 'app_user',
      user_id: userId,
      exp,
      ...(isAdmin ? { admin: true } : {}),
    }),
  )
  const sig = createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url')
  return `${header}.${payload}.${sig}`
}
