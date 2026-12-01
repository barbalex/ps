// Opens the offline maps view in the layer drawer, on one of its tabs.
import { useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { useSetAtom } from 'jotai'

import {
  offlineMapsTabAtom,
  openLeftDrawerAtom,
  type OfflineMapsTab,
} from '../../../../store.ts'

// the drawer tab of the offline maps view (leftMapDrawerTab, see Content.tsx)
export const OFFLINE_MAPS_DRAWER_TAB = 'offline-maps'

export const useOpenOfflineMaps = () => {
  const navigate = useNavigate()
  const setTab = useSetAtom(offlineMapsTabAtom)
  const requestOpen = useSetAtom(openLeftDrawerAtom)

  return useCallback(
    (tab: OfflineMapsTab = 'download') => {
      setTab(tab)
      navigate({
        search: (prev: Record<string, unknown>) => ({
          ...prev,
          leftMapDrawerTab: OFFLINE_MAPS_DRAWER_TAB,
        }),
        replace: true,
      } as unknown as Parameters<typeof navigate>[0])
      // the drawer's size is its local state: a bump tells it to open
      requestOpen((n) => n + 1)
    },
    [navigate, requestOpen, setTab],
  )
}
