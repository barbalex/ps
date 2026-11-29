import { afterEach, describe, expect, it, vi } from 'vitest'

import { prepareAppUpdate } from '../src/components/VersionCheck/prepareAppUpdate.ts'

const containerWith = (registration: object | undefined) =>
  ({ getRegistration: async () => registration }) as ServiceWorkerContainer

describe('prepareAppUpdate', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('lets the old worker go once the network holds the new page', async () => {
    const fetchMock = vi.fn(async () => new Response('<h1>new</h1>'))
    vi.stubGlobal('fetch', fetchMock)
    const unregister = vi.fn(async () => true)
    const registration = { unregister, update: vi.fn() }

    await prepareAppUpdate(containerWith(registration))

    expect(unregister).toHaveBeenCalledTimes(1)
    // nothing waits for a replacement to download the new version
    expect(registration.update).not.toHaveBeenCalled()
    // the old worker would serve the bare document from its cache
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect([String(url).replace(/\d+$/, ''), init.cache]).toEqual([
      '/index.html?update=',
      'no-store',
    ])
  })

  it('keeps the old worker when the new page is not reachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 503 })),
    )
    const unregister = vi.fn(async () => true)

    await expect(
      prepareAppUpdate(containerWith({ unregister })),
    ).rejects.toThrow('not reachable')
    expect(unregister).not.toHaveBeenCalled()
  })

  it('keeps the old worker when the request itself fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      }),
    )
    const unregister = vi.fn(async () => true)

    await expect(
      prepareAppUpdate(containerWith({ unregister })),
    ).rejects.toThrow('fetch failed')
    expect(unregister).not.toHaveBeenCalled()
  })

  it('has nothing to let go without a worker', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await prepareAppUpdate(containerWith(undefined))
    await prepareAppUpdate(undefined)

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports a worker that refuses to go', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<h1>new</h1>')),
    )

    await expect(
      prepareAppUpdate(containerWith({ unregister: async () => false })),
    ).rejects.toThrow('could not be unregistered')
  })
})
