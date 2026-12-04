import type { PGlite, Transaction } from '@electric-sql/pglite'
import type { ShapeToTableOptions } from '@electric-sql/pglite-sync'

import { clearForRefetch } from './syncRefetch.ts'

/**
 * A row that leaves one of the app's shapes — deleted on the server, moved
 * out of the user's reach, a role revoked — and the delete it becomes.
 *
 * The sync service reports a departure in a shape whose where selects
 * through a subquery as an event, `move-out`, without a key: it names the
 * tag the row left on. pglite-sync applies no message without one, so the
 * event was dropped, and a row deleted on the server stayed locally for
 * good (local-postgis-sync-proposal.md, §4). The web app asked the server
 * for its scope and deleted the rest (reconcileSyncScope.ts) — projects,
 * subprojects and places, every ten minutes.
 *
 * The service sends all there is to know: every change of a row carries its
 * tags, and the event names the one that went. So this file keeps them:
 *
 * - a tag names a condition of the shape's where and the group through which
 *   the row satisfies it — `793afe5e…` for a place in its shape; a user's
 *   tags are `1//`, `/61b3829e…/` and `//61b3829e…/`: the where has three
 *   branches, a tag's parts between the slashes are the branches, an empty
 *   one a branch the tag takes no part in.
 * - `active_conditions` says which branches hold the row. It is in the shape
 *   as long as one of its tags has every branch it takes part in active.
 * - `move-out` takes a branch away from every row whose tag names the value
 *   there; `move-in` gives it back.
 *
 * The rows left without a branch go from their table in the transaction of
 * the library's next commit, after what it applied of the batch — in the
 * order of their shape's stream, and not at all when the stream shows the
 * row back in the shape before then: a new client replays the shape's whole
 * log, where a row that left and came back is move-out, move-in, insert.
 * A user who loses one role and keeps another stays.
 *
 * A departure waits for every change of its shape that the stream delivered
 * before it: the library holds a change back until every stream of the stage
 * is past it, and an insert applied after its row's departure would bring
 * the row back for good.
 *
 * The delete runs with the referential triggers suspended, as a re-read of
 * a shape does (syncRefetch.ts). A row that leaves the user's scope is not
 * deleted on the server, and a row still in scope may refer to it: a plain
 * delete failed the commit on such a key, or took rows along that are still
 * in scope through a cascade. So every row leaves when its own shape says
 * so, and what refers to it stays.
 *
 * The tags are kept in memory and in ps_sync.shape_tags, written in the
 * transaction that applies the messages they came with: rows and tags
 * commit together or not at all, and a database that is opened again starts
 * from what was committed.
 *
 * Rows can also leave outside the sync's own commits: the scope
 * reconciliations (reconcileSyncScope.ts, the agent's scope.ts) stay as a
 * safety net for a row that stayed nevertheless. They hand what they deleted
 * to forget, which drops the tags with the rows.
 *
 * The desktop companion mirrors and uses this file too (`npm run sync-sql`),
 * so it imports nothing of the browser. scripts/patch-pglite-sync.mjs gives
 * the library the two hooks this hands to syncShapesToTables.
 */

/** what the sync service sends, as far as this file reads it */
export type SyncMessage = {
  /** the shape's name, which pglite-sync gives the message: its table */
  shape?: string
  /** `"schema"."table"/` and the primary key as JSON */
  key?: string
  headers: {
    operation?: 'insert' | 'update' | 'delete'
    control?: string
    event?: string
    /** what the library orders a change by, and holds it back by */
    lsn?: string
    last?: boolean
    global_last_seen_lsn?: string
    is_move_in?: boolean
    tags?: string[]
    removed_tags?: string[]
    active_conditions?: boolean[]
    patterns?: { pos: number; value: string }[]
  }
}

/** the hooks the repository's patch of pglite-sync calls */
export type SyncHooks = {
  /** a batch when it arrives, before the library buffers it */
  onMessages: (messages: SyncMessage[]) => SyncMessage[]
  /**
   * The messages a commit applied, inside that commit's transaction: by
   * shape, every one of them, in the order the library applied them.
   */
  onApplied: (
    tx: Transaction,
    applied: Map<string, SyncMessage[]>,
  ) => Promise<void>
}

export type MoveOuts = SyncHooks & {
  /**
   * The tags as last committed. A commit that failed leaves the memory
   * ahead of the table; the stream is read again from the offset that was
   * committed, and this is what it should meet.
   */
  reload: () => Promise<void>
  /**
   * Forgets the rows a table no longer holds, with their tags — in the
   * transaction that deleted them. Without names: every shape.
   */
  forget: (tx: Transaction, shapes?: readonly string[]) => Promise<void>
}

/** the hooks by the database they run in */
const running = new WeakMap<object, MoveOuts>()

/** the hooks a database syncs with; none before its first startMoveOuts */
export const moveOutsOf = (db: object): MoveOuts | undefined => running.get(db)

type Shapes = Record<
  string,
  Pick<ShapeToTableOptions, 'table' | 'schema' | 'primaryKey'>
>

/** a row's tags, as the service sends them with its changes */
type RowTags = {
  tags: string[]
  /** which branches hold the row; null where the service names none */
  active: boolean[] | null
}

/** what changes in the table: the row's tags, or — without them — the row */
type Write = {
  shape: string
  key: string
  tags?: string[]
  active?: boolean[] | null
}

/**
 * What a change or an event left to write: the row's entry for as long as it
 * is the row's entry — and none once the row left since, or got another.
 */
type Pending = { shape: string; key: string; state?: RowTags }

/** a move event's: the value that went or came, in the branch at `pos` */
type Pattern = { pos: number; value: string }

/** a row that left its shape: to go once what came before it is applied, by its primary key */
type Departure = { key: string; value: Record<string, unknown>; after: number }

/** the delete of the rows of one table, by primary key */
type Delete = { sql: string }

/** one persistent subscription key per stage, for live updates across reloads */
export const stageKey = (index: number) => `ps-sync-stage-${index + 1}`

const tagTable = `
  CREATE SCHEMA IF NOT EXISTS ps_sync;
  CREATE TABLE IF NOT EXISTS ps_sync.shape_tags (
    shape text NOT NULL,
    key text NOT NULL,
    tags text[] NOT NULL,
    active boolean[],
    PRIMARY KEY (shape, key)
  );
`

const quote = (identifier: string) => `"${identifier.replaceAll('"', '""')}"`

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

const isBooleanArray = (value: unknown): value is boolean[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'boolean')

/**
 * The row's primary key as the service writes it into the key:
 * `"public"."places"/"018e03f8-…"`, a composite one as a JSON array.
 */
export const keyPart = (key: string): unknown => {
  let quoted = false
  for (let index = 0; index < key.length; index++) {
    const char = key[index]
    if (char === '"') quoted = !quoted
    else if (char === '/' && !quoted) return JSON.parse(key.slice(index + 1))
  }
  throw new Error(`sync: a key without its value: ${key}`)
}

const exists = async (db: Pick<PGlite, 'query'>, name: string) =>
  (
    await db.query<{ oid: string | null }>(
      `SELECT to_regclass($1)::text AS oid`,
      [name],
    )
  ).rows[0]?.oid != null

/**
 * The tags table — and, for a database from before it, a new download.
 *
 * A row's tags travel only with its own changes. A local database that
 * predates the table holds rows whose tags it can never learn, and a row
 * that leaves its shape would stay for good. So once: the synced rows go,
 * and the subscriptions with them, and everything is read anew as on a
 * first run. What is the device's own stays, except the parked rows, which
 * are synced rows too.
 */
const prepare = async (
  db: Pick<PGlite, 'query' | 'exec' | 'transaction'>,
  shapes: Shapes,
) => {
  if (await exists(db, 'ps_sync.shape_tags')) return
  await db.transaction(async (tx) => {
    await tx.exec('SET LOCAL electric.syncing = true')
    // what refers to the rows stays: it is read anew with them
    for (const { table, schema } of Object.values(shapes)) {
      await clearForRefetch(tx, table, schema)
    }
    if (await exists(tx, 'electric.subscriptions_metadata')) {
      await tx.query(
        `DELETE FROM electric.subscriptions_metadata WHERE key LIKE $1`,
        [`${stageKey(0).slice(0, -1)}%`],
      )
    }
    if (await exists(tx, '_ps_sync_parked'))
      await tx.exec('DELETE FROM _ps_sync_parked')
    await tx.exec(tagTable)
  })
}

/**
 * A statement per shape that deletes rows by primary key, with the columns
 * typed as the database has them. A table of which the catalog does not
 * know a key column gets none.
 */
const deletesOf = async (
  db: Pick<PGlite, 'query'>,
  shapes: Shapes,
): Promise<Map<string, Delete>> => {
  const tables = [
    ...new Set(
      Object.values(shapes).map(({ table, schema }) => [
        schema ?? 'public',
        table,
      ]),
    ),
  ]
  const { rows } = await db.query<{
    schema: string
    table: string
    column: string
    type: string
  }>(
    `SELECT n.nspname AS schema, c.relname AS "table", a.attname AS "column",
       format_type(a.atttypid, a.atttypmod) AS type
     FROM pg_attribute a
     JOIN pg_class c ON c.oid = a.attrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE (n.nspname, c.relname) IN (
             SELECT t.schema, t."table"
             FROM jsonb_to_recordset($1::jsonb) AS t(schema text, "table" text))
       AND a.attname = ANY($2::text[])`,
    [
      JSON.stringify(tables.map(([schema, table]) => ({ schema, table }))),
      [
        ...new Set(
          Object.values(shapes).flatMap(({ primaryKey }) => primaryKey),
        ),
      ],
    ],
  )
  const types = new Map(
    rows.map((row) => [`${row.schema}.${row.table}.${row.column}`, row.type]),
  )
  const deletes = new Map<string, Delete>()
  for (const [name, { table, schema = 'public', primaryKey }] of Object.entries(
    shapes,
  )) {
    const typesOfKey = primaryKey.map((column) =>
      types.get(`${schema}.${table}.${column}`),
    )
    if (typesOfKey.some((type) => type === undefined)) continue
    deletes.set(name, {
      sql: `DELETE FROM ${quote(schema)}.${quote(table)} AS t
            USING jsonb_to_recordset($1::jsonb) AS x(${primaryKey
              .map((column, index) => `${quote(column)} ${typesOfKey[index]}`)
              .join(', ')})
            WHERE ${primaryKey
              .map((column) => `t.${quote(column)} = x.${quote(column)}`)
              .join(' AND ')}`,
    })
  }
  return deletes
}

/** whether one of the row's tags has every branch it takes part in active */
const inShape = ({ tags, active }: RowTags) =>
  tags.some((tag) =>
    tag
      .split('/')
      .every(
        (value, pos) => value === '' || active === null || active[pos] === true,
      ),
  )

/**
 * Keeps the tags of the shapes' rows and takes the rows that leave out of
 * their tables.
 *
 * Call it once per database, before the first syncShapesToTables, and pass
 * its hooks to every one — the browser's stages, and the agent's. `shapes`
 * is every shape the database syncs, also those a run leaves out: a new
 * download clears them all.
 */
export const startMoveOuts = async (
  db: Pick<PGlite, 'query' | 'exec' | 'transaction'>,
  shapes: Shapes,
): Promise<MoveOuts> => {
  await prepare(db, shapes)
  const deletes = await deletesOf(db, shapes)

  /** the rows of every shape that carries tags, by key */
  const rows = new Map<string, Map<string, RowTags>>()
  /** what a message changes in the table, written when the library applies it */
  const journal = new WeakMap<object, Pending[]>()
  /** what the events changed in rows that stay: written with the next commit */
  let attached: Pending[] = []
  /** shapes a must-refetch arrived for: their tags go with the rows the commit truncates */
  const truncating = new Set<string>()
  /** per shape, in the order the events came: the rows that left and go with its next commit */
  const departures = new Map<string, Map<string, Departure>>()

  // What the library holds back, and what it drops, read as it reads it: a
  // change is dropped whose lsn is not newer than the newest its shape's
  // stream delivered whole, and held back until every stream of the stage is
  // past it. tests/companionParity.test.ts holds the library to these lines.
  const complete = new Map<string, bigint>()
  /** the changes the library still holds, by the order they arrived in */
  const held = new Map<string, Map<object, number>>()
  let sequence = 0
  const lastSequence = new Map<string, number>()

  const tableOf = (shape: string) => {
    let table = rows.get(shape)
    if (!table) rows.set(shape, (table = new Map()))
    return table
  }

  // a read, in no transaction of its own: one begun while a commit of the
  // sync was still open would end that commit. The read may join it and see
  // what it has not committed yet — harmless, the stream is read again from
  // the offset that was
  const load = async () => {
    const stored = await db.query<{
      shape: string
      key: string
      tags: string[]
      active: boolean[] | null
    }>(`SELECT shape, key, tags, active FROM ps_sync.shape_tags`)
    rows.clear()
    attached = []
    truncating.clear()
    departures.clear()
    held.clear()
    for (const { shape, key, tags, active } of stored.rows) {
      if (!(shape in shapes) || !isStringArray(tags)) continue
      tableOf(shape).set(key, {
        tags,
        active: isBooleanArray(active) ? active : null,
      })
    }
  }
  await load()

  const note = (message: object, pending: Pending) =>
    journal.set(message, [...(journal.get(message) ?? []), pending])

  /**
   * What the table keeps of a pending change when the library applies it: a
   * delete for a deleted row, or one that left since; nothing for a row that
   * got another entry since — that entry's change writes it; else the row's
   * entry as it is now.
   */
  const writeOf = ({ shape, key, state }: Pending): Write | undefined => {
    const entry = state === undefined ? undefined : rows.get(shape)?.get(key)
    if (state === undefined || entry === undefined) return { shape, key }
    if (entry !== state) return undefined
    return {
      shape,
      key,
      tags: [...entry.tags],
      active: entry.active && [...entry.active],
    }
  }

  /** the primary key of a row, as the service writes it into the key */
  const primaryKeyValue = (shape: string, key: string) => {
    const part = keyPart(key)
    const primaryKey = shapes[shape]!.primaryKey
    return primaryKey.length === 1 ?
        { [primaryKey[0]!]: part }
      : Object.fromEntries(
          primaryKey.map((column, index) => [
            column,
            (part as unknown[])[index],
          ]),
        )
  }

  /** a row's tags as its change gives them */
  const learn = (
    shape: string,
    key: string,
    headers: SyncMessage['headers'],
    message: object,
  ) => {
    const table = tableOf(shape)
    if (headers.operation === 'delete') {
      if (table.delete(key)) note(message, { shape, key })
      return
    }
    const {
      tags,
      removed_tags: removed,
      active_conditions: conditions,
    } = headers
    if (tags === undefined && removed === undefined) return
    const state = table.get(key) ?? { tags: [], active: null }
    if (isStringArray(tags)) {
      for (const tag of tags)
        if (!state.tags.includes(tag)) state.tags.push(tag)
    }
    if (isStringArray(removed)) {
      state.tags = state.tags.filter((tag) => !removed.includes(tag))
    }
    if (isBooleanArray(conditions)) state.active = [...conditions]
    table.set(key, state)
    note(message, { shape, key, state })
    // the stream shows the row in the shape again: it does not go
    if (inShape(state)) departures.get(shape)?.delete(key)
  }

  /** whether a tag names the value in the pattern's branch */
  const names = (tag: string, { pos, value }: Pattern) =>
    tag.split('/')[pos] === value

  const patternsOf = (headers: SyncMessage['headers']): Pattern[] =>
    Array.isArray(headers.patterns) ?
      headers.patterns.filter(
        (pattern) =>
          typeof pattern?.pos === 'number' &&
          typeof pattern?.value === 'string',
      )
    : []

  const moveOut = (shape: string, patterns: Pattern[]) => {
    const table = rows.get(shape)
    if (!table) return
    let left: Map<string, Departure> | undefined
    for (const [key, state] of table) {
      let touched = false
      for (const pattern of patterns) {
        const naming = state.tags.filter((tag) => names(tag, pattern))
        if (naming.length === 0) continue
        touched = true
        if (state.active === null) {
          // one branch: the tags that went, went
          state.tags = state.tags.filter((tag) => !naming.includes(tag))
        } else if (pattern.pos < state.active.length) {
          state.active[pattern.pos] = false
        }
      }
      if (!touched) continue
      if (inShape(state)) {
        attached.push({ shape, key, state })
        continue
      }
      table.delete(key)
      left ??= new Map()
      left.set(key, {
        key,
        value: primaryKeyValue(shape, key),
        after: lastSequence.get(shape) ?? 0,
      })
    }
    if (left) {
      // after those that left before and wait still
      const waiting = departures.get(shape) ?? new Map<string, Departure>()
      for (const [key, departure] of left) waiting.set(key, departure)
      departures.set(shape, waiting)
    }
  }

  const moveIn = (shape: string, patterns: Pattern[]) => {
    const table = rows.get(shape)
    if (!table) return
    for (const pattern of patterns) {
      for (const [key, state] of table) {
        if (state.active === null || pattern.pos >= state.active.length)
          continue
        if (!state.tags.some((tag) => names(tag, pattern))) continue
        state.active[pattern.pos] = true
        attached.push({ shape, key, state })
      }
    }
  }

  const onMessages = (messages: SyncMessage[]): SyncMessage[] => {
    for (const message of messages) {
      const { shape, headers } = message
      if (shape === undefined || !(shape in shapes)) continue
      if (headers.event !== undefined) {
        const patterns = patternsOf(headers)
        if (headers.event === 'move-out') moveOut(shape, patterns)
        else if (headers.event === 'move-in') moveIn(shape, patterns)
        continue
      }
      if (headers.control !== undefined) {
        if (headers.control === 'must-refetch') {
          // the rows are read anew, and their tags with them; what the
          // library held for the shape is gone
          rows.delete(shape)
          departures.delete(shape)
          truncating.add(shape)
          attached = attached.filter((write) => write.shape !== shape)
          complete.set(shape, -1n)
          held.get(shape)?.clear()
        } else if (headers.control === 'up-to-date') {
          const seen = BigInt(headers.global_last_seen_lsn as string)
          if (seen > (complete.get(shape) ?? -1n)) complete.set(shape, seen)
        }
        continue
      }
      if (message.key === undefined) continue
      const lsn = typeof headers.lsn === 'string' ? BigInt(headers.lsn) : 0n
      lastSequence.set(shape, sequence + 1)
      if (headers.is_move_in === true || lsn > (complete.get(shape) ?? -1n)) {
        let changes = held.get(shape)
        if (!changes) held.set(shape, (changes = new Map()))
        changes.set(message, ++sequence)
      } else {
        // dropped by the library: it was applied on an earlier line
        sequence += 1
      }
      if (headers.last === true) complete.set(shape, lsn)
      learn(shape, message.key, headers, message)
    }
    return messages
  }

  const onApplied = async (
    tx: Transaction,
    applied: Map<string, SyncMessage[]>,
  ) => {
    const writes: Write[] = []
    const truncated: string[] = []
    for (const shape of truncating) {
      if (!applied.has(shape)) continue
      truncating.delete(shape)
      truncated.push(shape)
    }
    for (const [shape, messages] of applied) {
      const changes = held.get(shape)
      for (const message of messages) {
        changes?.delete(message)
        for (const pending of journal.get(message) ?? []) {
          const write = writeOf(pending)
          if (write) writes.push(write)
        }
      }
    }

    /** the rows that left, by shape: after every change of their shape that came before them */
    const gone = new Map<string, Departure[]>()
    for (const shape of applied.keys()) {
      const waiting = departures.get(shape)
      if (!waiting || waiting.size === 0) continue
      const oldest = Math.min(...(held.get(shape)?.values() ?? []))
      const due: Departure[] = []
      for (const [key, departure] of waiting) {
        if (departure.after >= oldest) break
        due.push(departure)
        waiting.delete(key)
      }
      if (waiting.size === 0) departures.delete(shape)
      if (due.length === 0 || !deletes.has(shape)) continue
      gone.set(shape, due)
      for (const { key } of due) writes.push({ shape, key })
    }
    // last: they are the newest
    for (const pending of attached) {
      const write = writeOf(pending)
      if (write) writes.push(write)
    }
    attached = []
    if (truncated.length === 0 && writes.length === 0 && gone.size === 0) return

    if (gone.size > 0) {
      // The referential triggers are suspended for these statements
      // (syncRefetch.ts): what refers to the rows stays, and so does a row
      // still in scope that a cascade would have taken along.
      await tx.exec('SET LOCAL session_replication_role = replica')
      for (const [shape, left] of gone) {
        await tx.query(deletes.get(shape)!.sql, [
          JSON.stringify(left.map((row) => row.value)),
        ])
      }
      await tx.exec('SET LOCAL session_replication_role = origin')
    }

    /** what a later message made of a row overwrites what an earlier one did */
    const last = new Map<string, Write>()
    for (const write of writes)
      last.set(`${write.shape}\u0000${write.key}`, write)
    const removed = [...last.values()].filter(
      (write) => write.tags === undefined,
    )
    const kept = [...last.values()].filter((write) => write.tags !== undefined)

    if (truncated.length > 0) {
      await tx.query(
        `DELETE FROM ps_sync.shape_tags WHERE shape = ANY($1::text[])`,
        [truncated],
      )
    }
    if (removed.length > 0) {
      await tx.query(
        `DELETE FROM ps_sync.shape_tags s
         USING jsonb_to_recordset($1::jsonb) AS x(shape text, key text)
         WHERE s.shape = x.shape AND s.key = x.key`,
        [JSON.stringify(removed)],
      )
    }
    if (kept.length > 0) {
      await tx.query(
        `INSERT INTO ps_sync.shape_tags (shape, key, tags, active)
         SELECT shape, key, tags, active
         FROM jsonb_to_recordset($1::jsonb) AS x(shape text, key text, tags text[], active boolean[])
         ON CONFLICT (shape, key)
         DO UPDATE SET tags = EXCLUDED.tags, active = EXCLUDED.active`,
        [JSON.stringify(kept)],
      )
    }
  }

  const forget = async (
    tx: Transaction,
    names: readonly string[] = Object.keys(shapes),
  ) => {
    for (const shape of names) {
      const definition = shapes[shape]
      if (!definition) continue
      const { table, schema = 'public', primaryKey } = definition
      // the primary key as the service writes it into the key: the value,
      // or for more columns the array of them
      const value =
        primaryKey.length === 1 ?
          `to_jsonb(t.${quote(primaryKey[0]!)})`
        : `jsonb_build_array(${primaryKey.map((column) => `t.${quote(column)}`).join(', ')})`
      const { rows: gone } = await tx.query<{ key: string }>(
        `DELETE FROM ps_sync.shape_tags AS s
         WHERE s.shape = $1 AND NOT EXISTS (
           SELECT 1 FROM ${quote(schema)}.${quote(table)} AS t
           WHERE s.key = $2 || ${value}::text)
         RETURNING s.key`,
        [shape, `"${schema}"."${table}"/`],
      )
      const kept = rows.get(shape)
      const waiting = departures.get(shape)
      for (const { key } of gone) {
        kept?.delete(key)
        waiting?.delete(key)
      }
      if (gone.length > 0) {
        const left = new Set(gone.map(({ key }) => key))
        attached = attached.filter(
          (write) => write.shape !== shape || !left.has(write.key),
        )
      }
    }
  }

  const moveOuts: MoveOuts = { onMessages, onApplied, reload: load, forget }
  running.set(db, moveOuts)
  return moveOuts
}
