// Password policy, shared by the auth servers and the client (which needs the
// minimum length for its own validation).
// Source: backend/auth/passwordPolicy.mjs — mirrored by `npm run sync-sql` to
// backend-dev/auth/ and src/modules/, like shapeDefinitions.mjs. The client
// bundles this file: no Node-only APIs.

/** minimum length of a password that is set from now on; existing ones stay valid */
export const MIN_PASSWORD_LENGTH = 12

// Have I Been Pwned's range API. k-anonymity: a lookup sends only the first
// five characters of the hashed password, never the password or its full hash.
const PWNED_RANGE_URL = 'https://api.pwnedpasswords.com/range'
const LOOKUP_TIMEOUT_MS = 5000

const sha1Hex = async (text) => {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-1',
    new TextEncoder().encode(text),
  )
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()
}

/**
 * Looks a password up in the corpus of passwords known from data breaches.
 * Returns true for a password from that corpus, false for one that is not in
 * it — and null when the service could not be reached: setting a password
 * must not fail because a third party is down.
 */
export const isKnownBreachedPassword = async (
  password,
  { url = PWNED_RANGE_URL } = {},
) => {
  try {
    const hash = await sha1Hex(password)
    const response = await fetch(`${url}/${hash.slice(0, 5)}`, {
      headers: {
        'Add-Padding': 'true',
        'User-Agent': 'promote-species-password-check',
      },
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    })
    if (!response.ok) return null
    const suffix = hash.slice(5)
    const lines = (await response.text()).split(/\r?\n/)
    return lines.some((line) =>
      line.trim().toUpperCase().startsWith(`${suffix}:`),
    )
  } catch {
    return null
  }
}

// nothing is kept for pairs that neither count failures nor are blocked; a
// sweep keeps the table bounded even if addresses keep rotating
const MAX_ENTRIES = 20_000

/**
 * Failed sign-ins per account and client address. After `maxFailures` failed
 * attempts for one account from one address inside `windowMs`, that address
 * has to wait `blockMs` before it may try that account again — with the right
 * password too. Keyed by address, so nobody can lock somebody else out, and
 * only the password sign-in is affected (Google, passkeys and e-mail codes
 * are not).
 */
export const createSignInThrottle = ({
  maxFailures = 5,
  windowMs = 10 * 60_000,
  blockMs = 15 * 60_000,
  now = () => Date.now(),
} = {}) => {
  /** @type {Map<string, { failures: number[], blockedUntil: number }>} */
  const entries = new Map()
  const keyOf = (email, address) => `${email}|${address}`
  const liveFailures = (entry, time) =>
    entry.failures.filter((at) => time - at < windowMs)

  return {
    isBlocked(email, address, time = now()) {
      const key = keyOf(email, address)
      const entry = entries.get(key)
      if (!entry) return false
      if (entry.blockedUntil > time) return true
      if (liveFailures(entry, time).length === 0) entries.delete(key)
      return false
    },
    recordFailure(email, address, time = now()) {
      if (entries.size >= MAX_ENTRIES) {
        for (const [key, entry] of entries) {
          if (
            entry.blockedUntil <= time &&
            liveFailures(entry, time).length === 0
          ) {
            entries.delete(key)
          }
        }
      }
      const key = keyOf(email, address)
      const entry = entries.get(key) ?? { failures: [], blockedUntil: 0 }
      entry.failures = liveFailures(entry, time)
      entry.failures.push(time)
      if (entry.failures.length >= maxFailures) {
        entry.blockedUntil = time + blockMs
        entry.failures = []
      }
      entries.set(key, entry)
    },
    reset(email, address) {
      entries.delete(keyOf(email, address))
    },
  }
}
