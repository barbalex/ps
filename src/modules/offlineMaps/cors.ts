// Whether a tile server lets the page read its tiles (CORS). The offline tile
// layer fetches tiles so it can show a stored one and scale a parent into a
// child; a fetch needs the server's permission, an <img> does not. A server
// that withholds it keeps rendering as it always did — through an image —
// but cannot be downloaded.

import { fillTileTemplate } from './tileKeys.ts'

const lacking = new Set<string>()

export const sourceLacksCors = (sourceKey: string) => lacking.has(sourceKey)

// learned from a refused fetch: the next tiles of the source go straight
// through an image, so no request is made twice
export const markSourceLackingCors = (sourceKey: string) => {
  lacking.add(sourceKey)
}

// asks for one tile of a template and reads the answer: false when the
// browser refuses it (no CORS — or no connection at all)
export const probeCors = async (
  template: string,
  subdomains?: string | null,
  fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args),
  timeoutMs = 15_000,
): Promise<boolean> => {
  try {
    await fetchImpl(
      fillTileTemplate(template, { z: 0, x: 0, y: 0 }, subdomains),
      {
        mode: 'cors',
        signal: AbortSignal.timeout(timeoutMs),
      },
    )
    // any status at all: the server let the page read it
    return true
  } catch {
    return false
  }
}
