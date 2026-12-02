import { betterAuth } from 'better-auth'
import {
  APIError,
  createAuthMiddleware,
  getIP,
  isAPIError,
} from 'better-auth/api'
import { emailOTP, twoFactor } from 'better-auth/plugins'
import { passkey } from '@better-auth/passkey'
import FormData from 'form-data'
import Mailgun from 'mailgun.js'
import { Pool } from 'pg'
import {
  MIN_PASSWORD_LENGTH,
  createSignInThrottle,
  isKnownBreachedPassword,
} from './passwordPolicy.mjs'
import { getMicrosoftUserInfo } from './microsoftIdentity.mjs'

const DATABASE_URL = process.env.DATABASE_URL
const AUTH_FALLBACK_BASE_URL =
  process.env.BETTER_AUTH_URL?.trim() || 'https://auth.promote-species.app'
// Dynamic baseURL: the auth server sits behind Caddy, which passes the
// public address on in x-forwarded-host. The base URL is therefore resolved
// per request from Host / x-forwarded-host against this allow-list
// (advanced.trustedProxyHeaders lets the forwarded header through).
const baseURL = {
  allowedHosts: ['auth.promote-species.app'],
  fallback: AUTH_FALLBACK_BASE_URL,
  // resolve https even when the internal proxy hop speaks plain http and no
  // x-forwarded-proto is present
  protocol: 'https',
}
const DEFAULT_CLIENT_ORIGIN = 'http://localhost:5176'
const PASSKEY_ORIGIN = (
  process.env.CLIENT_ORIGIN?.trim() || DEFAULT_CLIENT_ORIGIN
).replace(/\/$/, '')
const PASSKEY_RP_ID =
  process.env.PASSKEY_RP_ID?.trim() ||
  (() => {
    try {
      const host = new URL(PASSKEY_ORIGIN).hostname
      return host === 'localhost' ? 'localhost' : host
    } catch {
      return 'localhost'
    }
  })()
const PASSKEY_RP_NAME = process.env.PASSKEY_RP_NAME?.trim() || 'Promote Species'
const GITHUB_CLIENT_ID = process.env.GITHUB_CLIENT_ID?.trim()
const GITHUB_CLIENT_SECRET = process.env.GITHUB_CLIENT_SECRET?.trim()
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID?.trim()
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET?.trim()
const MICROSOFT_CLIENT_ID = process.env.MICROSOFT_CLIENT_ID?.trim()
const MICROSOFT_CLIENT_SECRET = process.env.MICROSOFT_CLIENT_SECRET?.trim()
// which accounts may sign in: those of every organisation and personal
// Microsoft accounts (common), or only "organizations", or only "consumers"
const MICROSOFT_TENANT_ID = process.env.MICROSOFT_TENANT_ID?.trim() || 'common'
// sovereign clouds answer elsewhere; the tests point it at a stand-in
const MICROSOFT_AUTHORITY = process.env.MICROSOFT_AUTHORITY?.trim()
const MAILGUN_API_KEY = process.env.MAILGUN_API_KEY?.trim()
const MAILGUN_BASE_URL = process.env.MAILGUN_BASE_URL?.trim()
const MAILGUN_DOMAIN = process.env.MAILGUN_DOMAIN?.trim()
const MAILGUN_FROM = process.env.MAILGUN_FROM?.trim()
const requiredTrustedOrigins = [
  'http://localhost:5176',
  'https://promote-species.app',
]
const configuredTrustedOrigins = [
  process.env.CLIENT_ORIGIN,
  ...(process.env.CORS_ORIGINS ?? '').split(','),
]
  .map((value) => value?.trim())
  .filter(Boolean)
const trustedOrigins = [
  ...new Set([...configuredTrustedOrigins, ...requiredTrustedOrigins]),
]

const socialProviders = {}

const SUPPORTED_EMAIL_LANGUAGES = ['de', 'en', 'fr', 'it']

const getHeader = (source, name) => {
  if (!source) return undefined

  if (typeof source.headers?.get === 'function') {
    return source.headers.get(name) ?? undefined
  }

  if (typeof source.request?.headers?.get === 'function') {
    return source.request.headers.get(name) ?? undefined
  }

  const headers = source.headers ?? source.request?.headers
  if (!headers || typeof headers !== 'object') return undefined

  const direct = headers[name] ?? headers[name.toLowerCase()]
  if (typeof direct === 'string') return direct
  if (Array.isArray(direct)) return direct[0]
  return undefined
}

const getEmailLanguage = (source) => {
  const explicitLanguage = getHeader(source, 'x-app-language')?.toLowerCase()
  if (SUPPORTED_EMAIL_LANGUAGES.includes(explicitLanguage)) {
    return explicitLanguage
  }

  const acceptLanguage = getHeader(source, 'accept-language')
  if (!acceptLanguage) return 'de'

  for (const part of acceptLanguage.split(',')) {
    const baseLanguage = part.trim().split(';')[0]?.split('-')[0]?.toLowerCase()
    if (SUPPORTED_EMAIL_LANGUAGES.includes(baseLanguage)) {
      return baseLanguage
    }
  }

  return 'de'
}

const logEmailLanguageDecision = ({ source, resolvedLanguage, kind, type }) => {
  console.info('[auth-email-language]', {
    kind,
    type,
    resolvedLanguage,
    explicitLanguage: getHeader(source, 'x-app-language') ?? null,
    acceptLanguage: getHeader(source, 'accept-language') ?? null,
    origin: getHeader(source, 'origin') ?? null,
    referer: getHeader(source, 'referer') ?? null,
  })
}

const otpEmailMessages = {
  de: {
    actions: {
      'sign-in': 'um dich anzumelden',
      'email-verification': 'um deine E-Mail-Adresse zu bestätigen',
      'change-email': 'um deine E-Mail-Adresse zu ändern',
      'forget-password': 'um dein Passwort zurückzusetzen',
      'two-factor': 'um die Zwei-Faktor-Authentifizierung abzuschliessen',
      default: 'um fortzufahren',
    },
    subject: (action) => `Dein Einmal-Code für Promote Species (${action})`,
    text: (otp, action) =>
      `Dein Einmal-Code lautet: ${otp}\n\nVerwende diesen Code, ${action}. Der Code läuft in wenigen Minuten ab.`,
  },
  en: {
    actions: {
      'sign-in': 'to sign in',
      'email-verification': 'to verify your email',
      'change-email': 'to change your email address',
      'forget-password': 'to reset your password',
      'two-factor': 'for two-factor authentication',
      default: 'to continue',
    },
    subject: (action) => `Your one-time code for Promote Species (${action})`,
    text: (otp, action) =>
      `Your one-time code is: ${otp}\n\nUse this code ${action}. The code expires in a few minutes.`,
  },
  fr: {
    actions: {
      'sign-in': 'vous connecter',
      'email-verification': 'vérifier votre adresse e-mail',
      'change-email': 'changer votre adresse e-mail',
      'forget-password': 'réinitialiser votre mot de passe',
      'two-factor': "terminer l'authentification à deux facteurs",
      default: 'continuer',
    },
    subject: (action) =>
      `Votre code à usage unique pour Promote Species (${action})`,
    text: (otp, action) =>
      `Votre code à usage unique est: ${otp}\n\nUtilisez ce code pour ${action}. Le code expire dans quelques minutes.`,
  },
  it: {
    actions: {
      'sign-in': 'accedere',
      'email-verification': 'verificare la tua e-mail',
      'change-email': 'cambiare il tuo indirizzo e-mail',
      'forget-password': 'reimpostare la tua password',
      'two-factor': "completare l'autenticazione a due fattori",
      default: 'continuare',
    },
    subject: (action) =>
      `Il tuo codice monouso per Promote Species (${action})`,
    text: (otp, action) =>
      `Il tuo codice monouso è: ${otp}\n\nUsa questo codice per ${action}. Il codice scade tra pochi minuti.`,
  },
}

const resetPasswordEmailMessages = {
  de: {
    subject: 'Setze dein Passwort für Promote Species zurück',
    text: (url) =>
      `Klicke auf den folgenden Link, um dein Passwort zurückzusetzen:\n\n${url}\n\nDieser Link läuft in 1 Stunde ab.\n\nFalls du dies nicht angefordert hast, kannst du diese E-Mail ignorieren.`,
  },
  en: {
    subject: 'Reset your password for Promote Species',
    text: (url) =>
      `Click the link below to reset your password:\n\n${url}\n\nThis link expires in 1 hour.\n\nIf you did not request this, you can safely ignore this email.`,
  },
  fr: {
    subject: 'Réinitialisez votre mot de passe pour Promote Species',
    text: (url) =>
      `Cliquez sur le lien ci-dessous pour réinitialiser votre mot de passe:\n\n${url}\n\nCe lien expire dans 1 heure.\n\nSi vous n'avez pas demandé cela, vous pouvez ignorer cet e-mail.`,
  },
  it: {
    subject: 'Reimposta la tua password per Promote Species',
    text: (url) =>
      `Fai clic sul link qui sotto per reimpostare la tua password:\n\n${url}\n\nQuesto link scade tra 1 ora.\n\nSe non hai richiesto questa operazione, puoi ignorare questa e-mail.`,
  },
}

if (GITHUB_CLIENT_ID && GITHUB_CLIENT_SECRET) {
  socialProviders.github = {
    clientId: GITHUB_CLIENT_ID,
    clientSecret: GITHUB_CLIENT_SECRET,
  }
} else {
  console.warn(
    'GitHub auth provider is disabled because credentials are missing',
  )
}

if (GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET) {
  socialProviders.google = {
    clientId: GOOGLE_CLIENT_ID,
    clientSecret: GOOGLE_CLIENT_SECRET,
  }
} else {
  console.warn(
    'Google auth provider is disabled because credentials are missing',
  )
}
if (MICROSOFT_CLIENT_ID && MICROSOFT_CLIENT_SECRET) {
  socialProviders.microsoft = {
    clientId: MICROSOFT_CLIENT_ID,
    clientSecret: MICROSOFT_CLIENT_SECRET,
    tenantId: MICROSOFT_TENANT_ID,
    ...(MICROSOFT_AUTHORITY ? { authority: MICROSOFT_AUTHORITY } : {}),
    // signing in and the profile are all that is needed. The stock default
    // also asks for the profile photo and for access that outlives the sign-in
    disableDefaultScope: true,
    scope: ['openid', 'profile', 'email'],
    // the stock profile rule takes the e-mail claim of a work account, which
    // its organisation's administrators may set to any address
    getUserInfo: getMicrosoftUserInfo,
  }
} else {
  console.warn(
    'Microsoft auth provider is disabled because credentials are missing',
  )
}

// exported for the tests (tests/authEmailChange.test.ts): the mail of a
// one-time code, in the language the request asked for
export const buildOtpMessage = ({ otp, type, source }) => {
  const language = getEmailLanguage(source)
  logEmailLanguageDecision({
    source,
    resolvedLanguage: language,
    kind: 'otp',
    type,
  })
  const dictionary = otpEmailMessages[language] ?? otpEmailMessages.de
  const action = dictionary.actions[type] ?? dictionary.actions.default

  return {
    subject: dictionary.subject(action),
    text: dictionary.text(otp, action),
  }
}

const buildResetPasswordMessage = ({ url, source }) => {
  const language = getEmailLanguage(source)
  logEmailLanguageDecision({
    source,
    resolvedLanguage: language,
    kind: 'reset-password',
  })
  const dictionary =
    resetPasswordEmailMessages[language] ?? resetPasswordEmailMessages.de

  return {
    subject: dictionary.subject,
    text: dictionary.text(url),
  }
}

const mailgunClient = MAILGUN_API_KEY
  ? new Mailgun(FormData).client({
      username: 'api',
      key: MAILGUN_API_KEY,
      ...(MAILGUN_BASE_URL ? { url: MAILGUN_BASE_URL } : {}),
    })
  : null

const sendOtpEmail = async ({ email, otp, type, source }) => {
  const { subject, text } = buildOtpMessage({ otp, type, source })
  const resolvedDomain = MAILGUN_DOMAIN || 'mail.promote-species.app'
  const resolvedFrom =
    MAILGUN_FROM || `Promote Species <postmaster@${resolvedDomain}>`

  if (!mailgunClient) {
    console.warn(
      `[email-otp] MAILGUN_API_KEY is not configured. OTP for ${email} (${type}): ${otp}`,
    )
    return
  }

  try {
    await mailgunClient.messages.create(resolvedDomain, {
      from: resolvedFrom,
      to: [email],
      subject,
      text,
    })
  } catch (error) {
    throw new Error(`mailgun email otp send failed: ${String(error)}`)
  }
}

// The options of the e-mail code plugin, on their own so that the tests
// (tests/authEmailChange.test.ts) can run the very same configuration on an
// in-memory database.
export const emailOtpOptions = {
  disableSignUp: true,
  overrideDefaultEmailVerification: true,
  sendVerificationOnSignUp: true,
  // a signed-in user changes the login address in two steps,
  // /email-otp/request-email-change then /email-otp/change-email: with
  // a code to the current address first, so that a stolen session alone
  // cannot move the account to an address of the thief's choosing, and
  // then one to the new address, which is only written once it was entered
  changeEmail: {
    enabled: true,
    verifyCurrentEmail: true,
  },
  async sendVerificationOTP({ email, otp, type }, ctx) {
    await sendOtpEmail({ email, otp, type, source: ctx })
  },
}

export const pool = new Pool({ connectionString: DATABASE_URL })

// Password policy (passwordPolicy.mjs). Kept in memory, like the limiter:
// fine for the single auth instance.
const signInThrottle = createSignInThrottle()
const clientAddress = (ctx) =>
  getIP(ctx.request, ctx.context.options) ?? 'unknown'
const PASSWORD_SETTING_PATHS = [
  '/sign-up/email',
  '/change-password',
  '/reset-password',
]

export const auth = betterAuth({
  baseURL,
  appName: 'Promote Species',
  basePath: '/auth',
  database: pool,
  advanced: {
    database: {
      // Keep DB-generated IDs for users (uuid_generate_v7).
      generateId: false,
      // experimental: { joins: true },
    },
    // resolve the per-request baseURL from x-forwarded-host (see baseURL)
    trustedProxyHeaders: true,
    // Caddy (docker network) appends the real client IP to x-forwarded-for;
    // trusting it lets rate limiting key per client instead of one shared bucket
    ipAddress: {
      trustedProxies: ['172.16.0.0/12', '127.0.0.1'],
    },
  },
  // Brute-force protection: better-auth's built-in limiter, enabled explicitly
  // instead of relying on the implicit NODE_ENV=production default. Keyed per
  // client IP + path (Caddy passes the real client IP, see advanced.ipAddress).
  // Built-in special rules are stricter than the general limit:
  // /sign-in*, /sign-up*, /change-password, /change-email, /two-factor/* → 3
  // per 10s; password reset + /email-otp/* → 3 per 60s. In-memory storage is
  // fine for the single auth instance (no rateLimit table needed).
  rateLimit: {
    enabled: true,
    window: 10,
    max: 100,
    storage: 'memory',
  },
  // Password policy, on top of the limiter above (which only counts per
  // address). See passwordPolicy.mjs for the rules.
  // - guessing one account: after 5 failed passwords for one account from one
  //   address inside 10 minutes, that address waits 15 minutes for that
  //   account. Checked before the sign-in, counted in the after hook.
  // - new passwords (sign-up, change, reset) must not come from a known data
  //   breach. The length is checked by the endpoints themselves.
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === '/sign-in/email') {
        const email = ctx.body?.email
        if (typeof email === 'string' && email.trim()) {
          const address = clientAddress(ctx)
          if (signInThrottle.isBlocked(email.trim().toLowerCase(), address)) {
            throw APIError.from('TOO_MANY_REQUESTS', {
              code: 'TOO_MANY_ATTEMPTS',
              message:
                'Too many failed sign-in attempts. Try again in 15 minutes.',
            })
          }
        }
        return
      }
      if (!PASSWORD_SETTING_PATHS.includes(ctx.path)) return
      const password = ctx.body?.newPassword ?? ctx.body?.password
      if (
        typeof password === 'string' &&
        password.length >= MIN_PASSWORD_LENGTH &&
        (await isKnownBreachedPassword(password, {
          url: process.env.PWNED_PASSWORDS_API_URL?.trim() || undefined,
        }))
      ) {
        throw APIError.from('BAD_REQUEST', {
          code: 'PASSWORD_COMPROMISED',
          message:
            'This password appears in a known data breach. Please choose another one.',
        })
      }
    }),
    // Counts a failed sign-in and forgets the failures after a successful
    // one. Runs for a rejected sign-in too: the endpoint's error is then
    // `returned` (onAPIError gets the library's context, not the request).
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== '/sign-in/email') return
      const email = ctx.body?.email
      if (typeof email !== 'string') return
      const account = email.trim().toLowerCase()
      const address = clientAddress(ctx)
      if (isAPIError(ctx.context.returned)) {
        if (ctx.context.returned.body?.code === 'INVALID_EMAIL_OR_PASSWORD') {
          signInThrottle.recordFailure(account, address)
        }
        return
      }
      // anything but an error means the password was right — also when a
      // second factor is still ahead (that plugin withdraws `newSession`)
      signInThrottle.reset(account, address)
    }),
  },
  // joins causing error thus uncommented.
  // TODO: test later and consider re-enabling if it can be made to work
  // experimental: { joins: true },
  trustedOrigins,
  emailAndPassword: {
    enabled: true,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    requireEmailVerification: true,
    // a reset is what people do when they suspect a leak: end every session
    revokeSessionsOnPasswordReset: true,
    async sendResetPassword({ user, url, token }, request) {
      const { subject, text } = buildResetPasswordMessage({
        url,
        source: request,
      })
      const resolvedDomain = MAILGUN_DOMAIN || 'mail.promote-species.app'
      const resolvedFrom =
        MAILGUN_FROM || `Promote Species <postmaster@${resolvedDomain}>`

      if (!mailgunClient) {
        console.warn(
          `[password-reset] MAILGUN_API_KEY is not configured. Reset link for ${user.email}: ${url}`,
        )
        return
      }

      try {
        await mailgunClient.messages.create(resolvedDomain, {
          from: resolvedFrom,
          to: [user.email],
          subject,
          text,
        })
      } catch (error) {
        throw new Error(
          `mailgun password reset email send failed: ${String(error)}`,
        )
      }
    },
  },
  plugins: [
    twoFactor({
      issuer: 'Promote Species',
      allowPasswordless: true,
      // no skipVerificationOnEnable: an authenticator app only counts as
      // second factor once the user confirmed a code from it (verify-totp).
      // Until then two_factor_enabled stays false and sign-in works without it
      twoFactorTable: 'auth_two_factors',
      otpOptions: {
        async sendOTP({ user, otp }, ctx) {
          if (!user?.email) {
            throw new Error('two-factor otp send failed: missing user email')
          }
          await sendOtpEmail({
            email: user.email,
            otp,
            type: 'two-factor',
            source: ctx,
          })
        },
      },
      schema: {
        user: {
          fields: {
            twoFactorEnabled: 'two_factor_enabled',
          },
        },
        twoFactor: {
          fields: {
            id: 'id',
            userId: 'user_id',
            secret: 'secret',
            backupCodes: 'backup_codes',
            verified: 'verified',
            failedVerificationCount: 'failed_verification_count',
            lockedUntil: 'locked_until',
            createdAt: 'created_at',
            updatedAt: 'updated_at',
          },
        },
      },
    }),
    emailOTP(emailOtpOptions),
    passkey({
      rpID: PASSKEY_RP_ID,
      rpName: PASSKEY_RP_NAME,
      origin: PASSKEY_ORIGIN,
      schema: {
        passkey: {
          modelName: 'auth_passkeys',
          fields: {
            id: 'auth_passkey_id',
            name: 'name',
            publicKey: 'public_key',
            userId: 'user_id',
            credentialID: 'credential_id',
            counter: 'counter',
            deviceType: 'device_type',
            backedUp: 'backed_up',
            transports: 'transports',
            createdAt: 'created_at',
            aaguid: 'aaguid',
          },
        },
      },
    }),
  ],
  socialProviders,
  user: {
    deleteUser: { enabled: true },
    modelName: 'users',
    fields: {
      // do I need to set how the id is generated?
      id: 'user_id',
      name: 'name',
      email: 'email',
      image: 'image',
      emailVerified: 'email_verified',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
    additionalFields: {
      label: {
        type: 'string',
        required: false,
        input: false,
      },
    },
  },
  session: {
    modelName: 'auth_sessions',
    fields: {
      id: 'auth_session_id',
      userId: 'user_id',
      token: 'token',
      expiresAt: 'expires_at',
      ipAddress: 'ip_address',
      userAgent: 'user_agent',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
  },
  account: {
    // OAuth state is persisted in the database, and the state cookie binds the
    // callback to the browser that started the sign-in (so nobody can be
    // signed into an account that is not theirs). The cookie check was skipped
    // while the UI and the callbacks ran on different origins; that setup is
    // retired, and the check was confirmed with a real Google sign-in
    // (29.11.2026, on the dev stack).
    storeStateStrategy: 'database',
    // A signed-in user may link a Google or Microsoft account whose address
    // differs from the account's own ("Anmeldemethoden" on the settings page).
    // This is the explicit, authenticated linking flow only — the user proves
    // the session and the provider account. Linking at sign-in stays bound to
    // matching e-mails.
    accountLinking: {
      allowDifferentEmails: true,
    },
    modelName: 'auth_accounts',
    fields: {
      id: 'auth_account_id',
      userId: 'user_id',
      accountId: 'sso_account_id',
      providerId: 'provider_id',
      accessToken: 'access_token',
      refreshToken: 'refresh_token',
      accessTokenExpiresAt: 'access_token_expires_at',
      refreshTokenExpiresAt: 'refresh_token_expires_at',
      scope: 'scope',
      idToken: 'id_token',
      password: 'password',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
  },
  verification: {
    modelName: 'auth_verifications',
    fields: {
      id: 'auth_verification_id',
      identifier: 'identifier',
      value: 'value',
      expiresAt: 'expires_at',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
  },
})
