import { createAuthClient } from 'better-auth/react'
import { emailOTPClient, twoFactorClient } from 'better-auth/client/plugins'
import { passkeyClient } from '@better-auth/passkey/client'
import { isLocalDevHost } from './isLocalDevHost.ts'
import { languageAtom, store, type Language } from '../store.ts'

const DEFAULT_LANGUAGE: Language = 'de'

export const getCurrentAppLanguage = (): Language => {
  const languageFromStore = store.get(languageAtom)
  if (languageFromStore) return languageFromStore

  return DEFAULT_LANGUAGE
}

export const getAuthRequestHeaders = (headers?: HeadersInit): Headers => {
  const resolvedHeaders = new Headers(headers)
  resolvedHeaders.set('x-app-language', getCurrentAppLanguage())
  return resolvedHeaders
}

const getProductionAuthBaseUrl = () => 'https://auth.promote-species.app'

export const getAuthBaseUrl = () =>
  isLocalDevHost() ?
    `http://${window.location.hostname}:3003`
  : getProductionAuthBaseUrl()

export const authClient = createAuthClient({
  /** The base URL of the server (optional if you're using the same domain) */
  baseURL: getAuthBaseUrl(),
  basePath: '/auth',
  fetchOptions: {
    credentials: 'include',
    customFetchImpl: async (url, init) =>
      fetch(url, {
        ...init,
        headers: getAuthRequestHeaders(init?.headers),
      }),
  },
  plugins: [emailOTPClient(), twoFactorClient(), passkeyClient()],
})

export const { signIn, signUp, signOut, useSession, getSession, emailOtp } =
  authClient
