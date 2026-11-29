// The "Anmeldemethoden" dialog: what can sign in to the account, and what
// linking or unlinking a provider needs. Pure, so that it can be tested.

export type Provider = 'google' | 'microsoft'

/** the providers the dialog knows; brand names, not translated */
export const PROVIDER_LABEL: Record<Provider, string> = {
  google: 'Google',
  microsoft: 'Microsoft',
}

/** an account row of the auth server, reduced to what the dialog needs */
export type LinkedAccount = {
  id: string
  providerId: string
}

/**
 * How many ways there are into the account: the password, every linked
 * provider, and the passkeys (together one way). The last one cannot be
 * removed, or the account would be locked out.
 */
export const countWaysIn = (
  accounts: LinkedAccount[],
  passkeyCount: number,
): number =>
  accounts.filter(
    (account) =>
      account.providerId === 'credential' ||
      account.providerId in PROVIDER_LABEL,
  ).length + (passkeyCount > 0 ? 1 : 0)

/** the two addresses the provider's round trip ends at: success and failure */
export const linkReturnUrls = (currentUrl: string, provider: Provider) => {
  const success = new URL(currentUrl)
  success.searchParams.set('linkSocial', provider)
  const failure = new URL(currentUrl)
  failure.searchParams.set('linkSocial', provider)
  failure.searchParams.set('linkSocialFailed', '1')
  return {
    callbackURL: success.toString(),
    errorCallbackURL: failure.toString(),
  }
}

export type LinkResult = {
  provider: Provider | null
  /** the code the auth server named, or 'failed' when it named none */
  failure: string | null
  /** the address without the parameters of the round trip */
  remaining: string
}

/** reads the outcome of a linking round trip out of the page's address */
export const readLinkResult = (href: string): LinkResult | null => {
  const url = new URL(href)
  const provider = url.searchParams.get('linkSocial') as Provider | null
  if (!provider) return null
  const named = url.searchParams.get('error')
  const failure =
    named ?? (url.searchParams.has('linkSocialFailed') ? 'failed' : null)
  for (const key of [
    'linkSocial',
    'linkSocialFailed',
    'error',
    'error_description',
  ]) {
    url.searchParams.delete(key)
  }
  url.hash = ''
  return {
    provider,
    failure,
    // url.search carries its own question mark
    remaining: `${url.pathname}${url.search}`,
  }
}

/**
 * The provider account already has an account of its own in this app, with
 * its data. It cannot be linked; uniting the two would be a merge.
 */
export const isOtherAccountsProvider = (failure: string): boolean =>
  failure === 'account_already_linked_to_different_user'
