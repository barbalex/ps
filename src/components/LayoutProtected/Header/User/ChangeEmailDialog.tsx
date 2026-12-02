import * as fluentUiReactComponents from '@fluentui/react-components'
const {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Link,
} = fluentUiReactComponents
import { useEffect, useRef, useState } from 'react'
import { FormattedMessage, useIntl } from 'react-intl'

import { emailOtp, useSession } from '../../../../modules/authClient.ts'
import {
  getEmailChangeErrorKind,
  newEmailProblem,
  type AuthClientError,
  type EmailChangeErrorKind,
} from '../../../../modules/changeEmail.ts'
import { store, userEmailAtom } from '../../../../store.ts'

import styles from './ChangeEmailDialog.module.css'

type Props = {
  open: boolean
  onClose: () => void
  /** the address the user signs in with */
  currentEmail: string
}

/** the new address, then its proof of the current one, then its own */
type Step = 'address' | 'current' | 'new'

const SUCCESS_CLOSE_DELAY_MS = 3500

/**
 * Changing the login e-mail, in the auth server's two steps: a code to the
 * current address proves the session's user still reads it — a stolen
 * session alone cannot move the account —, then a code to the new one. The
 * address is written only with the second code. Opened from the settings
 * page through UserDialogs, like the other sign-in dialogs.
 */
export const ChangeEmailDialog = ({ open, onClose, currentEmail }: Props) => {
  const intl = useIntl()
  const { refetch } = useSession()
  const [step, setStep] = useState<Step>('address')
  const [newEmail, setNewEmail] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const successTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  )

  // the server compares and stores the address in lower case
  const address = newEmail.trim().toLowerCase()

  useEffect(() => {
    if (open) return
    setStep('address')
    setNewEmail('')
    setCode('')
    setBusy(false)
    setError('')
    setMessage('')
  }, [open])

  useEffect(
    () => () => {
      if (successTimeoutRef.current) clearTimeout(successTimeoutRef.current)
    },
    [],
  )

  const handleClose = () => {
    if (busy) return
    if (successTimeoutRef.current) {
      clearTimeout(successTimeoutRef.current)
      successTimeoutRef.current = undefined
    }
    onClose()
  }

  const textFor = (kind: EmailChangeErrorKind) => {
    switch (kind) {
      case 'invalid':
        return intl.formatMessage({
          id: 'changeEmailInvalid',
          defaultMessage: 'Das ist keine E-Mail-Adresse.',
        })
      case 'code':
        return intl.formatMessage({
          id: 'changeEmailErrorCode',
          defaultMessage:
            'Dieser Code ist falsch oder abgelaufen. Bitte fordere einen neuen an.',
        })
      case 'attempts':
        return intl.formatMessage({
          id: 'changeEmailErrorAttempts',
          defaultMessage:
            'Zu viele Versuche mit diesem Code. Bitte fordere einen neuen an.',
        })
      case 'rateLimited':
        return intl.formatMessage({
          id: 'changeEmailErrorRateLimited',
          defaultMessage:
            'Zu viele Anfragen. Warte bitte etwa eine Minute und versuche es dann erneut.',
        })
      default:
        return intl.formatMessage({
          id: 'changeEmailErrorOther',
          defaultMessage:
            'Die E-Mail-Adresse konnte nicht geändert werden. Bitte versuche es erneut.',
        })
    }
  }

  const showError = (what: string, cause: unknown, fallback: string) => {
    console.error(`Change e-mail: ${what} failed`, cause)
    const kind = getEmailChangeErrorKind(cause as AuthClientError)
    setError(kind === 'other' ? fallback : textFor(kind))
  }

  /** the code to the current address, which proves the user still reads it */
  const sendCodeToCurrent = async () => {
    const result = await emailOtp.sendVerificationOtp({
      email: currentEmail,
      type: 'email-verification',
    })
    if (result.error) throw result.error
  }

  const sendNotSent = () =>
    intl.formatMessage({
      id: 'changeEmailErrorSend',
      defaultMessage: 'Der Code konnte nicht gesendet werden.',
    })

  // step "address": the new address is taken, the current one gets its code
  const onStart = async () => {
    const problem = newEmailProblem(newEmail, currentEmail)
    if (problem) {
      setError(
        problem === 'same' ?
          intl.formatMessage({
            id: 'changeEmailSame',
            defaultMessage: 'Das ist bereits deine E-Mail-Adresse.',
          })
        : textFor('invalid'),
      )
      return
    }
    setBusy(true)
    setError('')
    try {
      await sendCodeToCurrent()
      setCode('')
      setStep('current')
    } catch (cause) {
      showError('sending the code to the current address', cause, sendNotSent())
    } finally {
      setBusy(false)
    }
  }

  // step "current": the current address's code lets the new one get its own
  const onConfirmCurrent = async () => {
    setBusy(true)
    setError('')
    try {
      const result = await emailOtp.requestEmailChange({
        newEmail: address,
        otp: code.trim(),
      })
      if (result.error) throw result.error
      setCode('')
      setStep('new')
    } catch (cause) {
      showError('requesting the change', cause, textFor('other'))
    } finally {
      setBusy(false)
    }
  }

  // step "new": the new address's code writes it
  const onChange = async () => {
    setBusy(true)
    setError('')
    try {
      const result = await emailOtp.changeEmail({
        newEmail: address,
        otp: code.trim(),
      })
      if (result.error) throw result.error
      // what the app keeps of the address follows at once; the user's row in
      // the browser's database comes with the sync
      store.set(userEmailAtom, address)
      await refetch()
      setMessage(
        intl.formatMessage(
          {
            id: 'changeEmailSuccess',
            defaultMessage:
              'Deine E-Mail-Adresse ist jetzt {address}. Damit meldest du dich ab jetzt an.',
          },
          { address },
        ),
      )
      successTimeoutRef.current = setTimeout(() => {
        handleClose()
        successTimeoutRef.current = undefined
      }, SUCCESS_CLOSE_DELAY_MS)
    } catch (cause) {
      showError('changing the address', cause, textFor('other'))
    } finally {
      setBusy(false)
    }
  }

  const onResendCurrent = async () => {
    setBusy(true)
    setError('')
    try {
      await sendCodeToCurrent()
    } catch (cause) {
      showError('sending the code to the current address', cause, sendNotSent())
    } finally {
      setBusy(false)
    }
  }

  // both codes are spent by then: the way to a new second code leads through
  // a new first one
  const onResendAll = async () => {
    setStep('current')
    setCode('')
    await onResendCurrent()
  }

  const codeLabel = intl.formatMessage({
    id: 'changeEmailCodeLabel',
    defaultMessage: 'Code',
  })
  const codePlaceholder = intl.formatMessage({
    id: 'authVerificationOtpPlaceholder',
    defaultMessage: 'Code eingeben',
  })
  const currentAddress = <span className={styles.address}>{currentEmail}</span>
  const newAddress = <span className={styles.address}>{address}</span>

  const codeField = (
    <Field label={codeLabel}>
      <Input
        className={styles.codeInput}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={code}
        onChange={(_event, data) => setCode(data.value.replace(/\D/g, ''))}
        placeholder={codePlaceholder}
        disabled={busy}
        autoFocus
        onKeyDown={(event) => {
          if (event.key === 'Enter' && code.trim() && !busy) {
            // the code's field submits the step it belongs to
            if (step === 'current') void onConfirmCurrent()
            else void onChange()
          }
        }}
      />
    </Field>
  )

  const primary =
    step === 'address' ?
      {
        onClick: onStart,
        label: (
          <FormattedMessage
            id="changeEmailSendCodeBtn"
            defaultMessage="Code senden"
          />
        ),
        ready: !!address,
      }
    : step === 'current' ?
      {
        onClick: onConfirmCurrent,
        label: (
          <FormattedMessage
            id="changeEmailNextBtn"
            defaultMessage="Weiter"
          />
        ),
        ready: !!code.trim(),
      }
    : {
        onClick: onChange,
        label: (
          <FormattedMessage
            id="changeEmailChangeBtn"
            defaultMessage="E-Mail-Adresse ändern"
          />
        ),
        ready: !!code.trim(),
      }

  return (
    <Dialog
      open={open}
      onOpenChange={(_event, data) => {
        if (!data.open) handleClose()
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>
            <FormattedMessage
              id="changeEmailDialogTitle"
              defaultMessage="E-Mail-Adresse ändern"
            />
          </DialogTitle>
          <DialogContent>
            <div className={styles.form}>
              {error && (
                <div
                  className={styles.error}
                  role="alert"
                >
                  {error}
                </div>
              )}
              {message && <div className={styles.success}>{message}</div>}

              {!message && step === 'address' && (
                <>
                  <p className={styles.text}>
                    <FormattedMessage
                      id="changeEmailIntro"
                      defaultMessage="Du meldest dich mit {current} an. Für die Änderung schicken wir dir zwei Codes: einen an deine aktuelle Adresse, dann einen an die neue."
                      values={{ current: currentAddress }}
                    />
                  </p>
                  <Field
                    label={intl.formatMessage({
                      id: 'changeEmailNewAddressLabel',
                      defaultMessage: 'Neue E-Mail-Adresse',
                    })}
                  >
                    <Input
                      type="email"
                      autoComplete="email"
                      value={newEmail}
                      onChange={(_event, data) => setNewEmail(data.value)}
                      placeholder={intl.formatMessage({
                        id: 'changeEmailNewAddressPlaceholder',
                        defaultMessage: 'name@beispiel.ch',
                      })}
                      disabled={busy}
                      autoFocus
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && address && !busy)
                          void onStart()
                      }}
                    />
                  </Field>
                  <p className={styles.hint}>
                    <FormattedMessage
                      id="changeEmailAccountHint"
                      defaultMessage="Die neue Adresse darf noch zu keinem Konto gehören."
                    />
                  </p>
                </>
              )}

              {!message && step === 'current' && (
                <>
                  <p className={styles.text}>
                    <FormattedMessage
                      id="changeEmailCurrentCodeSent"
                      defaultMessage="Wir haben einen Code an {current} geschickt. Er bestätigt, dass du nach wie vor Zugang zu dieser Adresse hast."
                      values={{ current: currentAddress }}
                    />
                  </p>
                  {codeField}
                  <Link
                    className={styles.resend}
                    disabled={busy}
                    onClick={onResendCurrent}
                  >
                    <FormattedMessage
                      id="authResendVerificationEmailBtn"
                      defaultMessage="Code erneut senden"
                    />
                  </Link>
                </>
              )}

              {!message && step === 'new' && (
                <>
                  <p className={styles.text}>
                    <FormattedMessage
                      id="changeEmailNewCodeSent"
                      defaultMessage="Wir haben einen Code an {address} geschickt. Mit ihm wird diese Adresse deine Anmeldeadresse."
                      values={{ address: newAddress }}
                    />
                  </p>
                  {codeField}
                  <p className={styles.hint}>
                    <FormattedMessage
                      id="changeEmailNoCodeHint"
                      defaultMessage="Kein Code erhalten? Dann gehört die Adresse bereits zu einem Konto."
                    />
                  </p>
                  <Link
                    className={styles.resend}
                    disabled={busy}
                    onClick={onResendAll}
                  >
                    <FormattedMessage
                      id="changeEmailResendAllBtn"
                      defaultMessage="Beide Codes erneut senden"
                    />
                  </Link>
                </>
              )}
            </div>
          </DialogContent>
          {/* the row stays on the success step, empty: the dialog keeps its
              footing, as the password dialog's does */}
          <DialogActions className={styles.actions}>
            {!message && (
              <>
                <Button
                  appearance="secondary"
                  onClick={handleClose}
                  disabled={busy}
                >
                  <FormattedMessage
                    id="changePasswordCancelBtn"
                    defaultMessage="Abbrechen"
                  />
                </Button>
                <Button
                  appearance="primary"
                  onClick={primary.onClick}
                  disabled={busy || !primary.ready}
                >
                  {busy ?
                    <FormattedMessage
                      id="authPleaseWait"
                      defaultMessage="Bitte warten..."
                    />
                  : primary.label}
                </Button>
              </>
            )}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
