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

export type OAuthErrorKind =
  'accountNotLinked' | 'noVerifiedEmail' | 'cancelled' | 'failed'

/** true when someone tried to register an address that already has an account */
export const isExistingAccountError = (error: AuthError): boolean => {
  const code = getAuthErrorCode(error)
  const message = (error?.message ?? '').toLowerCase()
  return (
    code === 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL' ||
    code === 'USER_ALREADY_EXISTS' ||
    message.includes('user already exists')
  )
}

/**
 * A sign-in with Google or Microsoft that failed comes back to the login
 * page with `?error=…`. Only some codes tell the user what to do next;
 * "access_denied" is a sign-in given up and needs no words.
 */
export const getOAuthErrorKind = (code?: string): OAuthErrorKind => {
  switch ((code ?? '').toUpperCase()) {
    case 'ACCOUNT_NOT_LINKED':
      return 'accountNotLinked'
    case 'EMAIL_NOT_FOUND':
    case 'UNABLE_TO_GET_USER_INFO':
      return 'noVerifiedEmail'
    case 'ACCESS_DENIED':
      return 'cancelled'
    default:
      return 'failed'
  }
}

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
