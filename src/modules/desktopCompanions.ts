import { getAuthBaseUrl } from './authClient.ts'

/**
 * A desktop companion signed in to the account, as the auth server lists it:
 * never its credential.
 */
export type DesktopCompanion = {
  id: string
  name: string
  createdAt: string
  lastUsedAt: string | null
}

/** the auth server refused: 401 without a session, 403 from anywhere but the app */
export class DesktopCompanionsError extends Error {
  status: number

  constructor(status: number) {
    super(`the auth server answered ${status} to the companions request`)
    this.status = status
  }
}

const call = async (path: string, init?: RequestInit): Promise<unknown> => {
  const response = await fetch(
    `${getAuthBaseUrl()}/auth/desktop/devices${path}`,
    {
      credentials: 'include',
      cache: 'no-store',
      ...init,
      headers: { 'content-type': 'application/json', ...init?.headers },
    },
  )
  if (!response.ok) throw new DesktopCompanionsError(response.status)
  return response.json()
}

/** the companions of the signed-in account, the last used first. Online only. */
export const listDesktopCompanions = async (): Promise<DesktopCompanion[]> =>
  ((await call('')) as { devices: DesktopCompanion[] }).devices

/** ends a companion's access; false when it was ended before */
export const revokeDesktopCompanion = async (id: string): Promise<boolean> =>
  (
    (await call(`/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
      body: '{}',
    })) as { revoked: boolean }
  ).revoked
