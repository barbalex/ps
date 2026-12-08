import { releaseAddress } from './outside.ts'

/**
 * Whether a newer companion exists — and where to get it
 * (local-postgis-sync-proposal.md, §10 and §14).
 *
 * The installers are the repository's releases. An installed companion asks
 * for the list at start and periodically thereafter (app.ts says when); where a
 * release is newer than it, the window says so — one line, with the
 * installer of this system as its link, which the desktop's browser opens
 * (outside.ts). It installs nothing itself: on Linux the package manager
 * does, and a restart would end the database under a connected GIS without
 * a word.
 *
 * A pre-release counts — the pilot's are. A draft does not, nor a tag that
 * names no companion. An ask that fails — offline, the service's rate limit,
 * an answer that is not the list — throws, and says nothing.
 *
 * This holds no Electron and no state: index.ts gives it the fetch, the
 * version it runs and the system it runs on.
 */

export type Release = {
  /** without what the tag adds to it: "0.1.1" of companion-v0.1.1 */
  version: string
  /** the installer of this system, where the release has one; else the release's page */
  address: string
}

/** the service's list of the repository's releases: public, so no token */
const RELEASES = 'https://api.github.com/repos/barbalex/ps/releases?per_page=30'
/** the list's page, for a browser */
const RELEASES_PAGE = 'https://github.com/barbalex/ps/releases'

type Version = readonly [number, number, number]

/** what a companion's tag adds to its version */
const TAG = /^companion-v(\d+)\.(\d+)\.(\d+)$/

/** the version a tag names — null where it names none */
export const versionOf = (tag: string): Version | null => {
  const match = TAG.exec(tag)
  return match === null ? null : (
      [Number(match[1]), Number(match[2]), Number(match[3])]
    )
}

/** whether a release stands after the version the companion runs, number by number */
export const isNewer = (release: Version, own: string): boolean => {
  const mine = versionOf(`companion-v${own}`)
  if (mine === null) return false
  for (const at of [0, 1, 2] as const) {
    if (release[at] !== mine[at]) return release[at] > mine[at]
  }
  return false
}

/** the installer of a system, as build/electron-builder.yml names them */
const INSTALLERS: Record<string, RegExp> = {
  'darwin-arm64': /^ps-gis-companion-mac-arm64\.dmg$/,
  'win32-x64': /^ps-gis-companion-win-x64\.exe$/,
}

/** what the service tells of one release and of its files — as far as this reads */
type Published = {
  tag_name?: unknown
  draft?: unknown
  html_url?: unknown
  assets?: unknown
}
type Asset = { name?: unknown; browser_download_url?: unknown }

/**
 * Where to get a release for `system`: the file of this system's installer,
 * where the release has one under an address the window may open. Linux's
 * two packages are the package manager's to choose from — so there it is
 * the release's page.
 */
const addressOf = (page: unknown, assets: unknown, system: string): string => {
  const installer = INSTALLERS[system]
  if (installer !== undefined && Array.isArray(assets)) {
    for (const asset of assets) {
      if (typeof asset !== 'object' || asset === null) continue
      const { name, browser_download_url: url } = asset as Asset
      if (
        typeof name === 'string' &&
        installer.test(name) &&
        typeof url === 'string'
      ) {
        // the window opens only what outside.ts allows — so only that is offered
        const address = releaseAddress(url)
        if (address !== null) return address
      }
    }
  }
  return typeof page === 'string' ?
      (releaseAddress(page) ?? RELEASES_PAGE)
    : RELEASES_PAGE
}

/**
 * The newest of the releases that is newer than the companion — null where
 * none is. Throws where the answer is not a list of releases.
 */
export const newestOf = (
  releases: unknown,
  own: string,
  system: string,
): Release | null => {
  if (!Array.isArray(releases)) {
    throw new Error('the service’s answer is not the list of releases')
  }
  let newest: Release | null = null
  for (const entry of releases) {
    if (typeof entry !== 'object' || entry === null) continue
    const { tag_name: tag, draft, html_url, assets } = entry as Published
    if (typeof tag !== 'string' || draft === true) continue
    const version = versionOf(tag)
    if (version === null || !isNewer(version, own)) continue
    if (newest !== null && !isNewer(version, newest.version)) continue
    newest = {
      version: tag.slice('companion-v'.length),
      address: addressOf(html_url, assets, system),
    }
  }
  return newest
}

/** what this needs of the main process's fetch */
export type Fetch = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

/** how long one ask may take */
const TIMEOUT = 15_000

/**
 * Asks the repository for its releases, and says which is newer than `own`
 * — null where none is. Throws where the list could not be had.
 */
export const askReleases = async ({
  own,
  system,
  fetch,
}: {
  own: string
  system: string
  fetch: Fetch
}): Promise<Release | null> => {
  const answer = await fetch(RELEASES, {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(TIMEOUT),
  })
  // 403 is the service's rate limit too: asked again later
  if (!answer.ok) throw new Error(`the releases were not had: ${answer.status}`)
  return newestOf(await answer.json(), own, system)
}
