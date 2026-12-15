import type { PGlite } from '@electric-sql/pglite'
import { v7 as uuidv7 } from 'uuid'

import type { QueuedOperation } from '../../store.ts'
import { applyOperations, type AppliedOperation } from '../applyOperations.ts'
import type { ExportedMapPreferences } from '../mapPreferencesExport.ts'
import {
  quoteIdent,
  tableColumns,
  tableRows,
} from '../projectDump/exportProjectDump.ts'
import {
  OPERATIONS_PER_REQUEST,
  ROWS_PER_OPERATION,
  TRIGGER_DERIVED_TABLES,
  operation,
  orderByParent,
} from '../projectDump/importProjectDump.ts'
import { keysOf, orderTables, projectScope } from './importOrder.ts'
import { catalogOf, type PrunedImport } from './importPreflight.ts'
import { UserDumpError } from './UserDumpError.ts'

/**
 * Imports what an export holds (importPreflight.ts) by uploading its rows to
 * the server through apply_operations, in foreign-key order and in chunks —
 * the way a project dump is imported. Nothing is written locally: the
 * server's triggers give the importing user the owner role, Electric then
 * streams the data down like any other.
 *
 * The rows are read from the database the file was loaded into, so they
 * carry today's data model already. Ids are kept; the projects are attached
 * to the chosen account, as are the account's fields and its root quality
 * controls and exports. The first requests make the root definitions and the
 * projects; what the server has already stays out. Any failure later removes
 * everything this import had made.
 */

type Row = Record<string, unknown>

// the server's own on insert: it refuses a discussion that is not restored
// from the record's history and sets the result anew (rowValidation.sql)
const VALIDATION_COLUMNS = new Set([
  'validation_discussion',
  'validation_state',
  'validation_comment',
  'validation_by',
  'validation_at',
])
// the browser's alone; never sent
const CLIENT_ONLY_COLUMNS = new Set(['search_text'])

const ROOT_DEFINITIONS = [
  { table: 'qcs', id: 'qcs_id', name: 'name_de' },
  { table: 'exports', id: 'exports_id', name: 'name_de' },
] as const

const chunks = <T>(items: T[], size: number) => {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size))
  }
  return out
}
const now = () => new Date().toISOString()

// What this import has made on the server so far, kept across a reload or
// tab close: every request is its own transaction, so an interrupted upload
// leaves half of it there. Written after each request with what it applied —
// only what this import made is ever removed — and cleared when the upload
// is over or was rolled back.
const PENDING_KEY = 'ps-user-dump-import-pending'

export type PendingUserDumpImport = {
  projects: { id: string; name: string | null }[]
  definitions: { table: 'qcs' | 'exports'; id: string }[]
  // the account's fields that were made
  fields: string[]
}

export const readPendingUserDumpImport = (): PendingUserDumpImport | null => {
  try {
    const raw = localStorage.getItem(PENDING_KEY)
    return raw ? (JSON.parse(raw) as PendingUserDumpImport) : null
  } catch {
    return null
  }
}

const writePendingUserDumpImport = (pending: PendingUserDumpImport | null) => {
  try {
    if (pending) localStorage.setItem(PENDING_KEY, JSON.stringify(pending))
    else localStorage.removeItem(PENDING_KEY)
  } catch {
    // without storage the cleanup simply cannot run after a reload
  }
}

export const clearPendingUserDumpImport = () => writePendingUserDumpImport(null)

/** removes what a pending import made; one status per deletion */
export const removeUserDumpImport = (pending: PendingUserDumpImport) => {
  const ops: QueuedOperation[] = [
    ...pending.projects.map(({ id }) => ({
      table: 'projects' as const,
      rowIdName: 'project_id',
      rowId: id,
    })),
    ...pending.definitions.map(({ table, id }) => ({
      table: table as 'qcs' | 'exports',
      rowIdName: table === 'qcs' ? 'qcs_id' : 'exports_id',
      rowId: id,
    })),
    ...pending.fields.map((id) => ({
      table: 'fields' as const,
      rowIdName: 'field_id',
      rowId: id,
    })),
  ].map((op) => ({
    id: uuidv7(),
    time: now(),
    operation: 'delete' as const,
    ...op,
  }))
  return ops.length ? applyOperations(ops) : Promise.resolve([])
}

// rows the server's insert triggers make on their own — per project: the own
// layers (of the place levels, the table views, the places_1 layer), the area
// layer, the seeded map providers — with derived ids. They are removed right
// before a project's rows of their table go in, so the file's replace them;
// the cascade takes what hung on them
const deleteDerived = (
  table: string,
  projectId: string,
  fileHasAreaLayer: boolean,
): QueuedOperation => ({
  id: uuidv7(),
  time: now(),
  table,
  operation: 'delete',
  filter: { column: 'project_id', function: 'eq', value: projectId },
  // an older file has no area layer: keep the one just provisioned
  ...(!fileHasAreaLayer &&
    table === 'vector_layers' && {
      filters: [
        { column: 'own_table', function: 'neq', value: 'current_project_area' },
      ],
    }),
})

/**
 * How many of the rows the import uploads belong to its projects — counted
 * on the loaded file before the upload, on the synced database after it,
 * until the two are the same.
 */
export const countProjectRows = async (
  db: Pick<PGlite, 'query'>,
  pruned: Pick<PrunedImport, 'projects' | 'tables'>,
) => {
  const projectIds = pruned.projects.map(({ id }) => id)
  if (!projectIds.length) return 0
  const [{ foreignKeys }, catalog] = await Promise.all([
    keysOf(db),
    catalogOf(db),
  ])
  const scope = projectScope(
    new Set(
      Object.entries(catalog)
        .filter(([, columns]) =>
          columns.some((column) => column.name === 'project_id'),
        )
        .map(([table]) => table),
    ),
    foreignKeys,
  )
  // a table today's model no longer has stays out, and so does its count
  const parts = pruned.tables.flatMap(({ table }) => {
    if (!catalog[table]) return []
    const where = scope(table)
    return where ?
        [`(SELECT count(*) FROM ${quoteIdent(table)} WHERE ${where})`]
      : []
  })
  if (!parts.length) return 0
  const res = await db.query<{ n: number }>(
    `SELECT (${parts.join(' + ')})::int AS n`,
    [projectIds],
  )
  return res.rows[0]?.n ?? 0
}

export type ImportProgress = { table: string; rows: number; total: number }

export type UserDumpImportOptions = {
  /** the loaded file, cut down to what will be imported */
  scratch: Pick<PGlite, 'query'>
  /** the synced database: today's data model */
  local: Pick<PGlite, 'query'>
  pruned: PrunedImport
  accountId: string
  mapPreferences: readonly ExportedMapPreferences[]
  onProgress?: (progress: ImportProgress) => void
  restoreMapPreferences?: (
    projectId: string,
    preferences: Pick<ExportedMapPreferences, 'current' | 'initial'>,
  ) => Promise<void>
}

export type UserDumpImportResult = {
  projects: { id: string; name: string | null }[]
  /** what the server has already, though the browser has not */
  skippedProjects: { id: string; name: string | null }[]
  rowCount: number
  /** how many of them belong to the projects: what the sync has to deliver */
  projectRows: number
  /** what the server has already: by its id, or by its unique name */
  skippedDefinitions: { table: 'qcs' | 'exports'; name: string | null }[]
}

/** uploads the rows; rejects with UserDumpError, having removed what it made */
export const importUserDump = async ({
  scratch,
  local,
  pruned,
  accountId,
  mapPreferences,
  onProgress,
  restoreMapPreferences,
}: UserDumpImportOptions): Promise<UserDumpImportResult> => {
  if (!navigator.onLine) {
    throw new UserDumpError('offline', 'the import needs the server')
  }

  const [{ foreignKeys, primaryKeys }, current] = await Promise.all([
    keysOf(local),
    catalogOf(local),
  ])
  // a table today's model no longer has stays out; the report said so
  const tables = orderTables(
    pruned.tables.map(({ table }) => table).filter((table) => current[table]),
    foreignKeys,
  )
  const imported = new Set(tables)
  const position = new Map(tables.map((table, index) => [table, index]))

  // a row may only reference rows uploaded before it: what points at a table
  // later in the order is set at the end; parents go before children
  const forward = new Map<string, string[]>()
  const self = new Map<string, string>()
  for (const key of foreignKeys) {
    if (!imported.has(key.table)) continue
    if (key.table === key.parent) self.set(key.table, key.column)
    else if (
      imported.has(key.parent) &&
      position.get(key.parent)! > position.get(key.table)!
    ) {
      forward.set(key.table, [...(forward.get(key.table) ?? []), key.column])
    }
  }

  // what a draft may carry: what both models have, and what is not the
  // server's to set or the browser's alone
  const draftsOf = async (table: string) => {
    const today = new Set(
      (current[table] ?? [])
        .filter((column) => !column.generated)
        .map((column) => column.name),
    )
    const inFile = await tableColumns(scratch, table)
    const keep = inFile
      .filter((column) => column.is_generated === 'NEVER')
      .map((column) => column.column_name)
      .filter(
        (name) =>
          today.has(name) &&
          !VALIDATION_COLUMNS.has(name) &&
          !CLIENT_ONLY_COLUMNS.has(name),
      )
    const rows = await tableRows(
      scratch,
      table,
      inFile,
      'TRUE',
      // by the key, so that an upload and its result are in a known order
      current[table] && primaryKeys.get(table) ?
        `ORDER BY ${quoteIdent(primaryKeys.get(table)!)}`
      : '',
    )
    return {
      rows,
      drafts: rows.map((row) =>
        Object.fromEntries(keep.map((column) => [column, row[column] ?? null])),
      ) as Row[],
    }
  }

  const made: PendingUserDumpImport = {
    projects: [],
    definitions: [],
    fields: [],
  }
  const skippedDefinitions: UserDumpImportResult['skippedDefinitions'] = []
  const skippedProjects: UserDumpImportResult['skippedProjects'] = []
  let total = pruned.rowCount
  let done = 0
  const rowsIn = (op: QueuedOperation) =>
    op.operation !== 'insert' && op.operation !== 'insertMany' ? 0
    : Array.isArray(op.draft) ? op.draft.length
    : 1
  // one request: what it applied is accounted for — even when another
  // operation of it fails, so that the rollback knows what to remove — and
  // a result the caller does not account for ends the import
  const request = async (
    ops: QueuedOperation[],
    account?: {
      applied: (index: number) => void
      /** takes a result that is not a failure; false leaves it one */
      otherwise?: (index: number, result: AppliedOperation) => boolean
    },
  ) => {
    const results = await applyOperations(ops)
    let refused: {
      op: QueuedOperation | undefined
      result: AppliedOperation
    } | null = null
    for (const result of results) {
      const index = result.op_index
      const op = ops[index]
      if (result.status === 'applied') {
        done += rowsIn(op!)
        account?.applied(index)
      } else if (!refused && !account?.otherwise?.(index, result)) {
        refused = { op, result }
      }
    }
    onProgress?.({ table: ops.at(-1)?.table ?? '', rows: done, total })
    if (refused) {
      const { op, result } = refused
      throw new UserDumpError(
        'server',
        `${op?.table ?? '?'}: ${result.status}${result.detail ? ` — ${result.detail}` : ''}`,
      )
    }
  }
  const inRequests = <T>(items: T[]) => chunks(items, OPERATIONS_PER_REQUEST)
  // what pointed at a table later in the order, set when all of them are in
  const deferred: QueuedOperation[] = []
  // a table's rows as they go in: forward references left out for now,
  // parents before children where a table refers to itself
  const prepare = (table: string, drafts: Row[]) => {
    const pk = primaryKeys.get(table)
    for (const column of forward.get(table) ?? []) {
      if (!pk) continue
      for (const draft of drafts) {
        if (draft[column] == null) continue
        deferred.push({
          id: uuidv7(),
          time: now(),
          table,
          operation: 'update',
          rowIdName: pk,
          rowId: draft[pk] as string,
          draft: { [column]: draft[column] },
        })
        draft[column] = null
      }
    }
    const selfColumn = self.get(table)
    return selfColumn && pk ? orderByParent(drafts, pk, selfColumn) : drafts
  }

  try {
    // 1. the account's root quality controls and exports, one row per
    // operation: one the server has already leaves the others be, and its
    // assignments with it (the file's database takes them along)
    for (const { table, id, name } of ROOT_DEFINITIONS) {
      if (!imported.has(table)) continue
      const { rows, drafts } = await draftsOf(table)
      const ops = drafts.map((draft) =>
        operation(table, 'insert', { ...draft, account_id: accountId }),
      )
      let start = 0
      for (const batch of inRequests(ops)) {
        const base = start
        start += batch.length
        const there: number[] = []
        await request(batch, {
          applied: (index) =>
            made.definitions.push({
              table,
              id: rows[base + index]![id] as string,
            }),
          otherwise: (index, result) => {
            if (result.status !== 'duplicate') return false
            there.push(base + index)
            return true
          },
        })
        for (const index of there) {
          const row = rows[index]!
          skippedDefinitions.push({
            table,
            name: (row[name] as string | null) ?? null,
          })
          await scratch.query(
            `DELETE FROM ${quoteIdent(table)} WHERE ${quoteIdent(id)} = $1`,
            [row[id] as string],
          )
        }
        writePendingUserDumpImport(made)
      }
    }

    // 2. the projects, each its own operation: the server's owner trigger
    // needs the row committed before anything of the project is checked.
    // One the server has — the browser has it not: another user's, or one
    // deleted locally only — stays as it is and is reported, like one the
    // browser has. Their default units come later in the order: set at the end
    if (imported.has('projects')) {
      const { drafts } = await draftsOf('projects')
      const rows = prepare('projects', drafts)
      const ops = rows.map((draft) =>
        operation('projects', 'insert', { ...draft, account_id: accountId }),
      )
      let start = 0
      for (const batch of inRequests(ops)) {
        const base = start
        start += batch.length
        const there: number[] = []
        await request(batch, {
          applied: (index) =>
            made.projects.push({
              id: rows[base + index]!.project_id as string,
              name: (rows[base + index]!.name as string | null) ?? null,
            }),
          otherwise: (index, result) => {
            if (result.status !== 'duplicate') return false
            there.push(base + index)
            return true
          },
        })
        // nothing of the file's goes into the server's project: the file's
        // database takes its rows along
        for (const index of there) {
          const row = rows[index]!
          const skipped = {
            id: row.project_id as string,
            name: (row.name as string | null) ?? null,
          }
          skippedProjects.push(skipped)
          // its rows are not uploaded: not part of the progress either
          total -= await countProjectRows(scratch, {
            projects: [skipped],
            tables: pruned.tables,
          })
          await scratch.query('DELETE FROM projects WHERE project_id = $1', [
            row.project_id as string,
          ])
        }
        writePendingUserDumpImport(made)
      }
      // a skipped project's row is not this import's: what it had pointing
      // ahead — its default units — is not set
      const skippedIds = new Set(skippedProjects.map(({ id }) => id))
      for (let i = deferred.length - 1; i >= 0; i--) {
        const op = deferred[i]!
        if (skippedIds.has(String(op.rowId))) deferred.splice(i, 1)
      }
    }

    // 3. everything under them, table by table in the order of the keys
    const areaLayers = await scratch.query<{ project_id: string }>(
      `SELECT DISTINCT project_id FROM vector_layers
       WHERE own_table = 'current_project_area'`,
    )
    const withAreaLayer = new Set(areaLayers.rows.map((row) => row.project_id))
    for (const table of tables) {
      if (
        table === 'projects' ||
        ROOT_DEFINITIONS.some((definition) => definition.table === table)
      ) {
        continue
      }
      const { drafts } = await draftsOf(table)
      if (!drafts.length) continue
      const pk = primaryKeys.get(table)
      const ordered = prepare(table, drafts)

      // the account's fields go to the chosen account; a project's own carry none
      if (table === 'fields') {
        for (const draft of ordered) {
          if (draft.project_id == null) draft.account_id = accountId
        }
      }

      const ops: QueuedOperation[] = []
      // per operation: the account's fields it inserts, for the rollback
      const accountFields: string[][] = []
      const addRows = (chunk: Row[]) => {
        ops.push(operation(table, 'insertMany', chunk))
        accountFields.push(
          table === 'fields' && pk ?
            chunk
              .filter((draft) => draft.project_id == null)
              .map((draft) => draft[pk] as string)
          : [],
        )
      }
      if (TRIGGER_DERIVED_TABLES.has(table)) {
        const byProject = new Map<unknown, Row[]>()
        for (const draft of ordered) {
          byProject.set(draft.project_id, [
            ...(byProject.get(draft.project_id) ?? []),
            draft,
          ])
        }
        for (const [projectId, projectRows] of byProject) {
          ops.push(
            deleteDerived(
              table,
              String(projectId),
              withAreaLayer.has(String(projectId)),
            ),
          )
          accountFields.push([])
          for (const chunk of chunks(projectRows, ROWS_PER_OPERATION)) {
            addRows(chunk)
          }
        }
      } else {
        for (const chunk of chunks(ordered, ROWS_PER_OPERATION)) addRows(chunk)
      }
      let start = 0
      for (const batch of inRequests(ops)) {
        const base = start
        start += batch.length
        await request(batch, {
          applied: (index) =>
            made.fields.push(...(accountFields[base + index] ?? [])),
        })
        writePendingUserDumpImport(made)
      }
    }

    // 4. what pointed at a table later in the order
    for (const batch of inRequests(deferred)) await request(batch)

    // 5. the map preferences, per project; the server binds the initial view
    // to the importing member
    for (const { projectId, current, initial } of mapPreferences) {
      if (!made.projects.some((project) => project.id === projectId)) continue
      if (!restoreMapPreferences) {
        throw new UserDumpError(
          'server',
          'map preferences cannot be restored by this importer',
        )
      }
      await restoreMapPreferences(projectId, { current, initial })
    }
    writePendingUserDumpImport(null)
  } catch (error) {
    // nothing half imported: the cascade removes what already landed — only
    // what this import made
    if (made.projects.length || made.definitions.length || made.fields.length) {
      await removeUserDumpImport(made)
        .then((results) => {
          const refused = results.find(
            (result) =>
              result.status !== 'applied' && result.status !== 'no-row',
          )
          if (refused)
            throw new Error(`${refused.status} ${refused.detail ?? ''}`)
        })
        .then(() => writePendingUserDumpImport(null))
        .catch(() => undefined)
    }
    if (error instanceof UserDumpError) throw error
    throw new UserDumpError('server', (error as Error).message)
  }

  return {
    projects: made.projects,
    skippedProjects,
    rowCount: done,
    // counted now: a definition or a project the server had already took
    // its rows out of the file's database on the way
    projectRows: await countProjectRows(scratch, pruned),
    skippedDefinitions,
  }
}
