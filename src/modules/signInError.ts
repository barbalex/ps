export type SignInErrorKind =
  'credentials' | 'unverified' | 'throttled' | 'other'

/** the auth client hands the server's error over with its code in `body` */
export type AuthError =
  | {
      code?: string
      body?: { code?: string }
      message?: string
    }
  | null
  | undefined

export const getAuthErrorCode = (error: AuthError): string =>
  (error?.code ?? error?.body?.code ?? '').toUpperCase()

/**
 * better-auth answers an unknown email and a wrong password with the same
 * INVALID_EMAIL_OR_PASSWORD, so that the existence of an account stays
 * private. A form must therefore never claim to know which of the two was
 * wrong. Only "email not verified" and "too many attempts" carry a next step
 * for the user.
 */
export const getSignInErrorKind = (error: AuthError): SignInErrorKind => {
  const code = getAuthErrorCode(error)
  const message = (error?.message ?? '').toLowerCase()

  if (
    code === 'EMAIL_NOT_VERIFIED' ||
    message.includes('email is not verified')
  ) {
    return 'unverified'
  }

  // the address has to wait for this account (backend/auth/passwordPolicy.mjs)
  if (
    code === 'TOO_MANY_ATTEMPTS' ||
    message.includes('too many failed sign-in attempts')
  ) {
    return 'throttled'
  }

  if (
    code === 'INVALID_EMAIL_OR_PASSWORD' ||
    message.includes('invalid email or password') ||
    message.includes('invalid credentials') ||
    message.includes('user not found')
  ) {
    return 'credentials'
  }

  return 'other'
}
