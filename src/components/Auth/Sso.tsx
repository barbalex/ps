import { useEffect, useState } from 'react'
import { useIntl } from 'react-intl'

import {
  getAuthBaseUrl,
  getAuthRequestHeaders,
  signIn,
} from '../../modules/authClient.ts'
import type { OAuthErrorKind } from '../../modules/signInError.ts'
import { addressOfNext, whereNext } from '../../modules/whereNext.ts'
import styles from './Auth.module.css'

type SsoProps = {
  redirectTo: string
  /** registering: the first sign-in with a provider creates the account */
  signUp?: boolean
  /** why a sign-in that started here came back */
  failedSignIn: OAuthErrorKind | null
  clearFailedSignIn: () => void
}

// the sign-in providers this page can offer
type Provider = 'google' | 'microsoft'
const PROVIDERS: Provider[] = ['google', 'microsoft']
// until the server said which ones it has credentials for — and if it never does
const DEFAULT_PROVIDERS: Provider[] = ['google']

export const Sso = ({
  redirectTo,
  failedSignIn,
  clearFailedSignIn,
  signUp = false,
}: SsoProps) => {
  const { formatMessage } = useIntl()
  const googleSignInLabel = formatMessage({
    id: signUp ? 'authGoogleSignUpBtn' : 'authGoogleBtn',
    defaultMessage: signUp ?
      'Mit Google registrieren'
    : 'Mit Google anmelden',
  })
  const microsoftSignInLabel = formatMessage({
    id: signUp ? 'authMicrosoftSignUpBtn' : 'authMicrosoftBtn',
    defaultMessage: signUp ?
      'Mit Microsoft registrieren'
    : 'Mit Microsoft anmelden',
  })
  const [providers, setProviders] = useState<Provider[]>(DEFAULT_PROVIDERS)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')

  // a button only for a provider the server has credentials for
  useEffect(() => {
    let isActive = true
    fetch(`${getAuthBaseUrl()}/auth/sso-providers`, {
      headers: getAuthRequestHeaders(),
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { providers?: string[] } | null) => {
        if (isActive && Array.isArray(data?.providers)) {
          setProviders(
            PROVIDERS.filter((provider) => data?.providers?.includes(provider)),
          )
        }
      })
      .catch(() => {
        // the default stays
      })
    return () => {
      isActive = false
    }
  }, [])

  const failedMessage = (provider: Provider) =>
    provider === 'google' ?
      formatMessage({
        id: signUp ? 'authGoogleSignUpFailed' : 'authGoogleFailed',
        defaultMessage: signUp ?
          'Google-Registrierung fehlgeschlagen. Bitte erneut versuchen.'
        : 'Google-Anmeldung fehlgeschlagen. Bitte erneut versuchen.',
      })
    : formatMessage({
        id: signUp ? 'authMicrosoftSignUpFailed' : 'authMicrosoftFailed',
        defaultMessage: signUp ?
          'Microsoft-Registrierung fehlgeschlagen. Bitte erneut versuchen.'
        : 'Microsoft-Anmeldung fehlgeschlagen. Bitte erneut versuchen.',
      })

  const handleSignIn = async (provider: Provider) => {
    setError('')
    clearFailedSignIn()
    setIsLoading(true)

    try {
      // the provider's round trip ends where this sign-in was asked to go on
      // to: a page of this app — or, for a desktop companion's sign-in, the
      // auth server, where its consent page waits. This app's origin in
      // front of that address is not one: the auth server refuses it.
      const next = whereNext(redirectTo, {
        app: window.location.origin,
        auth: getAuthBaseUrl(),
      })
      const result = await signIn.social({
        provider,
        callbackURL: addressOfNext(next, window.location.origin),
        // a failed sign-in comes back to this page, which explains it
        errorCallbackURL: `${window.location.origin}${window.location.pathname}?redirect=${encodeURIComponent(redirectTo)}`,
      })

      if (result.error) {
        setError(result.error.message || failedMessage(provider))
      }
    } catch (err) {
      setError(failedMessage(provider))
      console.error(`${provider} auth error:`, err)
    } finally {
      setIsLoading(false)
    }
  }

  const failedSignInMessage = () => {
    switch (failedSignIn) {
      case 'accountNotLinked':
        return formatMessage({
          id: 'authSsoAccountNotLinked',
          defaultMessage:
            'Für diese E-Mail-Adresse besteht bereits ein Konto. Bitte melde dich so an wie bisher.',
        })
      case 'noVerifiedEmail':
        return formatMessage({
          id: 'authSsoNoVerifiedEmail',
          defaultMessage:
            'Mit diesem Konto wurde keine bestätigte E-Mail-Adresse übermittelt. Bitte melde dich mit E-Mail und Passwort an.',
        })
      case 'failed':
        return formatMessage({
          id: 'authSsoFailed',
          defaultMessage:
            'Die Anmeldung ist fehlgeschlagen. Bitte erneut versuchen.',
        })
      default:
        return ''
    }
  }

  return (
    <div className={styles.authSection}>
      {(error || failedSignIn) && (
        <div className={styles.generalError}>
          {error || failedSignInMessage()}
        </div>
      )}
      {providers.includes('google') && (
        <button
          type="button"
          className={styles.socialButton}
          onClick={() => handleSignIn('google')}
          disabled={isLoading}
        >
          <svg
            aria-hidden="true"
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 48 48"
            width="20"
            height="20"
          >
            <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
            <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
            <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
            <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.18 1.48-4.97 2.31-8.16 2.31-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
          </svg>
          {googleSignInLabel}
        </button>
      )}
      {providers.includes('microsoft') && (
        <button
          type="button"
          className={styles.socialButton}
          onClick={() => handleSignIn('microsoft')}
          disabled={isLoading}
        >
          <svg
            aria-hidden="true"
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 23 23"
            width="20"
            height="20"
          >
            <path fill="#f25022" d="M1 1h10v10H1z" />
            <path fill="#7fba00" d="M12 1h10v10H12z" />
            <path fill="#00a4ef" d="M1 12h10v10H1z" />
            <path fill="#ffb900" d="M12 12h10v10H12z" />
          </svg>
          {microsoftSignInLabel}
        </button>
      )}
    </div>
  )
}
