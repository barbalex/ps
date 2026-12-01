import { useEffect, useRef } from 'react'
import { useAtom, useSetAtom } from 'jotai'
import { useBeforeunload } from '../modules/useBeforeunload.ts'

import { isOnline } from '../modules/isOnline.ts'
import {
  apiProbeResultAtom,
  onlineAtom,
  shortTermOnlineAtom,
} from '../store.ts'

const pollInterval = 5000

// api is reachable if we can reach is api and have a postgrest client, which is needed to actually do something with the api
export const ApiDetector = () => {
  const [online, setOnline] = useAtom(onlineAtom)
  const [shortTermOnline, setShortTermOnline] = useAtom(shortTermOnlineAtom)
  const setProbe = useSetAtom(apiProbeResultAtom)

  const isActiveRef = useRef(true)
  const pollingIdRef = useRef<NodeJS.Timeout | null>(null)

  useBeforeunload(() => {
    // console.log('ApiDetector stopping API polling')
    isActiveRef.current = false
    if (pollingIdRef.current) {
      clearInterval(pollingIdRef.current)
    }
  })

  useEffect(() => {
    pollingIdRef.current = setInterval(() => {
      const startedAt = performance.now()
      isOnline().then((nowOnline) => {
        if (!isActiveRef.current) return

        // for the map's connection state (offline-maps/connectivity.ts)
        setProbe({
          at: Date.now(),
          ok: nowOnline,
          ms: performance.now() - startedAt,
        })

        const nowOnlineWithClient = nowOnline
        if (online !== nowOnlineWithClient) {
          setOnline(nowOnlineWithClient)
        }
        if (shortTermOnline !== nowOnline) {
          setShortTermOnline(nowOnline)
        }
      })
    }, pollInterval)
  }, [online, setOnline, setShortTermOnline, shortTermOnline, setProbe])

  return null
}
