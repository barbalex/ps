/**
 * The agent's small local protocol — local-postgis-sync-proposal.md, §6: the
 * window is a client of the agent, and holds no database access. The agent
 * runs in a process of its own; the Electron main process (src/main/) starts
 * it with a channel and speaks the protocol on it, and the window shows what
 * comes back.
 *
 * The messages are JSON, in both directions:
 *
 * - a command: `{ id, command }` — `status`, `pause`, `resume`, `stop`,
 *   `overview`, `diagnostics`, `exportEdits` and `discardEdits`. Nothing
 *   else is a command, and nothing in a message is ever evaluated: the agent
 *   does what the command names, and that is all a channel can make it do.
 *   `discardEdits` takes the ids of edits, and `importEdits` the text of a
 *   file of kept edits — the two things a command takes from the window —,
 *   and nothing beside.
 * - the answer: `{ id, ok: true, result }` or `{ id, ok: false, error }`.
 * - an event: `{ event: 'status', status }` whenever the status changed, and
 *   `{ event: 'fatal', error }` right before the agent dies of a failed
 *   start — so the parent knows why, and does not start it again. With
 *   `cause: 'signed-out'` when it dies because the sign-in ended: then
 *   starting again is no use either, until the user signs in. And
 *   `{ event: 'report', report }` from the one run over a data directory
 *   (localData.ts), before it ends.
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
    /**
     * The shape the server refused, once one did — with 403, which it answers
     * only where a request is not what its shape definitions allow: this
     * companion is out of step with the server, and nothing is tried again
     * (sync.ts, Refusal). The window says "update needed".
     */
    refused: { table: string } | null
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
    (sync.refused === null ||
      (is.object(sync.refused) && is.text(sync.refused.table))) &&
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

/** what a parent sends: a command, under an id the answer repeats */
export type Command =
  | { id: number; command: 'status' }
  | { id: number; command: 'pause' }
  | { id: number; command: 'resume' }
  | { id: number; command: 'stop' }
  | { id: number; command: 'overview' }
  /** what the agent knows of its sync and its data: a diagnostics report's own part (Diagnostics) */
  | { id: number; command: 'diagnostics' }
  /** the edits that wait, as a file of kept edits holds them (keptEdits.ts) */
  | { id: number; command: 'exportEdits' }
  /** a file of kept edits' text: its edits are brought back */
  | { id: number; command: 'importEdits'; text: string }
  | { id: number; command: 'discardEdits'; ids: string[] }
  /** a project’s subprojects by name, and whether the GIS offers each (workingSet.ts) */
  | { id: number; command: 'subprojectsOf'; projectId: string }
  /**
   * The subprojects of a project the GIS offers from now on — null: all of
   * them. Written, and the layers brought in line, in one transaction
   * (workingSet.ts).
   */
  | {
      id: number
      command: 'chooseSubprojects'
      projectId: string
      subprojectIds: string[] | null
    }

/** the tables an edit of a geometry is of, and its states (edits.ts) — as the window names them */
export type EditTable = 'projects' | 'places' | 'actions' | 'checks'
export type EditState = 'pending' | 'sent' | 'rejected'

/** one edit of a row's geometry, as the outbox (ps_gis.geometry_edits) holds it */
export type EditView = {
  id: string
  table: EditTable
  rowId: string
  /** the row's name where its synced row is still there: null where it left the scope */
  label: string | null
  state: EditState
  /** the server's words, where it refused the edit */
  message: string | null
  createdAt: string
  sentAt: string | null
  /** the geometry the user drew, as GeoJSON text — to keep the work when the edit is discarded */
  geojson: string
}

/** a project of the local data, with how much of it is there — and how much of it the GIS offers */
export type ProjectView = {
  id: string
  name: string
  subprojects: number
  places: number
  /**
   * How many of its subprojects the GIS offers — null where the project is
   * not reduced, and every one is offered (the working set, workingSet.ts).
   */
  chosen: number | null
}

/**
 * A subproject of a project as the working set’s choice lists it
 * (workingSet.ts): by its name — in apflora a species —, with how many places
 * are its own, and whether the GIS offers it.
 */
export type SubprojectView = {
  id: string
  name: string
  places: number
  /** the GIS offers it: the project is not reduced, or the subproject is chosen */
  inGis: boolean
}

/** what choosing a project’s subprojects came to */
export type Chosen = {
  /** how many of the project’s subprojects the GIS offers now — null where it is whole again */
  chosen: number | null
  /** how many views went with the choice, and how many were made — the round that followed it */
  dropped: number
  created: number
}

/** a layer a GIS can load: a view of the gis schema, keyed as it says (fieldViews.ts) */
export type LayerView = {
  /** the view's name, in the gis schema */
  name: string
  /** the column that is the key — the view's first, which QGIS takes by itself */
  key: string
}

/** what the local data holds: answered by `overview`, and by the agent's one run over a data directory */
export type Overview = {
  /** whether there is a database at all */
  present: boolean
  /** the data directory's size, in bytes */
  bytes: number
  projects: ProjectView[]
  /** the edits, the newest first; at most MAX_LISTED_EDITS */
  edits: EditView[]
  /** the layers that exist, by name */
  layers: LayerView[]
}

/** the most edits one overview lists, and one discardEdits names */
export const MAX_LISTED_EDITS = 200

/** the kinds the sync's errors fall in (sync.ts) — so that a diagnostics report can count them */
export type ErrorKind = 'refused' | 'apply' | 'timeout' | 'other'
/** an error kind's count, and the last one's words */
export type ErrorCount = { count: number; last: string | null }

/**
 * What the agent read of its sync and its data for a diagnostics report
 * (diagnostics.ts) — local-postgis-sync-proposal.md, §10: "committed
 * cursors, … last successful apply and categorized errors". Positions and
 * counts: no row is in it, and no token. The versions and the state are the
 * main process's to add (src/main/diagnostics.ts).
 */
export type Diagnostics = {
  /** every subscription's shapes with the position its stream committed: a row per stage and shape */
  cursors: {
    /** the stage, as the sync subscribes it: ps-sync-stage-<n> */
    subscription: string
    /** the table the shape delivers */
    shape: string
    /** the shape's handle as the service gave it; null where none was committed */
    handle: string | null
    /** the offset the stream committed; null where none was */
    offset: string | null
    /** the last log position the subscription saw */
    lastLsn: string
  }[]
  /** when a commit of the server's changes was applied last; null where none was */
  lastAppliedAt: string | null
  /** the sync's errors by kind */
  errors: Record<ErrorKind, ErrorCount>
  /** the rows of every table a shape delivers */
  rows: { table: string; rows: number }[]
  edits: { pending: number; sent: number; rejected: number }
  /**
   * The projects of the working set that are reduced — each with how many of
   * its subprojects the GIS offers: who reads a report must not look for the
   * layers that were chosen away (workingSet.ts). No name comes with it: a
   * report repeats none (src/main/diagnostics.ts).
   */
  workingSet: { chosen: number; subprojects: number }[]
}

const kinds: readonly ErrorKind[] = ['refused', 'apply', 'timeout', 'other']

const isErrorCount = (value: unknown): value is ErrorCount =>
  is.object(value) && is.number(value.count) && is.textOrNull(value.last)

/** whether a value is a diagnostics report as the agent answers one — checked field by field before anything is made of it (isAgentStatus says why) */
export const isDiagnostics = (value: unknown): value is Diagnostics => {
  if (
    !is.object(value) ||
    !Array.isArray(value.cursors) ||
    !is.textOrNull(value.lastAppliedAt) ||
    !is.object(value.errors) ||
    !Array.isArray(value.rows) ||
    !is.object(value.edits) ||
    !Array.isArray(value.workingSet)
  ) {
    return false
  }
  for (const cursor of value.cursors) {
    if (
      !is.object(cursor) ||
      !is.text(cursor.subscription) ||
      !is.text(cursor.shape) ||
      !is.textOrNull(cursor.handle) ||
      !is.textOrNull(cursor.offset) ||
      !is.text(cursor.lastLsn)
    ) {
      return false
    }
  }
  for (const row of value.rows) {
    if (
      !is.object(row) ||
      !is.text(row.table) ||
      !is.number(row.rows) ||
      !Number.isInteger(row.rows) ||
      row.rows < 0
    ) {
      return false
    }
  }
  for (const project of value.workingSet) {
    if (
      !is.object(project) ||
      !isWhole(project.chosen) ||
      !isWhole(project.subprojects)
    ) {
      return false
    }
  }
  const { errors, edits } = value
  return (
    kinds.every((kind) => isErrorCount(errors[kind])) &&
    is.number(edits.pending) &&
    is.number(edits.sent) &&
    is.number(edits.rejected)
  )
}

/** the most text an importEdits carries — a file of kept edits' —, in bytes */
export const MAX_KEPT_BYTES = 64 * 1024 * 1024

/** the most subprojects one chooseSubprojects names — apflora has 586 species in one project */
export const MAX_CHOSEN_SUBPROJECTS = 5_000

/** one waiting edit, as a file of kept edits holds it (keptEdits.ts) */
export type KeptEdit = {
  table: EditTable
  rowId: string
  /** the row's name where its synced row was there: to recognise the work by */
  label: string | null
  /** waiting, or refused by the server */
  state: Exclude<EditState, 'sent'>
  /** the server's words where it refused the edit */
  message: string | null
  createdAt: string
  /** the synced row's updated_at the edit was made over (edits.ts) */
  baseUpdatedAt: string
  /** the geometry the user drew, as GeoJSON */
  geojson: { type: string } & Record<string, unknown>
}

/** what a file of kept edits says it is, and in which form — read by the agent (keptEdits.ts), written by the main process (src/main/keptFile.ts) */
export const KEPT_EDITS_KIND = 'ps-companion-edits'
export const KEPT_EDITS_VERSION = 1

/** the document a file of kept edits holds: the main process makes it of the agent's list (src/main/keptFile.ts) */
export type KeptEdits = {
  kind: typeof KEPT_EDITS_KIND
  version: typeof KEPT_EDITS_VERSION
  /** when the file was written */
  keptAt: string
  /** the companion that wrote it */
  companion: string
  edits: KeptEdit[]
}

/** what bringing edits back from a file came to */
export type BroughtBack = {
  /** how many wait again */
  kept: number
  /** how many the file holds that could not be read, or that the database could not take */
  broken: number
}

const isWhole = (value: unknown): value is number =>
  is.number(value) && Number.isInteger(value) && value >= 0

/** whether a value is a list of kept edits as the agent answers one (exportEdits) — an empty list is one */
export const isKeptEdits = (value: unknown): value is KeptEdit[] => {
  if (!Array.isArray(value)) return false
  for (const edit of value) {
    if (
      !is.object(edit) ||
      !isEditTable(edit.table) ||
      !isEditId(edit.rowId) ||
      !is.textOrNull(edit.label) ||
      (edit.state !== 'pending' && edit.state !== 'rejected') ||
      !is.textOrNull(edit.message) ||
      !is.text(edit.createdAt) ||
      !is.text(edit.baseUpdatedAt) ||
      !is.object(edit.geojson) ||
      !is.text(edit.geojson.type)
    ) {
      return false
    }
  }
  return true
}

/** whether a value is what the agent answers to importEdits */
export const isBroughtBack = (value: unknown): value is BroughtBack =>
  is.object(value) && isWhole(value.kept) && isWhole(value.broken)

/** whose data a data directory holds (ownership.ts) */
export type OwnerView = { userId: string; email: string; name: string }

/**
 * What a data directory holds, as the agent's one run over it says
 * (localData.ts) — an overview, with whose data it is and how many edits
 * the server has not accepted yet: the user's work, asked about before the
 * directory is removed.
 */
export type DataReport = Overview & {
  owner: OwnerView | null
  unsent: number
}

export type Answer =
  | { id: number; ok: true; result?: unknown }
  | { id: number; ok: false; error: string }

export type Event =
  | { event: 'status'; status: AgentStatus }
  | { event: 'fatal'; error: string; cause?: 'signed-out' }
  /** the one run over a data directory, before it ends */
  | { event: 'report'; report: DataReport }

export type ToParent = Answer | Event | Ask
export type ToAgent = Command | Told

const commands = new Set([
  'status',
  'pause',
  'resume',
  'stop',
  'overview',
  'diagnostics',
  'exportEdits',
  'importEdits',
  'discardEdits',
  'subprojectsOf',
  'chooseSubprojects',
])

/** an id as the app gives one: a uuid */
export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

/** the id of an edit: a uuid, as the outbox gives one */
export const isEditId = isUuid

/** what chooseSubprojects names: null — all the project's subprojects — or uuids, at most MAX_CHOSEN_SUBPROJECTS; the main process checks what the window sends against it too (src/main/ipc.ts) */
export const isSubprojectIds = (value: unknown): value is string[] | null =>
  value === null ||
  (Array.isArray(value) &&
    value.length <= MAX_CHOSEN_SUBPROJECTS &&
    value.every(isUuid))

export const isEditIds = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length >= 1 &&
  value.length <= MAX_LISTED_EDITS &&
  value.every(isEditId)

const isEditTable = (value: unknown): value is EditTable =>
  value === 'projects' ||
  value === 'places' ||
  value === 'actions' ||
  value === 'checks'

const isEditState = (value: unknown): value is EditState =>
  value === 'pending' || value === 'sent' || value === 'rejected'

/**
 * Whether a value is an overview as the agent answers one — checked field by
 * field before the window renders it (isAgentStatus says why).
 */
export const isOverview = (value: unknown): value is Overview => {
  if (
    !is.object(value) ||
    !is.boolean(value.present) ||
    !is.number(value.bytes) ||
    !Array.isArray(value.projects) ||
    !Array.isArray(value.edits) ||
    !Array.isArray(value.layers)
  ) {
    return false
  }
  for (const layer of value.layers) {
    if (!is.object(layer) || !is.text(layer.name) || !is.text(layer.key)) {
      return false
    }
  }
  for (const project of value.projects) {
    if (
      !is.object(project) ||
      !is.text(project.id) ||
      !is.text(project.name) ||
      !is.number(project.subprojects) ||
      !is.number(project.places) ||
      !(project.chosen === null || isWhole(project.chosen))
    ) {
      return false
    }
  }
  for (const edit of value.edits) {
    if (
      !is.object(edit) ||
      !is.text(edit.id) ||
      !isEditTable(edit.table) ||
      !is.text(edit.rowId) ||
      !is.textOrNull(edit.label) ||
      !isEditState(edit.state) ||
      !is.textOrNull(edit.message) ||
      !is.text(edit.createdAt) ||
      !is.textOrNull(edit.sentAt) ||
      !is.text(edit.geojson)
    ) {
      return false
    }
  }
  return true
}

/** whether a value is a project’s subprojects as the agent answers subprojectsOf — an empty list is one */
export const isSubprojects = (value: unknown): value is SubprojectView[] => {
  if (!Array.isArray(value)) return false
  for (const subproject of value) {
    if (
      !is.object(subproject) ||
      !isUuid(subproject.id) ||
      !is.text(subproject.name) ||
      !isWhole(subproject.places) ||
      !is.boolean(subproject.inGis)
    ) {
      return false
    }
  }
  return true
}

/** whether a value is what the agent answers to chooseSubprojects */
export const isChosen = (value: unknown): value is Chosen =>
  is.object(value) &&
  (value.chosen === null || isWhole(value.chosen)) &&
  isWhole(value.dropped) &&
  isWhole(value.created)

/** whether a value is what the one run over a data directory reports (localData.ts) */
export const isDataReport = (value: unknown): value is DataReport => {
  if (!isOverview(value)) return false
  const { owner, unsent } = value as Record<string, unknown>
  return (
    is.number(unsent) &&
    (owner === null ||
      (is.object(owner) &&
        is.text(owner.userId) &&
        is.text(owner.email) &&
        is.text(owner.name)))
  )
}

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
 * is no object, one without a whole number for its id, a command that is not
 * one of the eleven, one that names no edit to discard, one that brings no
 * text, one that names a project by anything but its uuid, or subprojects by
 * anything but theirs. The caller answers with the id where there is one.
 */
export const parseCommand = (value: unknown): Command => {
  if (typeof value !== 'object' || value === null) {
    throw new Error(`a message that is no command: ${say(value)}`)
  }
  const { id, command, ids, text, projectId, subprojectIds } = value as Record<
    string,
    unknown
  >
  if (typeof id !== 'number' || !Number.isInteger(id)) {
    throw new Error(`a command without an id: ${say(value)}`)
  }
  if (typeof command !== 'string' || !commands.has(command)) {
    throw new Error(`unknown command: ${say(command)}`)
  }
  if (command === 'subprojectsOf' || command === 'chooseSubprojects') {
    if (!isUuid(projectId)) {
      throw new Error(`${command} names the project by its id: a uuid`)
    }
    if (command === 'subprojectsOf') return { id, command, projectId }
    if (!isSubprojectIds(subprojectIds)) {
      throw new Error(
        `${command} names the subprojects by their id — uuids, at most ${MAX_CHOSEN_SUBPROJECTS} — or gives null for all of them`,
      )
    }
    return {
      id,
      command,
      projectId,
      subprojectIds: subprojectIds === null ? null : [...subprojectIds],
    }
  }
  if (command === 'importEdits') {
    // the text, and nothing beside it: the agent reads no file
    if (
      typeof text !== 'string' ||
      new TextEncoder().encode(text).length > MAX_KEPT_BYTES
    ) {
      throw new Error(
        `importEdits takes the text of a file of kept edits: at most ${MAX_KEPT_BYTES} bytes`,
      )
    }
    return { id, command, text }
  }
  if (command === 'discardEdits') {
    if (!isEditIds(ids)) {
      throw new Error(
        `discardEdits names the edits by their id: at least one, at most ${MAX_LISTED_EDITS}`,
      )
    }
    return { id, command, ids: [...ids] }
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
