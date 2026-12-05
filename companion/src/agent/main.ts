#!/usr/bin/env node
/**
 * The headless agent of the desktop companion — local-postgis-sync-proposal.md,
 * §12: the process the Electron main process starts (phase B), and a script
 * against the development stack.
 *
 * It sets a PGlite database on disk up the way the browser does, syncs the
 * user's shapes into it, adds the `gis` views, serves the database on
 * loopback for a GIS, and sends the geometry edits made through the views to
 * import_own_geometries.
 *
 * Started by the Electron main process (src/main/) it speaks the local
 * protocol on the channel that opened (protocol.ts): the window's client.
 * The sign-in is the user's, made in the browser: the session comes over the
 * channel (auth.ts). Started by hand it runs as a script, without a channel,
 * and signs in with the development stack's e-mail and password.
 *
 *   node src/agent/main.ts [--data-dir DIR] [--port N] [--tables a,b,c]
 *                          [--fresh] [--sign-out] [--discard-edits]
 *                          [--no-send] [--status] [--debug]
 *
 * Environment (the development stack's addresses by default):
 *   PS_ELECTRIC_URL   the shape endpoint
 *   PS_POSTGREST_URL  PostgREST
 *   PS_AUTH_URL       the auth server
 *   PS_APP_ORIGIN     an Origin the auth server trusts (the script's sign-in)
 *   PS_EMAIL          default test@test.ch (the script)
 *   PS_PASSWORD       the script's: the user's (CLAUDE.md, Dev login)
 */
import { spawnSync } from 'node:child_process'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import process from 'node:process'

import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

import {
  sessionFromParent,
  SignedOut,
  signInWithPassword,
  type Session,
} from './auth.ts'
import { caddyRootCert } from './caddy.ts'
import { attachControl, type Control } from './control.ts'
import { hasSchema, openDatabase, setupSchema } from './database.ts'
import { dropArrivedEdits, countEdits, sendPendingEdits } from './edits.ts'
import { syncFieldViews, type FieldViewsChange } from './fieldViews.ts'
import { applyGisSchema } from './gis.ts'
import { installGate } from './gate.ts'
import { acquireLock, lockHolder } from './lock.ts'
import { packageDir } from './paths.ts'
import type { AgentStatus } from './protocol.ts'
import { claimOwnership } from './ownership.ts'
import { reconcileScope, type Pruned } from './scope.ts'
import { startSync, type SyncOptions } from './sync.ts'

const args = process.argv.slice(2)
const has = (name: string) => args.includes(name)
const option = (name: string, fallback?: string) => {
  const index = args.indexOf(name)
  return index === -1 ? fallback : args[index + 1]
}

const knownFlags = new Set([
  '--data-dir',
  '--port',
  '--tables',
  '--fresh',
  '--sign-out',
  '--discard-edits',
  '--no-send',
  '--status',
  '--debug',
])

const log = (...parts: unknown[]) =>
  console.log(new Date().toISOString().slice(11, 23), ...parts)

const shapeUrl =
  process.env.PS_ELECTRIC_URL ?? 'https://localhost:3001/v1/shape'
const dataDir = resolve(option('--data-dir') ?? join(packageDir, 'data'))
const statusPath = join(dataDir, 'status.json')
const portFile = join(dataDir, 'port')

// The development stack's Electric proxy is HTTPS with Caddy's local
// certificate (caddy.ts). Node reads extra authorities at start only, so
// start again with it. The Electron main process sets it for the agent it
// starts: then there is nothing to do.
const extraCa = process.env.NODE_EXTRA_CA_CERTS ? null : caddyRootCert(shapeUrl)
if (extraCa) {
  const again = spawnSync(process.execPath, process.argv.slice(1), {
    stdio: 'inherit',
    env: { ...process.env, NODE_EXTRA_CA_CERTS: extraCa },
  })
  process.exit(again.status ?? 1)
}

const portIsFree = (port: number) =>
  new Promise<boolean>((resolvePort) => {
    const probe = createServer()
    probe.once('error', () => resolvePort(false))
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolvePort(true)))
  })

/** the port asked for; else the one remembered from the last start, or the default — a free one if that is taken */
const choosePort = async () => {
  const given = Number(option('--port'))
  if (given > 0) return given
  const remembered = Number(await readFile(portFile, 'utf8').catch(() => ''))
  const wanted = remembered > 0 ? remembered : 55432
  return (await portIsFree(wanted)) ? wanted : 0
}

/**
 * Removes a data directory: synced rows, which are a new download, the
 * workspace, and the edits that were not accepted yet — which are the
 * user's work, so they are asked about unless told to discard them.
 */
const wipe = async (dir: string, discardEdits: boolean) => {
  const holder = await lockHolder(dir)
  if (holder !== null) {
    throw new Error(`stop the agent that serves ${dir} first (pid ${holder})`)
  }
  if (!discardEdits) {
    const db = await openDatabase(dir)
    try {
      if (await hasSchema(db)) {
        const counts = await countEdits(db)
        const unsent = counts.pending + counts.rejected
        if (unsent > 0) {
          throw new Error(
            `${unsent} edit(s) in ${dir} are not accepted by the server: connect a GIS and look at ps_gis.geometry_edits, let the agent send them — or add --discard-edits.`,
          )
        }
      }
    } finally {
      await db.close()
    }
  }
  await rm(dir, { recursive: true, force: true })
}

const main = async () => {
  // started by the Electron main process, on a channel: the local protocol is
  // spoken there (protocol.ts), and a failed start is told before it ends
  const send = process.send?.bind(process)
  const control =
    send ?
      attachControl({
        send: (message) =>
          new Promise<void>((resolve, reject) => {
            send(message, undefined, undefined, (error) =>
              error ? reject(error) : resolve(),
            )
          }),
        receive: (handle) => process.on('message', handle),
      })
    : null
  try {
    await run(control)
  } catch (error) {
    // the parent does not start the agent again after this
    await control?.fatal(error, error instanceof SignedOut ? 'signed-out' : undefined)
    throw error
  }
}

const run = async (control: Control | null) => {
  const unknown = args.filter(
    (arg) => arg.startsWith('--') && !knownFlags.has(arg),
  )
  if (unknown.length > 0)
    throw new Error(`unknown option: ${unknown.join(', ')}`)

  if (has('--status')) {
    process.stdout.write(
      await readFile(statusPath, 'utf8').catch(() => 'no status yet\n'),
    )
    return
  }

  if (has('--sign-out')) {
    await wipe(dataDir, has('--discard-edits'))
    log(`removed ${dataDir}`)
    return
  }
  if (has('--fresh')) await wipe(dataDir, has('--discard-edits'))

  const { PS_EMAIL, PS_PASSWORD } = process.env
  // the script signs in with the development stack's password; the process
  // the Electron main process starts takes the session from there instead
  if (control === null && !PS_PASSWORD) {
    throw new Error(
      "set PS_PASSWORD to the password of the user PS_EMAIL names (the development stack's: CLAUDE.md, Dev login)",
    )
  }

  /** the sign-in ended while the agent ran: why, in the companion's words */
  let diedSignedOut: string | null = null
  const release = await acquireLock(dataDir)
  try {
    const startedAt = Date.now()
    const parent = control ? await sessionFromParent(control) : null
    const session: Session =
      parent ??
      (await signInWithPassword({
        authUrl: process.env.PS_AUTH_URL ?? 'http://localhost:3003',
        appOrigin: process.env.PS_APP_ORIGIN ?? 'http://localhost:5176',
        email: PS_EMAIL ?? 'test@test.ch',
        password: PS_PASSWORD ?? '',
      }))
    log(`signed in as ${session.user.email} (${Date.now() - startedAt} ms)`)
    // whose data this is: refused where it is another account's — nothing is wiped
    await claimOwnership(dataDir, session.user)

    const db = await openDatabase(dataDir)
    try {
      const schemaStartedAt = Date.now()
      const schema = await setupSchema(db)
      log(
        schema === 'created' ?
          `schema: ${Date.now() - schemaStartedAt} ms`
        : 'schema: exists',
      )
      const { guardedTables } = await applyGisSchema(db)
      log(`${guardedTables} synced tables are read-only for a GIS`)

      const server = new PGLiteSocketServer({
        db,
        port: await choosePort(),
        host: '127.0.0.1',
        // the package's default is 1, and it cuts a further connection off;
        // a GIS opens several
        maxConnections: 50,
        debug: has('--debug'),
      })
      const gate = installGate(db, server)

      // the typed views follow the fields the sync delivered: now with what
      // the last run left, on every round with what has arrived since
      logFieldViews(await db.transaction((tx) => syncFieldViews(tx)))

      const syncOptions: SyncOptions = {
        url: shapeUrl,
        userId: session.userId,
        token: session.token,
        tables: (option('--tables') ?? '').split(',').filter(Boolean),
        onStageApplied: (index, of, tables, ms) =>
          log(
            `stage ${index + 1}/${of} applied in ${ms} ms (${tables} tables)`,
          ),
        onError: logSyncError,
      }
      // paused through the local protocol: no shape is read and no edit sent
      // until resumed — the database and the socket stay, so a GIS keeps its
      // connection. Resuming subscribes the shapes anew, as after a failed
      // attempt.
      let sync = await startSync(db, syncOptions)
      let paused = false

      await server.start()
      const port = Number(server.getServerConn().split(':')[1])
      await mkdir(dataDir, { recursive: true })
      await writeFile(portFile, `${port}\n`)
      log(
        `listening on 127.0.0.1:${port}, database postgres — ${Date.now() - startedAt} ms after start`,
      )

      let inFlight: Promise<void> | null = null
      let wasApplied = false
      // when the sync settled, when the scope was last reconciled, and how that went
      let settledAt: number | null = null
      let reconciledAt: number | null = null
      let lastScope: {
        at: number
        pruned: Pruned | null
        error?: string
      } | null = null
      // the edits counted on the last round
      let lastEdits: AgentStatus['edits'] = { pending: 0, sent: 0, rejected: 0 }
      /** a signal, the stop of the local protocol, or a parent that went away */
      let shutDown: () => void = () => undefined
      // ends the rounds. Nothing asks for it before they run: the handlers
      // that may come after the ticker (below), in the same breath
      const stopped = new Promise<void>((done) => {
        shutDown = () => {
          clearInterval(ticker)
          done()
        }
      })
      /** the status as it is now — status.json, and what the parent is told */
      const statusNow = (): AgentStatus => ({
        pid: process.pid,
        startedAt: new Date(startedAt).toISOString(),
        dataDir,
        port,
        paused,
        // whose data the database holds
        user: session.user,
        sync: {
          stages: sync.levels.length,
          appliedStages: sync.appliedStages(),
          applied: sync.isApplied(),
          upToDate: sync.isUpToDate(),
          errors: sync.errors,
          lastError: sync.lastError,
          restarts: sync.restarts,
          retryAt: sync.retryAt,
        },
        gate: {
          waitingSince: gate.waitingSince,
          failures: gate.failures,
          lastFailure: gate.lastFailure,
        },
        // the last reconciliation with the server's scope: null until the first ran
        scope:
          lastScope === null ? null : (
            {
              at: new Date(lastScope.at).toISOString(),
              pruned: lastScope.pruned,
              error: lastScope.error,
            }
          ),
        edits: lastEdits,
        connections: server.getStats(),
      })

      const tick = (): Promise<void> => {
        // one at a time: a tick waits while a GIS client keeps a transaction open
        if (inFlight) return inFlight
        const round = (async () => {
          try {
            if (!has('--no-send') && !paused) {
              const sent = await sendPendingEdits(db, {
                postgrestUrl:
                  process.env.PS_POSTGREST_URL ?? 'http://localhost:3002',
                token: session.token,
                onUnauthorized: session.invalidate,
                log,
              })
              if (sent.sent > 0)
                log(`${sent.sent} edit(s) sent, waiting for the server's rows`)
              for (const rowId of await dropArrivedEdits(db)) {
                log(`edit ${rowId}: the server's row arrived`)
              }
            }
            lastEdits = await countEdits(db)
            logFieldViews(await db.transaction((tx) => syncFieldViews(tx)))
            const applied = sync.isApplied()
            if (applied && !wasApplied) log('every stage has applied')
            wasApplied = applied

            // The scope is reconciled like the web app does it
            // (src/components/SyncScopeReconciler.tsx): five seconds after the
            // sync has settled, and then every ten minutes. A safety net — the
            // sync takes a row that leaves itself (syncMoveOuts.ts).
            const settled = applied && sync.isUpToDate()
            settledAt = settled ? (settledAt ?? Date.now()) : null
            const since = reconciledAt ?? settledAt
            if (
              since !== null &&
              Date.now() - since >=
                (reconciledAt === null ? 5_000 : 10 * 60_000)
            ) {
              // whether it ran, was skipped or failed: not again before the next run is due
              reconciledAt = Date.now()
              try {
                const pruned = await reconcileScope(db, {
                  postgrestUrl:
                    process.env.PS_POSTGREST_URL ?? 'http://localhost:3002',
                  token: session.token,
                  ready: () => sync.isApplied() && sync.isUpToDate(),
                })
                lastScope = { at: reconciledAt, pruned }
                const total =
                  (pruned?.projects ?? 0) +
                  (pruned?.subprojects ?? 0) +
                  (pruned?.places ?? 0)
                if (total > 0) {
                  log(
                    `${total} project(s), subproject(s) and place(s) left the user's sync scope: removed locally, with what refers to them`,
                  )
                }
              } catch (error) {
                // offline or a server error: the next run asks again
                const message =
                  error instanceof Error ? error.message : String(error)
                lastScope = { at: reconciledAt, pruned: null, error: message }
                log(`scope: ${message}`)
              }
            }
            const status = statusNow()
            await mkdir(dataDir, { recursive: true })
            await writeFile(
              `${statusPath}.tmp`,
              `${JSON.stringify(status, null, 2)}\n`,
            )
            await rename(`${statusPath}.tmp`, statusPath)
            control?.statusChanged(status)
          } catch (error) {
            log(
              `tick: ${error instanceof Error ? error.message : String(error)}`,
            )
          }
        })().finally(() => {
          inFlight = null
        })
        inFlight = round
        return round
      }
      const ticker = setInterval(tick, 2000)
      // from here a signal ends the agent — and a parent that went away: the
      // Electron main process that started it is gone, and nothing is left to serve
      process.once('SIGINT', shutDown)
      process.once('SIGTERM', shutDown)
      if (process.send) process.once('disconnect', shutDown)
      // the sign-in ended while the agent ran: nothing can be asked for from
      // here. It ends as a signal ends it — the socket closes with it — and
      // says why where it ends (below)
      parent?.onSignedOut((message) => {
        diedSignedOut = message
        log(`signed out — ${message}`)
        shutDown()
      })

      const pause = async () => {
        if (paused) return
        paused = true
        sync.unsubscribe()
        // a round that is sending edits now finishes that batch
        await inFlight
        log('paused: no shape is read and no edit sent until resumed')
      }
      const resume = async () => {
        if (!paused) return
        sync = await startSync(db, syncOptions)
        paused = false
        wasApplied = false
        log('resumed')
      }
      control?.serve({
        status: statusNow,
        pause,
        resume,
        stop: shutDown,
      })
      void tick()

      await stopped
      log('shutting down')
      sync.unsubscribe()
      await server.stop()
    } finally {
      await db.close()
    }
  } finally {
    await release()
  }
  // ended because the sign-in ended: said as the agent dies, so the parent
  // does not start it again until the user signs in
  if (diedSignedOut !== null) throw new SignedOut(diedSignedOut)
}

// the typed views change when the app's fields do; on most rounds they do not
function logFieldViews(change: FieldViewsChange) {
  const say = (verb: string, views: string[]) => {
    if (views.length > 0) log(`${views.join(', ')} ${verb}`)
  }
  say('created', change.created)
  say('gained columns', change.extended)
  say('rebuilt', change.recreated)
}

// a stream's errors repeat while it is unreachable: the first is logged,
// the rest counted and reported once a minute
let errorsSeen = 0
let lastErrorLoggedAt = 0
function logSyncError(message: string) {
  errorsSeen += 1
  if (errorsSeen > 1 && Date.now() - lastErrorLoggedAt < 60_000) return
  const count = errorsSeen > 1 ? ` — ${errorsSeen} since the last report` : ''
  errorsSeen = 0
  lastErrorLoggedAt = Date.now()
  log(`sync error${count}: ${message}`)
}

main().then(
  () => {
    // everything is shut down and released — but PGlite's threads outlive the
    // closed database, and the process would not end
    process.exit(0)
  },
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  },
)
