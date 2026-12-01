import { describe, expect, it } from 'vitest'

import {
  markSourceLackingCors,
  probeCors,
  sourceLacksCors,
} from '../../src/modules/offlineMaps/cors.ts'

const png = () => new Response(new Uint8Array([137, 80]), { status: 200 })

describe('offline maps: servers without CORS', () => {
  it('learns from a refused fetch that a source goes through an image', () => {
    expect(sourceLacksCors('tabc')).toBe(false)
    markSourceLackingCors('tabc')
    expect(sourceLacksCors('tabc')).toBe(true)
    expect(sourceLacksCors('tother')).toBe(false)
  })

  it('reads one tile of the template with the subdomain Leaflet would pick', async () => {
    const seen: string[] = []
    const fetchImpl = (async (url: string | URL | Request) => {
      seen.push(String(url))
      return png()
    }) as typeof fetch
    expect(
      await probeCors('https://{s}.t.org/{z}/{x}/{y}.png', 'abcd', fetchImpl),
    ).toBe(true)
    expect(seen).toEqual(['https://a.t.org/0/0/0.png'])
  })

  it('is false only when the browser refuses the answer', async () => {
    const refusing = (async () => {
      throw new TypeError('Failed to fetch')
    }) as typeof fetch
    expect(
      await probeCors('https://t.org/{z}/{x}/{y}.png', null, refusing),
    ).toBe(false)
    // an error status is still a readable answer
    const notFound = (async () =>
      new Response('nope', { status: 404 })) as unknown as typeof fetch
    expect(
      await probeCors('https://t.org/{z}/{x}/{y}.png', null, notFound),
    ).toBe(true)
    // so is a timed out request being refused? no: nothing to read
    const hanging = (async (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_, reject) =>
        init?.signal?.addEventListener(
          'abort',
          () => reject(init.signal?.reason),
          { once: true },
        ),
      )) as typeof fetch
    expect(
      await probeCors('https://t.org/{z}/{x}/{y}.png', null, hanging, 10),
    ).toBe(false)
  })
})
