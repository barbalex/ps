import { atomWithStorage, createJSONStorage } from 'jotai/utils'

import { store } from '../store.ts'

/**
 * The docs' way back, in one place. They are reached from many pages (the
 * header, "Dokumentation öffnen" on lists and forms, links in other
 * documents, the home page) and from outside (a link, a bookmark), and
 * "Zurück" in their header leads to the page they were opened from.
 */

/** where "Zurück" in the docs leads */
type DocsReturn = {
  /** that page's own path, search and hash: `/data/projects/…?f-…` */
  href: string
  /**
   * The docs are a tab of their own, opened from that page (openDocs): going
   * back shows that tab again and closes this one. False when the docs were
   * opened in the same tab — or when a tab of their own left the docs since.
   */
  fromOtherTab: boolean
}

// sessionStorage: per tab, so that tabs do not overwrite each other's way
// back, and a tab opened by another one starts with a copy of the opener's
// (openDocs relies on that). A reload keeps it; signing out clears it.
export const docsReturnAtom = atomWithStorage<DocsReturn | null>(
  'docsReturn',
  null,
  createJSONStorage(() => sessionStorage),
  { getOnInit: true },
)

export const isDocsPath = (pathname: string) =>
  pathname === '/docs' || pathname.startsWith('/docs/')

/**
 * A navigation in this tab enters the docs: the page it comes from is where
 * "Zurück" leads. Called before the docs mount (router.tsx), so that the
 * button is there from their first render. Not for the first load of a page
 * (nothing came before) nor for a move inside the docs.
 */
export const rememberDocsReturn = (fromLocation: {
  href: string
  pathname: string
}) => {
  if (isDocsPath(fromLocation.pathname)) return
  store.set(docsReturnAtom, {
    href: fromLocation.href,
    fromOtherTab: false,
  })
}

/**
 * Opens the docs in a tab of their own. The app stays as it is — a form
 * keeps its state, and nothing is built again on the way back: "Zurück"
 * there shows this tab again and closes the docs (goBackFromDocs).
 *
 * From a click: the browser opens a tab only for a user's action. Without
 * `noopener`: the docs tab has to reach the tab that opened it, and it
 * starts with a copy of this tab's sessionStorage — the docs are this app's
 * own page, so the link between the two is harmless.
 */
export const openDocs = (path: '/docs' | `/docs/${string}`) => {
  const { pathname, search, hash } = window.location
  store.set(docsReturnAtom, {
    href: pathname + search + hash,
    fromOtherTab: true,
  })
  // in the installed app the docs open as a window without browser toolbar
  const features =
    window.matchMedia('(display-mode: standalone)').matches ?
      'toolbar=no'
    : undefined
  window.open(path, '_blank', features)
}

// the tab that opened this one, if it still exists and is this app's
const openerToShow = () => {
  try {
    const opener = window.opener
    if (!opener || opener.closed) return null
    // another origin's location cannot be read: the docs were not opened by it
    void opener.location.href
    return opener
  } catch {
    return null
  }
}

/**
 * "Zurück" in the docs.
 *
 * A tab of their own goes back to the tab it was opened from, which is
 * still on that page: that tab comes to the front and this one closes. Only
 * that tab cannot be reached any more — closed in the meantime, or the
 * browser keeps tabs apart (links with target="_blank" open without an
 * opener) — is the page opened here instead.
 */
export const goBackFromDocs = (navigate: (href: string) => void) => {
  const target = store.get(docsReturnAtom)
  if (!target) return
  const opener = target.fromOtherTab ? openerToShow() : null
  if (opener) {
    opener.focus()
    window.close()
    return
  }
  navigate(target.href)
}
