/**
 * The addresses the companion's window may hand to the desktop's browser:
 * the tester's guide for ArcGIS Pro, in the companion's public repository
 * (companion/testing) — and the repository's releases, where a newer
 * companion is had (update.ts). The window opens nothing itself and goes
 * nowhere (window.ts): a link is opened by the browser the user has, and the
 * window stays.
 */

export const GUIDE_AT =
  'https://github.com/barbalex/ps/blob/main/companion/testing/'

export const RELEASES_AT = 'https://github.com/barbalex/ps/releases'

/**
 * Whether an address lies under one of the two — https, that host, that path
 * or below it — and nothing else that claims to be. `new URL` resolves what
 * the address carries, so one that climbs out of the path is not under it,
 * and a path that only begins with the same letters is another's.
 */
const under = (base: string) => {
  const { origin, pathname } = new URL(base)
  const below = pathname.endsWith('/') ? pathname : `${pathname}/`
  return (url: string): string | null => {
    try {
      const asked = new URL(url)
      const there =
        asked.protocol === 'https:' &&
        asked.origin === origin &&
        (asked.pathname === pathname || asked.pathname.startsWith(below))
      return there ? url : null
    } catch {
      return null
    }
  }
}

/** the address, where it is the guide's */
export const guideAddress = under(GUIDE_AT)

/**
 * …where it is one of the repository's releases: the list, a release's page,
 * or one of its files
 */
export const releaseAddress = under(RELEASES_AT)

/** the address, where the window may hand it to the browser */
export const outsideAddress = (url: string): string | null =>
  guideAddress(url) ?? releaseAddress(url)
