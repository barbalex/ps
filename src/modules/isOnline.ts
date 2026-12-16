import { constants } from './constants.ts'

// we are testing if the api answers here, not if data can be WRITTEN: that needs a token.
// without one the api refuses a table with 401, and that costs it nothing.
// its root is not asked: an anonymous HEAD to it makes PostgREST load its schema
// cache again. Asked every five seconds, that piled up on the dev database and
// outran this probe's own timeout, so the app called itself offline while its
// requests went through in a tenth of a second.
// to test if data can be synced FROM the backend, we would have to query the electric endpoint instead
// see: https://electric-sql.com/docs/guides/deployment#health-checks
const postgrestUri = constants.getPostgrestUri()
const timeout = 5000

export const isOnline = async () => {
  // if we are on localhost, we are always online
  // if (window?.location?.hostname === 'localhost') return true

  let res
  try {
    res = await fetch(`${postgrestUri}/projects`, {
      method: 'HEAD',
      signal: AbortSignal.timeout(timeout),
    })
  } catch {
    // error can also be caused by timeout or net::ERR_CONNECTION_REFUSED
    return false
  }

  // any answer below 500 means the api is up; a 5xx is a proxy without its
  // upstream, or an api that cannot serve
  return res.status < 500
}
