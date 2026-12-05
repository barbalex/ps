import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// the requests need only the auth server's base url — better-auth's client
// (and the store it pulls in) stays out of the test
vi.mock('../src/modules/authClient.ts', () => ({
  getAuthBaseUrl: () => 'http://auth.test',
}))

import {
  DesktopCompanionsError,
  listDesktopCompanions,
  revokeDesktopCompanion,
} from '../src/modules/desktopCompanions.ts'

// The settings' list of the desktop companions, and the request that ends
// one — as the browser sends them to the auth server.

const companion = {
  id: '00000000-0000-7000-8000-000000000021',
  name: 'Workstation',
  createdAt: '2026-12-05T02:37:49.258Z',
  lastUsedAt: '2026-12-05T03:37:49.258Z',
}

const fetchMock = vi.fn<typeof fetch>()

describe('desktop companions (client)', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('lists the companions with the session, and keeps no copy', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ devices: [companion] }), { status: 200 }),
    )
    expect(await listDesktopCompanions()).toEqual([companion])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe('http://auth.test/auth/desktop/devices')
    expect(init).toMatchObject({ credentials: 'include', cache: 'no-store' })
  })

  it('ends one with a POST of its own', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ revoked: true }), { status: 200 }),
    )
    expect(await revokeDesktopCompanion(companion.id)).toBe(true)
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe(
      `http://auth.test/auth/desktop/devices/${companion.id}/revoke`,
    )
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      body: '{}',
      headers: { 'content-type': 'application/json' },
    })
  })

  it('says so when the auth server refused', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 403 }))
    await expect(listDesktopCompanions()).rejects.toBeInstanceOf(
      DesktopCompanionsError,
    )
    await expect(listDesktopCompanions()).rejects.toMatchObject({ status: 403 })
    fetchMock.mockResolvedValue(new Response('{}', { status: 401 }))
    await expect(revokeDesktopCompanion(companion.id)).rejects.toMatchObject({
      status: 401,
    })
  })
})
