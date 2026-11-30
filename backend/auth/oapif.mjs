// The OGC API – Features service on Express, and the endpoints a project's
// designers manage its service credentials with.
// backend/auth/oapifCore.mjs is the service itself; this file gives it its
// connections, its limits and HTTP. Server only.

import express, { Router } from 'express'
import { rateLimit } from 'express-rate-limit'

import {
  COLLECTION_BY_ID_SQL,
  COLLECTIONS_OF_PROJECT_SQL,
  createOapifService,
} from './oapifCore.mjs'
import { createCredentialStore } from './oapifCredentials.mjs'

/** wrong secrets from one address for one username, in the window, before that pair has to wait */
const FAILURES_PER_WINDOW = 10
const FAILURE_WINDOW_MS = 15 * 60_000
/** beyond that many counted pairs the window of each is over */
const FAILURES_MAX = 10_000
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LABEL_MAX_CHARACTERS = 80

/**
 * The connection of the service's role: the stack's database, logged in as
 * oapif_reader (27_oapif.sql). Null when its password is not configured —
 * then the service stays off.
 */
export const readerConnection = (databaseUrl, password) => {
  if (!databaseUrl || !password) return null
  const url = new URL(databaseUrl)
  url.username = 'oapif_reader'
  url.password = password
  return url.toString()
}

/** gives the service's role its password, so it can log in over the network */
export const ensureReaderPassword = async (query, password) => {
  // a password cannot be a bound parameter; format() quotes it. format takes
  // untyped arguments, so the parameter says what it is
  const { rows } = await query(
    `SELECT format('ALTER ROLE oapif_reader WITH LOGIN PASSWORD %L', $1::text) AS statement`,
    [password],
  )
  await query(rows[0].statement)
}

/**
 * One connection of the service's role for one callback: a read-only
 * transaction, in UTC, with a statement timeout. The callback gets a reader
 * whose withBudget tightens the timeout for a single nice-to-have query.
 */
const withReaderFrom = (pool, statementTimeoutMs) => async (callback) => {
  const client = await pool.connect()
  try {
    await client.query('BEGIN READ ONLY')
    await client.query(`SET LOCAL TIME ZONE 'UTC'`)
    await client.query(`SET LOCAL statement_timeout = ${statementTimeoutMs}`)
    return await callback({
      query: (text, params) => client.query(text, params),
      withBudget: async (milliseconds, work) => {
        await client.query(`SET LOCAL statement_timeout = ${Number(milliseconds)}`)
        try {
          return await work()
        } finally {
          await client.query(`SET LOCAL statement_timeout = ${statementTimeoutMs}`)
        }
      },
    })
  } finally {
    // read-only: there is nothing to keep
    await client.query('ROLLBACK').catch(() => {})
    client.release()
  }
}

/** an async route handler whose failures become an answer, not a hanging request */
const handled = (log) => (handler) => (req, res) =>
  handler(req, res).catch((error) => {
    log(error, 'oapif: a request failed')
    res.status(500).json({ error: { code: 'INTERNAL_ERROR' } })
  })

/**
 * @param {{
 *   pool: import('pg').Pool,
 *   reader: import('pg').Pool | null,
 *   baseUrl: string,
 *   getSession: (headers: import('node:http').IncomingHttpHeaders) => Promise<{ user?: { id: string } } | null>,
 *   actionLimiter: (req: express.Request, res: express.Response, next: express.NextFunction) => void,
 *   log?: (error: unknown, message: string) => void,
 * }} options
 * @returns {{ service: express.Router, credentials: express.Router } | null}
 *   null when the service's role has no password: the service stays off
 */
export const createOapifRouters = ({
  pool,
  reader,
  baseUrl,
  getSession,
  actionLimiter,
  log = (error, message) => console.error(message, error),
}) => {
  if (!reader) return null
  const own = (text, params) => pool.query(text, params)
  const credentials = createCredentialStore({ query: own })

  // ─── wrong secrets: ten from one address for one username, then wait ─────
  /** `${address}|${username}` → { count, since } */
  const failures = new Map()
  const withinWindow = (failure, now) => now - failure.since < FAILURE_WINDOW_MS
  const lookupCredential = async (username, secret, request) => {
    const key = `${request.clientAddress}|${username}`
    const now = Date.now()
    const failure = failures.get(key)
    if (failure && !withinWindow(failure, now)) failures.delete(key)
    if (failure && withinWindow(failure, now) && failure.count >= FAILURES_PER_WINDOW)
      return null
    const found = await credentials.lookup(username, secret)
    if (found) {
      failures.delete(key)
      return found
    }
    if (failure && withinWindow(failure, now)) failure.count += 1
    else {
      if (failures.size >= FAILURES_MAX) failures.clear()
      failures.set(key, { count: 1, since: now })
    }
    return null
  }

  const service = createOapifService({
    baseUrl,
    withReader: withReaderFrom(reader, 30_000),
    // a layer's field definitions are configuration: the auth server's own
    // connection reads them, the service's role never sees those tables
    withConfig: async (callback) => callback((text, params) => pool.query(text, params)),
    collectionsOfProject: async (projectId) =>
      (await own(COLLECTIONS_OF_PROJECT_SQL, [projectId])).rows,
    collectionById: async (id) =>
      (await own(COLLECTION_BY_ID_SQL, [id])).rows[0] ?? null,
    lookupCredential,
    log,
  })

  const serve = Router()
  serve.use(
    rateLimit({
      windowMs: 60_000,
      limit: 600,
      standardHeaders: true,
      legacyHeaders: false,
      handler: (_req, res) =>
        res.status(429).json({
          type: 'about:blank',
          title: 'Too Many Requests',
          status: 429,
          detail: 'More than 600 requests a minute from one address.',
        }),
    }),
  )
  // GIS clients and web maps come from anywhere: the credential travels in
  // the Authorization header, no cookies are involved
  serve.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept, Accept-Language')
    res.setHeader('Access-Control-Max-Age', '86400')
    if (!res.getHeader('Access-Control-Allow-Origin'))
      res.setHeader('Access-Control-Allow-Origin', '*')
    if (req.method === 'OPTIONS') return res.sendStatus(204)
    next()
  })
  serve.use(
    handled(log)(async (req, res) => {
      const response = await service({
        method: req.method,
        path: req.path,
        searchParams: new URLSearchParams(req.url.split('?')[1] ?? ''),
        headers: {
          authorization: req.headers.authorization,
          accept: req.headers.accept,
          acceptLanguage: req.headers['accept-language'],
        },
        clientAddress: req.ip,
      })
      res.status(response.status)
      response.headers.forEach((value, name) => res.setHeader(name, value))
      if (!response.body || req.method === 'HEAD') return res.end()
      res.send(Buffer.from(await response.arrayBuffer()))
    }),
  )

  // ─── the credentials, for a signed-in designer of the project ────────────

  /** the signed-in designer of the project, or null after the answer is sent */
  const designerOf = async (req, res, projectId) => {
    const session = await getSession(req.headers)
    const userId = session?.user?.id
    if (!userId) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED' } })
      return null
    }
    const { rows } = await own(
      `SELECT user_can_design_project($1::uuid, $2::uuid) AS allowed`,
      [projectId, userId],
    )
    if (!rows[0].allowed) {
      res.status(403).json({ error: { code: 'FORBIDDEN' } })
      return null
    }
    return userId
  }
  const projectIdOf = async (credentialId) =>
    (
      await own(`SELECT project_id FROM oapif.project_credentials WHERE credential_id = $1::uuid`, [
        credentialId,
      ])
    ).rows[0]?.project_id

  const manage = Router()
  manage.use(actionLimiter)
  manage.use(express.json({ limit: '2kb' }))
  manage.get(
    '/',
    handled(log)(async (req, res) => {
      const projectId = String(req.query.project_id ?? '')
      if (!UUID_PATTERN.test(projectId))
        return res.status(400).json({ error: { code: 'INVALID_PROJECT' } })
      if (!(await designerOf(req, res, projectId))) return
      res.setHeader('Cache-Control', 'no-store')
      // the service's address with it: the form shows it, and the client has none of its own
      res.json({
        serviceUrl: baseUrl,
        credentials: await credentials.list(projectId),
      })
    }),
  )
  manage.post(
    '/',
    handled(log)(async (req, res) => {
      const { projectId, label } = req.body ?? {}
      const name = String(label ?? '').trim()
      if (!UUID_PATTERN.test(String(projectId ?? '')) || !name)
        return res.status(400).json({ error: { code: 'INVALID_INPUT' } })
      const userId = await designerOf(req, res, projectId)
      if (!userId) return
      const { rows } = await own(`SELECT email, name FROM users WHERE user_id = $1::uuid`, [
        userId,
      ])
      res.setHeader('Cache-Control', 'no-store')
      res.json(
        await credentials.create({
          projectId,
          label: name.slice(0, LABEL_MAX_CHARACTERS),
          createdBy: rows[0]?.email ?? rows[0]?.name ?? null,
        }),
      )
    }),
  )
  manage.delete(
    '/:credentialId',
    handled(log)(async (req, res) => {
      const credentialId = String(req.params.credentialId ?? '')
      const projectId =
        UUID_PATTERN.test(credentialId) ? await projectIdOf(credentialId) : null
      if (!projectId) return res.status(404).json({ error: { code: 'NOT_FOUND' } })
      // designerOf answers 401 or 403 itself when the designer is not one
      if (!(await designerOf(req, res, projectId))) return
      res.json({ revoked: await credentials.revoke(credentialId) })
    }),
  )

  return { service: serve, credentials: manage }
}
