import { getAuthBaseUrl } from './authClient.ts'

/**
 * A project's service credential for the OGC API – Features service, as the
 * auth server lists it: never its secret.
 */
export type OapifCredential = {
  credentialId: string
  label: string
  username: string
  createdBy: string | null
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
}

/** the credentials of a project, and the address its collections are served at */
export type OapifCredentials = {
  serviceUrl: string
  credentials: OapifCredential[]
}

/** the auth server refused: 401 without a session, 403 for no designer of the project */
export class OapifCredentialsError extends Error {
  status: number

  constructor(status: number) {
    super(`the auth server answered ${status} to the credentials request`)
    this.status = status
  }
}

const call = async (path: string, init?: RequestInit): Promise<unknown> => {
  const response = await fetch(
    `${getAuthBaseUrl()}/auth/oapif/credentials${path}`,
    {
      credentials: 'include',
      cache: 'no-store',
      ...init,
      headers: { 'content-type': 'application/json', ...init?.headers },
    },
  )
  if (!response.ok) throw new OapifCredentialsError(response.status)
  return response.json()
}

/** a project's credentials, and where its collections are served. Online only. */
export const listOapifCredentials = async (
  projectId: string,
): Promise<OapifCredentials> =>
  (await call(`?project_id=${encodeURIComponent(projectId)}`)) as OapifCredentials

/**
 * Creates a credential. The answer carries the secret this once: the server
 * keeps only its hash.
 */
export const createOapifCredential = async (
  projectId: string,
  label: string,
): Promise<OapifCredential & { secret: string }> =>
  (await call('', {
    method: 'POST',
    body: JSON.stringify({ projectId, label }),
  })) as OapifCredential & { secret: string }

/** revokes a credential; false when it was revoked before */
export const revokeOapifCredential = async (credentialId: string): Promise<boolean> =>
  ((await call(`/${encodeURIComponent(credentialId)}`, { method: 'DELETE' })) as {
    revoked: boolean
  }).revoked
