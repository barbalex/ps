// Tile keys of the offline store. A tile is stored once per source and
// coordinates, whatever subdomain served it and whatever key was in use.

import type { TileCoords } from './tileMath.ts'

// parameters whose value is a secret: the same tile served under another key
// is still the same tile
const SECRET_PARAMS = ['key', 'token', 'apikey', 'api_key', 'access_token']

// a url template without its scheme for parsing ({s} is not a valid host)
const parseTemplate = (template: string): URL | null => {
  try {
    return new URL(template.replace(/\{s\}/g, 's'))
  } catch {
    return null
  }
}

// the url template reduced to what identifies a tile source: host and path,
// {s} as a placeholder, the query with its parameters sorted and the values of
// secret parameters removed — and their names in lower case, since they are
// told by it: ?KEY=one and ?key=two ask the same source
export const normalizeTemplate = (template: string): string => {
  const url = parseTemplate(template)
  if (!url) return template
  const params = [...url.searchParams.entries()]
    .map(([name, value]) =>
      SECRET_PARAMS.includes(name.toLowerCase()) ?
        ([name.toLowerCase(), ''] as const)
      : ([name, value] as const),
    )
    .sort(([a], [b]) => a.localeCompare(b))
  const query = params
    .map(
      ([name, value]) =>
        `${encodeURIComponent(name)}=${encodeURIComponent(value)}`,
    )
    .join('&')
  const path = decodeURIComponent(url.pathname).replace(/\/+$/, '')
  // the subdomain label is dropped, {s} and a concrete letter alike: the same
  // source through {s}, a., b. … or the bare host
  const host = url.host.replace(/^[a-z]\./, '')
  return `${host}${path}${query ? `?${query}` : ''}`
}

// FNV-1a, 64 bit, as hex: a short stable digest for store keys
export const hashString = (text: string): string => {
  let hash = 0xcbf29ce484222325n
  const prime = 0x100000001b3n
  for (let i = 0; i < text.length; i++) {
    hash ^= BigInt(text.charCodeAt(i))
    hash = (hash * prime) & 0xffffffffffffffffn
  }
  return hash.toString(16).padStart(16, '0')
}

export const sourceKeyOfTemplate = (template: string) =>
  `t${hashString(normalizeTemplate(template))}`

// {r} is Leaflet's retina suffix: a tile is keyed for the device that
// downloaded it
export const tileKeyOf = (
  sourceKey: string,
  coords: TileCoords,
  retina: boolean,
) => `${sourceKey}|${coords.z}/${coords.x}/${coords.y}${retina ? '|r' : ''}`

export const isRetina = () =>
  typeof window !== 'undefined' && window.devicePixelRatio > 1

// fills a url template the way Leaflet's TileLayer.getTileUrl does for the
// templates this app uses ({z}, {x}, {y}, {s}, {r}; no zoom offset, no tms)
export const fillTileTemplate = (
  template: string,
  coords: TileCoords,
  subdomains?: string | null,
) => {
  const subdomainsList = subdomains || 'abc'
  const data: Record<string, string> = {
    z: String(coords.z),
    x: String(coords.x),
    y: String(coords.y),
    s: subdomainsList[Math.abs(coords.x + coords.y) % subdomainsList.length],
    r: isRetina() ? '@2x' : '',
  }
  return template.replace(/\{(z|x|y|s|r)\}/g, (match) => data[match[1]])
}

// the values of the secret parameters a template carries
export const secretValues = (template: string): string[] => {
  const url = parseTemplate(template)
  if (!url) return []
  return [...url.searchParams.entries()]
    .filter(([name]) => SECRET_PARAMS.includes(name.toLowerCase()))
    .map(([, value]) => value)
    .filter(Boolean)
}

export const hostOf = (template: string): string =>
  parseTemplate(template)?.host ?? ''
