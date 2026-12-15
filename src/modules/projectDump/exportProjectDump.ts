import type { PGlite } from '@electric-sql/pglite'

import {
  projectTables,
  projectTableWhere,
} from '../../../scripts/project-dump-tables.mjs'
import { clientOnlyColumns } from '../clientOnlyColumns.ts'
import {
  mapPreferencesInsertStatements,
  type ExportedMapPreferences,
} from '../mapPreferencesExport.ts'

/**
 * Project dump format (v1): plain SQL, one INSERT statement per line, the
 * rows carried as a jsonb array in a dollar-quoted literal:
 *
 *   INSERT INTO "places" ("place_id", …)
 *     SELECT "place_id", … FROM jsonb_populate_recordset(NULL::"places", $ps_dump$[…]$ps_dump$::jsonb)
 *     ON CONFLICT DO NOTHING;
 *
 * Valid SQL for psql / scripts/import-project-dump.mjs, and trivially
 * parseable by the in-app import (parseProjectDump) without a SQL parser.
 * Tables follow scripts/project-dump-tables.mjs (FK order); generated
 * columns and the browser's alone are left out, geometries are written as
 * hex EWKB text.
 *
 * The validation columns are in the file: a psql restore keeps them (the
 * server's rule stands back under electric.syncing). The in-app import
 * leaves them out (importProjectDump.ts): the server sets the result anew
 * on an insert.
 */
export const DUMP_FORMAT_LINE = '-- arten-fördern.app project dump v1'
export const DUMP_TAG = '$ps_dump$'
const ROWS_PER_STATEMENT = 1000

export type DumpColumn = {
  column_name: string
  udt_name: string
  is_generated: string
}

export const tableColumns = async (
  db: Pick<PGlite, 'query'>,
  table: string,
): Promise<DumpColumn[]> => {
  const res = await db.query<DumpColumn>(
    `SELECT column_name, udt_name, is_generated
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
     ORDER BY ordinal_position`,
    [table],
  )
  return res.rows
}

export const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`

export const dumpStatement = (
  table: string,
  columns: string[],
  rows: Record<string, unknown>[],
) => {
  const json = JSON.stringify(rows)
  if (json.includes(DUMP_TAG)) {
    throw new Error(`project dump: data of ${table} contains ${DUMP_TAG}`)
  }
  const cols = columns.map(quoteIdent).join(', ')
  return `INSERT INTO ${quoteIdent(table)} (${cols}) SELECT ${cols} FROM jsonb_populate_recordset(NULL::${quoteIdent(table)}, ${DUMP_TAG}${json}${DUMP_TAG}::jsonb) ON CONFLICT DO NOTHING;`
}

export type DumpProgress = { table: string; rows: number }

/**
 * The rows of a table matching `where` as the dump carries them: every
 * column but the generated ones and the browser's alone, geometries as hex
 * EWKB text so that a restore goes through geometry_in (GeoJSON would lose
 * the SRID). The export writes them, and the import of a user data export
 * uploads rows it reads the same way.
 */
export const tableRows = async (
  db: Pick<PGlite, 'query'>,
  table: string,
  columns: DumpColumn[],
  where: string,
  // an order for when the rows' sequence matters, as in an upload
  orderBy = '',
) => {
  const plain = columns.filter(
    (c) => c.is_generated === 'NEVER' && !clientOnlyColumns.has(c.column_name),
  )
  const leftOut = columns
    .filter(
      (c) => c.is_generated !== 'NEVER' || clientOnlyColumns.has(c.column_name),
    )
    .map((c) => c.column_name)
  const geometries = plain
    .filter((c) => c.udt_name === 'geometry')
    .map((c) => c.column_name)

  // to_jsonb(t) minus the generated and browser-only columns; geometries as
  // hex EWKB text so the restore goes through geometry_in (GeoJSON would
  // lose the SRID)
  const geometryOverrides =
    geometries.length ?
      ` || jsonb_build_object(${geometries
        .map((g) => `'${g}', t.${quoteIdent(g)}::text`)
        .join(', ')})`
    : ''
  const minusLeftOut =
    leftOut.length ?
      ` - ARRAY[${leftOut.map((g) => `'${g}'`).join(', ')}]::text[]`
    : ''
  const res = await db.query<{ row: Record<string, unknown> }>(
    `SELECT (to_jsonb(t)${minusLeftOut})${geometryOverrides} AS row
     FROM ${quoteIdent(table)} t
     WHERE ${where} ${orderBy}`,
  )
  return res.rows.map((r) => r.row)
}

/**
 * The rows of `table` matching `where` as dump statements: a `-- table (n
 * rows)` line, then one statement per chunk of rows. Undefined for a table
 * this schema version does not know and for one without matching rows.
 */
export const tableDump = async (
  db: Pick<PGlite, 'query'>,
  table: string,
  where: string,
) => {
  const columns = await tableColumns(db, table)
  if (!columns.length) return // table unknown to this schema version
  const rows = await tableRows(db, table, columns, where)
  if (!rows.length) return

  const columnNames = columns
    .filter(
      (c) =>
        c.is_generated === 'NEVER' && !clientOnlyColumns.has(c.column_name),
    )
    .map((c) => c.column_name)
  const parts = [`\n-- ${table} (${rows.length} rows)\n`]
  for (let i = 0; i < rows.length; i += ROWS_PER_STATEMENT) {
    const chunk = rows.slice(i, i + ROWS_PER_STATEMENT)
    parts.push(`${dumpStatement(table, columnNames, chunk)}\n`)
  }
  return { parts, rows: rows.length }
}

/**
 * Builds the dump of a project from the local database — i.e. of the rows
 * this user has synced. Returns the file as text parts (joined by the
 * caller into a Blob) plus counts.
 */
export const buildProjectDump = async (
  db: Pick<PGlite, 'query'>,
  projectId: string,
  onProgress?: (progress: DumpProgress) => void,
  mapPreferences: ExportedMapPreferences[] = [],
) => {
  if (mapPreferences.some((preference) => preference.projectId !== projectId)) {
    throw new Error('Project dump contains map preferences for another project')
  }
  const projectRes = await db.query<{ name: string | null }>(
    `SELECT name FROM projects WHERE project_id = $1`,
    [projectId],
  )
  const projectName = projectRes.rows[0]?.name ?? null
  if (!projectRes.rows.length) {
    throw new Error(`project ${projectId} not found locally`)
  }

  const parts: string[] = [
    `${DUMP_FORMAT_LINE}\n`,
    `-- project_id: ${projectId}\n`,
    `-- name: ${projectName ?? ''}\n`,
    `-- exported: ${new Date().toISOString()}\n`,
    `-- Restore with psql: run\n`,
    `-- inside a transaction with SET LOCAL electric.syncing = 'true' (see\n`,
    `-- scripts/import-project-dump.mjs); tables are in foreign-key order.\n`,
  ]
  let rowCount = 0
  let tableCount = 0

  for (const { table } of projectTables) {
    const dumped = await tableDump(
      db,
      table,
      projectTableWhere(table, projectId),
    )
    if (!dumped) continue
    parts.push(...dumped.parts)
    rowCount += dumped.rows
    tableCount += 1
    onProgress?.({ table, rows: rowCount })
  }
  const mapPreferenceStatements = mapPreferencesInsertStatements(mapPreferences)
  parts.push(...mapPreferenceStatements)
  const mapPreferenceTables = new Set(
    mapPreferences.flatMap(({ current, initial, membership }) => [
      ...(current ? ['templates'] : []),
      ...(initial && membership ? ['starting_views'] : []),
    ]),
  )

  return {
    parts,
    rowCount: rowCount + mapPreferenceStatements.length,
    tableCount: tableCount + mapPreferenceTables.size,
    projectName,
  }
}

export const safeFileName = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'project'

type SaveFilePickerWindow = Window & {
  showSaveFilePicker?: (options: {
    suggestedName?: string
    types?: { description: string; accept: Record<string, string[]> }[]
  }) => Promise<{
    createWritable: () => Promise<{
      write: (data: Blob) => Promise<void>
      close: () => Promise<void>
    }>
  }>
}

/**
 * Saves the dump: native "save as" dialog where the File System Access API
 * exists (Chromium), else a download. Returns false when the user cancelled.
 */
export const saveProjectDump = async (
  parts: string[],
  projectName: string | null,
) => {
  const blob = new Blob(parts, { type: 'application/sql' })
  const date = new Date().toISOString().slice(0, 10)
  const fileName = `${safeFileName(projectName ?? 'project')}_${date}.sql`

  const picker = (window as SaveFilePickerWindow).showSaveFilePicker
  if (picker) {
    try {
      const handle = await picker({
        suggestedName: fileName,
        types: [
          { description: 'SQL dump', accept: { 'application/sql': ['.sql'] } },
        ],
      })
      const writable = await handle.createWritable()
      await writable.write(blob)
      await writable.close()
      return true
    } catch (error) {
      if ((error as Error).name === 'AbortError') return false
      throw error
    }
  }

  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return true
}
