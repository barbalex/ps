import { projectTables } from '../../../scripts/project-dump-tables.mjs'
import { mapView, type ProjectMapView } from '../projectMapTemplate.ts'
import type { ExportedMapPreferences } from '../mapPreferencesExport.ts'
import { DUMP_TAG } from './exportProjectDump.ts'

/** parsing of the dump format written by exportProjectDump.ts; no app deps */

const knownTables = new Set(projectTables.map((entry) => entry.table))

// dumps written before the rename of 11 November 2026 name the table views
// by their old table name, their key, and the column of place_levels that
// enables them per level
const RENAMED_TABLES: Record<string, string> = {
  filtered_views: 'table_views',
}
const RENAMED_COLUMNS: Record<string, Record<string, string>> = {
  table_views: { filtered_view_id: 'table_view_id' },
  place_levels: { filtered_views: 'table_views' },
}

export type DumpStatement = {
  table: string
  columns: string[]
  rows: Record<string, unknown>[]
}

export type ParsedDump = {
  statements: DumpStatement[]
  projectId: string
  projectName: string | null
  mapPreferences?: ExportedMapPreferences
}

export class ProjectDumpError extends Error {
  constructor(
    public readonly reason: 'invalid' | 'exists' | 'server' | 'offline',
    message: string,
    public readonly projectName: string | null = null,
  ) {
    super(message)
  }
}

const escapedTag = DUMP_TAG.replaceAll('$', '\\$')
export const statementPattern = new RegExp(
  `^INSERT INTO "([a-z_]+)" \\(([^)]+)\\) SELECT [^$]+ FROM jsonb_populate_recordset\\(NULL::"\\1", ${escapedTag}(.*)${escapedTag}::jsonb\\)`,
)

const uuid = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}'
export const mapTemplatePattern = new RegExp(
  `^INSERT INTO map_preferences\\.templates \\(project_id, view\\) VALUES \\('(${uuid})', '((?:''|[^'])*)'::jsonb\\) ON CONFLICT \\(project_id\\) DO UPDATE SET view = EXCLUDED\\.view;$`,
  'i',
)
export const mapStartingViewPattern = new RegExp(
  `^INSERT INTO map_preferences\\.starting_views \\(project_user_id, project_id, view\\) VALUES \\('(${uuid})', '(${uuid})', '((?:''|[^'])*)'::jsonb\\) ON CONFLICT \\(project_user_id\\) DO UPDATE SET project_id = EXCLUDED\\.project_id, view = EXCLUDED\\.view;$`,
  'i',
)

/** one of the two views as the file carries it; not for this app if it does not read */
export const parseMapView = (value: string, table: string): ProjectMapView => {
  try {
    return mapView.assert(JSON.parse(value.replaceAll("''", "'")))
  } catch {
    throw new ProjectDumpError('invalid', `invalid map preferences in ${table}`)
  }
}

export const parseProjectDump = (text: string): ParsedDump => {
  const statements: DumpStatement[] = []
  let mapPreferences: ExportedMapPreferences | undefined
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('--')) continue
    const templateMatch = mapTemplatePattern.exec(trimmed)
    if (templateMatch) {
      if (mapPreferences?.current) {
        throw new ProjectDumpError('invalid', 'duplicate map template')
      }
      const [, projectId, view] = templateMatch
      if (mapPreferences && mapPreferences.projectId !== projectId) {
        throw new ProjectDumpError(
          'invalid',
          'map preferences refer to different projects',
        )
      }
      mapPreferences = {
        projectId: projectId!,
        current: parseMapView(view!, 'map_preferences.templates'),
        initial: mapPreferences?.initial ?? null,
        membership: mapPreferences?.membership ?? null,
      }
      continue
    }
    const startingViewMatch = mapStartingViewPattern.exec(trimmed)
    if (startingViewMatch) {
      if (mapPreferences?.initial) {
        throw new ProjectDumpError('invalid', 'duplicate initial map view')
      }
      const [, membership, projectId, view] = startingViewMatch
      if (mapPreferences && mapPreferences.projectId !== projectId) {
        throw new ProjectDumpError(
          'invalid',
          'map preferences refer to different projects',
        )
      }
      mapPreferences = {
        projectId: projectId!,
        current: mapPreferences?.current ?? null,
        initial: parseMapView(view!, 'map_preferences.starting_views'),
        membership: membership!,
      }
      continue
    }
    if (trimmed.startsWith('INSERT INTO map_preferences.')) {
      throw new ProjectDumpError('invalid', 'invalid map preferences statement')
    }
    const match = statementPattern.exec(trimmed)
    if (!match) {
      throw new ProjectDumpError(
        'invalid',
        `not a project dump of this app: ${trimmed.slice(0, 80)}`,
      )
    }
    const [, written, columnList, json] = match
    const table = RENAMED_TABLES[written!] ?? written!
    if (!knownTables.has(table)) {
      throw new ProjectDumpError('invalid', `unknown table ${written}`)
    }
    let rows: unknown
    try {
      rows = JSON.parse(json!)
    } catch {
      throw new ProjectDumpError('invalid', `invalid row data for ${table}`)
    }
    if (!Array.isArray(rows)) {
      throw new ProjectDumpError('invalid', `invalid row data for ${table}`)
    }
    const renamed = RENAMED_COLUMNS[table]
    const rename = (column: string) => renamed?.[column] ?? column
    statements.push({
      table,
      columns: columnList!
        .split(',')
        .map((c) => rename(c.trim().replace(/^"|"$/g, ''))),
      rows: (rows as Record<string, unknown>[]).map((row) =>
        renamed ?
          Object.fromEntries(
            Object.entries(row).map(([column, value]) => [
              rename(column),
              value,
            ]),
          )
        : row,
      ),
    })
  }

  const projectRows = statements
    .filter((s) => s.table === 'projects')
    .flatMap((s) => s.rows)
  if (projectRows.length !== 1 || !projectRows[0]!.project_id) {
    throw new ProjectDumpError(
      'invalid',
      'the dump must contain exactly one project',
    )
  }
  const projectId = String(projectRows[0]!.project_id)
  if (mapPreferences && mapPreferences.projectId !== projectId) {
    throw new ProjectDumpError(
      'invalid',
      'map preferences belong to another project',
    )
  }
  return {
    statements,
    projectId,
    projectName: (projectRows[0]!.name as string | null) ?? null,
    mapPreferences,
  }
}
