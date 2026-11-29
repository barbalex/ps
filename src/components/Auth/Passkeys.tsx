import { useEffect, useState } from 'react'
import { useIntl } from 'react-intl'

import { authClient } from '../../modules/authClient.ts'
import styles from './Auth.module.css'

type PasskeysProps = {
  onLoggedIn: (onError?: (msg: string) => void) => Promise<void>
}

// the client answers either with { error } or with { data, error }
const getError = (
  result: unknown,
): { code?: string; message?: string } | undefined => {
  if (!result || typeof result !== 'object') return undefined
  const { error, data } = result as {
    error?: { code?: string; message?: string } | null
    data?: { error?: { code?: string; message?: string } | null } | null
  }
  return error ?? data?.error ?? undefined
}

export const Passkeys = ({ onLoggedIn }: PasskeysProps) => {
  const { formatMessage } = useIntl()
  const passkeySignInLabel = formatMessage({
    id: 'authPasskeyBtn',
    defaultMessage: 'Mit Passkey anmelden',
  })
  const passkeyHintLabel = formatMessage({
    id: 'authPasskeyHint',
    defaultMessage:
      'Ohne Passwort – mit Fingerabdruck, Gesicht oder PIN. Nach der Registrierung kannst du ein Passkey einrichten.',
  })
  const passkeyFailedLabel = formatMessage({
    id: 'authPasskeyFailed',
    defaultMessage: 'Passkey-Anmeldung fehlgeschlagen. Bitte erneut versuchen.',
  })
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')

  // Saved passkeys are offered in the e-mail field's autofill (it carries
  // autocomplete="username webauthn"). Such a request only completes when the
  // user picks a passkey; until then it stays pending, and it is dropped
  // silently when the user signs in another way.
  useEffect(() => {
    if (
      typeof window.PublicKeyCredential?.isConditionalMediationAvailable !==
      'function'
    ) {
      return
    }

    let isActive = true

    const offerPasskeys = async () => {
      if (!(await window.PublicKeyCredential.isConditionalMediationAvailable()))
        return
      const result = await authClient.signIn.passkey({ autoFill: true })
      if (!isActive || getError(result)) return
      await onLoggedIn()
    }

    offerPasskeys().catch(() => {
      // nothing to show: the button below still works
    })

    return () => {
      isActive = false
    }
  }, [onLoggedIn])

  const handlePasskeySignIn = async () => {
    setError('')
    setIsLoading(true)

    try {
      const result = await authClient.signIn.passkey()

      const signInError = getError(result)
      if (signInError) {
        setError(signInError.message || passkeyFailedLabel)
        return
      }

      await onLoggedIn(setError)
    } catch (err) {
      setError(passkeyFailedLabel)
      console.error('Passkey auth error:', err)
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className={styles.authSection}>
      {error && <div className={styles.generalError}>{error}</div>}
      <button
        type="button"
        className={styles.socialButton}
        onClick={handlePasskeySignIn}
        disabled={isLoading}
      >
        {passkeySignInLabel}
      </button>
      <p className={styles.authHint}>{passkeyHintLabel}</p>
    </div>
  )
}
