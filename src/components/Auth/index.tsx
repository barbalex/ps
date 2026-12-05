import { useState, useEffect, useCallback } from 'react'
import { useSearch, useRouter } from '@tanstack/react-router'
import { useIntl } from 'react-intl'

import { getSession, getAuthBaseUrl } from '../../modules/authClient.ts'
import { useMarkBootDone } from '../../modules/bootDone.ts'
import {
  getOAuthErrorKind,
  type OAuthErrorKind,
} from '../../modules/signInError.ts'
import { passkeysSupported } from '../../modules/passkeysSupported.ts'
import { whereNext } from '../../modules/whereNext.ts'
import { EmailPassword } from './EmailPassword.tsx'
import { Sso } from './Sso.tsx'
import { Passkeys } from './Passkeys.tsx'
import styles from './Auth.module.css'

export const Auth = () => {
  useMarkBootDone()
  const { formatMessage } = useIntl()
  const router = useRouter()
  const {
    redirect: redirectTo = '/data/projects',
    verificationExpired = false,
    error: failedSignInCode,
  } = useSearch({ from: '/_layout/auth' })
  const [isSignUp, setIsSignUp] = useState(false)
  // kept in state: the code leaves the address bar, so that a reload or a
  // link does not show the failure again
  const [failedSignIn, setFailedSignIn] = useState<OAuthErrorKind | null>(() =>
    failedSignInCode && getOAuthErrorKind(failedSignInCode) !== 'cancelled' ?
      getOAuthErrorKind(failedSignInCode)
    : null,
  )

  useEffect(() => {
    if (!failedSignInCode) return
    const params = new URLSearchParams(window.location.search)
    params.delete('error')
    params.delete('error_description')
    const search = params.toString()
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${search ? `?${search}` : ''}`,
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onLoggedIn = useCallback(
    async (onError?: (msg: string) => void) => {
      try {
        // dynamic import keeps @electric-sql out of the chunks loaded on
        // first paint; the db is only needed once login succeeds
        const { ensurePgliteDb } =
          await import('../../modules/ensurePgliteDb.ts')
        await ensurePgliteDb()
      } catch (err) {
        console.error('PGlite initialization failed:', err)
        onError?.(
          formatMessage({
            id: 'authUnexpectedError',
            defaultMessage:
              'Ein unerwarteter Fehler ist aufgetreten. Bitte erneut versuchen.',
          }),
        )
        return
      }
      // Use router.history.push instead of navigate() to avoid TanStack Router
      // re-applying route search params on top of any search already in redirectTo
      // (navigate({ to }) embeds the path into nextPathname AND appends nextSearch,
      // producing double search params like ?onlyForm=false?onlyForm=false).
      const next = whereNext(redirectTo, {
        app: window.location.origin,
        auth: getAuthBaseUrl(),
      })
      // another server is the browser's to reach: a desktop companion's
      // sign-in waits at the auth server
      if (next?.kind === 'handOver') return window.location.assign(next.url)
      router.history.push(next?.kind === 'inApp' ? next.to : '/data/projects')
    },
    [formatMessage, redirectTo, router],
  )

  useEffect(() => {
    let isActive = true

    const run = async () => {
      try {
        const result = await getSession({
          query: { disableCookieCache: true },
        })
        const session =
          result && typeof result === 'object' && 'data' in result ?
            result.data
          : result
        if (isActive && session?.user) {
          onLoggedIn()
        }
      } catch {
        // stay on auth form when no valid session exists
      }
    }

    run()

    return () => {
      isActive = false
    }
  }, [onLoggedIn])

  return (
    <div className={styles.authContainer}>
      <div className={styles.authCard}>
        <div className={styles.authHeader}>
          <h1 className={styles.authTitle}>
            {isSignUp ?
              formatMessage({
                id: 'authCreateAccount',
                defaultMessage: 'Konto erstellen',
              })
            : formatMessage({
                id: 'authWelcomeBack',
                defaultMessage: 'Anmeldung',
              })
            }
          </h1>
          <p className={styles.authSwitchMode}>
            {isSignUp ?
              <>
                {formatMessage({
                  id: 'authHaveAccount',
                  defaultMessage: 'Bereits ein Konto?',
                })}{' '}
                <button
                  type="button"
                  className={styles.authSwitchLink}
                  onClick={() => setIsSignUp(false)}
                >
                  {formatMessage({
                    id: 'authSignInBtn',
                    defaultMessage: 'Anmelden',
                  })}
                </button>
              </>
            : <>
                {formatMessage({
                  id: 'authNoAccount',
                  defaultMessage: 'Noch kein Konto?',
                })}{' '}
                <button
                  type="button"
                  className={styles.authSwitchLink}
                  onClick={() => setIsSignUp(true)}
                >
                  {formatMessage({
                    id: 'authSignUpBtn',
                    defaultMessage: 'Registrieren',
                  })}
                </button>
              </>
            }
          </p>
          <p className={styles.previewHint}>
            {formatMessage({
              id: 'authPreviewCredentialsHint',
              defaultMessage:
                'Während die App gebaut wird, kannst du mit einem Test-Benutzer anmelden: E-Mail test@test.ch, Passwort test-test-2026',
            })}
          </p>
        </div>

        {/* the one-click ways first; the e-mail form below asks for a
            password, which nobody with Google or Microsoft needs. A passkey
            belongs to an account, so it signs in only. */}
        {!isSignUp && passkeysSupported() && (
          <Passkeys onLoggedIn={onLoggedIn} />
        )}
        <Sso
          redirectTo={redirectTo}
          failedSignIn={failedSignIn}
          clearFailedSignIn={() => setFailedSignIn(null)}
          signUp={isSignUp}
        />

        <EmailPassword
          onLoggedIn={onLoggedIn}
          isSignUp={isSignUp}
          setIsSignUp={setIsSignUp}
          redirectTo={redirectTo}
          verificationExpired={verificationExpired}
        />
      </div>
    </div>
  )
}
