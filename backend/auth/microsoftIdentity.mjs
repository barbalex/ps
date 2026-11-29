// The e-mail address a Microsoft sign-in vouches for.
// Source: backend/auth/microsoftIdentity.mjs — mirrored by `npm run sync-sql`
// to backend-dev/auth/, like pdfThumbnails.mjs. Server only.

// every personal Microsoft account (outlook.com, hotmail.com, …) carries this
// tenant in its token; organisations have a tenant of their own
// https://learn.microsoft.com/entra/identity-platform/id-token-claims-reference
const PERSONAL_ACCOUNT_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad'

const isEmailAddress = (value) =>
  typeof value === 'string' && /^[^\s@#]+@[^\s@#]+\.[^\s@#]+$/.test(value)

/**
 * Reads the claims of a Microsoft sign-in and returns the e-mail address that
 * Microsoft or the organisation vouches for — or null when the token vouches
 * for none.
 *
 * Which claim can be trusted depends on the kind of account:
 * - personal accounts: Microsoft issues an account for an e-mail address only
 *   once its owner confirmed it, so the e-mail claim holds.
 * - work and school accounts: the e-mail claim repeats an attribute that the
 *   organisation's administrators may set to any address, so it proves
 *   nothing. The sign-in name can only carry a domain the organisation has
 *   proven it owns. Guest names contain "#", and nobody reads mail at an
 *   onmicrosoft.com address.
 *
 * The account of an existing user is linked on this address, so it must be
 * one that nobody but its owner could present.
 */
export const microsoftIdentity = (claims) => {
  const claim = (name) =>
    typeof claims[name] === 'string' ? claims[name].trim().toLowerCase() : ''
  const email = claim('email')
  const userName = claim('preferred_username')

  if (claim('tid') === PERSONAL_ACCOUNT_TENANT) {
    const address = email || userName
    return isEmailAddress(address) ? { email: address } : null
  }
  if (isEmailAddress(userName) && !userName.endsWith('.onmicrosoft.com')) {
    return { email: userName }
  }
  return null
}

// the claims are read from the middle part of the token; its authenticity
// rests on the library having fetched it from the token endpoint itself
const tokenClaims = (idToken) => {
  try {
    return JSON.parse(
      Buffer.from(idToken.split('.')[1], 'base64url').toString(),
    )
  } catch {
    return {}
  }
}

/**
 * The provider's user profile. Returns null for a token that vouches for no
 * e-mail address: the sign-in then fails and comes back to the login page
 * with `error=unable_to_get_user_info`.
 */
export const getMicrosoftUserInfo = (token) => {
  if (typeof token?.idToken !== 'string') return null
  const claims = tokenClaims(token.idToken)
  const identity = microsoftIdentity(claims)
  if (!identity || typeof claims.oid !== 'string' || !claims.oid) return null
  return {
    user: {
      name:
        typeof claims.name === 'string' && claims.name.trim() ?
          claims.name.trim()
        : identity.email.split('@')[0],
      email: identity.email,
      emailVerified: true,
    },
    data: claims,
  }
}
