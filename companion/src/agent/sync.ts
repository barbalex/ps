import type { PGlite, Transaction } from '@electric-sql/pglite'
import type {
  SyncShapesToTablesOptions,
  SyncShapesToTablesResult,
} from '@electric-sql/pglite-sync'

import type { ErrorCount, ErrorKind } from './protocol.ts'
import { shapeDefinitions } from '../shared/shapeDefinitions.mjs'
import { buildSyncShapes } from '../shared/syncShapes.ts'
import { dependencyLevels, untilApplied } from '../shared/syncStages.ts'
import {
  stageKey,
  startMoveOuts,
  type SyncMessage,
} from '../shared/syncMoveOuts.ts'

// pglite-sync registers syncShapesToTables under the `electric` namespace;
// PGlite's type does not know the extension, so the namespace is declared here
type ElectricDb = PGlite & {
  electric: {
    syncShapesToTables: (
      options: SyncShapesToTablesOptions,
    ) => Promise<SyncShapesToTablesResult>
  }
}

export type SyncOptions = {
  /** the Electric shape endpoint */
  url: string
  userId: string
  /** the `app_user` JWT of every shape request */
  token: () => Promise<string>
  /** a subset of the shapes' tables, for a quick run; all when empty */
  tables?: readonly string[]
  /** a stage's snapshot has been applied: its index, of how many, and how long it took */
  onStageApplied?: (
    index: number,
    of: number,
    tables: number,
    ms: number,
  ) => void
  /** a stream error, or a stage that did not apply in time; 409s excepted */
  onError?: (message: string, error: unknown) => void
  /** the server refused a shape: the sync is at an end until it is started anew */
  onRefused?: (refusal: Refusal) => void
}

/**
 * The server refused a shape — with HTTP 403, which it answers only where a
 * request's table, `where`, parameters or columns are not what its shape
 * definitions allow (backend/auth/shapeDefinitions.mjs). So this companion is
 * out of step with the server, and no attempt of its own mends that:
 * local-postgis-sync-proposal.md, §13 — it needs an update.
 */
export type Refusal = {
  /** the table whose shape was refused; not its name where the request's address does not say */
  table: string
}

const noTable = '(unknown table)'

/** the table a shape request names, as its address says */
const tableOf = (url: unknown): string => {
  if (typeof url !== 'string') return noTable
  try {
    return new URL(url).searchParams.get('table') ?? noTable
  } catch {
    return noTable
  }
}

/**
 * A refusal where the error is one, and null for every other error: the
 * library's answer to a shape request the server turned away with 403 — it
 * carries the status and the address it asked.
 */
export const refusalOf = (error: unknown): Refusal | null => {
  if (typeof error !== 'object' || error === null) return null
  const { status, url } = error as { status?: unknown; url?: unknown }
  return status === 403 ? { table: tableOf(url) } : null
}

/**
 * The kind an error of a sync belongs to: a refusal by the server; an apply
 * that failed — the repository's patch of the library names it
 * (scripts/patch-pglite-sync.mjs) —; anything else of a stream. (A stage that
 * did not apply in time is known where it is caught, and needs no error.)
 */
const kindOf = (error: unknown): ErrorKind =>
  refusalOf(error) !== null ? 'refused'
  : (error as { name?: unknown } | null)?.name === 'SyncApplyError' ? 'apply'
  : 'other'

const quiet = (): ErrorCount => ({ count: 0, last: null })

export type Sync = {
  /** the stages, each with the tables it subscribes */
  readonly levels: readonly (readonly string[])[]
  /** how many stages have applied their snapshot */
  appliedStages(): number
  /** every stage's snapshot has been applied (committed) locally */
  isApplied(): boolean
  /** every stream is up to date with the service */
  isUpToDate(): boolean
  /** errors and timeouts so far, and the last one's message */
  readonly errors: number
  readonly lastError: string | null
  /** how often the stages were subscribed anew after a stage did not apply in time */
  readonly restarts: number
  /** the next such attempt is due at, while one is pending */
  readonly retryAt: number | null
  /**
   * The shape the server refused, once one did: from then on nothing is
   * subscribed, and no attempt is made — the companion is out of step with the
   * server (Refusal). Null where nothing was refused.
   */
  readonly refused: Refusal | null
  /**
   * When a commit of the server's changes was applied last — the first
   * download's included; null where none was.
   */
  readonly lastAppliedAt: number | null
  /** the errors so far by kind, each with the last one's words */
  readonly errorsByKind: ErrorsByKind
  unsubscribe(): void
}

/** the errors of a sync, by kind (protocol.ts): what a diagnostics report counts */
export type ErrorsByKind = Record<ErrorKind, ErrorCount>

/**
 * A shape's handle that expired — 409 —, which the client library mends by
 * reading the snapshot anew. Known by the status the library's error carries,
 * as a refusal is (refusalOf) — not by "409" among its words, which are the
 * request's address: a port or a user's id holding the digits made every
 * error there, a refusal too, one that was neither told nor counted. And a
 * snapshot stuck in a loop of 409s is thrown as a 502, to be told.
 */
export const isExpiredHandle = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as { status?: unknown }).status === 409

/** the error's words, cut short — null where the client library mends it itself */
const describe = (error: unknown): string | null => {
  if (isExpiredHandle(error)) return null
  const text = error instanceof Error ? error.message : String(error)
  return text.slice(0, 300)
}

/**
 * Subscribes the browser's shapes, in the browser's FK-safe stages
 * (startSyncing.ts of the web app, without its store): the first stage
 * before returning, each later one once its parents' stage has applied.
 *
 * A stage that has not applied after five minutes — offline at start,
 * mostly — ends the attempt: the stages are subscribed anew after a growing
 * pause, from the persisted state. The streams of a running stage reconnect
 * on their own.
 *
 * A shape the server refuses ends the sync for good (Refusal): every stream
 * is let go, and no attempt follows — only starting anew asks again.
 */
export const startSync = async (
  db: PGlite,
  options: SyncOptions,
): Promise<Sync> => {
  const { url, userId, token, tables = [] } = options

  for (const table of tables) {
    if (!shapeDefinitions[table]) {
      throw new Error(`--tables ${table}: no shape delivers this table`)
    }
  }
  const all = buildSyncShapes({
    url,
    userId,
    // function-valued, so every shape request resolves the CURRENT token:
    // a static header would 401 on every long-poll once the JWT has expired
    headers: {
      Authorization: async () => `Bearer ${await token()}`,
    } as unknown as Record<string, string>,
  })
  // A row that leaves one of these shapes — deleted on the server, moved out
  // of the user's reach, a role revoked — arrives as an event the library
  // drops. The hooks keep the rows' tags and turn the event into deletes;
  // and once, a database from before them is read anew, as on a first run.
  // The agent signed in to come here: the stack answered.
  const moveOuts = await startMoveOuts(db, all)
  const shapes =
    tables.length > 0 ?
      Object.fromEntries(
        Object.entries(all).filter(([table]) => tables.includes(table)),
      )
    : all
  const levels = await dependencyLevels(db, Object.keys(shapes))

  let syncs: SyncShapesToTablesResult[] = []
  const stageApplied: boolean[] = []
  let stopped = false
  let errors = 0
  let lastError: string | null = null
  let restarts = 0
  // the pause grows with the consecutive failed attempts
  let consecutiveFailures = 0
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let retryAt: number | null = null
  let refused: Refusal | null = null
  let lastAppliedAt: number | null = null
  const byKind: ErrorsByKind = {
    refused: quiet(),
    apply: quiet(),
    timeout: quiet(),
    other: quiet(),
  }
  /** an error of the sync, counted where it belongs and remembered by its words */
  const counted = (kind: ErrorKind, message: string) => {
    byKind[kind].count += 1
    byKind[kind].last = message
  }
  let announced = false
  let resolveReady!: () => void
  let rejectReady!: (error: unknown) => void
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })

  /**
   * A refusal ends the attempt: what this companion asks for is not what the
   * server gives, and a new attempt would be refused the same way. Every
   * stream is let go, and none is started again.
   */
  const endForRefusal = (refusal: Refusal) => {
    refused = refusal
    if (retryTimer) clearTimeout(retryTimer)
    retryTimer = null
    retryAt = null
    for (const sync of syncs) sync.unsubscribe()
    syncs = []
    options.onRefused?.(refusal)
  }

  const startStage = async (index: number) => {
    const level = levels[index]!
    const startedAt = Date.now()
    const sync = await (db as ElectricDb).electric.syncShapesToTables({
      shapes: Object.fromEntries(
        Object.entries(shapes).filter(([, shape]) =>
          level.includes(shape.table),
        ),
      ),
      // one persistent key per level, as in the browser
      key: stageKey(index),
      // fresh subscriptions bulk-load the snapshot through json_to_recordset
      initialInsertMethod: 'json',
      // the repository's patch of the library calls them
      // (scripts/patch-pglite-sync.mjs)
      onMessages: moveOuts.onMessages,
      onApplied: async (
        tx: Transaction,
        applied: Map<string, SyncMessage[]>,
      ) => {
        // inside the commit: a change of the server is being applied
        lastAppliedAt = Date.now()
        await moveOuts.onApplied(tx, applied)
      },
      onInitialSync: () => {
        // called again on every expired handle that was read anew
        if (stageApplied[index]) return
        stageApplied[index] = true
        if (index === levels.length - 1) consecutiveFailures = 0
        options.onStageApplied?.(
          index,
          levels.length,
          level.length,
          Date.now() - startedAt,
        )
      },
      onError: (error: unknown) => {
        if (stopped) return
        // told once: the other shapes of a stage are refused in the same breath
        const refusal = refusalOf(error)
        if (refusal !== null) {
          if (refused !== null) return
          const message = describe(error)
          if (message !== null) {
            errors += 1
            lastError = message
            counted('refused', message)
            options.onError?.(message, error)
          }
          endForRefusal(refusal)
          return
        }
        const message = describe(error)
        if (message === null) return
        errors += 1
        lastError = message
        counted(kindOf(error), message)
        options.onError?.(message, error)
      },
    } as SyncShapesToTablesOptions)
    // ended while this stage was subscribed: it is let go too
    if (stopped || refused !== null) {
      sync.unsubscribe()
      return
    }
    syncs.push(sync)
  }

  const attempt = async () => {
    if (stopped || refused !== null) return
    syncs = []
    stageApplied.length = 0
    // what the catch meets: a stage that was not applied in time, or a stage
    // that could not be subscribed
    let waiting = false
    try {
      // the tags as last committed: the attempt before may have stopped
      // with a commit that did not go through
      await moveOuts.reload()
      // the levels chain in the background, each gated on its parents' level
      await startStage(0)
      if (!announced) {
        announced = true
        resolveReady()
      }
      for (let index = 1; index < levels.length; index++) {
        waiting = true
        await untilApplied(
          () => stopped || stageApplied[index - 1] === true,
          `${index}/${levels.length}`,
        )
        waiting = false
        if (stopped) return
        await startStage(index)
      }
    } catch (error) {
      // refused in the meantime: ended for good already, and nothing to count
      if (stopped || refused !== null) return
      for (const sync of syncs) sync.unsubscribe()
      syncs = []
      const message = describe(error) ?? String(error)
      errors += 1
      lastError = message
      counted(waiting ? 'timeout' : kindOf(error), message)
      options.onError?.(message, error)
      if (!announced) {
        // the first stage could not be subscribed: the agent cannot start
        rejectReady(error)
        return
      }
      // a later stage did not apply in time: anew, after a pause
      restarts += 1
      consecutiveFailures += 1
      const delay = Math.min(30_000 * consecutiveFailures, 5 * 60_000)
      retryAt = Date.now() + delay
      retryTimer = setTimeout(() => {
        retryTimer = null
        retryAt = null
        if (!stopped) void attempt()
      }, delay)
    }
  }

  void attempt()
  await ready

  return {
    levels,
    appliedStages: () => stageApplied.filter(Boolean).length,
    isApplied: () =>
      !stopped &&
      stageApplied.length === levels.length &&
      stageApplied.every(Boolean),
    isUpToDate: () =>
      !stopped &&
      syncs.length === levels.length &&
      syncs.every((sync) => sync.isUpToDate),
    get errors() {
      return errors
    },
    get lastError() {
      return lastError
    },
    get restarts() {
      return restarts
    },
    get retryAt() {
      return retryAt
    },
    get refused() {
      return refused
    },
    get lastAppliedAt() {
      return lastAppliedAt
    },
    get errorsByKind() {
      return byKind
    },
    unsubscribe: () => {
      stopped = true
      if (retryTimer) clearTimeout(retryTimer)
      for (const sync of syncs) sync.unsubscribe()
      syncs = []
    },
  }
}
