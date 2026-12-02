import { useEffect, useState } from 'react'
import { useAtom } from 'jotai'

import { getAuthBaseUrl } from '../../../../modules/authClient.ts'
import { ChangeEmailDialog } from './ChangeEmailDialog.tsx'
import { ChangePasswordDialog } from './ChangePasswordDialog.tsx'
import { LogoutDialogs } from './LogoutDialogs.tsx'
import { PasskeyDialog } from './PasskeyDialog.tsx'
import { SignInMethodsDialog } from './SignInMethodsDialog.tsx'
import { TwoFactorDialog } from './TwoFactorDialog.tsx'
import { authStatusAtom, userDialogAtom } from './userDialog.ts'

type Session = {
  user?: {
    id?: string
    email?: string
    fullName?: string
    accounts?: {
      provider: string
      [key: string]: unknown
    }[]
  }
  [key: string]: unknown
}

type Props = {
  session?: Session | null
  onConfirmLogout: () => Promise<void>
}

/**
 * The dialogs of the signed-in user, opened through userDialog.ts: the
 * sign-in ones (e-mail, sign-in methods, password, two-factor, passkeys),
 * which the settings page asks for, and sign-out. Rendered by the header
 * itself, once. It also loads the account status the settings page's rows
 * are shown from.
 */
export const UserDialogs = ({ session, onConfirmLogout }: Props) => {
  const [request, setRequest] = useAtom(userDialogAtom)
  const [authStatus, setAuthStatus] = useAtom(authStatusAtom)
  const [isLoggingOut, setIsLoggingOut] = useState(false)

  const hasPasswordFromSession =
    session?.user?.accounts?.some((account) => {
      const provider = account.provider
      const providerId = (account as { providerId?: string }).providerId
      return provider === 'credential' || providerId === 'credential'
    }) ?? false
  const hasPassword = authStatus?.hasPassword ?? hasPasswordFromSession
  const sessionUserKey = session?.user?.id ?? session?.user?.email ?? ''

  useEffect(() => {
    let isActive = true

    const loadAuthStatus = async () => {
      if (!session?.user) {
        if (isActive) setAuthStatus(undefined)
        return
      }

      try {
        const response = await fetch(
          `${getAuthBaseUrl()}/auth/two-factor/status`,
          {
            method: 'GET',
            credentials: 'include',
          },
        )
        if (!response.ok) return

        const data = (await response.json()) as {
          enabled?: boolean
          hasPassword?: boolean
        }

        if (isActive) {
          setAuthStatus({
            hasPassword: Boolean(data.hasPassword),
            twoFactorEnabled: Boolean(data.enabled),
          })
        }
      } catch {
        // Ignore endpoint errors and keep the session as the source.
      }
    }

    loadAuthStatus()

    return () => {
      isActive = false
    }
  }, [sessionUserKey, session?.user, setAuthStatus])

  // a request must not outlive the signed-in user it was made for
  useEffect(() => () => setRequest(null), [setRequest])

  const close = () => setRequest(null)
  const isLogout = request?.dialog === 'logout'

  const onConfirmLogoutWithLoading = async () => {
    setIsLoggingOut(true)
    try {
      await onConfirmLogout()
    } finally {
      setIsLoggingOut(false)
      setRequest(null)
    }
  }

  return (
    <>
      <ChangeEmailDialog
        // without an address there is nothing to change: the row stays closed
        open={request?.dialog === 'email' && !!session?.user?.email}
        onClose={close}
        currentEmail={session?.user?.email ?? ''}
      />

      <ChangePasswordDialog
        open={request?.dialog === 'password'}
        onClose={close}
        hasPassword={hasPassword}
        onPasswordSet={() =>
          setAuthStatus({ hasPassword: true, twoFactorEnabled: false })
        }
      />

      <PasskeyDialog
        open={request?.dialog === 'passkey'}
        onClose={close}
      />

      <SignInMethodsDialog
        open={request?.dialog === 'methods'}
        onClose={close}
        openDialog={setRequest}
      />

      <TwoFactorDialog
        open={request?.dialog === 'twoFactor'}
        onClose={close}
        hasPassword={hasPassword}
        twoFactorEnabled={authStatus?.twoFactorEnabled ?? false}
        onChanged={(enabled) =>
          setAuthStatus({
            hasPassword,
            twoFactorEnabled: enabled,
          })
        }
      />

      <LogoutDialogs
        dialogStep={isLogout ? request.step : 'none'}
        pendingOperationsCount={isLogout ? request.pendingOperationsCount : 0}
        isLoggingOut={isLoggingOut}
        onCancel={() => {
          if (isLoggingOut) return
          close()
        }}
        onProceedAfterPendingWarning={() =>
          setRequest({
            dialog: 'logout',
            step: 'wipe',
            pendingOperationsCount: 0,
          })
        }
        onConfirmLogout={onConfirmLogoutWithLoading}
      />
    </>
  )
}
