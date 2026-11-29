import * as fluentUiReactComponents from '@fluentui/react-components'
import type { TooltipProps } from '@fluentui/react-components'
import type { ComponentType } from 'react'
import { FormattedMessage, useIntl } from 'react-intl'
import {
  MdFingerprint,
  MdLock,
  MdLogout,
  MdManageAccounts,
  MdVerifiedUser,
} from 'react-icons/md'
import { useAtom } from 'jotai'

import styles from './UserMenu.module.css'

import { operationsQueueAtom, store } from '../../../../store.ts'
import { authStatusAtom, userDialogAtom } from './userDialog.ts'

const {
  Avatar,
  Button,
  Menu: FluentMenu,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
} = fluentUiReactComponents

// Fluent UI's TooltipProps requires `relationship`, but it is optional at runtime
const Tooltip = fluentUiReactComponents.Tooltip as ComponentType<
  Omit<TooltipProps, 'relationship'> & {
    relationship?: TooltipProps['relationship']
  }
>

type AuthUser = {
  email?: string
  fullName?: string
}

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
  authUser: AuthUser | null | undefined
  session?: Session | null
  buttonClassName: string
}

/**
 * The avatar button and its menu. The dialogs its items lead to belong to
 * UserDialogs, which the header renders outside the hamburger menu's popover:
 * that popover unmounts this menu when it closes, on the very click that
 * opens a dialog (see userDialog.ts).
 */
export const UserMenu = ({ authUser, session, buttonClassName }: Props) => {
  const intl = useIntl()
  const [authStatus] = useAtom(authStatusAtom)
  const [, setUserDialog] = useAtom(userDialogAtom)
  const hasPasswordFromSession =
    session?.user?.accounts?.some((account) => {
      const provider = account.provider
      const providerId = (account as { providerId?: string }).providerId
      return provider === 'credential' || providerId === 'credential'
    }) ?? false
  const hasPassword = authStatus?.hasPassword ?? hasPasswordFromSession

  const twoFactorEnabled = authStatus?.twoFactorEnabled ?? false

  const onClickLogout = () => {
    const operationsQueue = store.get(operationsQueueAtom) as unknown[]
    const pendingCount = operationsQueue?.length ?? 0
    setUserDialog({
      dialog: 'logout',
      step: pendingCount > 0 ? 'pending' : 'wipe',
      pendingOperationsCount: pendingCount,
    })
  }

  return (
    <FluentMenu positioning="below-end">
      <Tooltip
        content={intl.formatMessage(
          { defaultMessage: '{email}' },
          { email: authUser?.email ?? '' },
        )}
      >
        <MenuTrigger disableButtonEnhancement>
          <Button
            size="medium"
            className={buttonClassName}
            aria-label={intl.formatMessage({
              id: 'userMenuOpen',
              defaultMessage: 'Benutzermenü öffnen',
            })}
            icon={
              <Avatar
                size={24}
                name={authUser?.fullName ?? authUser?.email ?? 'User'}
              />
            }
          />
        </MenuTrigger>
      </Tooltip>
      <MenuPopover>
        <MenuList>
          <div className={styles.email}>{authUser?.email}</div>
          <MenuItem
            icon={<MdManageAccounts />}
            onClick={() => setUserDialog({ dialog: 'methods' })}
          >
            <FormattedMessage
              id="signInMethodsMenuItem"
              defaultMessage="Anmeldemethoden"
            />
          </MenuItem>
          <MenuItem
            icon={<MdLock />}
            onClick={() => setUserDialog({ dialog: 'password' })}
          >
            {hasPassword ? (
              <FormattedMessage
                id="changePasswordMenuItem"
                defaultMessage="Passwort ändern"
              />
            ) : (
              <FormattedMessage
                id="setPasswordMenuItem"
                defaultMessage="Passwort setzen"
              />
            )}
          </MenuItem>
          {hasPassword && (
            <MenuItem
              icon={<MdVerifiedUser />}
              onClick={() => setUserDialog({ dialog: 'twoFactor' })}
            >
              {twoFactorEnabled ? (
                <FormattedMessage
                  id="twoFactorDisableMenuItem"
                  defaultMessage="2FA deaktivieren"
                />
              ) : (
                <FormattedMessage
                  id="twoFactorEnableMenuItem"
                  defaultMessage="2FA aktivieren"
                />
              )}
            </MenuItem>
          )}
          <MenuItem
            icon={<MdFingerprint />}
            onClick={() => setUserDialog({ dialog: 'passkey' })}
          >
            <FormattedMessage
              id="passkeysMenuItem"
              defaultMessage="Passkeys verwalten"
            />
          </MenuItem>
          <MenuItem icon={<MdLogout />} onClick={onClickLogout}>
            <FormattedMessage id="logoutMenuItem" defaultMessage="Abmelden" />
          </MenuItem>
        </MenuList>
      </MenuPopover>
    </FluentMenu>
  )
}
