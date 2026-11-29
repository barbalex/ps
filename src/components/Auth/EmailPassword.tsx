import { useState, FormEvent, useEffect, useRef } from 'react'
import { useIntl } from 'react-intl'
import { MdVisibility, MdVisibilityOff } from 'react-icons/md'

import {
  authClient,
  signUp,
  signIn,
  getSession,
  getAuthBaseUrl,
  getAuthRequestHeaders,
} from '../../modules/authClient.ts'
import { MIN_PASSWORD_LENGTH } from '../../modules/passwordPolicy.mjs'
import {
  getAuthErrorCode,
  getSignInErrorKind,
  isExistingAccountError,
  type AuthError,
  type SignInErrorKind,
} from '../../modules/signInError.ts'
import styles from './Auth.module.css'

type TwoFactorMethod = 'otp' | 'totp'

const TWO_FACTOR_PREFERRED_METHOD_KEY = 'twoFactorPreferredMethod'

type EmailPasswordProps = {
  onLoggedIn: (onError?: (msg: string) => void) => Promise<void>
  isSignUp: boolean
  setIsSignUp: (value: boolean) => void
  redirectTo: string
  verificationExpired: boolean
}

export const EmailPassword = ({
  onLoggedIn,
  isSignUp,
  setIsSignUp,
  redirectTo,
  verificationExpired,
}: EmailPasswordProps) => {
  const { formatMessage } = useIntl()
  const signInLabel = formatMessage({
    id: 'authSignInBtn',
    defaultMessage: 'Anmelden',
  })
  const signUpLabel = formatMessage({
    id: 'authSignUpBtn',
    defaultMessage: 'Registrieren',
  })
  const requestPasswordResetLabel = formatMessage({
    id: 'authRequestPasswordResetBtn',
    defaultMessage: 'Reset-Link senden',
  })
  const confirmPasswordResetLabel = formatMessage({
    id: 'authConfirmPasswordResetBtn',
    defaultMessage: 'Passwort ändern',
  })
  const forgotPasswordShowLabel = formatMessage({
    id: 'authForgotPasswordShow',
    defaultMessage: 'Neues Passwort setzen',
  })
  const forgotPasswordHideLabel = formatMessage({
    id: 'authForgotPasswordHide',
    defaultMessage: 'Formular für neues Passwort ausblenden',
  })
  const showPasswordLabel = formatMessage({
    defaultMessage: 'Passwort anzeigen',
  })
  const hidePasswordLabel = formatMessage({
    defaultMessage: 'Passwort verbergen',
  })
  const orDividerLabel = formatMessage({
    id: 'authOrDivider',
    defaultMessage: 'oder',
  })
  const [showForgotPassword, setShowForgotPassword] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordResetToken, setPasswordResetToken] = useState('')
  const [passwordResetNewPassword, setPasswordResetNewPassword] = useState('')
  const [passwordResetMessage, setPasswordResetMessage] = useState('')
  const [isPasswordResetLoading, setIsPasswordResetLoading] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')
  // the address already has an account: the ways into it are shown instead
  const [accountExists, setAccountExists] = useState(false)
  // a password sign-in failed: a reminder that there are other methods
  const [otherMethodsHint, setOtherMethodsHint] = useState(false)
  // the message after a registration survives the switch to signing in
  const keepResetMessageRef = useRef(false)
  // the last sign-in attempt failed because the address was not confirmed
  // yet: offer a new confirmation code right here
  const [verificationRequired, setVerificationRequired] = useState(false)
  const [passwordVisibility, setPasswordVisibility] = useState({
    password: false,
    confirmPassword: false,
    passwordResetNewPassword: false,
  })
  const [fieldErrors, setFieldErrors] = useState<{
    email?: string
    password?: string
    confirmPassword?: string
    passwordResetNewPassword?: string
  }>({})
  const [isSendingVerification, setIsSendingVerification] = useState(false)
  const [verificationOtp, setVerificationOtp] = useState('')
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false)
  const [verificationResendSent, setVerificationResendSent] = useState(false)
  const [verificationMessage, setVerificationMessage] = useState('')
  const [verificationMessageIsError, setVerificationMessageIsError] =
    useState(false)
  const [emailVerifiedInForm, setEmailVerifiedInForm] = useState(false)
  const [twoFactorRequired, setTwoFactorRequired] = useState(false)
  const [twoFactorCode, setTwoFactorCode] = useState('')
  const [twoFactorMethods, setTwoFactorMethods] = useState<TwoFactorMethod[]>(
    [],
  )
  const [twoFactorMethod, setTwoFactorMethod] = useState<TwoFactorMethod>('otp')
  // off by default: a trusted browser skips the second factor for 30 days
  const [twoFactorTrustDevice, setTwoFactorTrustDevice] = useState(false)
  const [isTwoFactorLoading, setIsTwoFactorLoading] = useState(false)
  const [twoFactorMessage, setTwoFactorMessage] = useState('')
  const [twoFactorMessageIsError, setTwoFactorMessageIsError] = useState(false)
  const isSignInSubmitDisabled =
    !isSignUp &&
    (twoFactorRequired
      ? !twoFactorCode.trim()
      : !email.trim() || !password.trim())
  // the confirm field may stay empty: these may be the credentials of an
  // account that exists, which the submit then signs in with (handleSubmit)
  const isSignUpSubmitDisabled =
    isSignUp &&
    (!email.trim() ||
      !password.trim() ||
      (confirmPassword.trim() !== '' && password !== confirmPassword))

  useEffect(() => {
    if (!verificationExpired) return

    setError(
      formatMessage({
        id: 'authVerificationGraceExpired',
        defaultMessage:
          'Bitte E-Mail bestätigen. Die 1-stündige Frist ist abgelaufen.',
      }),
    )
  }, [formatMessage, verificationExpired])

  useEffect(() => {
    // Check for reset token in URL query params
    const params = new URLSearchParams(window.location.search)
    const token = params.get('token')
    if (token) {
      setPasswordResetToken(token)
      setShowForgotPassword(true)
    }
  }, [])

  const validateEmail = (email: string) => {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    return emailRegex.test(email)
  }

  const pickTwoFactorMethod = (methods: TwoFactorMethod[]) => {
    if (!methods.length) return 'otp' as TwoFactorMethod
    const saved =
      typeof window !== 'undefined'
        ? window.localStorage.getItem(TWO_FACTOR_PREFERRED_METHOD_KEY)
        : null
    if (saved === 'otp' || saved === 'totp') {
      if (methods.includes(saved)) return saved
    }
    if (methods.includes('otp')) return 'otp'
    if (methods.includes('totp')) return 'totp'
    return methods[0]
  }

  const getLocalizedSignInError = (kind: SignInErrorKind, message?: string) => {
    if (kind === 'credentials') {
      return formatMessage({
        id: 'authInvalidCredentials',
        defaultMessage: 'Ungültige E-Mail oder Passwort.',
      })
    }

    if (kind === 'unverified') {
      return formatMessage({
        id: 'authEmailNotVerified',
        defaultMessage: 'E-Mail-Adresse noch nicht bestätigt.',
      })
    }

    if (kind === 'throttled') {
      return formatMessage({
        id: 'authTooManyAttempts',
        defaultMessage:
          'Zu viele fehlgeschlagene Anmeldungen. Bitte warte bis zu 15 Minuten und versuche es dann erneut.',
      })
    }

    return (
      message ||
      formatMessage({
        id: 'authInvalidCredentials',
        defaultMessage: 'Ungültige E-Mail oder Passwort.',
      })
    )
  }

  // the rule for every new password (sign-up, change, reset): it must not
  // come from a known data breach
  const isBreachedPassword = (error: AuthError) =>
    getAuthErrorCode(error) === 'PASSWORD_COMPROMISED'
  const breachedPasswordMessage = () =>
    formatMessage({
      id: 'authPasswordBreached',
      defaultMessage:
        'Dieses Passwort stammt aus einem bekannten Datenleck. Bitte ein anderes wählen.',
    })

  const validateForm = () => {
    const errors: typeof fieldErrors = {}

    if (!email) {
      errors.email = formatMessage({
        id: 'authEmailRequired',
        defaultMessage: 'E-Mail ist erforderlich',
      })
    } else if (!validateEmail(email)) {
      errors.email = formatMessage({
        id: 'authInvalidEmail',
        defaultMessage: 'Bitte gültige E-Mail eingeben',
      })
    }

    if (!password) {
      errors.password = formatMessage({
        id: 'authPasswordRequired',
        defaultMessage: 'Passwort ist erforderlich',
      })
    } else if (isSignUp && password.length < MIN_PASSWORD_LENGTH) {
      // only for a new password: shorter existing ones stay valid
      errors.password = formatMessage({
        id: 'authPasswordTooShort',
        defaultMessage: 'Passwort muss mindestens 12 Zeichen lang sein',
      })
    }

    if (isSignUp) {
      if (!confirmPassword) {
        errors.confirmPassword = formatMessage({
          id: 'authConfirmPasswordRequired',
          defaultMessage: 'Bitte Passwort bestätigen',
        })
      } else if (password !== confirmPassword) {
        errors.confirmPassword = formatMessage({
          id: 'authPasswordMismatch',
          defaultMessage: 'Passwörter stimmen nicht überein',
        })
      }
    }

    setFieldErrors(errors)
    return Object.keys(errors).length === 0
  }

  const validateEmailOnly = () => {
    const errors: typeof fieldErrors = {}

    if (!email) {
      errors.email = formatMessage({
        id: 'authEmailRequired',
        defaultMessage: 'E-Mail ist erforderlich',
      })
    } else if (!validateEmail(email)) {
      errors.email = formatMessage({
        id: 'authInvalidEmail',
        defaultMessage: 'Bitte gültige E-Mail eingeben',
      })
    }

    setFieldErrors(errors)
    return Object.keys(errors).length === 0
  }

  const handleRequestPasswordReset = async () => {
    setError('')
    setPasswordResetMessage('')

    if (!validateEmailOnly()) {
      return
    }

    setIsPasswordResetLoading(true)
    try {
      const result = await authClient.requestPasswordReset({
        email,
        redirectTo: `${window.location.origin}${window.location.pathname}`,
      })

      if (result.error) {
        setError(
          result.error.message ||
            formatMessage({
              id: 'authPasswordResetLinkSendFailed',
              defaultMessage: 'Reset-Link konnte nicht gesendet werden.',
            }),
        )
        return
      }

      setPasswordResetMessage(
        formatMessage({
          id: 'authPasswordResetLinkSent',
          defaultMessage: 'Reset-Link wurde gesendet. Bitte E-Mail prüfen.',
        }),
      )
    } catch (err) {
      setError(
        formatMessage({
          id: 'authPasswordResetLinkSendFailed',
          defaultMessage: 'Reset-Link konnte nicht gesendet werden.',
        }),
      )
      console.error('Password reset link request error:', err)
    } finally {
      setIsPasswordResetLoading(false)
    }
  }

  const handleResetPasswordWithToken = async () => {
    setError('')
    setPasswordResetMessage('')

    const errors: typeof fieldErrors = {}
    if (!passwordResetNewPassword) {
      errors.passwordResetNewPassword = formatMessage({
        id: 'authPasswordRequired',
        defaultMessage: 'Passwort ist erforderlich',
      })
    } else if (passwordResetNewPassword.length < MIN_PASSWORD_LENGTH) {
      errors.passwordResetNewPassword = formatMessage({
        id: 'authPasswordTooShort',
        defaultMessage: 'Passwort muss mindestens 12 Zeichen lang sein',
      })
    }
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) return

    setIsPasswordResetLoading(true)
    try {
      const result = await authClient.resetPassword({
        newPassword: passwordResetNewPassword,
        token: passwordResetToken,
      })

      if (result.error) {
        setError(
          isBreachedPassword(result.error)
            ? breachedPasswordMessage()
            : result.error.message ||
              formatMessage({
                id: 'authPasswordResetFailed',
                defaultMessage: 'Passwort-Reset fehlgeschlagen.',
              }),
        )
        return
      }

      setPasswordResetMessage(
        formatMessage({
          id: 'authPasswordResetSuccess',
          defaultMessage:
            'Passwort erfolgreich zurückgesetzt. Bitte jetzt anmelden.',
        }),
      )
      setPasswordResetNewPassword('')
      // A reset does not sign in: stay on the form. Close the reset panel,
      // drop the spent token from the address bar (a reload must not reopen
      // it) and put the cursor on the password field
      setPasswordResetToken('')
      setShowForgotPassword(false)
      const params = new URLSearchParams(window.location.search)
      params.delete('token')
      const search = params.toString()
      window.history.replaceState(
        window.history.state,
        '',
        `${window.location.pathname}${search ? `?${search}` : ''}`,
      )
      requestAnimationFrame(() => document.getElementById('password')?.focus())
    } catch (err) {
      setError(
        formatMessage({
          id: 'authPasswordResetFailed',
          defaultMessage: 'Passwort-Reset fehlgeschlagen.',
        }),
      )
      console.error('Password reset error:', err)
    } finally {
      setIsPasswordResetLoading(false)
    }
  }

  const sendTwoFactorOtp = async () => {
    setIsTwoFactorLoading(true)
    setTwoFactorMessage('')
    setTwoFactorMessageIsError(false)

    try {
      // the server ignores trustDevice here; it only matters when the code
      // is verified
      const result = await authClient.twoFactor.sendOtp()
      if (result.error) {
        throw new Error(result.error.message || 'two-factor otp send failed')
      }

      setTwoFactorMessage(
        formatMessage({
          id: 'authTwoFactorCodeSent',
          defaultMessage:
            '2FA-Code gesendet. Bitte E-Mail prüfen und Code eingeben.',
        }),
      )
    } catch {
      setTwoFactorMessageIsError(true)
      setTwoFactorMessage(
        formatMessage({
          id: 'authTwoFactorSendFailed',
          defaultMessage:
            '2FA-Code konnte nicht gesendet werden. Bitte erneut versuchen.',
        }),
      )
    } finally {
      setIsTwoFactorLoading(false)
    }
  }

  const verifyTwoFactorAndLogin = async () => {
    const code = twoFactorCode.trim()
    if (!code) return

    setIsTwoFactorLoading(true)
    setTwoFactorMessage('')
    setTwoFactorMessageIsError(false)

    try {
      const result =
        twoFactorMethod === 'totp'
          ? await authClient.twoFactor.verifyTotp({
              code,
              trustDevice: twoFactorTrustDevice,
            })
          : await authClient.twoFactor.verifyOtp({
              code,
              trustDevice: twoFactorTrustDevice,
            })

      if (result.error) {
        throw new Error(result.error.message || 'two-factor verify failed')
      }

      setTwoFactorRequired(false)
      setTwoFactorMethods([])
      setTwoFactorCode('')
      await onLoggedIn(setError)
    } catch {
      setTwoFactorMessageIsError(true)
      setTwoFactorMessage(
        formatMessage({
          id:
            twoFactorMethod === 'totp'
              ? 'authTwoFactorAppVerifyFailed'
              : 'authTwoFactorVerifyFailed',
          defaultMessage:
            twoFactorMethod === 'totp'
              ? 'Authenticator-Code ungültig oder abgelaufen.'
              : '2FA-Code ungültig oder abgelaufen.',
        }),
      )
    } finally {
      setIsTwoFactorLoading(false)
    }
  }

  // the form starts over whenever the mode changes (effect below). A switch
  // made here, right before sign-in state is set, must not sweep that away
  const keepFormOnSwitchRef = useRef(false)
  const switchToSignIn = () => {
    if (!isSignUp) return
    keepFormOnSwitchRef.current = true
    setIsSignUp(false)
  }

  /**
   * Signs in with what the form shows. 'in': signed in, or waiting for the
   * second factor. 'rejected': the credentials did not sign in — without a
   * word unless signing in was the point (verbose). 'shown': an error was
   * displayed.
   */
  const trySignIn = async (
    verbose: boolean,
  ): Promise<'in' | 'rejected' | 'shown'> => {
    const result = await signIn.email({
      email: email.trim(),
      password,
      callbackURL: redirectTo,
    })

    const resultData =
      result && typeof result === 'object' && 'data' in result
        ? result.data
        : result

    if (
      resultData &&
      typeof resultData === 'object' &&
      'twoFactorRedirect' in resultData &&
      (resultData as { twoFactorRedirect?: boolean }).twoFactorRedirect
    ) {
      const methods = (
        (resultData as { twoFactorMethods?: string[] }).twoFactorMethods ??
        []
      ).filter(
        (method): method is TwoFactorMethod =>
          method === 'otp' || method === 'totp',
      )
      const selectedMethod = pickTwoFactorMethod(methods)

      // the code field lives in the sign-in form
      switchToSignIn()
      setTwoFactorRequired(true)
      setTwoFactorMethods(methods)
      setTwoFactorMethod(selectedMethod)
      setTwoFactorCode('')
      if (selectedMethod === 'otp' && methods.includes('otp')) {
        await sendTwoFactorOtp()
      } else {
        setTwoFactorMessage(
          formatMessage({
            id: 'authTwoFactorAppPrompt',
            defaultMessage:
              'Bitte den Code aus Ihrer Authenticator-App eingeben.',
          }),
        )
        setTwoFactorMessageIsError(false)
      }
      return 'in'
    }

    if (result.error) {
      const signInError = result.error as {
        code?: string
        message?: string
      }
      const errorKind = getSignInErrorKind(signInError)
      if (!verbose && errorKind !== 'throttled') return 'rejected'
      switchToSignIn()
      setVerificationRequired(errorKind === 'unverified')
      setOtherMethodsHint(errorKind === 'credentials')
      setError(getLocalizedSignInError(errorKind, signInError.message))
      return 'shown'
    }

    await onLoggedIn(setError)
    return 'in'
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setOtherMethodsHint(false)
    setPasswordResetMessage('')

    if (!isSignUp && twoFactorRequired) {
      await verifyTwoFactorAndLogin()
      return
    }

    // Someone may type the credentials of an account that exists into the
    // register form (the preview hint shows such ones) and leave the confirm
    // field empty: signing in is what they want then. Only when that does not
    // work is the field insisted on.
    if (isSignUp && !confirmPassword && email && password) {
      setIsLoading(true)
      try {
        if ((await trySignIn(false)) !== 'rejected') return
      } catch {
        // the registration attempt below reports what is wrong
      } finally {
        setIsLoading(false)
      }
    }

    if (!validateForm()) {
      return
    }

    setIsLoading(true)

    try {
      const normalizedEmail = email.trim()
      const fallbackName = normalizedEmail.split('@')[0] || normalizedEmail

      if (isSignUp) {
        const result = await signUp.email({
          email: normalizedEmail,
          name: fallbackName,
          password,
          callbackURL: redirectTo,
        })

        if (result.error) {
          if (isExistingAccountError(result.error)) {
            // an account has this address: the password typed may be its own
            if ((await trySignIn(false)) !== 'rejected') return
            // not a failure to dwell on: the ways into the account are
            // shown instead, for the address that was typed
            setAccountExists(true)
            return
          }
          setError(
            isBreachedPassword(result.error)
              ? breachedPasswordMessage()
              : result.error.message ||
                formatMessage({
                  id: 'authSignUpFailed',
                  defaultMessage:
                    'Registrierung fehlgeschlagen. Bitte erneut versuchen.',
                }),
          )
        } else {
          const sessionResult = await getSession({
            query: { disableCookieCache: true },
          })
          const freshSession =
            sessionResult &&
            typeof sessionResult === 'object' &&
            'data' in sessionResult
              ? sessionResult.data
              : sessionResult

          if (freshSession?.user) {
            await onLoggedIn(setError)
          } else {
            // no session: a new account waiting for its confirmation — or an
            // existing one, which the server does not say. Signing in with the
            // same credentials works only for the second.
            if ((await trySignIn(false)) !== 'rejected') return
            keepResetMessageRef.current = true
            setIsSignUp(false)
            setPassword('')
            setConfirmPassword('')
            // With e-mail confirmation required (production) the server answers
            // a registration for an address that has an account like any other:
            // nobody may probe which addresses have one. So this text is the
            // same for both cases and tells the way forward in either.
            setPasswordResetMessage(
              formatMessage({
                id: 'authSignUpSucceededCheckEmail',
                defaultMessage:
                  'Noch kein Konto mit dieser Adresse? Dann haben wir dir eine E-Mail zur Bestätigung geschickt. Schon ein Konto? Dann melde dich an – mit Google, Microsoft, einem Passkey oder deinem Passwort. Kein Passwort? Setze es über «Neues Passwort setzen» zurück.',
              }),
            )
          }
        }
      } else {
        await trySignIn(true)
      }
    } catch (err) {
      setError(
        formatMessage({
          id: 'authUnexpectedError',
          defaultMessage:
            'Ein unerwarteter Fehler ist aufgetreten. Bitte erneut versuchen.',
        }),
      )
      console.error('Auth error:', err)
    } finally {
      setIsLoading(false)
    }
  }

  // the links that switch between signing in and registering sit in the
  // header (index.tsx); every switch starts the form over
  useEffect(() => {
    if (keepFormOnSwitchRef.current) {
      keepFormOnSwitchRef.current = false
      return
    }
    setError('')
    setAccountExists(false)
    setOtherMethodsHint(false)
    if (!keepResetMessageRef.current) setPasswordResetMessage('')
    keepResetMessageRef.current = false
    setFieldErrors({})
    setVerificationRequired(false)
    setTwoFactorRequired(false)
    setTwoFactorTrustDevice(false)
    setTwoFactorMethods([])
    setTwoFactorMethod('otp')
    setTwoFactorCode('')
    setTwoFactorMessage('')
    setTwoFactorMessageIsError(false)
    if (!isSignUp) {
      setPassword('')
    }
    setConfirmPassword('')
    setPasswordResetNewPassword('')
    setShowForgotPassword(false)
    setPasswordVisibility({
      password: false,
      confirmPassword: false,
      passwordResetNewPassword: false,
    })
  }, [isSignUp])

  const togglePasswordVisibility = (
    field: 'password' | 'confirmPassword' | 'passwordResetNewPassword',
  ) => {
    setPasswordVisibility((current) => ({
      ...current,
      [field]: !current[field],
    }))
  }

  const handleResendVerification = async () => {
    const emailTrimmed = email.trim()
    if (!emailTrimmed) return

    setIsSendingVerification(true)
    setVerificationMessage('')
    setVerificationMessageIsError(false)

    try {
      const response = await fetch(
        `${getAuthBaseUrl()}/auth/email-otp/send-verification-otp`,
        {
          method: 'POST',
          headers: getAuthRequestHeaders({
            'Content-Type': 'application/json',
          }),
          credentials: 'include',
          body: JSON.stringify({
            email: emailTrimmed,
            type: 'email-verification',
          }),
        },
      )
      if (!response.ok) throw new Error(`${response.status}`)

      setVerificationResendSent(true)
      setVerificationMessage(
        formatMessage({
          id: 'authVerificationCodeSent',
          defaultMessage: 'Verification code sent. Please check your email.',
        }),
      )
    } catch {
      setVerificationMessageIsError(true)
      setVerificationMessage(
        formatMessage({
          id: 'authVerificationCodeSendFailed',
          defaultMessage: 'Failed to send verification code.',
        }),
      )
    } finally {
      setIsSendingVerification(false)
    }
  }

  const handleVerifyOtp = async () => {
    const emailTrimmed = email.trim()
    const otp = verificationOtp.trim()
    if (!emailTrimmed || !otp) return

    setIsVerifyingOtp(true)
    setVerificationMessage('')
    setVerificationMessageIsError(false)

    try {
      const response = await fetch(
        `${getAuthBaseUrl()}/auth/email-otp/verify-email`,
        {
          method: 'POST',
          headers: getAuthRequestHeaders({
            'Content-Type': 'application/json',
          }),
          credentials: 'include',
          body: JSON.stringify({ email: emailTrimmed, otp }),
        },
      )
      if (!response.ok) throw new Error(`${response.status}`)

      setEmailVerifiedInForm(true)
      setVerificationOtp('')
      setVerificationMessage(
        formatMessage({
          id: 'authEmailVerifiedSuccess',
          defaultMessage: 'Email verified successfully.',
        }),
      )
    } catch {
      setVerificationMessageIsError(true)
      setVerificationMessage(
        formatMessage({
          id: 'authEmailVerifyFailed',
          defaultMessage: 'Email verification failed.',
        }),
      )
    } finally {
      setIsVerifyingOtp(false)
    }
  }

  const onSwitchTwoFactorMethod = async (method: TwoFactorMethod) => {
    if (method === twoFactorMethod) return
    setTwoFactorMethod(method)
    // the chosen method is offered first at the next sign-in
    window.localStorage.setItem(TWO_FACTOR_PREFERRED_METHOD_KEY, method)
    setTwoFactorCode('')
    setTwoFactorMessage('')
    setTwoFactorMessageIsError(false)

    if (method === 'otp') {
      await sendTwoFactorOtp()
      return
    }

    setTwoFactorMessage(
      formatMessage({
        id: 'authTwoFactorAppPrompt',
        defaultMessage: 'Bitte den Code aus Ihrer Authenticator-App eingeben.',
      }),
    )
  }

  return (
    <>
      {error && !emailVerifiedInForm && (
        <div className={styles.generalError}>{error}</div>
      )}
      {otherMethodsHint && (
        <p className={styles.authHint}>
          {formatMessage({
            id: 'authSignInOtherMethodsHint',
            defaultMessage:
              'Mit Google, Microsoft oder einem Passkey angemeldet? Dann bitte so – oder setze dir mit «Neues Passwort setzen» ein Passwort.',
          })}
        </p>
      )}
      {emailVerifiedInForm && (
        <div className={styles.successMessage}>
          {formatMessage({
            id: 'authEmailVerifiedNowSignIn',
            defaultMessage:
              'E-Mail erfolgreich bestätigt. Bitte jetzt anmelden.',
          })}
        </div>
      )}
      {passwordResetMessage && (
        <div className={styles.successMessage}>{passwordResetMessage}</div>
      )}
      {accountExists && (
        <div className={styles.accountToolsPanel}>
          <p className={styles.toggleText}>
            {formatMessage({
              id: 'authSignUpAccountExists',
              defaultMessage:
                'Für diese Adresse gibt es schon ein Konto. Melde dich an – mit Google, Microsoft, einem Passkey oder deinem Passwort.',
            })}
          </p>
          <button
            type="button"
            className={styles.inlineTextLink}
            onClick={async () => {
              // the link goes to the address typed into the form
              setAccountExists(false)
              await handleRequestPasswordReset()
            }}
            disabled={isLoading}
          >
            {formatMessage({
              id: 'authSignUpForgotPassword',
              defaultMessage: 'Kein Passwort? Reset-Link senden',
            })}
          </button>
        </div>
      )}
      <form className={styles.authForm} onSubmit={handleSubmit}>
        {/* comes after the passkey, Google and Microsoft buttons, which
            register an account too */}
        <div className={styles.socialDivider}>
          <span>{orDividerLabel}</span>
        </div>
        <div className={styles.formGroup}>
          <label htmlFor="email" className={styles.formLabel}>
            {formatMessage({
              id: 'authEmailLabel',
              defaultMessage: 'E-Mail',
            })}
          </label>
          <input
            id="email"
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
              setVerificationRequired(false)
              setTwoFactorRequired(false)
              setTwoFactorTrustDevice(false)
              setTwoFactorCode('')
              setTwoFactorMessage('')
              setTwoFactorMessageIsError(false)
            }}
            className={`${styles.formInput} ${fieldErrors.email ? styles.error : ''}`}
            placeholder={formatMessage({
              id: 'authEnterEmail',
              defaultMessage: 'E-Mail eingeben',
            })}
            autoComplete="username webauthn"
            disabled={isLoading}
          />
          {fieldErrors.email && (
            <p className={styles.errorMessage}>{fieldErrors.email}</p>
          )}
          {(verificationExpired || verificationRequired) &&
            !isSignUp &&
            !emailVerifiedInForm && (
            <div
              className={`${styles.otpActions} ${styles.emailVerificationInline}`}
            >
              <p className={styles.inlinePromptText}>
                {formatMessage({
                  id: 'authResendVerificationPromptPrefix',
                  defaultMessage: 'E-Mail-Adresse oben eingeben und',
                })}{' '}
                <button
                  type="button"
                  className={styles.inlineTextLink}
                  onClick={handleResendVerification}
                  disabled={isSendingVerification || isLoading || !email.trim()}
                >
                  {isSendingVerification
                    ? formatMessage({
                        id: 'authPleaseWait',
                        defaultMessage: 'Bitte warten...',
                      })
                    : formatMessage({
                        id: 'authRequestVerificationCodeLink',
                        defaultMessage: 'neuen Bestätigungscode anfordern',
                      })}
                </button>
                .
              </p>
              {verificationResendSent && (
                <>
                  <input
                    type="text"
                    className={styles.formInput}
                    value={verificationOtp}
                    onChange={(e) => setVerificationOtp(e.target.value)}
                    placeholder={formatMessage({
                      id: 'authVerificationOtpPlaceholder',
                      defaultMessage: 'Code eingeben',
                    })}
                    disabled={isVerifyingOtp}
                  />
                  <button
                    type="button"
                    className={styles.toggleButton}
                    onClick={handleVerifyOtp}
                    disabled={isVerifyingOtp || !verificationOtp.trim()}
                  >
                    {isVerifyingOtp
                      ? formatMessage({
                          id: 'authPleaseWait',
                          defaultMessage: 'Bitte warten...',
                        })
                      : formatMessage({
                          id: 'authVerifyEmailBtn',
                          defaultMessage: 'Verify email',
                        })}
                  </button>
                </>
              )}
              {verificationMessage && (
                <p
                  className={styles.toggleText}
                  style={
                    verificationMessageIsError
                      ? { color: '#9f2f00' }
                      : undefined
                  }
                >
                  {verificationMessage}
                </p>
              )}
            </div>
          )}
        </div>

        <div className={styles.formGroup}>
          <label htmlFor="password" className={styles.formLabel}>
            {formatMessage({
              id: 'authPasswordLabel',
              defaultMessage: 'Passwort',
            })}
          </label>
          <div className={styles.passwordFieldWrapper}>
            <input
              id="password"
              type={passwordVisibility.password ? 'text' : 'password'}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value)
                setTwoFactorRequired(false)
                setTwoFactorTrustDevice(false)
                setTwoFactorCode('')
                setTwoFactorMessage('')
                setTwoFactorMessageIsError(false)
              }}
              className={`${styles.formInput} ${styles.passwordInput} ${fieldErrors.password ? styles.error : ''}`}
              placeholder={formatMessage({
                id: 'authEnterPassword',
                defaultMessage: 'Passwort eingeben',
              })}
              autoComplete={
                isSignUp ? 'new-password' : 'current-password webauthn'
              }
              disabled={isLoading}
            />
            <button
              type="button"
              className={styles.passwordToggle}
              onClick={() => togglePasswordVisibility('password')}
              aria-label={
                passwordVisibility.password
                  ? hidePasswordLabel
                  : showPasswordLabel
              }
              title={
                passwordVisibility.password
                  ? hidePasswordLabel
                  : showPasswordLabel
              }
              disabled={isLoading}
            >
              {passwordVisibility.password ? (
                <MdVisibilityOff />
              ) : (
                <MdVisibility />
              )}
            </button>
          </div>
          {fieldErrors.password && (
            <p className={styles.errorMessage}>{fieldErrors.password}</p>
          )}
          {!isSignUp && (
            <button
              type="button"
              className={styles.inlineTextLink}
              onClick={() => setShowForgotPassword((value) => !value)}
              disabled={isLoading || isPasswordResetLoading}
            >
              {showForgotPassword
                ? forgotPasswordHideLabel
                : forgotPasswordShowLabel}
            </button>
          )}
        </div>

        {!isSignUp && twoFactorRequired && (
          <div className={styles.otpActions}>
            {twoFactorMethods.length > 1 && (
              // the label names the other method the account can use
              <div className={styles.toggleRow}>
                <button
                  type="button"
                  className={styles.inlineTextLink}
                  onClick={() =>
                    onSwitchTwoFactorMethod(
                      twoFactorMethod === 'totp' ? 'otp' : 'totp',
                    )
                  }
                  disabled={isTwoFactorLoading || isLoading}
                >
                  {twoFactorMethod === 'totp'
                    ? formatMessage({
                        id: 'authTwoFactorMethodEmail',
                        defaultMessage: 'E-Mail-Code',
                      })
                    : formatMessage({
                        id: 'authTwoFactorMethodApp',
                        defaultMessage: 'Authenticator-App',
                      })}
                </button>
              </div>
            )}
            <input
              type="text"
              className={`${styles.formInput} ${styles.fullWidthInput}`}
              value={twoFactorCode}
              onChange={(event) => setTwoFactorCode(event.target.value)}
              placeholder={formatMessage({
                id:
                  twoFactorMethod === 'totp'
                    ? 'authTwoFactorAppCodePlaceholder'
                    : 'authTwoFactorCodePlaceholder',
                defaultMessage:
                  twoFactorMethod === 'totp'
                    ? 'Code aus Authenticator-App eingeben'
                    : '2FA-Code eingeben',
              })}
              disabled={isTwoFactorLoading || isLoading}
            />
            {twoFactorMethod === 'otp' && (
              <button
                type="button"
                className={styles.inlineTextLink}
                onClick={sendTwoFactorOtp}
                disabled={isTwoFactorLoading || isLoading}
              >
                {formatMessage({
                  id: 'authTwoFactorResendCode',
                  defaultMessage: 'Code erneut senden',
                })}
              </button>
            )}
            {twoFactorMessage && (
              <p
                className={styles.toggleText}
                style={
                  twoFactorMessageIsError ? { color: '#9f2f00' } : undefined
                }
              >
                {twoFactorMessage}
              </p>
            )}
            <label className={styles.trustDevice}>
              <input
                type="checkbox"
                checked={twoFactorTrustDevice}
                onChange={(event) => setTwoFactorTrustDevice(event.target.checked)}
                disabled={isTwoFactorLoading || isLoading}
              />
              <span className={styles.trustDeviceText}>
                {formatMessage({
                  id: 'authTwoFactorTrustDevice',
                  defaultMessage: 'Diesem Gerät für 30 Tage vertrauen',
                })}
                <span className={styles.trustDeviceHint}>
                  {formatMessage({
                    id: 'authTwoFactorTrustDeviceHint',
                    defaultMessage:
                      'Nur auf Geräten aktivieren, die sonst niemand benutzt',
                  })}
                </span>
              </span>
            </label>
          </div>
        )}

        {isSignUp && (
          <div className={styles.formGroup}>
            <label htmlFor="confirmPassword" className={styles.formLabel}>
              {formatMessage({
                id: 'authConfirmPasswordLabel',
                defaultMessage: 'Passwort bestätigen',
              })}
            </label>
            <div className={styles.passwordFieldWrapper}>
              <input
                id="confirmPassword"
                type={passwordVisibility.confirmPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className={`${styles.formInput} ${styles.passwordInput} ${fieldErrors.confirmPassword ? styles.error : ''}`}
                placeholder={formatMessage({
                  id: 'authConfirmPasswordInput',
                  defaultMessage: 'Passwort bestätigen',
                })}
                disabled={isLoading}
              />
              <button
                type="button"
                className={styles.passwordToggle}
                onClick={() => togglePasswordVisibility('confirmPassword')}
                aria-label={
                  passwordVisibility.confirmPassword
                    ? hidePasswordLabel
                    : showPasswordLabel
                }
                title={
                  passwordVisibility.confirmPassword
                    ? hidePasswordLabel
                    : showPasswordLabel
                }
                disabled={isLoading}
              >
                {passwordVisibility.confirmPassword ? (
                  <MdVisibilityOff />
                ) : (
                  <MdVisibility />
                )}
              </button>
            </div>
            {fieldErrors.confirmPassword && (
              <p className={styles.errorMessage}>
                {fieldErrors.confirmPassword}
              </p>
            )}
          </div>
        )}

        {isSignUp ? (
          <div className={styles.signUpSubmitGroup}>
            <button
              type="submit"
              className={styles.submitButton}
              disabled={isLoading || isSignUpSubmitDisabled}
            >
              {isLoading
                ? formatMessage({
                    id: 'authPleaseWait',
                    defaultMessage: 'Bitte warten...',
                  })
                : signUpLabel}
            </button>
          </div>
        ) : (
          <div className={styles.signUpSubmitGroup}>
            <button
              type="submit"
              className={styles.submitButton}
              disabled={
                isLoading || isTwoFactorLoading || isSignInSubmitDisabled
              }
            >
              {isLoading || isTwoFactorLoading
                ? formatMessage({
                    id: 'authPleaseWait',
                    defaultMessage: 'Bitte warten...',
                  })
                : twoFactorRequired
                  ? formatMessage({
                      id: 'authTwoFactorVerifyBtn',
                      defaultMessage: '2FA-Code prüfen',
                    })
                  : signInLabel}
            </button>
          </div>
        )}
      </form>
      {!isSignUp && showForgotPassword && (
        <div className={styles.otpActions}>
          <div className={styles.accountToolsPanel}>
            {passwordResetToken ? (
              <>
                <p className={styles.toggleText}>
                  {formatMessage({
                    id: 'authResetPasswordWithToken',
                    defaultMessage: 'Neues Passwort eingeben:',
                  })}
                </p>
                <div className={styles.passwordFieldWrapper}>
                  <input
                    id="password-reset-new-password-token"
                    type={
                      passwordVisibility.passwordResetNewPassword
                        ? 'text'
                        : 'password'
                    }
                    value={passwordResetNewPassword}
                    onChange={(e) =>
                      setPasswordResetNewPassword(e.target.value)
                    }
                    className={`${styles.formInput} ${styles.passwordInput} ${fieldErrors.passwordResetNewPassword ? styles.error : ''}`}
                    placeholder={formatMessage({
                      id: 'authPasswordResetNewPasswordPlaceholder',
                      defaultMessage: 'Neues Passwort eingeben',
                    })}
                    disabled={isPasswordResetLoading || isLoading}
                  />
                  <button
                    type="button"
                    className={styles.passwordToggle}
                    onClick={() =>
                      togglePasswordVisibility('passwordResetNewPassword')
                    }
                    aria-label={
                      passwordVisibility.passwordResetNewPassword
                        ? hidePasswordLabel
                        : showPasswordLabel
                    }
                    title={
                      passwordVisibility.passwordResetNewPassword
                        ? hidePasswordLabel
                        : showPasswordLabel
                    }
                    disabled={isPasswordResetLoading || isLoading}
                  >
                    {passwordVisibility.passwordResetNewPassword ? (
                      <MdVisibilityOff />
                    ) : (
                      <MdVisibility />
                    )}
                  </button>
                </div>
                {fieldErrors.passwordResetNewPassword && (
                  <p className={styles.errorMessage}>
                    {fieldErrors.passwordResetNewPassword}
                  </p>
                )}
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={handleResetPasswordWithToken}
                  disabled={isPasswordResetLoading || isLoading}
                >
                  {isPasswordResetLoading
                    ? formatMessage({
                        id: 'authPleaseWait',
                        defaultMessage: 'Bitte warten...',
                      })
                    : confirmPasswordResetLabel}
                </button>
              </>
            ) : (
              <>
                <p className={styles.toggleText}>
                  {formatMessage({
                    id: 'authSendResetLink',
                    defaultMessage:
                      'E-Mail eingeben, um Reset-Link zu erhalten:',
                  })}
                </p>
                <div className={styles.formGroup}>
                  <input
                    id="password-reset-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={`${styles.formInput} ${fieldErrors.email ? styles.error : ''}`}
                    placeholder={formatMessage({
                      id: 'authEnterEmail',
                      defaultMessage: 'E-Mail eingeben',
                    })}
                    disabled={isPasswordResetLoading || isLoading}
                  />
                  {fieldErrors.email && (
                    <p className={styles.errorMessage}>{fieldErrors.email}</p>
                  )}
                </div>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={handleRequestPasswordReset}
                  disabled={isPasswordResetLoading || isLoading}
                >
                  {isPasswordResetLoading
                    ? formatMessage({
                        id: 'authPleaseWait',
                        defaultMessage: 'Bitte warten...',
                      })
                    : requestPasswordResetLabel}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}
