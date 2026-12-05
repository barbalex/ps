/**
 * Where a user goes on after signing in. This app's own paths go to the
 * router. One other address is handed over to the browser with a full
 * navigation: a request of the auth server, where a desktop companion's
 * sign-in waits for its consent page. Any other absolute address is refused —
 * a link that sends signed-in users wherever it names is nobody's to build.
 */
export type WhereNext =
  { kind: 'inApp'; to: string } | { kind: 'handOver'; url: URL }

export const whereNext = (
  redirect: string,
  origins: { app: string; auth: string },
): WhereNext | null => {
  // a path of this app. Not "//host", nor "/\host": the browser reads both
  // as another server
  if (
    redirect.startsWith('/') &&
    !redirect.startsWith('//') &&
    !redirect.startsWith('/\\')
  )
    return { kind: 'inApp', to: redirect }

  let url: URL
  try {
    url = new URL(redirect)
  } catch {
    return null
  }
  // the origins as the browser spells them
  let app: string
  let auth: string
  try {
    app = new URL(origins.app).origin
    auth = new URL(origins.auth).origin
  } catch {
    return null
  }
  if (url.origin === app)
    return { kind: 'inApp', to: `${url.pathname}${url.search}${url.hash}` }
  if (url.origin === auth) return { kind: 'handOver', url }
  return null
}
