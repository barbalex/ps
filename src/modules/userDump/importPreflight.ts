import type { PGlite } from '@electric-sql/pglite'

import { ACCESS_TABLES } from '../projectDump/importProjectDump.ts'
import { keysOf } from './importOrder.ts'

/**
 * What an export holds next to the data model of today, found out before
 * anything is written: which rows will be imported, which stay out and why,
 * and what today's model has no place for any more. The database the file
 * was loaded into (scratchDb.ts) is cut down to the rows that will be
 * imported, so that the upload reads it and nothing else.
 */

export type Column = {
  name: string
  /** as format_type gives it */
  type: string
  nullable: boolean
  hasDefault: boolean
  generated: boolean
}

/** a database's data model: its tables and their columns */
export type Catalog = Record<string, Column[]>

export type Queryable = Pick<PGlite, 'query'>

const ident = (name: string) => `"${name.replaceAll('"', '""')}"`
const list = (values: readonly string[]) =>
  values.map((value) => `'${value.replaceAll("'", "''")}'`).join(', ')
const inList = (column: string, values: readonly string[]) =>
  values.length ? `${column} IN (${list(values)})` : 'FALSE'

/** the tables of the public schema, and their columns */
export const catalogOf = async (db: Queryable): Promise<Catalog> => {
  const { rows } = await db.query<{
    table_name: string
    name: string
    type: string
    nullable: boolean
    has_default: boolean
    generated: boolean
  }>(
    `SELECT c.relname AS table_name, a.attname AS name,
        format_type(a.atttypid, a.atttypmod) AS type,
        NOT a.attnotnull AS nullable, a.atthasdef AS has_default,
        a.attgenerated <> '' AS generated
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0
       AND NOT a.attisdropped
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
       AND NOT c.relispartition
     ORDER BY c.relname, a.attnum`,
  )
  const catalog: Catalog = {}
  for (const row of rows) {
    ;(catalog[row.table_name] ??= []).push({
      name: row.name,
      type: row.type,
      nullable: row.nullable,
      hasDefault: row.has_default,
      generated: row.generated,
    })
  }
  return catalog
}

/** the tables that have rows, and how many; not an extension's own */
export const tablesWithRows = async (db: Queryable) => {
  const { rows } = await db.query<{ table_name: string }>(
    `SELECT c.relname AS table_name
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
       AND NOT c.relispartition
       AND NOT EXISTS (SELECT 1 FROM pg_depend d
                       WHERE d.objid = c.oid AND d.deptype = 'e')
     ORDER BY c.relname`,
  )
  const withRows: { table: string; rows: number }[] = []
  for (const { table_name } of rows) {
    const count = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${ident(table_name)}`,
    )
    const n = count.rows[0]?.n ?? 0
    if (n > 0) withRows.push({ table: table_name, rows: n })
  }
  return withRows
}

/**
 * Tables that are never imported. Not anybody's data to move: who people
 * are and how they sign in, the installation's reference data, the read
 * flags of a user's messages.
 */
export const NOT_IMPORTED = new Set([
  'accounts',
  'users',
  'user_messages',
  'field_types',
  'widget_types',
  'widgets_for_fields',
  'crs',
  'messages',
])
const neverImported = (table: string) =>
  NOT_IMPORTED.has(table) ||
  table.startsWith('auth_') ||
  ACCESS_TABLES.has(table)

export type ModelChanges = {
  /** the file has them, today's model does not: their rows stay out */
  removedTables: { table: string; rows: number }[]
  /** the same, column by column; how many values are in them */
  removedColumns: { table: string; column: string; values: number }[]
  /** today's model has them, the file does not: they stay empty */
  addedColumns: number
  /** what keeps the import from happening at all */
  blocking: string[]
}

const noChanges = (): ModelChanges => ({
  removedTables: [],
  removedColumns: [],
  addedColumns: 0,
  blocking: [],
})

/**
 * The file's model against today's, for the tables to import. A table or a
 * column today's model no longer has is reported, not an error: its data
 * has no place, and the user is told before anything is written. What today
 * asks of every row and the file cannot give — a required column without a
 * default it did not have yet, a column of another type — blocks.
 */
export const compareCatalogs = (
  file: Catalog,
  current: Catalog,
  tables: readonly string[],
  rowsOf: ReadonlyMap<string, number>,
): ModelChanges => {
  const changes = noChanges()
  for (const table of tables) {
    const inFile = file[table] ?? []
    const today = current[table]
    if (!today) {
      changes.removedTables.push({ table, rows: rowsOf.get(table) ?? 0 })
      continue
    }
    const ofToday = new Map(today.map((column) => [column.name, column]))
    for (const column of inFile) {
      const now = ofToday.get(column.name)
      if (!now) {
        changes.removedColumns.push({ table, column: column.name, values: 0 })
        continue
      }
      if (!now.generated && now.type !== column.type) {
        changes.blocking.push(
          `${table}.${column.name} is ${column.type} in the file and ${now.type} today`,
        )
      }
    }
    for (const now of today) {
      if (inFile.some((column) => column.name === now.name) || now.generated) {
        continue
      }
      changes.addedColumns++
      if (!now.nullable && !now.hasDefault) {
        changes.blocking.push(
          `${table}.${now.name} is required today and the file has no values for it`,
        )
      }
    }
  }
  return changes
}

export type Skipped = {
  /** already there under the same id: not imported a second time */
  existingProjects: { id: string; name: string | null }[]
  existingDefinitions: { table: string; name: string | null }[]
  /** the installation's own, which every installation has */
  installationDefinitions: number
  /** activated at the root, for everybody: nobody's to move */
  rootActivations: number
  /** they refer to something the server has not got */
  references: { table: string; column: string; into: string; rows: number }[]
}

export type PrunedImport = {
  projects: { id: string; name: string | null }[]
  accountsInFile: number
  /** what will be uploaded, table by table, and how many rows */
  tables: { table: string; rows: number }[]
  rowCount: number
  /** rows whose validation the server sets anew on insert */
  validatedRows: number
  skipped: Skipped
}

/**
 * Cuts the loaded file down to the rows that will be imported. The deletions
 * go by the file's own foreign keys, made to cascade for it: a project that
 * stays out takes its rows with it, as the server's would — no list of what
 * belongs to what, and nothing of it left over.
 */
export const pruneExportDatabase = async (
  scratch: Pick<PGlite, 'transaction' | 'query'>,
  local: Queryable,
): Promise<PrunedImport> => {
  const tables = await tablesWithRows(scratch)
  const imported = new Set(
    tables.map(({ table }) => table).filter((table) => !neverImported(table)),
  )
  const has = (table: string) => imported.has(table)

  const result = await scratch.transaction(async (tx) => {
    const query = <T extends Record<string, unknown>>(
      sql: string,
      params: unknown[] = [],
    ) => tx.query<T>(sql, params)

    // what stays out takes its dependents with it
    const keys = await query<{
      conname: string
      table: string
      definition: string
    }>(
      `SELECT conname, conrelid::regclass::text AS table,
          pg_get_constraintdef(oid) AS definition
       FROM pg_constraint
       WHERE contype = 'f' AND connamespace = 'public'::regnamespace
         AND confdeltype <> 'c'`,
    )
    for (const { conname, table, definition } of keys.rows) {
      // as pg_get_constraintdef writes it: the reference, then its rules,
      // NO ACTION left unsaid. The deletion rule belongs right after the
      // reference, before DEFERRABLE
      const parts =
        /^(FOREIGN KEY \([^)]*\) REFERENCES [^(]+\([^)]*\))(.*)$/.exec(
          definition,
        )
      if (!parts) {
        throw new Error(`a foreign key the import cannot read: ${definition}`)
      }
      const [, references, rules] = parts
      const otherRule = /ON DELETE (RESTRICT|SET NULL|SET DEFAULT|NO ACTION)/
      const cascading =
        rules && otherRule.test(rules) ?
          `${references}${rules.replace(otherRule, 'ON DELETE CASCADE')}`
        : `${references} ON DELETE CASCADE${rules ?? ''}`
      await tx.exec(
        `ALTER TABLE ${ident(table)} DROP CONSTRAINT ${ident(conname)};
         ALTER TABLE ${ident(table)}
           ADD CONSTRAINT ${ident(conname)} ${cascading} NOT VALID;`,
      )
    }

    // the server makes the importer the owner; nobody's roles move
    for (const table of ACCESS_TABLES) {
      if (has(table)) await tx.exec(`DELETE FROM ${ident(table)}`)
    }

    // the installation's quality controls and exports are every
    // installation's; the accounts of the file are known before they go
    const accounts = await query<{ account_id: string }>(
      'SELECT account_id FROM accounts',
    )
    const accountIds = accounts.rows.map((row) => row.account_id)
    let installationDefinitions = 0
    for (const table of ['qcs', 'exports']) {
      if (!has(table)) continue
      const own = await query<{ n: number }>(
        `WITH gone AS (
           DELETE FROM ${ident(table)}
           WHERE account_id IS NULL OR NOT (account_id = ANY($1::uuid[]))
           RETURNING 1)
         SELECT count(*)::int AS n FROM gone`,
        [accountIds],
      )
      installationDefinitions += own.rows[0]?.n ?? 0
    }
    let rootActivations = 0
    for (const table of ['qc_assignments', 'export_assignments']) {
      if (!has(table)) continue
      const gone = await query<{ n: number }>(
        `WITH gone AS (
           DELETE FROM ${ident(table)}
           WHERE project_id IS NULL AND subproject_id IS NULL
           RETURNING 1)
         SELECT count(*)::int AS n FROM gone`,
      )
      rootActivations += gone.rows[0]?.n ?? 0
    }

    // already there under the same id
    const existingProjects: { id: string; name: string | null }[] = []
    const existingDefinitions: { table: string; name: string | null }[] = []
    const definitions: [table: string, id: string, name: string][] = [
      ['qcs', 'qcs_id', 'name_de'],
      ['exports', 'exports_id', 'name_de'],
    ]
    const existingIds = async (
      table: string,
      column: string,
      ids: string[],
    ) => {
      if (!ids.length) return new Set<string>()
      const known = await local.query<{ id: string }>(
        `SELECT ${ident(column)} AS id FROM ${ident(table)}
         WHERE ${inList(ident(column), ids)}`,
      )
      return new Set(known.rows.map((row) => row.id))
    }
    if (has('projects')) {
      const rows = (
        await query<{ project_id: string; name: string | null }>(
          'SELECT project_id, name FROM projects',
        )
      ).rows
      const there = await existingIds(
        'projects',
        'project_id',
        rows.map((row) => row.project_id),
      )
      for (const row of rows) {
        if (!there.has(row.project_id)) continue
        existingProjects.push({ id: row.project_id, name: row.name })
      }
      if (existingProjects.length) {
        await query(
          `DELETE FROM projects WHERE ${inList(
            'project_id',
            existingProjects.map((p) => p.id),
          )}`,
        )
      }
    }
    for (const [table, column, name] of definitions) {
      if (!has(table)) continue
      const rows = (
        await query<{ id: string; name: string | null }>(
          `SELECT ${ident(column)} AS id, ${ident(name)} AS name FROM ${ident(table)}`,
        )
      ).rows
      const there = await existingIds(
        table,
        column,
        rows.map((row) => row.id),
      )
      const gone = rows.filter((row) => there.has(row.id))
      existingDefinitions.push(
        ...gone.map((row) => ({ table, name: row.name })),
      )
      if (gone.length) {
        await query(
          `DELETE FROM ${ident(table)} WHERE ${inList(
            column,
            gone.map((row) => row.id),
          )}`,
        )
      }
    }
    if (has('fields')) {
      const rows = (
        await query<{ field_id: string; name: string | null }>(
          'SELECT field_id, name FROM fields WHERE project_id IS NULL',
        )
      ).rows
      const there = await existingIds(
        'fields',
        'field_id',
        rows.map((row) => row.field_id),
      )
      const gone = rows.filter((row) => there.has(row.field_id))
      existingDefinitions.push(
        ...gone.map((row) => ({ table: 'fields', name: row.name })),
      )
      if (gone.length) {
        await query(
          `DELETE FROM fields WHERE ${inList(
            'field_id',
            gone.map((row) => row.field_id),
          )}`,
        )
      }
    }

    // references into a table that is not imported, to a row the server has
    // not got — a reference list of another installation
    const references: Skipped['references'] = []
    const { foreignKeys } = await keysOf(local)
    const checked = new Set<string>()
    for (const key of foreignKeys) {
      if (!has(key.table) || !NOT_IMPORTED.has(key.parent)) continue
      if (key.parent === 'accounts' || key.parent === 'users') continue
      const marker = `${key.table}.${key.column}`
      if (checked.has(marker)) continue
      checked.add(marker)
      const used = (
        await query<{ id: string }>(
          `SELECT DISTINCT ${ident(key.column)} AS id FROM ${ident(key.table)}
           WHERE ${ident(key.column)} IS NOT NULL`,
        )
      ).rows.map((row) => row.id)
      const there = await existingIds(key.parent, key.parentColumn, used)
      const missing = used.filter((id) => !there.has(id))
      if (!missing.length) continue
      const gone = await query<{ n: number }>(
        `WITH gone AS (
           DELETE FROM ${ident(key.table)}
           WHERE ${inList(ident(key.column), missing)}
           RETURNING 1)
         SELECT count(*)::int AS n FROM gone`,
      )
      references.push({
        table: key.table,
        column: key.column,
        into: key.parent,
        rows: gone.rows[0]?.n ?? 0,
      })
    }

    // what is left is what will be imported
    const projects =
      has('projects') ?
        (
          await query<{ project_id: string; name: string | null }>(
            'SELECT project_id, name FROM projects ORDER BY project_id',
          )
        ).rows.map((row) => ({ id: row.project_id, name: row.name }))
      : []
    let validatedRows = 0
    const catalog = await catalogOf(tx)
    for (const table of imported) {
      if (
        !catalog[table]?.some(
          (column) => column.name === 'validation_discussion',
        )
      ) {
        continue
      }
      const validated = await query<{ n: number }>(
        `SELECT count(*)::int AS n FROM ${ident(table)}
         WHERE validation_state IS NOT NULL OR validation_discussion <> '[]'::jsonb`,
      )
      validatedRows += validated.rows[0]?.n ?? 0
    }
    return {
      projects,
      accountsInFile: accountIds.length,
      validatedRows,
      skipped: {
        existingProjects,
        existingDefinitions,
        installationDefinitions,
        rootActivations,
        references,
      },
    }
  })

  const left = (await tablesWithRows(scratch)).filter(({ table }) =>
    imported.has(table),
  )
  return {
    ...result,
    tables: left,
    rowCount: left.reduce((sum, { rows }) => sum + rows, 0),
  }
}

export type ImportReport = PrunedImport & {
  model: ModelChanges
  /** when the file was made, as its header says */
  exportedAt: Date | null
}

/** all there is to know about an import before anything is written */
export const reportImport = async (
  scratch: Pick<PGlite, 'transaction' | 'query'>,
  local: Queryable,
  exportedAt: Date | null = null,
): Promise<ImportReport> => {
  const pruned = await pruneExportDatabase(scratch, local)
  const [file, current] = await Promise.all([
    catalogOf(scratch),
    catalogOf(local),
  ])
  const model = compareCatalogs(
    file,
    current,
    pruned.tables.map(({ table }) => table),
    new Map(pruned.tables.map(({ table, rows }) => [table, rows])),
  )
  // how much is in the columns that stay out
  for (const column of model.removedColumns) {
    const values = await scratch.query<{ n: number }>(
      `SELECT count(${ident(column.column)})::int AS n FROM ${ident(column.table)}`,
    )
    column.values = values.rows[0]?.n ?? 0
  }
  return { ...pruned, model, exportedAt }
}
