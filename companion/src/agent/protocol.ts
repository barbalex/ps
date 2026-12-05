/**
 * The agent's small local protocol — local-postgis-sync-proposal.md, §6: the
 * window is a client of the agent, and holds no database access. The agent
 * runs in a process of its own; the Electron main process (src/main/) starts
 * it with a channel and speaks the protocol on it, and the window shows what
 * comes back.
 *
 * The messages are JSON, in both directions:
 *
 * - a command: `{ id, command }` — `status`, `pause`, `resume` or `stop`.
 *   Nothing else is a command, and nothing in a message is ever evaluated:
 *   the agent does what the command names, and that is all a channel can
 *   make it do.
 * - the answer: `{ id, ok: true, result }` or `{ id, ok: false, error }`.
 * - an event: `{ event: 'status', status }` whenever the status changed, and
 *   `{ event: 'fatal', error }` right before the agent dies of a failed
 *   start — so the parent knows why, and does not start it again. With
 *   `cause: 'signed-out'` when it dies because the sign-in ended: then
 *   starting again is no use either, until the user signs in.
 * - an ask: `{ ask: { id, what } }` — `session` or `token`. The parent holds
 *   the device credential (src/main/identity.ts); the agent only ever has the
 *   hour's token, and asks for a new one with this. The parent answers
 *   `{ told: { id, ok: true, result } }` or
 *   `{ told: { id, ok: false, error, cause? } }`.
 *
 * The transport is the caller's (control.ts): a channel a parent process
 * opened, or nothing when the agent runs as a script. This file reads
 * nothing of the process, so the window can take its types.
 */

/** what the agent asks of its parent; nothing else is an ask */
export type AskWhat = 'session' | 'token'

/** the parent's answer to an ask */
export type ToldResult =
  | { ok: true; result: unknown }
  | { ok: false; error: string; cause?: 'signed-out' }

export type Ask = { ask: { id: number; what: AskWhat } }
export type Told = { told: { id: number } & ToldResult }

/** who is signed in — the session the parent hands the agent */
export type AgentUser = { id: string; email: string; name: string }

/** what the agent reports every round (status.json), and whenever it changed */
export type AgentStatus = {
  pid: number
  startedAt: string
  dataDir: string
  port: number
  /** the sync is paused: no shapes are read and no edits sent — the database and the socket stay */
  paused: boolean
  /** whose data the database holds */
  user: AgentUser
  sync: {
    stages: number
    appliedStages: number
    applied: boolean
    upToDate: boolean
    errors: number
    lastError: string | null
    restarts: number
    retryAt: number | null
  }
  gate: {
    waitingSince: number | null
    failures: number
    lastFailure: string | null
  }
  /** the last reconciliation with the server's scope: null until the first ran */
  scope: {
    at: string
    pruned: {
      projects: number
      subprojects: number
      places: number
    } | null
    error?: string
  } | null
  edits: {
    pending: number
    sent: number
    rejected: number
  }
  connections: {
    activeConnections: number
    queuedQueries: number
    maxConnections: number
  }
}

const is = {
  object: (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null,
  number: (value: unknown): value is number => typeof value === 'number',
  boolean: (value: unknown): value is boolean => typeof value === 'boolean',
  text: (value: unknown): value is string => typeof value === 'string',
  textOrNull: (value: unknown): value is string | null =>
    typeof value === 'string' || value === null,
  numberOrNull: (value: unknown): value is number | null =>
    typeof value === 'number' || value === null,
}

/**
 * Whether a value is a status as the agent reports one — checked field by
 * field before anything shows it: the window renders it, and a field that
 * is not there would end in a blank page.
 */
export const isAgentStatus = (value: unknown): value is AgentStatus => {
  if (
    !is.object(value) ||
    !is.number(value.pid) ||
    !is.text(value.startedAt) ||
    !is.text(value.dataDir) ||
    !is.number(value.port) ||
    !is.boolean(value.paused) ||
    !is.object(value.user) ||
    !is.text(value.user.id) ||
    !is.text(value.user.email) ||
    !is.text(value.user.name) ||
    !is.object(value.sync) ||
    !is.object(value.gate) ||
    !(value.scope === null || is.object(value.scope)) ||
    !is.object(value.edits) ||
    !is.object(value.connections)
  ) {
    return false
  }
  const { sync, gate, scope, edits, connections } = value
  return (
    is.number(sync.stages) &&
    is.number(sync.appliedStages) &&
    is.boolean(sync.applied) &&
    is.boolean(sync.upToDate) &&
    is.number(sync.errors) &&
    is.textOrNull(sync.lastError) &&
    is.number(sync.restarts) &&
    is.numberOrNull(sync.retryAt) &&
    is.numberOrNull(gate.waitingSince) &&
    is.number(gate.failures) &&
    is.textOrNull(gate.lastFailure) &&
    (scope === null ||
      (is.text(scope.at) &&
        (scope.pruned === null ||
          (is.object(scope.pruned) &&
            is.number(scope.pruned.projects) &&
            is.number(scope.pruned.subprojects) &&
            is.number(scope.pruned.places))) &&
        (scope.error === undefined || is.text(scope.error)))) &&
    is.number(edits.pending) &&
    is.number(edits.sent) &&
    is.number(edits.rejected) &&
    is.number(connections.activeConnections) &&
    is.number(connections.queuedQueries) &&
    is.number(connections.maxConnections)
  )
}

/** the session as the parent hands it over */
export const userOf = (value: unknown): AgentUser | null => {
  if (!is.object(value) || !is.text(value.id) || !is.text(value.email)) {
    return null
  }
  return { id: value.id, email: value.email, name: is.text(value.name) ? value.name : '' }
}

/** what a parent sends: one of four commands, under an id the answer repeats */
export type Command =
  | { id: number; command: 'status' }
  | { id: number; command: 'pause' }
  | { id: number; command: 'resume' }
  | { id: number; command: 'stop' }

export type Answer =
  | { id: number; ok: true; result?: unknown }
  | { id: number; ok: false; error: string }

export type Event =
  | { event: 'status'; status: AgentStatus }
  | { event: 'fatal'; error: string; cause?: 'signed-out' }

export type ToParent = Answer | Event | Ask
export type ToAgent = Command | Told

const commands = new Set(['status', 'pause', 'resume', 'stop'])

/** a value for an error message: short, and a string whatever it was — or "?" where it has none */
const say = (value: unknown) => {
  let text: string
  try {
    text = String(value)
  } catch {
    text = '?'
  }
  return text.slice(0, 80)
}

const isId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value)

/**
 * An ask as the parent reads one off the channel: its id and what is asked.
 * Null for anything else — a message that is no ask, or one that asks
 * something there is not.
 */
export const askOf = (value: unknown): { id: number; what: AskWhat } | null => {
  if (!is.object(value) || !is.object(value.ask)) return null
  const { id, what } = value.ask
  if (!isId(id) || (what !== 'session' && what !== 'token')) return null
  return { id, what }
}

/**
 * The parent's answer to an ask, as the agent reads it: the id it was asked
 * under, and what was said. Null for anything else — the agent waits on for
 * a message that is no answer.
 */
export const tellOf = (
  value: unknown,
): { id: number; told: ToldResult } | null => {
  if (!is.object(value) || !is.object(value.told)) return null
  const told = value.told
  if (!isId(told.id) || !is.boolean(told.ok)) return null
  if (told.ok) return { id: told.id, told: { ok: true, result: told.result } }
  if (!is.text(told.error)) return null
  return {
    id: told.id,
    told:
      told.cause === 'signed-out' ?
        { ok: false, error: told.error, cause: 'signed-out' }
      : { ok: false, error: told.error },
  }
}

/**
 * Reads a command off the channel. Throws on anything else — a message that
 * is no object, one without a whole number for its id, a command that is
 * not one of the four. The caller answers with the id where there is one.
 */
export const parseCommand = (value: unknown): Command => {
  if (typeof value !== 'object' || value === null) {
    throw new Error(`a message that is no command: ${say(value)}`)
  }
  const { id, command } = value as Record<string, unknown>
  if (typeof id !== 'number' || !Number.isInteger(id)) {
    throw new Error(`a command without an id: ${say(value)}`)
  }
  if (typeof command !== 'string' || !commands.has(command)) {
    throw new Error(`unknown command: ${say(command)}`)
  }
  return { id, command } as Command
}

/** the id of a message that has one, to answer a command that was refused */
export const idOf = (value: unknown): number | null => {
  const id = (value as { id?: unknown } | null)?.id
  return typeof id === 'number' && Number.isInteger(id) ? id : null
}

/** what went wrong, as text */
export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)
