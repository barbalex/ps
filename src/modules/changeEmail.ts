import { getAuthErrorCode, type AuthError } from './signInError.ts'

/**
 * Changing the login e-mail (ChangeEmailDialog): what is wrong with a new
 * address before anything is sent, and what the auth server's answers mean.
 * The flow itself is the auth server's — a code to the current address, then
 * one to the new one (backend/auth/auth.mjs, emailOtpOptions.changeEmail).
 */

export const newEmailProblem = (
  newEmail: string,
  currentEmail: string | null | undefined,
): 'invalid' | 'same' | null => {
  const address = newEmail.trim().toLowerCase()
  // no spaces, one @, a dot after it: enough to catch a slip of the finger.
  // The auth server has the last word on what an address is
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return 'invalid'
  if (address === currentEmail?.trim().toLowerCase()) return 'same'
  return null
}

export type EmailChangeErrorKind =
  'invalid' | 'code' | 'attempts' | 'rateLimited' | 'other'

/** an answer of the auth client, with the status it came with */
export type AuthClientError = AuthError & { status?: number | string }

export const getEmailChangeErrorKind = (
  error: AuthClientError,
): EmailChangeErrorKind => {
  const code = getAuthErrorCode(error)
  if (code === 'INVALID_EMAIL') return 'invalid'
  if (code === 'INVALID_OTP' || code === 'OTP_EXPIRED') return 'code'
  if (code === 'TOO_MANY_ATTEMPTS') return 'attempts'
  // the server's limiter answers 429 without a code of its own
  if (code === 'TOO_MANY_REQUESTS' || String(error?.status) === '429') {
    return 'rateLimited'
  }
  return 'other'
}
