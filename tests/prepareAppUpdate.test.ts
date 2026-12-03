import { afterEach, describe, expect, it, vi } from 'vitest'

import { prepareAppUpdate } from '../src/components/VersionCheck/prepareAppUpdate.ts'

describe('prepareAppUpdate', () => {
  const replacePage = vi.fn()

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    replacePage.mockReset()
  })

  it('replaces the current document with the reachable new page', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response('<!doctype html><h1>new</h1>', {
          headers: { 'Content-Type': 'text/html' },
        }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await prepareAppUpdate(replacePage)

    expect(replacePage).toHaveBeenCalledWith('<!doctype html><h1>new</h1>')
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect([String(url).replace(/\d+$/, ''), init.cache]).toEqual([
      '/index.html?update=',
      'no-store',
    ])
  })

  it('keeps the current document when the new page is not reachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 503 })),
    )
    await expect(prepareAppUpdate(replacePage)).rejects.toThrow('not reachable')
    expect(replacePage).not.toHaveBeenCalled()
  })

  it('keeps the current document when the request itself fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      }),
    )
    await expect(prepareAppUpdate(replacePage)).rejects.toThrow('fetch failed')
    expect(replacePage).not.toHaveBeenCalled()
  })

  it('does not replace the current page with a non-HTML response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('Not found', {
            headers: { 'Content-Type': 'text/plain' },
          }),
      ),
    )

    await expect(prepareAppUpdate(replacePage)).rejects.toThrow(
      'not an HTML document',
    )
    expect(replacePage).not.toHaveBeenCalled()
  })

  it('surfaces document replacement failures', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('<!doctype html><h1>new</h1>', {
            headers: { 'Content-Type': 'text/html' },
          }),
      ),
    )
    replacePage.mockImplementation(() => {
      throw new Error('document replacement failed')
    })
    await expect(prepareAppUpdate(replacePage)).rejects.toThrow(
      'document replacement failed',
    )
  })
})
