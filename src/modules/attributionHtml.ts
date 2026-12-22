// tile_layers.attribution is free text a project member types (tile layer
// editing form). Leaflet writes the attribution control with innerHTML
// (AttributionControl._update in leaflet/dist/leaflet.js), so nothing of
// that text may reach the page as markup. This builds the HTML Leaflet
// receives so that no character of the input is ever emitted unescaped:
// text is HTML-escaped, and the only markup built here is an <a> this
// module constructs itself for an http(s) address. An existing
// <a href="https://…">label</a> keeps rendering as a link, its label
// stripped to text; anything else — other tags, <script>, javascript:
// links, quote tricks, entity-encoded payloads — comes out as the visible
// text it shows. Entities are decoded first so that &copy; keeps showing
// as the sign the browser would have rendered; what the decoding turns
// into markup is then escaped back, so it cannot become markup again.
// The built-in backgrounds (backgroundLayers.ts) are repository constants
// and pass their attributions through unescaped.

// the entities an attribution plausibly names, by name; the numeric notations
// (&#169; and &#xA9;) are decoded by their number for any code point
const namedEntities: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  copy: '©',
  reg: '®',
  trade: '™',
  hellip: '…',
  ndash: '–',
  mdash: '—',
}

const entityPattern = /&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g

const decodeEntities = (input: string): string =>
  input.replace(entityPattern, (entity, body: string) => {
    if (body.startsWith('#')) {
      const hexadecimal = body[1] === 'x' || body[1] === 'X'
      const codePoint = Number.parseInt(
        hexadecimal ? body.slice(2) : body.slice(1),
        hexadecimal ? 16 : 10,
      )
      // beyond Unicode's range the entity stays literal, as a browser's
      // shows
      return (
          Number.isSafeInteger(codePoint) &&
            codePoint >= 0 &&
            codePoint <= 0x10ffff
        ) ?
          String.fromCodePoint(codePoint)
        : entity
    }
    return namedEntities[body] ?? entity
  })

// the one markup shape re-emitted: <a href="…">label</a> (either quote,
// any case). The label may hold no tag: an anchor carrying markup inside
// is escaped whole, so its content shows as text.
const anchorPattern =
  /<a\s+href\s*=\s*(?:"([^"]*)"|'([^']*)')\s*>([^<]*)<\/a>/gi

const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

// http(s) only — a javascript:, data: or protocol-relative address renders
// as text. The escaped href cannot leave its double-quoted attribute.
const linkOf = (href: string, label: string): string =>
  /^https?:\/\//i.test(href.trim()) ?
    `<a href="${escapeHtml(href.trim())}" target="_blank" rel="noopener noreferrer nofollow">${escapeHtml(label)}</a>`
  : ''

export const attributionHtml = (
  attribution: string | null | undefined,
): string => {
  if (!attribution) return ''
  const decoded = decodeEntities(attribution)
  let html = ''
  let escapedUpTo = 0
  for (const match of decoded.matchAll(anchorPattern)) {
    const [anchor, doubleQuoted, singleQuoted, label] = match
    const link = linkOf(doubleQuoted ?? singleQuoted ?? '', label ?? '')
    if (link) {
      html += escapeHtml(decoded.slice(escapedUpTo, match.index ?? 0)) + link
      escapedUpTo = (match.index ?? 0) + anchor.length
    }
    // without a link the anchor falls through to the text around it and is
    // escaped like everything else
  }
  return html + escapeHtml(decoded.slice(escapedUpTo))
}
