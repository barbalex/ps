import * as fluentUiReactComponents from '@fluentui/react-components'
import type { TooltipProps } from '@fluentui/react-components'
import { useEffect, useState } from 'react'
import type { ComponentType, MouseEvent, ReactNode } from 'react'
import { MdLogin, MdHome, MdMenuBook } from 'react-icons/md'
import { useNavigate, useLocation } from '@tanstack/react-router'
import { useAtom } from 'jotai'
import { useIntl } from 'react-intl'

import {
  docsReturnUrlAtom,
  enforceMobileNavigationAtom,
  isMobileViewAtom,
  mapMaximizedAtom,
  MOBILE_TAB_PRIORITY,
  pickMobileTab,
  effectiveTabsOf,
} from '../../../store.ts'
import { useUrlPanes } from '../../../modules/useUrlPanes.ts'
import { clearLocalSyncedData } from '../../../modules/clearLocalSyncedData.ts'
import { constants } from '../../../modules/constants.ts'
import { Online } from './Online.tsx'
import { OfflineFiles } from './OfflineFiles.tsx'
import styles from './Menu.module.css'
import { UserDialogs, UserMenu } from './UserMenu/index.tsx'
import { Tabs } from './Tabs.tsx'
import { LanguageChooser } from '../../shared/LanguageChooser.tsx'
import { ThemeChooser } from '../../shared/ThemeChooser.tsx'
import { MenuBar as MenuBarWithRequiredProps } from '../../MenuBar/index.tsx'
import { signOut, useSession } from '../../../modules/authClient.ts'
import {
  GlobalSearchButton,
  GlobalSearchDialog,
} from '../../GlobalSearch/index.tsx'

const { Button } = fluentUiReactComponents

// Fluent UI's TooltipProps requires `relationship`, but it is optional at runtime
const Tooltip = fluentUiReactComponents.Tooltip as ComponentType<
  Omit<TooltipProps, 'relationship'> & {
    relationship?: TooltipProps['relationship']
  }
>

// MenuBar's remaining props (rerenderer, titleComponent, titleComponentWidth)
// are only needed for the files menu, not for this header usage
const MenuBar = MenuBarWithRequiredProps as ComponentType<{
  addMargin?: boolean
  showBorder?: boolean
  grow?: boolean
  children?: ReactNode
}>

// mirrors the title link's breakpoint (index.module.css, .link): from 650px
// up that link is visible and is the way home, below it the home button is.
// The button has to leave the menu bar's children rather than be hidden by
// css: the bar sizes itself from its children, so a hidden one would keep
// its slot reserved
const titleLinkMediaQuery = '(min-width: 650px)'

const useTitleLinkIsVisible = () => {
  const [isVisible, setIsVisible] = useState(
    () => window.matchMedia(titleLinkMediaQuery).matches,
  )

  useEffect(() => {
    const mediaQueryList = window.matchMedia(titleLinkMediaQuery)
    const onChange = (event: MediaQueryListEvent) => setIsVisible(event.matches)
    mediaQueryList.addEventListener('change', onChange)
    return () => mediaQueryList.removeEventListener('change', onChange)
  }, [])

  return isVisible
}

export const Menu = () => {
  const intl = useIntl()
  // url panes win, the tabsAtom is the fallback (see the hook)
  const [tabs, setTabs] = useUrlPanes()
  const [isMobileView] = useAtom(isMobileViewAtom)
  const [enforceMobileNavigation] = useAtom(enforceMobileNavigationAtom)
  const tabsToDisplay = effectiveTabsOf(
    tabs,
    isMobileView,
    enforceMobileNavigation,
  )
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const isHome = pathname === '/'
  const isInDocs = pathname.startsWith('/docs')
  const [docsReturnUrl, setDocsReturnUrl] = useAtom(docsReturnUrlAtom)

  const { data: session } = useSession()
  const authUser = session?.user
  const isAuthenticated = Boolean(authUser)

  const [mapIsMaximized, setMapIsMaximized] = useAtom(mapMaximizedAtom)

  const titleLinkIsVisible = useTitleLinkIsVisible()

  // persist the compacted single tab (effectiveTabsOf already renders it;
  // this keeps the panes state/localStorage in sync)
  useEffect(() => {
    if (!isMobileView) return

    const isNarrowViewport =
      typeof window !== 'undefined' &&
      window.innerWidth < constants.mobileViewMaxWidth
    const shouldCompactToSingleTab = isNarrowViewport || enforceMobileNavigation
    if (!shouldCompactToSingleTab) return

    const preferredTab = pickMobileTab(tabs)
    if (tabs.length !== 1 || tabs[0] !== preferredTab) {
      setTabs([preferredTab])
    }
  }, [enforceMobileNavigation, isMobileView, setTabs, tabs])

  const onChangeTabs = (
    _e: unknown,
    { checkedItems }: { checkedItems: string[] },
  ) => {
    const nextTabs = checkedItems as string[]
    if (!isMobileView) {
      setTabs(nextTabs)
      return
    }

    const newlyActivatedTab = nextTabs.find(
      (tab) => !tabsToDisplay.includes(tab),
    )
    const nextActiveTab =
      newlyActivatedTab ??
      nextTabs[0] ??
      tabsToDisplay[0] ??
      MOBILE_TAB_PRIORITY[0]

    setTabs([nextActiveTab])
  }

  const onConfirmLogout = async () => {
    await clearLocalSyncedData()
    await signOut()
    window.location.assign('/')
  }

  const onClickEnter = () => navigate({ to: '/data/projects' })

  const onClickMapView = (e: MouseEvent) => {
    // prevent toggling map tab
    e.stopPropagation()

    // if map is not included in the active tabs, add it
    if (!tabsToDisplay.includes('map')) {
      setTabs(isMobileView ? ['map'] : [...tabsToDisplay, 'map'])
    }

    // toggle map maximized
    setMapIsMaximized(!mapIsMaximized)
  }

  const onClickHome = () => navigate({ to: '/' })

  const onClickDocs = () => {
    if (isInDocs) {
      navigate({ to: docsReturnUrl ?? '/data/projects' })
      setDocsReturnUrl(null)
    } else {
      setDocsReturnUrl(pathname)
      navigate({ to: '/docs' })
    }
  }

  const docsLabel = isInDocs
    ? intl.formatMessage({
        id: 'navigationDocsGoBack',
        defaultMessage: 'Zurück',
      })
    : intl.formatMessage({
        id: 'navigationDocs',
        defaultMessage: 'Dokumentation',
      })

  return (
    <div className={`${styles.container} no-print`}>
      <Tabs
        tabs={tabsToDisplay}
        isHome={isHome}
        mapIsMaximized={mapIsMaximized}
        onChangeTabs={onChangeTabs}
        onClickMapView={onClickMapView}
      />
      <MenuBar addMargin={false} showBorder={false} grow={false}>
        {/* first: the bar folds its children into the hamburger from the
            right, so the search stays visible the longest */}
        <GlobalSearchButton />
        <LanguageChooser width={44} />
        <ThemeChooser />
        {isAuthenticated ? (
          <UserMenu
            authUser={authUser}
            session={session}
            buttonClassName={styles.button}
          />
        ) : (
          <Tooltip
            content={
              isHome
                ? intl.formatMessage({ defaultMessage: 'App öffnen' })
                : intl.formatMessage({ defaultMessage: 'Anmelden' })
            }
          >
            <Button
              size="medium"
              icon={<MdLogin />}
              onClick={onClickEnter}
              className={styles.button}
            />
          </Tooltip>
        )}
        {titleLinkIsVisible ? null : (
          <Tooltip
            content={intl.formatMessage({
              id: 'navigationHome',
              defaultMessage: 'Home',
            })}
          >
            <Button
              size="medium"
              icon={<MdHome />}
              onClick={onClickHome}
              className={styles.button}
              aria-label={intl.formatMessage({
                id: 'navigationHome',
                defaultMessage: 'Home',
              })}
            />
          </Tooltip>
        )}
        <Tooltip content={docsLabel}>
          <Button
            size="medium"
            icon={<MdMenuBook />}
            onClick={onClickDocs}
            className={styles.button}
            aria-label={docsLabel}
          />
        </Tooltip>
        <OfflineFiles width={44} />
        <Online width={44} />
      </MenuBar>
      <GlobalSearchDialog />
      {/* outside the menu bar: its hamburger menu unmounts whatever it folded
          away when it closes, and that is the very click that opens a dialog */}
      {isAuthenticated ? (
        <UserDialogs session={session} onConfirmLogout={onConfirmLogout} />
      ) : null}
    </div>
  )
}
