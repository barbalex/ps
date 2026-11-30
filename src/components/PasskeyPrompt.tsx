import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
} from '@fluentui/react-components'
import { useEffect, useState } from 'react'
import { useIntl } from 'react-intl'
import { useAtom } from 'jotai'

import { authClient, useSession } from '../modules/authClient.ts'
import {
  passkeyPromptDeclinedRecently,
  rememberPasskeyPromptDeclined,
} from '../modules/passkeyPromptDismissal.ts'
import { userDialogAtom } from './LayoutProtected/Header/UserMenu/userDialog.ts'

// a passkey lives in this device's authenticator (fingerprint, face, PIN);
// a browser without one would only fail at the registration
const platformAuthenticatorAvailable = async () =>
  typeof window.PublicKeyCredential
    ?.isUserVerifyingPlatformAuthenticatorAvailable === 'function' &&
  window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()

/**
 * Asks once, right after signing in without any passkey — the moment right
 * after registering — whether to set one up. Declining keeps it quiet for a
 * week, per account and on this device only. It waits until the e-mail is
 * confirmed: until then the e-mail banner has the user's attention.
 */
export const PasskeyPrompt = () => {
  const intl = useIntl()
  const { data: session } = useSession()
  const user = session?.user as
    { id?: string; emailVerified?: boolean } | undefined
  const [, setUserDialog] = useAtom(userDialogAtom)
  const [open, setOpen] = useState(false)

  const userId = user?.id
  const emailVerified = user?.emailVerified
  useEffect(() => {
    if (
      !userId ||
      !emailVerified ||
      passkeyPromptDeclinedRecently(userId, window.localStorage)
    ) {
      return
    }
    let isActive = true
    const check = async () => {
      if (!(await platformAuthenticatorAvailable())) return
      const result = (await authClient.passkey.listUserPasskeys()) as {
        data?: unknown[] | null
        error?: unknown
      }
      if (isActive && !result.error && (result.data ?? []).length === 0) {
        setOpen(true)
      }
    }
    void check().catch(() => {
      // nothing to ask then
    })
    return () => {
      isActive = false
    }
  }, [userId, emailVerified])

  if (!open || !userId) return null

  const decline = () => {
    rememberPasskeyPromptDeclined(userId, window.localStorage)
    setOpen(false)
  }

  return (
    <Dialog
      open
      onOpenChange={(_event, data) => {
        if (!data.open) decline()
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>
            {intl.formatMessage({
              id: 'passkeyPromptTitle',
              defaultMessage: 'Passkey einrichten?',
            })}
          </DialogTitle>
          <DialogContent>
            {intl.formatMessage({
              id: 'passkeyPromptText',
              defaultMessage:
                'Mit einem Passkey meldest du dich künftig ohne Passwort an – mit Fingerabdruck, Gesicht oder PIN. Eingerichtet ist er in wenigen Sekunden.',
            })}
          </DialogContent>
          <DialogActions>
            <Button
              appearance="secondary"
              onClick={decline}
            >
              {intl.formatMessage({
                id: 'passkeyPromptLater',
                defaultMessage: 'Jetzt nicht',
              })}
            </Button>
            <Button
              appearance="primary"
              onClick={() => {
                setOpen(false)
                // the settings page's passkey dialog, which starts the
                // registration
                setUserDialog({ dialog: 'passkey' })
              }}
            >
              {intl.formatMessage({
                id: 'passkeyPromptSetUp',
                defaultMessage: 'Passkey einrichten',
              })}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
