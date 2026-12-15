import { observe } from 'jotai-effect'
import type { Effect } from 'jotai-effect'
import type { Getter } from 'jotai/vanilla'

import {
  operationsQueueAtom,
  shortTermOnlineAtom,
  operationsRetryTickAtom,
  addNotificationAtom,
  postgrestClientAtom,
  pgliteDbAtom,
  intlAtom,
  store,
  failedValidationRepliesAtom,
  acceptedValidationRepliesAtom,
} from '../store.ts'
import type { QueuedOperation } from '../store.ts'
import { executeOperation } from './executeOperation.ts'
import {
  applyOperations,
  applyOperationsRpcEnabled,
  APPLY_OPERATIONS_BATCH_SIZE,
} from './applyOperations.ts'
import { rebuildOperations, type RebuildReport } from './rebuildQueuedOperations.ts'
import { revertOperation } from './revertOperation.ts'
import { restoreServerValidation } from './validationBase.ts'
import { removeOperation } from './removeOperation.ts'
import {
  invalidatePostgrestToken,
  isPostgrestTokenUnavailableError,
} from './fetchPostgrestToken.ts'

// returns unobserve function
// https://jotai.org/docs/extensions/effect
// OperationsObserver re-triggers it every 10s
// via operationsRetryTickAtom so failed sends are retried.
let isProcessing = false

// An operation whose server application fails with an unknown error stays
// queued and is retried on every tick — without telling the user, the only
// trace is a non-empty queue badge in a header that says "online". Track
// consecutive failures and speak up once per operation after a few tries.
const STUCK_AFTER_FAILURES = 3
const failureCounts = new Map<string, number>()
const stuckNotified = new Set<string>()

const countFailure = (operation: QueuedOperation) => {
  const count = (failureCounts.get(operation.id) ?? 0) + 1
  failureCounts.set(operation.id, count)
  return count
}

const noteFailedOperation = (
  operation: QueuedOperation,
  detail: string,
  path: 'batch' | 'one-by-one',
  count = countFailure(operation),
) => {
  if (count < STUCK_AFTER_FAILURES || stuckNotified.has(operation.id)) return
  stuckNotified.add(operation.id)
  store.set(addNotificationAtom, {
    intent: 'error',
    duration: 30000,
    title: 'Change not syncing',
    body: `A change in "${operation.table}" could not be synced (${detail || 'unknown error'}). It keeps retrying — if this persists, check "Queued operations" via the header badge.`,
  })
  console.error(
    `observeOperations, operation stuck after ${count} attempts (${path}):`,
    operation,
    detail,
  )
}

/**
 * An error that waiting does not change: a value the schema refuses (22),
 * one that breaks an integrity constraint (23), a column, table or function
 * that does not exist (42). Sent again, it fails again — so an operation
 * refused so three times in a row leaves the queue, and is said so once.
 * Not after the first time: a row can fail while the insert of its parent
 * in the same batch failed for a reason that passes.
 */
const isFinalRefusal = (sqlstate: string | undefined) =>
  /^(22|23|42)[0-9A-Z]{3}(?::|$)/.test(sqlstate ?? '')

// A request the server refuses as a whole — a fault outside the per-operation
// savepoints — leaves its batch queued, and the batch is always the oldest
// fifty: nothing behind it moves. Counted like an operation, and said once.
let batchRefusals = 0
let batchNotified = false

// The queue outlives an app update: once per session, before the first send,
// it is brought to the schema of this version (rebuildQueuedOperations.ts).
let queueFitsSchema = false

// reset the module state between tests
export const __resetObserveOperationsForTests = () => {
  failureCounts.clear()
  stuckNotified.clear()
  batchRefusals = 0
  batchNotified = false
  queueFitsSchema = false
  isProcessing = false
}

const finishOperation = (operation: QueuedOperation) => {
  failureCounts.delete(operation.id)
  stuckNotified.delete(operation.id)
  removeOperation(operation)
}

/** "table (operation)" per entry — the first few, a toast is read at a glance */
const listed = (entries: { table: string; operation: string }[]) =>
  entries
    .slice(0, 5)
    .map(({ table, operation }) => `${table} (${operation})`)
    .join(', ') + (entries.length > 5 ? ', …' : '')

/**
 * The queue brought to the local schema, written back by id over the queue
 * as it is by then: an operation removed meanwhile stays removed, one queued
 * meanwhile stays as it is. Without a database: nothing to check against.
 */
const rebuildQueue = async (): Promise<RebuildReport> => {
  const db = store.get(pgliteDbAtom)
  const before = store.get(operationsQueueAtom)
  if (!db || !before.length) return { removed: [], reduced: [] }

  const { operations, changed, report } = await rebuildOperations(db, before)
  if (changed) {
    const fittedById = new Map(
      operations.map((operation) => [operation.id, operation]),
    )
    const seen = new Set(before.map((operation) => operation.id))
    store.set(
      operationsQueueAtom,
      store.get(operationsQueueAtom).flatMap((operation) => {
        if (!seen.has(operation.id)) return [operation]
        const fitted = fittedById.get(operation.id)
        return fitted ? [fitted] : []
      }),
    )
  }
  return report
}

const notifyRebuilt = ({ removed, reduced }: RebuildReport) => {
  const intl = store.get(intlAtom)
  const body = [
    removed.length &&
      (intl?.formatMessage(
        {
          id: 'qoRebuiltRemoved',
          defaultMessage:
            '{count, plural, one {Eine ausstehende Änderung konnte} other {# ausstehende Änderungen konnten}} nach dem App-Update nicht mehr synchronisiert werden und {count, plural, one {wurde} other {wurden}} aus der Warteschlange entfernt: {list}. Bitte nimm sie erneut vor.',
        },
        { count: removed.length, list: listed(removed) },
      ) ??
        `${removed.length} pending change(s) could not be synced after the app update and were removed from the queue: ${listed(removed)}. Please redo them.`),
    reduced.length &&
      (intl?.formatMessage(
        {
          id: 'qoRebuiltReduced',
          defaultMessage:
            '{count, plural, one {Eine ausstehende Änderung wurde} other {# ausstehende Änderungen wurden}} nach dem App-Update ohne {count, plural, one {ein Feld} other {Felder}} synchronisiert, {count, plural, one {das} other {die}} es nicht mehr gibt: {list}.',
        },
        { count: reduced.length, list: listed(reduced) },
      ) ??
        `${reduced.length} pending change(s) were synced after the app update without a field that no longer exists: ${listed(reduced)}.`),
  ]
    .filter(Boolean)
    .join(' ')
  store.set(addNotificationAtom, {
    intent: removed.length ? 'error' : 'warning',
    duration: 30000,
    title:
      intl?.formatMessage({
        id: 'qoRebuiltTitle',
        defaultMessage: 'Ausstehende Änderungen nach dem App-Update',
      }) ?? 'Pending changes after the app update',
    body,
  })
}

const notifyRefusedForGood = (operations: QueuedOperation[]) => {
  const intl = store.get(intlAtom)
  const list = listed(operations)
  store.set(addNotificationAtom, {
    intent: 'error',
    duration: 30000,
    title:
      intl?.formatMessage({
        id: 'qoRefusedTitle',
        defaultMessage: 'Änderungen werden nicht mehr synchronisiert',
      }) ?? 'Changes no longer syncing',
    body:
      intl?.formatMessage(
        {
          id: 'qoRefusedBody',
          defaultMessage:
            '{count, plural, one {Eine Änderung wurde} other {# Änderungen wurden}} dreimal vom Server abgelehnt, mit einem Fehler, den erneutes Senden nicht behebt. {count, plural, one {Sie wurde} other {Sie wurden}} aus der Warteschlange entfernt: {list}. Bitte nimm sie erneut vor.',
        },
        { count: operations.length, list },
      ) ??
      `${operations.length} change(s) were refused by the server three times, with an error that sending again does not fix. They were removed from the queue: ${list}. Please redo them.`,
  })
}

const noteRefusedBatch = (detail: string) => {
  batchRefusals++
  if (batchRefusals < STUCK_AFTER_FAILURES || batchNotified) return
  batchNotified = true
  const intl = store.get(intlAtom)
  store.set(addNotificationAtom, {
    intent: 'error',
    duration: 30000,
    title:
      intl?.formatMessage({
        id: 'qoBatchStuckTitle',
        defaultMessage: 'Änderungen werden nicht gesendet',
      }) ?? 'Changes are not being sent',
    body:
      intl?.formatMessage(
        {
          id: 'qoBatchStuckBody',
          defaultMessage:
            'Der Server hat eine Gruppe ausstehender Änderungen dreimal als Ganzes abgelehnt: {detail}. Sie wird weiter versucht – sieh unter „Ausstehende Operationen“ in der Kopfzeile nach.',
        },
        { detail },
      ) ??
      `The server refused a batch of pending changes three times as a whole: ${detail}. It keeps being tried — check "Queued operations" via the header badge.`,
  })
}

/** once per session, before the queue's first send; a failure must not hold the queue back */
const fitQueueToSchema = async () => {
  isProcessing = true
  try {
    const report = await rebuildQueue()
    if (report.removed.length || report.reduced.length) notifyRebuilt(report)
  } catch (error) {
    // the queue goes up as it is, as before this existed
    console.error('observeOperations, fitting the queue to the schema:', error)
  } finally {
    queueFitsSchema = true
    isProcessing = false
  }
}

export const observeOperations = () =>
  observe(
    // observe's Effect type is synchronous; this async effect is
    // fire-and-forget at runtime (a returned Promise is never a Cleanup)
    (async (get: Getter & { peek: Getter }) => {
      // Guard: if a network send is already in-flight, skip this trigger.
      // Without this, rapid queue changes (e.g. "activate all") cause the same
      // oldest operation to be sent multiple times before it is removed, producing 409s.
      if (isProcessing) return

      // always tracked so the periodic tick re-runs this effect
      void get(operationsRetryTickAtom)

      // the queue can hydrate (and trigger this effect) before
      // LayoutProtected's effect has created the PostgREST client — wait
      // for the retry tick instead of attempting a doomed flush
      if (!get(postgrestClientAtom)) return

      const online = get(shortTermOnlineAtom)
      if (!online) return
      if (!get(operationsQueueAtom).length) return

      // the queue outlives an app update: once per session, before the first
      // send, it is brought to the schema of this version
      if (!queueFitsSchema) {
        await fitQueueToSchema()
        if (!store.get(operationsQueueAtom).length) return
      }
      // as it is now: the rebuild may have changed it
      const operations = store.get(operationsQueueAtom)

      if (applyOperationsRpcEnabled()) {
        return await processBatch(operations)
      }
      // Enrollment needs the RPC's no-existing-state guard, even when the
      // support switch sends ordinary edits one by one.
      if (operations.at(-1)?.validationEnrollment || operations.at(-1)?.operation === 'validationReply') {
        return await processBatch(operations.slice(-1))
      }
      return await processOneByOne(operations)
    }) as unknown as Effect,
    store,
  )

/** the batch path: one apply_operations RPC per up-to-50 operations */
const processBatch = async (operations: QueuedOperation[]) => {
  // oldest first, capped: slice from the end, then reverse
  const batch = operations.slice(-APPLY_OPERATIONS_BATCH_SIZE).reverse()

  isProcessing = true
  let results
  try {
    results = await applyOperations(batch)
  } catch (error) {
    isProcessing = false
    if (isPostgrestTokenUnavailableError(error)) {
      // nothing was sent (see applyOperations): the batch stays queued and
      // the retry tick sends it once there is a token again
      console.warn(
        'observeOperations, no auth token, keeping the batch queued:',
        error.message,
      )
      // offline is what the online state already says
      if (error.reason !== 'network') {
        noteFailedOperation(batch.at(-1)!, error.message, 'batch')
      }
      return
    }
    const err = error as { code?: string; message?: string }
    if (
      err?.code === '28000' ||
      err?.message?.toLowerCase?.().includes('jwt')
    ) {
      invalidatePostgrestToken()
      store.set(addNotificationAtom, {
        intent: 'error',
        title: 'Authentication error',
        body: 'Please sign out and sign back in to continue syncing your changes.',
      })
      return
    }
    // network or server error: the whole batch stays queued for the retry tick
    console.error('observeOperations, error applying operation batch:', error)
    noteRefusedBatch(err?.message ?? String(error))
    return
  }
  batchRefusals = 0
  isProcessing = false

  let staleDecisions = 0
  const refusedForGood: QueuedOperation[] = []
  for (let index = 0; index < batch.length; index++) {
    const operation = batch[index]!
    const result = results[index]!
    if (
      operation.operation === 'validationReply' &&
      (['permission', 'stale', 'rejected', 'no-row'].includes(result.status) ||
        (result.status === 'error' && /^(22|23)/.test(result.detail ?? '')))
    ) {
      const draft = operation.draft
      if (draft && !Array.isArray(draft) && typeof draft.body === 'string') {
        const intl = store.get(intlAtom)
        const error = result.status === 'stale' ?
          intl?.formatMessage({
            id: 'validationReplyStale',
            defaultMessage: 'Der Datensatz oder die Diskussion wurde geändert. Lies ihn erneut, bevor du deine Antwort einreichst.',
          }) ?? 'The record or discussion changed. Read it again before sending your reply.'
          : result.detail ?? result.status
        store.set(failedValidationRepliesAtom, [
          ...store.get(failedValidationRepliesAtom),
          { id: operation.id, table: operation.table, rowId: String(operation.rowId),
            body: draft.body, resubmit: draft.resubmit === true, error },
        ])
        store.set(addNotificationAtom, {
          intent: 'warning',
          title: intl?.formatMessage({
            id: 'validationReplyNotSent',
            defaultMessage: 'Antwort nicht gesendet',
          }) ?? 'Reply not sent',
          body: error,
        })
      }
      finishOperation(operation)
      continue
    }
    switch (result.status) {
      case 'applied':
      case 'duplicate':
        if (operation.operation === 'validationReply') {
          store.set(acceptedValidationRepliesAtom, (replies) => [
            ...replies.filter((reply) => reply.id !== operation.id),
            operation,
          ])
        }
        // duplicate: the row is already present on the server, so the
        // operation is effectively done
        finishOperation(operation)
        break
      case 'no-row':
        // the row no longer exists on the server (e.g. deleted by another
        // user) — drop the operation; without a word the user's edit would
        // just silently evaporate on the next sync
        console.warn(
          'observeOperations, update target gone — discarding operation:',
          operation,
        )
        store.set(addNotificationAtom, {
          intent: 'warning',
          title: 'Change not synced',
          body: `The row this change in "${operation.table}" belonged to was deleted on the server. The change has been discarded.`,
        })
        finishOperation(operation)
        break
      case 'permission':
        store.set(addNotificationAtom, {
          intent: 'error',
          title: 'Not authorized',
          body: `You do not have permission to ${operation.operation} in "${operation.table}". The change has been reverted. ${result.detail ?? ''}`,
        })
        await revertOperation(operation)
        finishOperation(operation)
        break
      case 'rejected':
        console.error(
          'observeOperations, dropping rejected operation:',
          operation,
          result.detail,
        )
        store.set(addNotificationAtom, {
          intent: 'error',
          title: 'Change not synced',
          body: `A change in "${operation.table}" could not be synced (${result.detail ?? 'rejected'}). It was removed from the queue — please redo the edit.`,
        })
        finishOperation(operation)
        break
      case 'stale': {
        // a validation decision on a record someone else changed after the
        // validator saw it: show the server's state again, to be reviewed anew
        const db = store.get(pgliteDbAtom)
        const restored = db
          ? await restoreServerValidation(
              db,
              operation.table,
              String(operation.rowId),
              result.detail,
            ).catch((error) => {
              console.error('observeOperations, restoring validation:', error)
              return false
            })
          : false
        if (!restored) await revertOperation(operation)
        staleDecisions++
        finishOperation(operation)
        break
      }
      case 'error': {
        // apply the classification the per-operation path used
        const detail = result.detail ?? ''
        if (detail.startsWith('22P02')) {
          // malformed value: this operation can never succeed — drop it so
          // it doesn't block the queue; the local change stays
          console.error(
            'observeOperations, dropping malformed operation:',
            operation,
          )
          store.set(addNotificationAtom, {
            intent: 'error',
            title: 'Change not synced',
            body: `A change in "${operation.table}" was malformed and could not be synced. It was removed from the queue — please redo the edit.`,
          })
          finishOperation(operation)
        } else if (detail.toLowerCase().includes('uniqueness violation')) {
          store.set(addNotificationAtom, {
            intent: 'info',
            title: 'Conflict detected',
            body: 'This edit already exists on the server. Your change is thus ignored.',
          })
          await revertOperation(operation)
          finishOperation(operation)
        } else if (isFinalRefusal(detail)) {
          // refused for good: from the third time on the operation leaves
          // the queue — after the batch, with one word for all of them
          const count = countFailure(operation)
          console.error(
            `observeOperations, operation refused for good (attempt ${count}):`,
            operation,
            detail,
          )
          if (count >= STUCK_AFTER_FAILURES) {
            refusedForGood.push(operation)
            finishOperation(operation)
          }
        } else {
          // unknown error: keep the operation queued; the retry tick
          // re-sends it (and only it — later operations were applied).
          // Tell the user once it keeps failing — the queue badge alone
          // is indistinguishable from "online, all good"
          noteFailedOperation(operation, detail, 'batch')
        }
        break
      }
    }
  }
  if (staleDecisions) notifyStaleDecisions(staleDecisions)
  if (refusedForGood.length) notifyRefusedForGood(refusedForGood)
}

const notifyStaleDecisions = (count: number) => {
  const intl = store.get(intlAtom)
  store.set(addNotificationAtom, {
    intent: 'warning',
    duration: 15000,
    title:
      intl?.formatMessage({
        id: 'validationStaleTitle',
        defaultMessage: 'Validierung nicht gespeichert',
      }) ?? 'Validation not saved',
    body:
      intl?.formatMessage(
        {
          id: 'validationStaleBody',
          defaultMessage:
            '{count, plural, one {Ein Datensatz wurde} other {# Datensätze wurden}} geändert, nachdem du {count, plural, one {ihn} other {sie}} angeschaut hast. Bitte prüfe {count, plural, one {ihn} other {sie}} erneut.',
        },
        { count },
      ) ??
      `${count} record(s) changed after you reviewed them. Please review them again.`,
  })
}

/** the per-operation fallback path (localStorage 'ps-apply-operations'='off') */
const processOneByOne = async (operations: QueuedOperation[]) => {
  // loops operations
  // runs operation
  // Process oldest operation first so dependent operations (e.g. insert
  // before update) are sent to the server in the correct order.
  const firstOperation = operations.at(-1)
  if (!firstOperation) return

  isProcessing = true
  try {
    await executeOperation(firstOperation)
  } catch (error) {
    // Release the lock BEFORE any queue mutation so the observer can pick up
    // the next operation immediately when removeOperation fires.
    isProcessing = false
    // postgrest-js errors carry code/message/hint/details
    const err = error as {
      code?: string
      message?: string
      hint?: string
      details?: string
    }
    if (err?.code === '23505') {
      // duplicate key value violates unique constraint
      // The row is already present on server, so this operation is effectively done.
      return finishOperation(firstOperation)
    }

    if (err?.message?.includes('Update matched 0 rows')) {
      // The row no longer exists on the server (e.g. deleted by another user).
      // Drop the update — there is nothing to update.
      console.warn(
        'observeOperations, update target gone — discarding operation:',
        firstOperation,
      )
      return finishOperation(firstOperation)
    }

    console.error('observeOperations, error executing operation:', error)
    const lcMessage = err.message?.toLowerCase?.()
    // if auth error: get new auth token
    // TODO: ensure if clause is correct
    if (lcMessage?.includes('jwt')) {
      // Token is invalid or expired — clear the cache so the next retry fetches a fresh one
      invalidatePostgrestToken()
      console.log(
        'observeOperations, JWT error: invalidating token cache for retry',
      )
      return store.set(addNotificationAtom, {
        intent: 'error',
        title: 'Authentication error',
        body: 'Please sign out and sign back in to continue syncing your changes.',
      })
    } else if (
      err?.code === '42501' ||
      lcMessage?.includes('permission denied') ||
      lcMessage?.includes('insufficient privilege')
    ) {
      // Server rejected the write due to insufficient role — revert optimistic change
      const hint = err?.hint ?? err?.details ?? ''
      const hintText = hint ? ` ${hint}` : ''
      store.set(addNotificationAtom, {
        intent: 'error',
        title: 'Not authorized',
        body: `You do not have permission to ${firstOperation.operation} in "${firstOperation.table}". The change has been reverted.${hintText}`,
      })
      await revertOperation(firstOperation)
      return finishOperation(firstOperation)
    } else if (lcMessage?.includes('uniqueness violation')) {
      console.log(
        'There is a conflict with exact same changes - ingoring the error thrown',
      )
      store.set(addNotificationAtom, {
        intent: 'info',
        title: 'Conflict detected',
        body: `This edit already exists on the server. Your change is thus ignored.`,
      })

      return revertOperation(firstOperation)
    } else if (err?.code === '22P02') {
      // Malformed value (e.g. a null id serialized into a filter).
      // This operation can never succeed — drop it so it doesn't block
      // the queue. The local change stays; the user should redo the edit.
      console.error(
        'observeOperations, dropping malformed operation:',
        firstOperation,
      )
      store.set(addNotificationAtom, {
        intent: 'error',
        title: 'Change not synced',
        body: `A change in "${firstOperation.table}" was malformed and could not be synced. It was removed from the queue — please redo the edit.`,
      })
      return finishOperation(firstOperation)
    }

    // if network error: return, setting shortTermOnline false
    const count = countFailure(firstOperation)
    if (isFinalRefusal(err?.code)) {
      // refused for good: from the third time on it leaves the queue
      if (count >= STUCK_AFTER_FAILURES) {
        notifyRefusedForGood([firstOperation])
        return finishOperation(firstOperation)
      }
      return console.error(
        `observeOperations, operation refused for good (attempt ${count}, one-by-one):`,
        firstOperation,
        err?.code,
      )
    }
    // else: unknown error — the operation stays queued and the retry tick
    // re-sends it. Tell the user once it keeps failing
    noteFailedOperation(
      firstOperation,
      err?.message ?? 'unknown error',
      'one-by-one',
      count,
    )
    return
  }
  // Release lock BEFORE queue mutation so the observer sees isProcessing = false
  // when it fires on the queue change caused by removeOperation.
  isProcessing = false
  // if successful: return remove operation
  return finishOperation(firstOperation)
}
