import type { PGlite, Transaction } from '@electric-sql/pglite'
import type { PGLiteSocketServer } from '@electric-sql/pglite-socket'

/**
 * The parts of the socket server's query queue the gate works with. They are
 * the package's internals (private in its types), so every upgrade of
 * @electric-sql/pglite-socket has to pass test/gate.test.ts.
 */
type QueryQueue = {
  enqueue(
    handlerId: number,
    message: Uint8Array,
    onData: (data: Uint8Array) => void,
  ): Promise<number>
  clearQueueForHandler(handlerId: number): void
  readonly processing: boolean
  readonly lastHandlerId: number | null
}

export type Gate = {
  /** since when the oldest agent transaction waits for the clients' statements and transactions to end */
  readonly waitingSince: number | null
  /** agent transactions that ended with an error, and the last one's message */
  readonly failures: number
  readonly lastFailure: string | null
}

type Held = {
  handlerId: number
  message: Uint8Array
  onData: (data: Uint8Array) => void
  resolve: (bytes: number) => void
  reject: (error: Error) => void
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Keeps the agent's transactions out of the GIS clients' — and the other way
 * round.
 *
 * The socket server runs one protocol message at a time on PGlite's one
 * connection, but only for its clients: a statement the agent runs through
 * the JavaScript API does not go through that queue. It runs inside whatever
 * transaction is open. Step 0 (local-postgis-sync-proposal.md, §12) saw what
 * that does: a sync apply landed in QGIS's read-only transaction, failed,
 * and its rollback destroyed QGIS's cursor — a read with no rows and no
 * error — and an edit QGIS made in between was lost with it.
 *
 * So every agent transaction goes through here. It waits until no client
 * statement is running and no client transaction is open. Meanwhile the
 * statements of other clients wait, except those of the connection whose
 * transaction is open: it must be able to end it. Once an agent transaction
 * has begun, nothing of a client passes until it has ended.
 *
 * The wait has no timeout on purpose. A client that keeps a transaction open
 * pauses the agent for exactly as long — a state a status can show — while
 * giving up would fail a sync apply, and the sync stops applying a stream
 * whose apply has failed.
 */
export const installGate = (db: PGlite, server: PGLiteSocketServer): Gate => {
  const queue = (server as unknown as { queryQueue?: Partial<QueryQueue> })
    .queryQueue
  if (
    !queue ||
    typeof queue.enqueue !== 'function' ||
    typeof queue.clearQueueForHandler !== 'function'
  ) {
    throw new Error(
      'gate: the socket server has no query queue to hook — @electric-sql/pglite-socket changed, review gate.ts',
    )
  }
  const enqueue = queue.enqueue.bind(queue)
  const clearQueueForHandler = queue.clearQueueForHandler.bind(queue)
  const transaction = db.transaction.bind(db)

  // agent transactions waiting for the clients, or running one of their own
  let waiting = 0
  // … and one has begun its own transaction
  let running = false
  let waitingSince: number | null = null
  let failures = 0
  let lastFailure: string | null = null
  const held: Held[] = []

  queue.enqueue = (handlerId, message, onData) => {
    // `running` closes a gap the owner check alone leaves: after the owner's
    // COMMIT, the open transaction is the agent's
    const ownerEndsItsTransaction =
      waiting > 0 &&
      !running &&
      db.isInTransaction() &&
      queue.lastHandlerId === handlerId
    if (waiting === 0 || ownerEndsItsTransaction) {
      return enqueue(handlerId, message, onData)
    }
    return new Promise<number>((resolve, reject) => {
      held.push({ handlerId, message, onData, resolve, reject })
    })
  }

  // a statement held for a connection that went away is dropped like a
  // queued one — the socket server does not know about the held ones
  queue.clearQueueForHandler = (handlerId) => {
    for (let index = held.length - 1; index >= 0; index--) {
      const item = held[index]!
      if (item.handlerId !== handlerId) continue
      held.splice(index, 1)
      item.reject(new Error('Handler disconnected'))
    }
    clearQueueForHandler(handlerId)
  }

  db.transaction = (async <T>(callback: (tx: Transaction) => Promise<T>) => {
    if (waiting++ === 0) waitingSince = Date.now()
    try {
      while (queue.processing || db.isInTransaction()) {
        await sleep(10)
      }
      running = true
      return await transaction(callback)
    } catch (error) {
      failures += 1
      lastFailure = error instanceof Error ? error.message : String(error)
      throw error
    } finally {
      running = false
      // the last one lets the held statements through
      if (--waiting === 0) {
        waitingSince = null
        for (const item of held.splice(0)) {
          enqueue(item.handlerId, item.message, item.onData).then(
            item.resolve,
            item.reject,
          )
        }
      }
    }
  }) as PGlite['transaction']

  return {
    get waitingSince() {
      return waitingSince
    },
    get failures() {
      return failures
    },
    get lastFailure() {
      return lastFailure
    },
  }
}
