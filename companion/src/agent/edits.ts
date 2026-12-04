import type { AgentDb } from './database.ts'
import { editableTables, type EditableTable } from './gis.ts'

export type EditState = 'pending' | 'sent' | 'rejected'

export type EditCounts = Record<EditState, number>

type PendingEdit = {
  id: string
  table_name: EditableTable
  row_id: string
  /** the geometry as GeoJSON: the form import_own_geometries takes */
  geojson: string
  /** identifies the edit: an edit made anew gets a new one */
  created_at: string
}

export type SendOptions = {
  postgrestUrl: string
  token: () => Promise<string>
  /** the server answered 401: the token is no longer good */
  onUnauthorized?: () => void
  fetch?: typeof fetch
  /** rows per call: one call is one transaction, and one unwritable object fails it */
  batchSize?: number
  log?: (message: string) => void
}

export type SendResult = {
  sent: number
  rejected: number
  /** still pending: the server could not be reached, or the token was not good */
  deferred: number
}

/**
 * The statuses with which the server says no to the call itself — an object
 * missing or not writable (42501), an invalid geometry — as opposed to being
 * unreachable.
 */
const refusedStatuses = new Set([400, 403, 404, 405, 409, 413, 422])

type Reply = { ok: true } | { ok: false; refused: boolean; message: string }

/** the server could not be asked: unreachable, or the token was not good */
const isUnreachable = (reply: Reply) => !reply.ok && !reply.refused

const chunksOf = <T>(items: readonly T[], size: number): T[][] => {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size))
  }
  return chunks
}

/**
 * Sends the pending geometry edits to import_own_geometries, table by table,
 * in replace mode. An outcome reaches only the edit that was sent: one made
 * anew meanwhile has another created_at and waits for the next round.
 *
 * - sent: the server took it; its row arrives through the sync, and
 *   dropArrivedEdits removes the edit then.
 * - rejected: the server refused it, with its message; the view shows the
 *   synced row again.
 * - deferred: unreachable, or the token was not good; the edit stays pending.
 *
 * A group the server refuses is sent again row by row: one unwritable object
 * fails the whole call, and the others must not wait for it.
 */
export const sendPendingEdits = async (
  db: AgentDb,
  options: SendOptions,
): Promise<SendResult> => {
  const batchSize = options.batchSize ?? 50
  const fetchImpl = options.fetch ?? fetch
  const result: SendResult = { sent: 0, rejected: 0, deferred: 0 }

  const { rows: pending } = await db.transaction((tx) =>
    tx.query<PendingEdit>(`
      SELECT id, table_name, row_id, created_at::text AS created_at,
        ST_AsGeoJSON(geometry)::text AS geojson
      FROM ps_gis.geometry_edits
      WHERE state = 'pending'
      ORDER BY created_at
    `),
  )

  const call = async (
    table: EditableTable,
    rows: readonly PendingEdit[],
  ): Promise<Reply> => {
    let response: Response
    try {
      response = await fetchImpl(
        `${options.postgrestUrl}/rpc/import_own_geometries`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${await options.token()}`,
          },
          body: JSON.stringify({
            p_table: table,
            p_rows: Object.fromEntries(
              rows.map((row) => [row.row_id, [JSON.parse(row.geojson)]]),
            ),
            p_mode: 'replace',
          }),
          signal: AbortSignal.timeout(60_000),
        },
      )
    } catch (error) {
      // offline, a timeout, or no token to be had: the edits wait
      return {
        ok: false,
        refused: false,
        message: error instanceof Error ? error.message : String(error),
      }
    }
    const body = (await response.json().catch(() => ({}))) as {
      message?: string
    }
    if (response.ok) return { ok: true }
    if (response.status === 401) {
      options.onUnauthorized?.()
      return { ok: false, refused: false, message: 'the server answered 401' }
    }
    return {
      ok: false,
      refused: refusedStatuses.has(response.status),
      message: body.message ?? `the server answered ${response.status}`,
    }
  }

  /** how many of these edits the outcome reached */
  const mark = (
    rows: readonly PendingEdit[],
    outcome: 'sent' | 'rejected',
    message: string | null,
  ) =>
    db.transaction((tx) =>
      tx
        .query(
          `UPDATE ps_gis.geometry_edits e
            SET state = $3,
                message = $4,
                sent_at = CASE WHEN $3 = 'sent' THEN now() ELSE sent_at END
            FROM unnest($1::uuid[], $2::timestamptz[]) AS sent(id, created_at)
            WHERE e.id = sent.id
              AND e.created_at = sent.created_at
              AND e.state = 'pending'`,
          [
            rows.map((row) => row.id),
            rows.map((row) => row.created_at),
            outcome,
            message,
          ],
        )
        .then(({ affectedRows }) => affectedRows ?? 0),
    )

  const restIsDeferred = (why: string) => {
    result.deferred = pending.length - result.sent - result.rejected
    options.log?.(`edits not sent, ${why}`)
    return result
  }

  for (const { table } of editableTables) {
    const rows = pending.filter((row) => row.table_name === table)
    for (const chunk of chunksOf(rows, batchSize)) {
      const reply = await call(table, chunk)
      if (reply.ok) {
        result.sent += await mark(chunk, 'sent', null)
        continue
      }
      if (!reply.refused) return restIsDeferred(reply.message)

      // one unwritable object fails the whole call: singly, to isolate it
      const outcomes: { row: PendingEdit; reply: Reply }[] = []
      if (chunk.length === 1) {
        outcomes.push({ row: chunk[0]!, reply })
      } else {
        for (const row of chunk) {
          const single = await call(table, [row])
          outcomes.push({ row, reply: single })
          // unreachable: the rest is not tried
          if (isUnreachable(single)) break
        }
      }
      const last = outcomes.at(-1)!
      const unreachable = isUnreachable(last.reply)
      const settled = unreachable ? outcomes.slice(0, -1) : outcomes
      result.sent += await mark(
        settled.filter(({ reply }) => reply.ok).map(({ row }) => row),
        'sent',
        null,
      )
      for (const { row, reply: one } of settled) {
        if (one.ok || !one.refused) continue
        if ((await mark([row], 'rejected', one.message)) > 0) {
          result.rejected += 1
          options.log?.(
            `edit of ${table} ${row.row_id} refused: ${one.message}`,
          )
        }
      }
      if (unreachable) return restIsDeferred('the server could not be reached')
    }
  }
  return result
}

/**
 * Removes the sent edits whose row has arrived from the server: it changed
 * since the edit was made, or carries the edit's geometry. From then on the
 * view shows the server's row.
 */
export const dropArrivedEdits = async (db: AgentDb): Promise<string[]> => {
  const arrived: string[] = []
  for (const { table, key } of editableTables) {
    const { rows } = await db.transaction((tx) =>
      tx.query<{ row_id: string }>(
        `
        DELETE FROM ps_gis.geometry_edits e
        USING public."${table}" t
        WHERE e.table_name = $1
          AND t."${key}" = e.row_id
          AND e.state = 'sent'
          AND (
            t.updated_at IS DISTINCT FROM e.base_updated_at
            OR ST_Equals(t.geometry, e.geometry)
          )
        RETURNING e.row_id
      `,
        [table],
      ),
    )
    arrived.push(...rows.map((row) => row.row_id))
  }
  return arrived
}

export const countEdits = async (db: AgentDb): Promise<EditCounts> => {
  const { rows } = await db.transaction((tx) =>
    tx.query<{ state: EditState; n: number }>(`
      SELECT state, count(*)::int AS n
      FROM ps_gis.geometry_edits
      GROUP BY state
    `),
  )
  const counts: EditCounts = { pending: 0, sent: 0, rejected: 0 }
  for (const row of rows) counts[row.state] = row.n
  return counts
}
