import { useEffect } from 'react'
import { useAtomValue } from 'jotai'

import { apiProbeResultAtom } from '../store.ts'
import {
  connectivityTick,
  recordProbe,
  setConnectionInfo,
  setOnLine,
} from '../modules/offlineMaps/connectivityTracker.ts'

// navigator.connection, where it exists (Chromium; typed in no standard lib)
type NetworkInformation = EventTarget & {
  effectiveType?: string
  saveData?: boolean
}

// Feeds the map's connection state (offline-maps/connectivity.ts) with what
// the browser reports: the backend probes, the network interface going away
// and back, the connection type — and lets outcomes age out every second.
// Mounted once in LayoutProtected.
export const MapConnectivityTracker = () => {
  const probe = useAtomValue(apiProbeResultAtom)

  useEffect(() => {
    if (probe) recordProbe(probe)
  }, [probe])

  useEffect(() => {
    setOnLine(navigator.onLine)
    const goingOnline = () => setOnLine(true)
    const goingOffline = () => setOnLine(false)
    window.addEventListener('online', goingOnline)
    window.addEventListener('offline', goingOffline)

    const connection = (
      navigator as Navigator & { connection?: NetworkInformation }
    ).connection
    const readConnection = () =>
      setConnectionInfo(
        connection ?
          {
            effectiveType: connection.effectiveType,
            saveData: connection.saveData,
          }
        : null,
      )
    readConnection()
    connection?.addEventListener('change', readConnection)

    const tick = window.setInterval(connectivityTick, 1_000)
    return () => {
      window.removeEventListener('online', goingOnline)
      window.removeEventListener('offline', goingOffline)
      connection?.removeEventListener('change', readConnection)
      window.clearInterval(tick)
    }
  }, [])

  return null
}
