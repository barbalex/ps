import type { PGlite } from '@electric-sql/pglite'
import type {
  SyncShapesToTablesOptions,
  SyncShapesToTablesResult,
} from '@electric-sql/pglite-sync'

import { shapeDefinitions } from '../shared/shapeDefinitions.mjs'
import { buildSyncShapes } from '../shared/syncShapes.ts'
import { dependencyLevels, untilApplied } from '../shared/syncStages.ts'
import { stageKey, startMoveOuts } from '../shared/syncMoveOuts.ts'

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
}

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
  unsubscribe(): void
}

/** 409: a shape's handle expired and the client library reads its snapshot anew */
const describe = (error: unknown): string | null => {
  const text = error instanceof Error ? error.message : String(error)
  if (text.includes('409') || text.includes('Conflict')) return null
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
  let announced = false
  let resolveReady!: () => void
  let rejectReady!: (error: unknown) => void
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })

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
      onApplied: moveOuts.onApplied,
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
        const message = describe(error)
        if (message === null) return
        errors += 1
        lastError = message
        options.onError?.(message, error)
      },
    } as SyncShapesToTablesOptions)
    if (stopped) {
      sync.unsubscribe()
      return
    }
    syncs.push(sync)
  }

  const attempt = async () => {
    syncs = []
    stageApplied.length = 0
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
        await untilApplied(
          () => stopped || stageApplied[index - 1] === true,
          `${index}/${levels.length}`,
        )
        if (stopped) return
        await startStage(index)
      }
    } catch (error) {
      if (stopped) return
      for (const sync of syncs) sync.unsubscribe()
      syncs = []
      const message = describe(error) ?? String(error)
      errors += 1
      lastError = message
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
    unsubscribe: () => {
      stopped = true
      if (retryTimer) clearTimeout(retryTimer)
      for (const sync of syncs) sync.unsubscribe()
      syncs = []
    },
  }
}
