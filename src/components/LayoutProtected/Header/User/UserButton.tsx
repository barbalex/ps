import * as fluentUiReactComponents from '@fluentui/react-components'
import type { TooltipProps } from '@fluentui/react-components'
import type { ComponentType } from 'react'
import { useIntl } from 'react-intl'
import {
  useCanGoBack,
  useLocation,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import { useAtom } from 'jotai'

import { isMobileViewAtom, mapMaximizedAtom } from '../../../../store.ts'
import { useUrlPanes } from '../../../../modules/useUrlPanes.ts'

const { Avatar, Button } = fluentUiReactComponents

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

const SETTINGS_PATH = '/data/settings'

/**
 * The avatar button: it opens the settings page and, once there, goes back.
 * The page's dialogs belong to UserDialogs, which the header renders.
 */
export const UserButton = ({ authUser, buttonClassName }: Props) => {
  const intl = useIntl()
  const navigate = useNavigate()
  const router = useRouter()
  const canGoBack = useCanGoBack()
  const { pathname } = useLocation()
  const [panes, setPanes] = useUrlPanes()
  const [isMobileView] = useAtom(isMobileViewAtom)
  const [mapIsMaximized, setMapIsMaximized] = useAtom(mapMaximizedAtom)

  const isInSettings = pathname === SETTINGS_PATH

  const onClick = async () => {
    if (isInSettings) {
      // back to the page the settings were opened from. Opened directly
      // (bookmark, new tab), there is none: the app's start page
      if (canGoBack) router.history.back()
      else navigate({ to: '/data/projects' })
      return
    }
    // The page has to be on screen when it opens. On a phone only one pane
    // is, so the data pane takes over. The panes go first: the navigation
    // keeps the url params as they are at that moment. A maximized map
    // would stay in front of the data pane.
    if (mapIsMaximized) setMapIsMaximized(false)
    if (!panes.includes('data')) {
      await setPanes(isMobileView ? ['data'] : [...panes, 'data'])
    }
    navigate({ to: SETTINGS_PATH })
  }

  const label =
    isInSettings ?
      intl.formatMessage({ id: 'settings.back', defaultMessage: 'Zurück' })
    : intl.formatMessage({
        id: 'settings.title',
        defaultMessage: 'Einstellungen',
      })

  return (
    <Tooltip content={label}>
      <Button
        size="medium"
        className={buttonClassName}
        aria-label={label}
        onClick={onClick}
        icon={
          <Avatar
            size={24}
            name={authUser?.fullName ?? authUser?.email ?? 'User'}
          />
        }
      />
    </Tooltip>
  )
}
