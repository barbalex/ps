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

/**
 * The same decision as one absolute address: where the auth server is told a
 * sign-in's round trip ends — as with a provider, whose callback the browser
 * follows without this app's say. A page of this app gets the app's origin in
 * front. Where nobody may go on to, it is the first page after a sign-in, as
 * the sign-in page goes there.
 */
export const addressOfNext = (next: WhereNext | null, app: string): string =>
  next?.kind === 'handOver' ?
    next.url.toString()
  : `${app}${next?.kind === 'inApp' ? next.to : '/data/projects'}`
