#!/usr/bin/env node
// Step 0 of local-postgis-sync-proposal.md: QGIS against PGlite's socket
// server.
//
// A scratch experiment, not part of the app. It uses the app's root
// node_modules — PGlite, PostGIS, pglite-sync with the repository's patches —
// and installs only the socket package next to this file.
//
//   node server.mjs [--fresh] [--port 55432] [--tables a,b,c]
//                   [--debug] [--wire] [--inspect] [--no-flush] [--gate]
//                   [--simulate-apply]
//
// It signs in as the dev preview user, sets a PGlite database on disk up the
// way the browser does (SqlInitializer's first run), syncs the browser's
// shapes into it (startSyncing's stages), adds one typed, editable view and
// serves the database on loopback. Edits made through the view are sent
// through the server's geometry import.
//
// --simulate-apply: touch out/trigger-apply, and the agent holds a
// transaction for 1.5 s through the JavaScript API and rolls it back, the way
// a failed sync apply would: to see whether a query arriving over the socket
// in between joins that transaction.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { PGlite } from '@electric-sql/pglite'
import { postgis } from '@electric-sql/pglite-postgis'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { electricSync } from '@electric-sql/pglite-sync'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

import { shapeDefinitions } from '../../backend/auth/shapeDefinitions.mjs'
import { dependencyLevels, untilApplied } from '../../src/modules/syncStages.ts'
import { clearForRefetch } from '../../src/modules/syncRefetch.ts'
import { mapColumnsByTable } from '../../src/modules/mapColumns.ts'

// The dev stack's Electric proxy is HTTPS with Caddy's local certificate.
// Node reads extra authorities at start only, so start again with it.
const caddyRoot = join(
  homedir(),
  '.local/share/caddy/pki/authorities/local/root.crt',
)
if (!process.env.NODE_EXTRA_CA_CERTS && existsSync(caddyRoot)) {
  const again = spawnSync(process.execPath, process.argv.slice(1), {
    stdio: 'inherit',
    env: { ...process.env, NODE_EXTRA_CA_CERTS: caddyRoot },
  })
  process.exit(again.status ?? 1)
}

const here = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const has = (name) => args.includes(name)
const option = (name, fallback) => {
  const index = args.indexOf(name)
  return index === -1 ? fallback : args[index + 1]
}

const port = Number(option('--port', 55432))
const onlyTables = option('--tables', '').split(',').filter(Boolean)
const flush = !has('--no-flush')
const simulateApply = has('--simulate-apply')
const dataDir = join(here, 'data')

const AUTH = process.env.PS_AUTH_URL ?? 'http://localhost:3003'
const POSTGREST = process.env.PS_POSTGREST_URL ?? 'http://localhost:3002'
const ELECTRIC =
  process.env.PS_ELECTRIC_URL ?? 'https://localhost:3001/v1/shape'
// the auth server refuses a sign-in without an Origin it trusts
const ORIGIN = process.env.PS_APP_ORIGIN ?? 'http://localhost:5176'
// the dev stack's preview user (CLAUDE.md, "Dev login")
const EMAIL = process.env.PS_EMAIL ?? 'test@test.ch'
const PASSWORD = process.env.PS_PASSWORD ?? 'test-test-2026'

const log = (...parts) =>
  console.log(new Date().toISOString().slice(11, 23), ...parts)

// SqlInitializer's first run, in its order
const FIRST_RUN_SQL = [
  'immutableDate.sql',
  'postgis extension',
  'createTables.sql',
  'numericFieldSettings.sql',
  'fieldFollowups.sql',
  'fieldSortItems.sql',
  'apfloraValueFields.sql',
  'projectArea.sql',
  'ownVectorLayers.sql',
  'triggers.sql',
  'placeRoleInheritance.sql',
  'labelRecipes.sql',
  'projectAreaLayer.sql',
  'mapProviders.sql',
  'writeAccessHelpers.sql',
  'triggersUpdatedAt.sql',
  'searchText.sql',
  'syncIgnoreDuplicateInsertTriggers.sql',
  'syncReplaceStaleUniqueRows.sql',
  'syncParkOrphanedRows.sql',
]

const startedAt = Date.now()
const status = {
  startedAt: new Date(startedAt).toISOString(),
  signedInMs: null,
  schemaMs: null,
  firstSyncMs: null,
  stages: [],
  syncErrors: 0,
  lastSyncError: null,
  upToDate: false,
  applied: false,
  edits: { pending: 0, sent: 0, rejected: 0 },
  arrivals: [],
}
const writeStatus = () =>
  writeFileSync(
    join(here, 'out', 'status.json'),
    JSON.stringify(status, null, 2),
  )

// ── sign in, and keep an API token ─────────────────────────────────────────

let cookie = null
let userId = null
let token = { value: null, fetchedAt: 0 }

const signIn = async () => {
  const response = await fetch(`${AUTH}/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  })
  if (!response.ok) {
    throw new Error(
      `sign-in failed: ${response.status} ${await response.text()}`,
    )
  }
  const body = await response.json()
  if (!body.user?.id) {
    throw new Error('sign-in gave no user')
  }
  // /auth/postgrest-token reads the session cookie only: a bearer session
  // token is answered with 401
  cookie = response.headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ')
  if (!cookie) throw new Error('sign-in set no session cookie')
  userId = body.user.id
}

/** the `app_user` JWT the browser sends to Electric and PostgREST */
const appToken = async () => {
  // it lives 3,600 s; take a new one after 50 minutes
  if (token.value && Date.now() - token.fetchedAt < 50 * 60_000) {
    return token.value
  }
  let response = await fetch(`${AUTH}/auth/postgrest-token`, {
    headers: { Cookie: cookie, Origin: ORIGIN },
  })
  if (response.status === 401) {
    await signIn()
    response = await fetch(`${AUTH}/auth/postgrest-token`, {
      headers: { Cookie: cookie, Origin: ORIGIN },
    })
  }
  if (!response.ok) {
    throw new Error(`no API token: ${response.status} ${await response.text()}`)
  }
  token = { value: (await response.json()).token, fetchedAt: Date.now() }
  return token.value
}

// ── main ───────────────────────────────────────────────────────────────────

const main = async () => {
  if (has('--fresh')) {
    log(`removing ${dataDir}`)
    rmSync(dataDir, { recursive: true, force: true })
  }

  const signedInAt = Date.now()
  await signIn()
  await appToken()
  status.signedInMs = Date.now() - signedInAt
  log(`signed in as ${EMAIL} (${status.signedInMs} ms)`)

  const db = await PGlite.create(`file://${dataDir}`, {
    extensions: {
      electric: electricSync(),
      postgis,
      unaccent,
      pg_trgm,
    },
    relaxedDurability: true,
    debug: has('--debug') ? 1 : 0,
  })
  log(`database: ${dataDir}`)

  // --wire: the protocol messages that arrive over the socket (one line per
  // frontend message; the SQL of a simple query or a prepared statement)
  if (has('--wire')) {
    const execProtocolRawStream = db.execProtocolRawStream.bind(db)
    db.execProtocolRawStream = async (message, options) => {
      // logging must never get in the way of the connection
      try {
        let offset = 0
        while (offset + 5 <= message.byteLength) {
          const type = String.fromCharCode(message[offset])
          // the startup packet and the SSL request have no type byte
          if (!/^[A-Z]$/.test(type)) {
            log('  wire startup')
            break
          }
          const length = Buffer.from(
            message.buffer,
            message.byteOffset + offset + 1,
            4,
          ).readUInt32BE()
          const body = Buffer.from(
            message.buffer,
            message.byteOffset + offset + 5,
            length - 4,
          )
          let sql = ''
          if (type === 'Q') sql = body.toString('utf8')
          else if (type === 'P')
            sql = body.toString('utf8').split('\0')[1] ?? ''
          log(
            `  wire ${type} ${sql.replace(/\s+/g, ' ').replace(/\0/g, '').slice(0, 170)}`,
          )
          offset += 1 + length
        }
      } catch (error) {
        log(`  wire (not logged: ${error?.message ?? error})`)
      }
      return execProtocolRawStream(message, options)
    }
  }

  // the schema, as the browser gets it on a first run
  const projects = await db.query(
    `SELECT to_regclass('public.projects') AS oid`,
  )
  if (!projects.rows[0].oid) {
    const schemaStartedAt = Date.now()
    for (const file of FIRST_RUN_SQL) {
      const sql =
        file === 'postgis extension' ?
          'CREATE EXTENSION IF NOT EXISTS postgis;'
        : readFileSync(join(here, '..', '..', 'src', 'sql', file), 'utf8')
      await db.exec(sql)
      log(`  ${file}`)
    }
    status.schemaMs = Date.now() - schemaStartedAt
    log(`schema: ${status.schemaMs} ms`)
  } else {
    log('schema: exists')
  }

  // the browser's shapes, unchanged (startSyncing.ts), in FK-safe stages
  const shapes = Object.fromEntries(
    Object.entries(shapeDefinitions)
      .filter(
        ([table]) => onlyTables.length === 0 || onlyTables.includes(table),
      )
      .map(([table, { where, columns, primaryKey }]) => [
        table,
        {
          shape: {
            url: ELECTRIC,
            params: {
              table,
              ...(columns ? { columns } : {}),
              ...(where ? { where, params: { 1: userId } } : {}),
            },
            headers: {
              Authorization: async () => `Bearer ${await appToken()}`,
            },
          },
          table,
          primaryKey,
          onMustRefetch: (tx) => clearForRefetch(tx, table),
          ...(mapColumnsByTable[table] ?
            { mapColumns: mapColumnsByTable[table] }
          : {}),
        },
      ]),
  )
  const levels = await dependencyLevels(db, Object.keys(shapes))
  log(`${Object.keys(shapes).length} shapes in ${levels.length} stages`)

  const syncs = []
  let stopped = false
  const firstSyncStartedAt = Date.now()
  for (const [index, level] of levels.entries()) {
    const stageStartedAt = Date.now()
    let applied = false
    const sync = await db.electric.syncShapesToTables({
      shapes: Object.fromEntries(
        Object.entries(shapes).filter(([, shape]) =>
          level.includes(shape.table),
        ),
      ),
      key: `ps-sync-stage-${index + 1}`,
      initialInsertMethod: 'json',
      onInitialSync: () => {
        applied = true
      },
      onError: (error) => {
        if (stopped) return
        status.syncErrors += 1
        status.lastSyncError = String(error?.message ?? error).slice(0, 300)
        if (status.syncErrors <= 5) log(`sync error: ${status.lastSyncError}`)
      },
    })
    syncs.push(sync)
    status.stages.push({
      tables: level,
      ms: null,
    })
    await untilApplied(() => stopped || applied, `stage ${index + 1}`)
    status.stages[index].ms = Date.now() - stageStartedAt
    log(
      `stage ${index + 1}/${levels.length} applied in ${status.stages[index].ms} ms (${level.length} tables)`,
    )
  }
  status.firstSyncMs = Date.now() - firstSyncStartedAt
  log(`first sync: ${status.firstSyncMs} ms`)

  const counts = await db.query(`
    SELECT
      (SELECT count(*) FROM public.projects)::int AS projects,
      (SELECT count(*) FROM public.subprojects)::int AS subprojects,
      (SELECT count(*) FROM public.places)::int AS places,
      (SELECT count(*) FROM public.actions)::int AS actions,
      (SELECT count(*) FROM public.checks)::int AS checks
  `)
  log(`rows: ${JSON.stringify(counts.rows[0])}`)

  await db.exec(readFileSync(join(here, 'gis-schema.sql'), 'utf8'))
  const polygons = await db.query(
    `SELECT count(*)::int AS n FROM gis.places_polygons`,
  )
  log(`gis.places_polygons: ${polygons.rows[0].n} rows`)

  const server = new PGLiteSocketServer({
    db,
    port,
    host: '127.0.0.1',
    // the package's default is 1, and it cuts a further connection off
    maxConnections: 50,
    inspect: has('--inspect'),
  })
  await server.start()
  log(
    `listening on 127.0.0.1:${port} (ready ${Date.now() - startedAt} ms after start)`,
  )

  // ── --gate: the agent's transactions never join a client's ──────────────
  //
  // Without it, a statement the agent runs through the JavaScript API runs
  // on the one connection whatever its state: inside a transaction a client
  // has open. A failed sync apply then rolled back the client's cursor, and
  // an edit a client made in between was lost with the agent's rollback.
  // With the gate, an agent transaction waits until no statement is running
  // and no transaction is open; meanwhile the statements of other clients
  // wait, except those of the connection whose transaction is open — it must
  // be able to end it.
  if (has('--gate')) {
    const queue = server.queryQueue
    const enqueue = queue.enqueue.bind(queue)
    let holding = false
    const held = []
    queue.enqueue = (handlerId, message, onData) => {
      const ownerEndsItsTransaction =
        holding && db.isInTransaction() && queue.lastHandlerId === handlerId
      if (!holding || ownerEndsItsTransaction) {
        return enqueue(handlerId, message, onData)
      }
      return new Promise((resolve, reject) => {
        held.push({ handlerId, message, onData, resolve, reject })
      })
    }
    const transaction = db.transaction.bind(db)
    db.transaction = async (callback, options) => {
      holding = true
      try {
        const deadline = Date.now() + 30_000
        while (queue.processing || db.isInTransaction()) {
          if (Date.now() > deadline) {
            throw new Error('waited 30 s for a client transaction to end')
          }
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
        return await transaction(callback, options)
      } finally {
        holding = false
        for (const item of held.splice(0)) {
          enqueue(item.handlerId, item.message, item.onData).then(
            item.resolve,
            item.reject,
          )
        }
      }
    }
  }

  // ── the agent's part of editing: send pending edits, drop arrived ones ──

  const sendPending = async () => {
    const pending = await db.query(`
      SELECT id, table_name, row_id, ST_AsGeoJSON(geometry)::text AS geojson
      FROM ps_gis.geometry_edits WHERE state = 'pending' ORDER BY created_at
    `)
    for (const edit of pending.rows) {
      const sentAt = Date.now()
      const response = await fetch(`${POSTGREST}/rpc/import_own_geometries`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${await appToken()}`,
        },
        body: JSON.stringify({
          p_table: edit.table_name,
          p_rows: { [edit.row_id]: [JSON.parse(edit.geojson)] },
          p_mode: 'replace',
        }),
      })
      const body = await response.json().catch(() => ({}))
      if (response.ok) {
        // every write of the agent goes through db.transaction: with --gate
        // that is what keeps it out of a client's transaction
        await db.transaction((tx) =>
          tx.query(
            `UPDATE ps_gis.geometry_edits SET state = 'sent', sent_at = now() WHERE id = $1`,
            [edit.id],
          ),
        )
        log(
          `edit ${edit.row_id}: sent (${Date.now() - sentAt} ms), waiting for the server's row`,
        )
      } else {
        // 42501: the object is missing or not writable by this user
        const refused = body.code === '42501'
        await db.transaction((tx) =>
          tx.query(
            `UPDATE ps_gis.geometry_edits SET state = $2, message = $3 WHERE id = $1`,
            [
              edit.id,
              refused ? 'rejected' : 'pending',
              body.message ?? String(response.status),
            ],
          ),
        )
        log(
          `edit ${edit.row_id}: ${refused ? 'REFUSED' : 'not sent'} — ${body.message ?? response.status}`,
        )
      }
    }
  }

  const dropArrived = async () => {
    // the server's row has replaced the edit once it changed, or carries the
    // edit's geometry
    const arrived = await db.transaction((tx) =>
      tx.query(
        `DELETE FROM ps_gis.geometry_edits e USING public.places p
        WHERE e.table_name = 'places' AND p.place_id = e.row_id AND e.state = 'sent'
          AND (p.updated_at IS DISTINCT FROM e.base_updated_at OR ST_Equals(p.geometry, e.geometry))
        RETURNING e.row_id, e.sent_at`,
      ),
    )
    for (const row of arrived.rows) {
      const ms = Date.now() - new Date(row.sent_at).getTime()
      status.arrivals.push({ row_id: row.row_id, sent_to_local_ms: ms })
      log(
        `edit ${row.row_id}: the server's row arrived locally ${ms} ms after sending`,
      )
    }
  }

  const tick = setInterval(async () => {
    try {
      status.upToDate = syncs.every((sync) => sync.isUpToDate)
      status.applied = syncs.every((sync) => sync.isUpToDate)
      if (flush) {
        await sendPending()
        await dropArrived()
      }
      const edits = await db.query(`
        SELECT state, count(*)::int AS n FROM ps_gis.geometry_edits GROUP BY state
      `)
      status.edits = { pending: 0, sent: 0, rejected: 0 }
      for (const row of edits.rows) status.edits[row.state] = row.n
      status.connections = server.getStats()
      writeStatus()
    } catch (error) {
      log(`tick: ${error?.message ?? error}`)
    }
  }, 2000)
  tick.unref()

  // ── the experiment hook: a transaction held through the JavaScript API ──

  let simulating = false
  if (simulateApply) {
    // touch out/trigger-apply: the agent then holds a transaction for 1.5 s
    // and rolls it back, the way a failed sync apply would
    const trigger = join(here, 'out', 'trigger-apply')
    const simulate = async () => {
      if (stopped || simulating || !existsSync(trigger)) return
      simulating = true
      rmSync(trigger, { force: true })
      const agentStartedAt = Date.now()
      log('simulated apply: transaction open')
      try {
        await db.transaction(async (tx) => {
          await tx.query(`SELECT count(*) FROM public.places`)
          await new Promise((resolve) => setTimeout(resolve, 1500))
          // an apply that fails rolls back
          throw new Error('simulated apply failure')
        })
      } catch {
        // rolled back on purpose
      }
      const rows = await db.query(
        `SELECT count(*)::int AS n FROM ps_gis.geometry_edits WHERE created_at >= $1`,
        [new Date(agentStartedAt)],
      )
      log(
        `simulated apply: rolled back after ${Date.now() - agentStartedAt} ms; ` +
          `${rows.rows[0].n} edit(s) made through the socket in the meantime survived`,
      )
      simulating = false
    }
    setInterval(simulate, 100).unref()
  }

  writeStatus()
  await new Promise((resolve) => {
    const shutDown = async () => {
      if (stopped) return
      stopped = true
      clearInterval(tick)
      log('shutting down')
      await server.stop()
      for (const sync of syncs) sync.unsubscribe()
      await db.close()
      resolve()
    }
    process.on('SIGINT', shutDown)
    process.on('SIGTERM', shutDown)
  })
  process.exit(0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
