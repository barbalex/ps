// The desktop companions' sign-in on Express: its limits, and requests and
// answers relayed. The flow itself is in desktopSignInCore.mjs. Server only.

import express, { Router } from 'express'

import {
  createDesktopSignInService,
  createDesktopSignInStore,
} from './desktopSignInCore.mjs'

const pass = (_request, _response, next) => next()

/**
 * @param {{
 *   query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }>,
 *   getSession: (headers: import('node:http').IncomingHttpHeaders) => Promise<{ user?: { id: string, email?: string | null } } | null>,
 *   signToken: (account: { userId: string, email: string, name: string }) => string,
 *   appUrl: string,
 *   trustedOrigins: string[],
 *   limiters?: {
 *     page?: express.RequestHandler,
 *     token?: express.RequestHandler,
 *     settings?: express.RequestHandler,
 *   },
 *   log?: (error: unknown, message: string) => void,
 * }} options
 * @returns {express.Router}
 */
export const createDesktopSignInRouter = ({
  limiters = {},
  log = (error, message) => console.error(message, error),
  ...options
}) => {
  const service = createDesktopSignInService({
    store: createDesktopSignInStore({ query: options.query }),
    getSession: options.getSession,
    signToken: options.signToken,
    appUrl: options.appUrl,
    trustedOrigins: options.trustedOrigins,
    log,
  })

  const router = Router()
  router.use('/authorize', limiters.page ?? pass)
  router.use(['/token', '/revoke'], limiters.token ?? pass)
  router.use('/devices', limiters.settings ?? pass)
  // the bodies are small and of two kinds: a form, and JSON
  router.use(express.text({ type: () => true, limit: '4kb' }))
  router.use(async (req, res) => {
    const response = await service({
      method: req.method,
      path: req.path,
      searchParams: new URLSearchParams(req.url.split('?')[1] ?? ''),
      // the consent is bound to the address the browser used, proxy included
      url: `${req.protocol}://${req.get('host')}${req.baseUrl}${req.path}`,
      headers: req.headers,
      body: typeof req.body === 'string' ? req.body : null,
    })
    res.status(response.status)
    response.headers.forEach((value, name) => res.setHeader(name, value))
    if (!response.body) return res.end()
    res.send(Buffer.from(await response.arrayBuffer()))
  })
  return router
}
