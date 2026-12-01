// The pill on the map while the connection is bad or the map is on the device
// only: the state, the downloaded area in view — or the way to one.
import { useCallback } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@fluentui/react-components'
import { useIntl } from 'react-intl'
import { useMap } from 'react-leaflet'
import { DomEvent } from 'leaflet'
import { useAtomValue } from 'jotai'

import {
  effectiveMapConnectivityAtom,
  mapViewportBoundsAtom,
  offlineMapRegionsAtom,
  offlineMapsOnlyAtom,
} from '../../store.ts'
import { regionsInBounds } from '../../modules/offlineMaps/coverage.ts'
import { useOpenOfflineMaps } from './LeftMenuDrawer/OfflineMaps/useOpenOfflineMaps.ts'
import styles from './OfflineMapStatus.module.css'

export const OfflineMapStatus = () => {
  const intl = useIntl()
  const state = useAtomValue(effectiveMapConnectivityAtom)
  const onlyDevice = useAtomValue(offlineMapsOnlyAtom)
  const regions = useAtomValue(offlineMapRegionsAtom)
  const viewport = useAtomValue(mapViewportBoundsAtom)
  const open = useOpenOfflineMaps()
  const map = useMap()

  // the pill sits in the map's container, where a click on it is a click on
  // the map — the info tool opened. Leaflet ignores clicks on an element
  // marked this way; the click itself still reaches React, so the button works
  const keepClicks = useCallback((el: HTMLDivElement | null) => {
    if (el) DomEvent.disableClickPropagation(el)
  }, [])

  if (state === 'online') return null

  const inView = viewport ? regionsInBounds(regions, viewport) : []
  const stateText =
    onlyDevice ?
      intl.formatMessage({
        id: 'offlineMapsOnlyDevice',
        defaultMessage: 'Karten nur vom Gerät geladen',
      })
    : state === 'offline' ?
      intl.formatMessage({
        id: 'offlineMapsOffline',
        defaultMessage: 'Offline',
      })
    : intl.formatMessage({
        id: 'offlineMapsUnstable',
        defaultMessage: 'Verbindung instabil',
      })
  const detail =
    inView.length > 0 ?
      ` · «${inView[0].name}»`
    : ` · ${intl.formatMessage({
        id: 'offlineMapsNoAreaHere',
        defaultMessage: 'kein Kartenausschnitt heruntergeladen',
      })}`

  return createPortal(
    <div
      ref={keepClicks}
      className={styles.pill}
      role="status"
    >
      <span>
        {stateText}
        {detail}
      </span>
      <Button
        size="small"
        appearance="transparent"
        onClick={() => open('downloaded')}
      >
        {intl.formatMessage({
          id: 'offlineMapsOpenDownloaded',
          defaultMessage: 'Heruntergeladene Karten',
        })}
      </Button>
    </div>,
    map.getContainer(),
  )
}
