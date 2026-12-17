import { constants } from './constants.ts'

// we are testing if the api answers here, not if data can be WRITTEN: that needs a token.
// it is asked what it allows on a table. An anonymous OPTIONS is answered from PostgREST's
// schema cache: a 200 in milliseconds, no query, and nothing in the browser's console.
// the root is not asked: an anonymous HEAD to it makes PostgREST load its schema cache
// again. Asked every five seconds, that piled up on the dev database and outran this
// probe's own timeout, so the app called itself offline while its requests went through
// in a tenth of a second. An anonymous HEAD on the table is as cheap, but its 401 is
// logged as an error in the console on every poll.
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
      method: 'OPTIONS',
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
