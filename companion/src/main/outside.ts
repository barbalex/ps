/**
 * The one address the companion's window may hand to the desktop's browser:
 * the tester's guide for ArcGIS Pro, in the companion's public repository
 * (companion/testing). The window opens nothing itself and goes nowhere
 * (window.ts); a link to the guide is opened by the browser the user has,
 * and the window stays.
 */

export const GUIDE_AT =
  'https://github.com/barbalex/ps/blob/main/companion/testing/'

/**
 * The address, where it is the guide's — and nothing else that claims to be:
 * https only, that host, that path.
 */
export const guideAddress = (url: string): string | null => {
  try {
    const { protocol, origin, pathname } = new URL(url)
    const { origin: guideOrigin, pathname: guidePath } = new URL(GUIDE_AT)
    const isGuide =
      protocol === 'https:' &&
      origin === guideOrigin &&
      (pathname === guidePath || pathname.startsWith(guidePath))
    return isGuide ? url : null
  } catch {
    return null
  }
}
