/**
 * What the window remembers from one start to the next — in the storage a
 * window has of its own, and nowhere else: no file, no call over the bridge.
 */
const HOW_TO_CONNECT = 'how-to-connect'

export type Kept = Pick<Storage, 'getItem' | 'setItem'>

/** the window's own storage; null where the window has none, or may not use it */
export const kept = (): Kept | null => {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/** whether the way from QGIS stands open: at first, and then as it was left */
export const howToConnectStands = (store: Kept | null): boolean =>
  store?.getItem(HOW_TO_CONNECT) !== 'closed'

export const rememberHowToConnect = (store: Kept | null, open: boolean) =>
  store?.setItem(HOW_TO_CONNECT, open ? 'open' : 'closed')
