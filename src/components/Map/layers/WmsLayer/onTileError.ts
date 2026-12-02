import { ogcException } from '../../../../modules/ogcException.ts'
import { store, addNotificationAtom } from '../../../../store.ts'

// how much of an answer that is no exception report a notification shows
const ANSWER_CHARS = 300

// Reports a WMS tile the server did not deliver: the message of its exception
// report, or the status. `failure`: what the offline tile layer read of the
// server's answer (offlineTileLoader.ts) — then nothing is fetched a second
// time. A tile shown as an image (a server without CORS) has no such answer:
// the same tile is asked again, preserving its CRS, bounding box and service
// parameters — an image element doesn't expose the body.
export const onTileError = async (
  url: string,
  label: string,
  failure?: { body?: string; status?: number } | null,
) => {
  let text = failure?.body
  let status = failure?.status ? `HTTP ${failure.status}` : ''
  if (text === undefined) {
    try {
      const response = await fetch(url)
      if (
        response.ok &&
        response.headers.get('content-type')?.startsWith('image/')
      )
        return
      text = await response.text()
      status = `HTTP ${response.status} ${response.statusText}`
    } catch (error) {
      text = error instanceof Error ? error.message : String(error)
      status = ''
    }
  }
  const exception =
    text.trimStart().startsWith('<') ?
      ogcException(new DOMParser().parseFromString(text, 'text/xml'))
    : undefined
  const body =
    exception?.message ??
    (status ?
      `${status}: Keine Kartenkachel erhalten.`
    : text.slice(0, ANSWER_CHARS))
  store.set(addNotificationAtom, {
    title: `Fehler beim Laden der Bild-Karte '${label}'`,
    body,
    intent: 'error',
  })
}
