import type { ExportedMapPreferences } from '../mapPreferencesExport.ts'
import {
  mapStartingViewPattern,
  mapTemplatePattern,
  parseMapView,
  statementPattern,
} from '../projectDump/parseProjectDump.ts'
import { ProjectDumpError } from '../projectDump/parseProjectDump.ts'
import { DUMP_FORMAT_LINE } from './exportUserSql.ts'
import { UserDumpError } from './UserDumpError.ts'

/**
 * Reading of the file exportUserSql.ts writes; no app deps. It splits the
 * file into what the import (scratchDb.ts) runs where — the schema into a
 * database of its own, then the rows — and checks every line of the data
 * part before any of it is run: a file is the user's, but it may be
 * anything.
 */

export type ParsedUserDump = {
  /** the extensions and the schema of the day the file was made */
  schemaSql: string
  /**
   * The rows as statements, without the transaction the file wraps them in:
   * the import opens one of its own and sets the sync flag itself, so that
   * the file's triggers derive nothing while it loads.
   */
  rowsSql: string
  exportedAt: Date | null
  /** the tables with rows, in the file's order */
  tables: string[]
  mapPreferences: ExportedMapPreferences[]
}

// written by the export as a line of its own; rows are one line each and
// carry their line breaks escaped, so it cannot occur in the data
const DATA_MARKER = '\n-- the data\n'
const DATA_FIRST_LINE = '-- the data'
const BEGIN = 'BEGIN;'
const COMMIT = 'COMMIT;'
const SYNC_FLAG = "SET LOCAL electric.syncing = 'true';"

const invalid = (detail: string) =>
  new UserDumpError('invalid', `not a user data dump of this app: ${detail}`)

// the statement the export writes, and nothing after it on the line
const rowStatementPattern = new RegExp(
  `${statementPattern.source} ON CONFLICT DO NOTHING;$`,
)

const viewOf = (value: string, table: string) => {
  try {
    return parseMapView(value, table)
  } catch (error) {
    if (error instanceof ProjectDumpError) throw invalid(error.message)
    throw error
  }
}

/** one of the two map preference statements, by project; null for any other */
const mapStatement = (
  line: string,
):
  | ({ projectId: string } & Pick<
      ExportedMapPreferences,
      'current' | 'initial' | 'membership'
    >)
  | null => {
  const template = mapTemplatePattern.exec(line)
  if (template) {
    const [, projectId, view] = template
    return {
      projectId: projectId!,
      current: viewOf(view!, 'map_preferences.templates'),
      initial: null,
      membership: null,
    }
  }
  const startingView = mapStartingViewPattern.exec(line)
  if (startingView) {
    const [, membership, projectId, view] = startingView
    return {
      projectId: projectId!,
      current: null,
      initial: viewOf(view!, 'map_preferences.starting_views'),
      membership: membership!,
    }
  }
  return null
}

export const parseUserDump = (text: string): ParsedUserDump => {
  if (!text.startsWith(DUMP_FORMAT_LINE)) {
    throw invalid('the first line is not the one this app writes')
  }
  const at = text.lastIndexOf(DATA_MARKER)
  if (at < 0) throw invalid('it has no data part')
  const header = text.slice(0, at)
  const schemaSql = header.slice(header.indexOf('\n') + 1)
  const exported = /^-- exported: (\S+)$/m.exec(header)
  const exportedAt = exported ? new Date(exported[1]!) : null
  const dataSql = text.slice(at + 1)
  if (!dataSql.startsWith(DATA_FIRST_LINE)) {
    throw invalid('it has no data part')
  }

  // one transaction: BEGIN first, COMMIT last, and nothing after it
  const statements: string[] = []
  const tables: string[] = []
  const preferences = new Map<string, ExportedMapPreferences>()
  let begun = false
  let ended = false
  for (const line of dataSql.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('--')) continue
    if (!begun) {
      if (trimmed !== BEGIN)
        throw invalid('its rows are not in one transaction')
      begun = true
      continue
    }
    if (trimmed === COMMIT) {
      ended = true
      continue
    }
    if (ended) throw invalid('a statement after the end of the rows')
    if (trimmed === SYNC_FLAG) continue
    if (/^SET\b/i.test(trimmed)) {
      throw invalid(`a setting among the rows: ${trimmed.slice(0, 40)}`)
    }

    const map = mapStatement(trimmed)
    if (map) {
      const { projectId, current, initial, membership } = map
      const known = preferences.get(projectId)
      if ((current && known?.current) || (initial && known?.initial)) {
        throw invalid(`map preferences twice for project ${projectId}`)
      }
      preferences.set(projectId, {
        projectId,
        current: current ?? known?.current ?? null,
        initial: initial ?? known?.initial ?? null,
        membership: membership ?? known?.membership ?? null,
      })
    } else if (trimmed.startsWith('INSERT INTO map_preferences.')) {
      throw invalid('invalid map preferences statement')
    } else {
      const match = rowStatementPattern.exec(trimmed)
      const table = match?.[1]
      if (!match || !table) {
        throw invalid(`not a row statement: ${trimmed.slice(0, 80)}`)
      }
      if (!tables.includes(table)) tables.push(table)
    }
    statements.push(trimmed)
  }
  if (!begun || !ended) throw invalid('its rows are not in one transaction')

  return {
    schemaSql,
    rowsSql: `${statements.join('\n')}\n`,
    exportedAt,
    tables,
    mapPreferences: [...preferences.values()],
  }
}
