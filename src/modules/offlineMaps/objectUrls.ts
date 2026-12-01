// Object URLs of stored tiles, kept in a small cache so a pan does not turn
// every tile into a Blob again. The oldest are revoked past the limit.

const MAX_URLS = 400

const urls = new Map<string, string>()

export const objectUrlFor = (
  tileKey: string,
  data: ArrayBuffer,
  contentType: string,
): string => {
  const hit = urls.get(tileKey)
  if (hit !== undefined) {
    // most recently used last
    urls.delete(tileKey)
    urls.set(tileKey, hit)
    return hit
  }
  const url = URL.createObjectURL(new Blob([data], { type: contentType }))
  urls.set(tileKey, url)
  while (urls.size > MAX_URLS) {
    const [oldest] = [...urls.keys()]
    const old = urls.get(oldest)
    if (old) URL.revokeObjectURL(old)
    urls.delete(oldest)
  }
  return url
}

// after tiles were replaced (a refresh): the next look create new URLs
export const forgetObjectUrls = () => {
  for (const url of urls.values()) URL.revokeObjectURL(url)
  urls.clear()
}
