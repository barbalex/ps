import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * What the sync library needs of the shape service, for a test: every table
 * is a shape. A first request gets the table's snapshot, a later one what
 * was pushed since its offset — or it waits for that — and every answer ends
 * up to date. The service of the development stack answers the same way,
 * with more around it.
 */
export type Message = {
  key?: string
  value?: Record<string, unknown>
  headers: Record<string, unknown>
}

/** what a test has the service report to a table's next request, in order */
export type Change =
  | {
      type: 'insert' | 'update' | 'delete'
      /** `"public"."table"/` and the primary key as JSON */
      key: string
      value?: Record<string, unknown>
      /** the row's tags as the service sends them with the change */
      tags?: string[]
      removed?: string[]
      active?: boolean[]
      /** what the service sends after a move-in, besides the log: without an lsn */
      moveIn?: boolean
      /** a row of a snapshot read anew on a resumed stream: without an lsn too */
      noLsn?: boolean
    }
  | { type: 'move-out' | 'move-in'; patterns: { pos: number; value: string }[] }
  | { type: 'must-refetch' }

export type ShapeService = {
  url: string
  /** a table, and the types of its columns as the service names them */
  addTable(table: string, schema: Record<string, unknown>): void
  /** the rows a first request of the table holds: its snapshot */
  setSnapshot(table: string, messages: Message[]): void
  /** what the service reports to the table's next request; a change gets an lsn */
  push(table: string, ...changes: Change[]): void
  /** the table's stream answers nothing until it is released: it stays behind */
  hold(table: string): void
  release(table: string): void
  /**
   * The table's shape is refused from now on, as the server refuses a request
   * that is not what its shape definitions allow: 403, with the body the
   * auth server sends (backend/auth/server.mjs)
   */
  refuse(table: string): void
  /** how many requests of the table's shape the service had */
  requests(table: string): number
  close(): Promise<void>
}

type Waiter = {
  request: IncomingMessage
  response: ServerResponse
  timer: ReturnType<typeof setTimeout>
  wake: () => void
}

type Table = {
  schema: Record<string, unknown>
  snapshot: Message[]
  /** what was pushed and not read yet: each with its lsn */
  log: Message[]
  /** the requests waiting for a change */
  waiters: Set<Waiter>
  /** the lsn the table's stream last reported up to date with */
  reported: bigint
}

/** the key of a row, as the service writes it */
export const keyOf = (table: string, id: string) =>
  `"public"."${table}"/${JSON.stringify(id)}`

/** a row's message as a snapshot holds it: an insert with the row's tags */
export const row = (
  table: string,
  id: string,
  value: Record<string, unknown>,
  tags: string[],
  active: boolean[] = tags.map(() => true),
): Message => ({
  key: keyOf(table, id),
  value: { id, ...value },
  headers: { operation: 'insert', tags, active_conditions: active },
})

export const startShapeService = async (): Promise<ShapeService> => {
  const tables = new Map<string, Table>()
  const held = new Set<string>()
  const refused = new Set<string>()
  const asked = new Map<string, number>()
  /** the requests of held tables: answered when they are released */
  const paused = new Map<string, [IncomingMessage, ServerResponse][]>()
  let lsn = 100n
  // every answer's own: the client takes a repeated one for a replayed cache
  let cursor = 0

  const serve = (
    table: Table,
    name: string,
    request: IncomingMessage,
    response: ServerResponse,
  ) => {
    const url = new URL(request.url ?? '/', 'http://shape.test')
    const offset = url.searchParams.get('offset')
    const first = offset === null || offset === '-1'
    const read = first ? 0 : Number(offset.slice(offset.indexOf('_') + 1))

    const answer = (waiting?: Waiter) => {
      if (waiting) table.waiters.delete(waiting)
      const messages =
        first ? [...table.snapshot, ...table.log] : table.log.slice(read)
      table.reported = lsn
      response.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'electric-handle': `handle-${name}`,
        'electric-cursor': String(cursor++),
        'electric-offset': `${lsn}_${table.log.length}`,
        'electric-schema': JSON.stringify(table.schema),
      })
      response.end(
        JSON.stringify([
          ...messages,
          {
            headers: {
              control: 'up-to-date',
              global_last_seen_lsn: lsn.toString(),
            },
          },
        ]),
      )
    }
    // what was pushed since the offset, or a position the stream has not reported yet
    if (first || table.log.length > read || table.reported < lsn)
      return answer()

    // nothing new: wait for a change, or say after a moment that all is up to date
    const waiting: Waiter = {
      request,
      response,
      timer: setTimeout(() => answer(waiting), 500),
      wake: () => answer(waiting),
    }
    table.waiters.add(waiting)
    response.on('close', () => {
      clearTimeout(waiting.timer)
      table.waiters.delete(waiting)
    })
  }

  const server: Server = createServer((request, response) => {
    const name =
      new URL(request.url ?? '/', 'http://shape.test').searchParams.get(
        'table',
      ) ?? ''
    const table = tables.get(name)
    if (!table) {
      response.writeHead(404).end()
      return
    }
    asked.set(name, (asked.get(name) ?? 0) + 1)
    if (refused.has(name)) {
      response.writeHead(403, {
        'content-type': 'application/json; charset=utf-8',
      })
      response.end(JSON.stringify({ error: 'FORBIDDEN' }))
      return
    }
    if (held.has(name)) {
      const waiting = paused.get(name) ?? []
      waiting.push([request, response])
      paused.set(name, waiting)
      return
    }
    serve(table, name, request, response)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo

  return {
    url: `http://127.0.0.1:${port}/v1/shape`,
    addTable(name, schema) {
      tables.set(name, {
        schema,
        snapshot: [],
        log: [],
        waiters: new Set(),
        reported: -1n,
      })
    },
    setSnapshot(name, messages) {
      tables.get(name)!.snapshot = messages
    },
    push(name, ...changes) {
      const table = tables.get(name)!
      for (const change of changes) {
        lsn += 1n
        switch (change.type) {
          case 'must-refetch': {
            table.log.push({ headers: { control: 'must-refetch' } })
            // what the table holds now is what a new client reads first
            table.log.push(...table.snapshot)
            continue
          }
          case 'move-out':
          case 'move-in': {
            table.log.push({
              headers: {
                event: change.type,
                patterns: change.patterns,
                txids: [1],
              },
            })
            continue
          }
        }
        table.log.push({
          key: change.key,
          value: change.value,
          headers: {
            operation: change.type,
            ...((change.moveIn ?? change.noLsn) ? {} : { lsn: lsn.toString() }),
            txids: [1],
            ...(change.moveIn ? { is_move_in: true } : {}),
            ...(change.tags === undefined ? {} : { tags: change.tags }),
            ...(change.removed === undefined ?
              {}
            : { removed_tags: change.removed }),
            ...(change.active === undefined ?
              {}
            : { active_conditions: change.active }),
          },
        })
      }
      for (const other of tables.values()) {
        for (const waiter of [...other.waiters]) waiter.wake()
      }
    },
    // a held table's requests wait: its stream stays behind, as one does
    // while the service has nothing to tell it
    hold: (name) => {
      held.add(name)
      // a request waiting for a change waits for the release instead
      const waiting = paused.get(name) ?? []
      for (const waiter of [...tables.get(name)!.waiters]) {
        clearTimeout(waiter.timer)
        tables.get(name)!.waiters.delete(waiter)
        waiting.push([waiter.request, waiter.response])
      }
      paused.set(name, waiting)
    },
    release(name) {
      held.delete(name)
      // a request whose stream went away in the meantime is not answered
      for (const [request, response] of paused.get(name) ?? []) {
        if (!response.destroyed)
          serve(tables.get(name)!, name, request, response)
      }
      paused.delete(name)
    },
    refuse: (name) => {
      refused.add(name)
    },
    requests: (name) => asked.get(name) ?? 0,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
