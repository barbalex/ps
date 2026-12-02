// Is what a server answered a picture? Tile servers label their tiles
// image/png and the like. A WMS answers an exception report with status 200
// and some WMS label a picture application/octet-stream, or nothing: the type
// says it where it is one, otherwise the first bytes do.

// a tile is an image of a sane size, nothing bigger is stored
export const MAX_TILE_BYTES = 5 * 1000 * 1000
// the start of a body that is no picture: enough for an exception report
const OTHER_TEXT_BYTES = 2048

export type ImageAnswer =
  | {
      kind: 'image'
      data: ArrayBuffer
      // the type it was served as, or the one its bytes announce
      contentType: string
      bytes: number
    }
  // what the server answered instead of a picture
  | { kind: 'other'; text: string }

const announces = (bytes: Uint8Array, offset: number, signature: number[]) =>
  signature.every((byte, index) => bytes[offset + index] === byte)

// the image type the first bytes announce, or null
export const sniffImageType = (bytes: Uint8Array): string | null => {
  if (announces(bytes, 0, [0x89, 0x50, 0x4e, 0x47])) return 'image/png'
  if (announces(bytes, 0, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (announces(bytes, 0, [0x47, 0x49, 0x46, 0x38])) return 'image/gif'
  if (announces(bytes, 0, [0x42, 0x4d])) return 'image/bmp'
  // RIFF....WEBP
  if (
    announces(bytes, 0, [0x52, 0x49, 0x46, 0x46]) &&
    announces(bytes, 8, [0x57, 0x45, 0x42, 0x50])
  )
    return 'image/webp'
  return null
}

// reads a successful response: the picture, or the text that came instead.
// Null for an empty body and for anything larger than a tile
export const readImage = async (
  response: Response,
): Promise<ImageAnswer | null> => {
  const data = await response.arrayBuffer()
  if (data.byteLength <= 0 || data.byteLength > MAX_TILE_BYTES) return null
  const served = (response.headers.get('content-type') ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase()
  if (served.startsWith('image/')) {
    return { kind: 'image', data, contentType: served, bytes: data.byteLength }
  }
  const sniffed = sniffImageType(new Uint8Array(data))
  if (sniffed) {
    return {
      kind: 'image',
      data,
      contentType: sniffed,
      bytes: data.byteLength,
    }
  }
  return {
    kind: 'other',
    text: new TextDecoder().decode(data.slice(0, OTHER_TEXT_BYTES)),
  }
}
