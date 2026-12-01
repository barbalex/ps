import { useEffect, useRef, useState } from 'react'

/**
 * Offline, the object url of a file that is on the device, for <object data>.
 *
 * The browser loads <object data={url}> of another origin as a navigation,
 * and a navigation to another origin is outside the app's service worker:
 * the cached copy was never used and a PDF marked offline stayed empty.
 * fetch() goes through the worker and gets the cached file; the object url
 * is same-origin and renders. Online, or for a file that is not on the
 * device, nothing is returned and the url itself is used, as before.
 */
export const useOfflineObjectUrl = (
  url: string | null | undefined,
  isOnDevice: boolean,
  isOnline: boolean,
) => {
  const [loaded, setLoaded] = useState<{
    source: string
    objectUrl: string
  }>()
  // the object url that exists; the cleanup revokes it
  const live = useRef<string | undefined>(undefined)

  useEffect(() => {
    if (!url || !isOnDevice || isOnline) return
    let revoked = false
    fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.blob()
      })
      .then((blob) => {
        if (revoked) return
        live.current = URL.createObjectURL(blob)
        setLoaded({ source: url, objectUrl: live.current })
      })
      .catch((error) => console.warn('useOfflineObjectUrl:', url, error))
    return () => {
      revoked = true
      if (live.current) URL.revokeObjectURL(live.current)
      live.current = undefined
    }
  }, [url, isOnDevice, isOnline])

  // online again, or until a new copy is fetched: the url itself
  if (isOnline || !loaded || loaded.objectUrl !== live.current) return undefined
  return loaded.source === url ? loaded.objectUrl : undefined
}
