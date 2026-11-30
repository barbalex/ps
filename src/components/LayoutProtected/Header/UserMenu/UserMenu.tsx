import * as fluentUiReactComponents from '@fluentui/react-components'
import type { TooltipProps } from '@fluentui/react-components'
import type { ComponentType } from 'react'
import { FormattedMessage, useIntl } from 'react-intl'
import { MdLogout, MdSettings } from 'react-icons/md'
import { useNavigate } from '@tanstack/react-router'
import { useAtom } from 'jotai'

import styles from './UserMenu.module.css'

import {
  isMobileViewAtom,
  mapMaximizedAtom,
  operationsQueueAtom,
  store,
} from '../../../../store.ts'
import { useUrlPanes } from '../../../../modules/useUrlPanes.ts'
import { userDialogAtom } from './userDialog.ts'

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

type Props = {
  authUser: AuthUser | null | undefined
  buttonClassName: string
}

/**
 * The avatar button and its menu: the way to the settings page, and signing
 * out. The settings page's sign-in dialogs belong to UserDialogs, which the
 * header renders outside the hamburger menu's popover: that popover unmounts
 * this menu when it closes, on the very click that opens a dialog (see
 * userDialog.ts).
 */
export const UserMenu = ({ authUser, buttonClassName }: Props) => {
  const intl = useIntl()
  const navigate = useNavigate()
  const [panes, setPanes] = useUrlPanes()
  const [isMobileView] = useAtom(isMobileViewAtom)
  const [mapIsMaximized, setMapIsMaximized] = useAtom(mapMaximizedAtom)
  const [, setUserDialog] = useAtom(userDialogAtom)

  const onClickSettings = async () => {
    // The page has to be on screen when it opens. On a phone only one pane
    // is, so the data pane takes over. The panes go first: the navigation
    // keeps the url params as they are at that moment. A maximized map
    // would stay in front of the data pane.
    if (mapIsMaximized) setMapIsMaximized(false)
    if (!panes.includes('data')) {
      await setPanes(isMobileView ? ['data'] : [...panes, 'data'])
    }
    navigate({ to: '/data/settings' })
  }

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
          <MenuItem icon={<MdSettings />} onClick={onClickSettings}>
            <FormattedMessage
              id="settings.title"
              defaultMessage="Einstellungen"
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
