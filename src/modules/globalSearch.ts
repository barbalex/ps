import type { MessageDescriptor } from 'react-intl'

import type { QueryableDb } from './geoQueries.ts'
import { ownFormRoute } from './navigateToOwnForm.ts'

/**
 * Global search: one query over the rows the browser already holds, and the
 * route to each hit's form (global-search-proposal.md).
 *
 * Every word of the term must occur in a row's own label or in its
 * search_text — the folded names of its subproject and places, which
 * src/sql/searchText.sql maintains in the browser. So one word finds an
 * entity itself and, for a place name, everything below it; two words narrow:
 * "Hohwülflingen Süd 2015" is that place's checks and reports from 2015.
 *
 * The query is a one-off db.query, not a live one: it must not re-run with
 * the mounted live queries after every sync, and live-query parameters go
 * through format(), which mangles the % a search term contains.
 */

export const minSearchLength = 2
// more words only make the query longer, not the results better
const maxWords = 5
// per entity group; the heading shows how many there are in total
export const hitsPerGroup = 8

// ---------------------------------------------------------------------------
// term
// ---------------------------------------------------------------------------

export type SearchWord = {
  raw: string
  escaped: string
  // the date format labels carry, if the word names a date at all
  labelDate: string | null
}

// LIKE's wildcards are not something a user means to type
const escapeLike = (text: string) =>
  text.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')

// "19.3.2015", "19-03-2015" and "2015-03-19" all name the label "2015.03.19"
export const labelDate = (word: string): string | null => {
  const yearFirst = /^(\d{4})[.-](\d{1,2})[.-](\d{1,2})$/.exec(word)
  const dayFirst = /^(\d{1,2})[.-](\d{1,2})[.-](\d{4})$/.exec(word)
  // the groups come in the order they were written: year month day, or
  // day month year
  const [year, month, day] =
    yearFirst ? yearFirst.slice(1)
    : dayFirst ? [dayFirst[3], dayFirst[2], dayFirst[1]]
    : []
  if (!year || !month || !day) return null
  const pad = (part: string) => part.padStart(2, '0')
  return `${year}.${pad(month)}.${pad(day)}`
}

/** null when the term is too short to search for */
export const normalizeSearchTerm = (input: string): SearchWord[] | null => {
  const trimmed = input.trim()
  if (trimmed.length < minSearchLength) return null
  return trimmed
    .split(/\s+/)
    .slice(0, maxWords)
    .map((raw) => ({
      raw,
      escaped: escapeLike(raw),
      labelDate: labelDate(raw),
    }))
}

// ---------------------------------------------------------------------------
// routes
// ---------------------------------------------------------------------------

type ScopeIds = { projectId: string; subprojectId: string }

type PlaceIds = ScopeIds & {
  placeId: string
  parentPlaceId: string | null
}

const projectRoute = (projectId: string) =>
  ({
    to: '/data/projects/$projectId/project',
    params: { projectId },
  }) as const

const SUBPROJECT_BASE = '/data/projects/$projectId/subprojects/$subprojectId'

const subprojectRoute = ({ projectId, subprojectId }: ScopeIds) =>
  ({
    to: `${SUBPROJECT_BASE}/subproject`,
    params: { projectId, subprojectId },
  }) as const

const goalRoute = (ids: ScopeIds, goalId: string) =>
  ({
    to: `${SUBPROJECT_BASE}/goals/$goalId/goal`,
    params: {
      projectId: ids.projectId,
      subprojectId: ids.subprojectId,
      goalId,
    },
  }) as const

const goalReportRoute = (ids: ScopeIds, goalId: string, goalReportId: string) =>
  ({
    to: `${SUBPROJECT_BASE}/goals/$goalId/reports/$goalReportId`,
    params: {
      projectId: ids.projectId,
      subprojectId: ids.subprojectId,
      goalId,
      goalReportId,
    },
  }) as const

// the typed `to` names the form of an index route without its trailing slash
const subprojectReportRoute = (ids: ScopeIds, subprojectReportId: string) =>
  ({
    to: `${SUBPROJECT_BASE}/reports/$subprojectReportId`,
    params: {
      projectId: ids.projectId,
      subprojectId: ids.subprojectId,
      subprojectReportId,
    },
  }) as const

const projectReportRoute = (projectId: string, projectReportId: string) =>
  ({
    to: '/data/projects/$projectId/reports/$projectReportId',
    params: { projectId, projectReportId },
  }) as const

// a level-2 place nests under its parent, which the route then names placeId
// while the place itself is placeId2 (as ownFormRoute does)
const placeRouteBase = ({ parentPlaceId }: PlaceIds) =>
  parentPlaceId ?
    ('/data/projects/$projectId/subprojects/$subprojectId/places/$placeId/places/$placeId2' as const)
  : ('/data/projects/$projectId/subprojects/$subprojectId/places/$placeId' as const)

const placeRouteParams = (ids: PlaceIds) => ({
  projectId: ids.projectId,
  subprojectId: ids.subprojectId,
  placeId: ids.parentPlaceId ?? ids.placeId,
  ...(ids.parentPlaceId && { placeId2: ids.placeId }),
})

const checkReportRoute = (ids: PlaceIds, checkReportId: string) =>
  ({
    to: `${placeRouteBase(ids)}/check-reports/$checkReportId/report`,
    params: { ...placeRouteParams(ids), checkReportId },
  }) as const

const actionReportRoute = (ids: PlaceIds, actionReportId: string) =>
  ({
    to: `${placeRouteBase(ids)}/action-reports/$actionReportId/report`,
    params: { ...placeRouteParams(ids), actionReportId },
  }) as const

const checkFileRoute = (ids: PlaceIds, checkId: string, fileId: string) =>
  ({
    to: `${placeRouteBase(ids)}/checks/$checkId/files/$fileId`,
    params: { ...placeRouteParams(ids), checkId, fileId },
  }) as const

const actionFileRoute = (ids: PlaceIds, actionId: string, fileId: string) =>
  ({
    to: `${placeRouteBase(ids)}/actions/$actionId/files/$fileId`,
    params: { ...placeRouteParams(ids), actionId, fileId },
  }) as const

const placeFileRoute = (ids: PlaceIds, fileId: string) =>
  ({
    to: `${placeRouteBase(ids)}/files/$fileId`,
    params: { ...placeRouteParams(ids), fileId },
  }) as const

const subprojectFileRoute = (ids: ScopeIds, fileId: string) =>
  ({
    to: `${SUBPROJECT_BASE}/files/$fileId`,
    params: {
      projectId: ids.projectId,
      subprojectId: ids.subprojectId,
      fileId,
    },
  }) as const

const projectFileRoute = (projectId: string, fileId: string) =>
  ({
    to: '/data/projects/$projectId/files/$fileId',
    params: { projectId, fileId },
  }) as const

const subprojectChartRoute = (ids: ScopeIds, chartId: string) =>
  ({
    to: `${SUBPROJECT_BASE}/charts/$chartId/settings`,
    params: {
      projectId: ids.projectId,
      subprojectId: ids.subprojectId,
      chartId,
    },
  }) as const

// a chart of the project's own, or one it offers to its subprojects
const projectChartRoute = (
  projectId: string,
  chartId: string,
  template: boolean,
) =>
  ({
    to:
      template ?
        '/data/projects/$projectId/subproject-charts/$chartId/settings'
      : '/data/projects/$projectId/charts/$chartId/settings',
    params: { projectId, chartId },
  }) as const

const taxonRoute = (projectId: string, taxonomyId: string, taxonId: string) =>
  ({
    to: '/data/projects/$projectId/taxonomies/$taxonomyId/taxa/$taxonId',
    params: { projectId, taxonomyId, taxonId },
  }) as const

const listRoute = (projectId: string, listId: string) =>
  ({
    to: '/data/projects/$projectId/lists/$listId/list',
    params: { projectId, listId },
  }) as const

const listValueRoute = (
  projectId: string,
  listId: string,
  listValueId: string,
) =>
  ({
    to: '/data/projects/$projectId/lists/$listId/values/$listValueId',
    params: { projectId, listId, listValueId },
  }) as const

const userRoute = (userId: string) =>
  ({ to: '/data/users/$userId', params: { userId } }) as const

// const-asserted on purpose: a plain string would let navigate() accept a
// path that exists nowhere and params that do not fit it
export type SearchTarget =
  | ReturnType<typeof ownFormRoute>
  | ReturnType<typeof projectRoute>
  | ReturnType<typeof subprojectRoute>
  | ReturnType<typeof goalRoute>
  | ReturnType<typeof goalReportRoute>
  | ReturnType<typeof subprojectReportRoute>
  | ReturnType<typeof projectReportRoute>
  | ReturnType<typeof checkReportRoute>
  | ReturnType<typeof actionReportRoute>
  | ReturnType<typeof checkFileRoute>
  | ReturnType<typeof actionFileRoute>
  | ReturnType<typeof placeFileRoute>
  | ReturnType<typeof subprojectFileRoute>
  | ReturnType<typeof projectFileRoute>
  | ReturnType<typeof subprojectChartRoute>
  | ReturnType<typeof projectChartRoute>
  | ReturnType<typeof taxonRoute>
  | ReturnType<typeof listRoute>
  | ReturnType<typeof listValueRoute>
  | ReturnType<typeof userRoute>

// ---------------------------------------------------------------------------
// hits
// ---------------------------------------------------------------------------

export type SearchEntityKey =
  | 'projects'
  | 'subprojects'
  | 'places'
  | 'checks'
  | 'actions'
  | 'goals'
  | 'reports'
  | 'taxa'
  | 'files'
  | 'charts'
  | 'lists'
  | 'list_values'
  | 'users'

// generic on purpose: results span projects, which name these differently
export const searchEntityHeadings: Record<SearchEntityKey, MessageDescriptor> =
  {
    projects: {
      id: 'globalSearchHeadingProjects',
      defaultMessage: 'Projekte',
    },
    subprojects: {
      id: 'globalSearchHeadingSubprojects',
      defaultMessage: 'Teilprojekte',
    },
    places: { id: 'globalSearchHeadingPlaces', defaultMessage: 'Orte' },
    checks: { id: 'globalSearchHeadingChecks', defaultMessage: 'Kontrollen' },
    actions: {
      id: 'globalSearchHeadingActions',
      defaultMessage: 'Massnahmen',
    },
    goals: { id: 'globalSearchHeadingGoals', defaultMessage: 'Ziele' },
    reports: { id: 'globalSearchHeadingReports', defaultMessage: 'Berichte' },
    taxa: { id: 'globalSearchHeadingTaxa', defaultMessage: 'Taxa' },
    files: { id: 'globalSearchHeadingFiles', defaultMessage: 'Dateien' },
    charts: {
      id: 'globalSearchHeadingCharts',
      defaultMessage: 'Diagramme',
    },
    lists: { id: 'globalSearchHeadingLists', defaultMessage: 'Listen' },
    list_values: {
      id: 'globalSearchHeadingListValues',
      defaultMessage: 'Listenwerte',
    },
    users: { id: 'globalSearchHeadingUsers', defaultMessage: 'Benutzer' },
  }

export type SearchHit = {
  entity: SearchEntityKey
  id: string
  label: string | null
  // 0 exact, 1 prefix, 2 word start, 3 somewhere inside
  rank: number
  // position within the group, and the group's full size
  position: number
  total: number
  // the names above the hit, to tell same-labelled rows apart
  path: string | null
  projectId: string | null
  subprojectId: string | null
  placeId: string | null
  parentPlaceId: string | null
  taxonomyId: string | null
  goalId: string | null
  listId: string | null
  checkId: string | null
  actionId: string | null
  // reports: goal | subproject | project | check | action. Charts: template
  kind: string | null
}

// ---------------------------------------------------------------------------
// query
// ---------------------------------------------------------------------------

// where a word may be found
type Match =
  // a folded search_text column: ps_fold() folds the word on its way in
  | { kind: 'folded'; column: string }
  // a column matched as it is; with dates, a date in any notation does too
  | { kind: 'plain'; column: string; dates?: boolean }
  // a column whose accents must not matter
  | { kind: 'unaccented'; column: string }

/** one statement; null when the term is too short to search for */
export const buildSearchSql = (
  input: string,
): { sql: string; params: string[] } | null => {
  const words = normalizeSearchTerm(input)
  if (!words) return null
  const params: string[] = []
  const bind = (value: string) => `$${params.push(value)}`
  const contains = (value: string) => `%${value}%`

  // every word must occur somewhere; each match says where to look for it
  const where = (matches: Match[]) =>
    words
      .map((word) => {
        const alternatives: string[] = []
        for (const match of matches) {
          if (match.kind === 'folded') {
            alternatives.push(
              `${match.column} LIKE '%' || ps_fold(${bind(word.escaped)}) || '%'`,
            )
          } else if (match.kind === 'plain') {
            alternatives.push(
              `${match.column} ILIKE ${bind(contains(word.escaped))}`,
            )
            if (match.dates && word.labelDate) {
              alternatives.push(
                `${match.column} ILIKE ${bind(contains(escapeLike(word.labelDate)))}`,
              )
            }
          } else {
            alternatives.push(
              `unaccent(${match.column}) ILIKE unaccent(${bind(contains(word.escaped))})`,
            )
          }
        }
        return alternatives.length > 1 ?
            `(${alternatives.join(' OR ')})`
          : (alternatives[0] ?? 'FALSE')
      })
      .join(' AND ')

  // ranked on the first word against the row's own label
  const rank = (label: string) => {
    const first = words[0]?.escaped
    if (!first) return '3'
    return `CASE
      WHEN ${label} ILIKE ${bind(first)} THEN 0
      WHEN ${label} ILIKE ${bind(`${first}%`)} THEN 1
      WHEN ${label} ILIKE ${bind(`% ${first}%`)} THEN 2
      ELSE 3 END`
  }

  const own = (column: string, dates = false): Match => ({
    kind: 'plain',
    column,
    dates,
  })
  const folded = (column: string): Match => ({ kind: 'folded', column })
  const unaccented = (column: string): Match => ({ kind: 'unaccented', column })

  // what sits above the row. One helper for every arm, so they all return
  // the same columns in the same order — a UNION needs that.
  type Above = {
    project?: string | null
    subproject?: string | null
    place?: string | null
    parentPlace?: string | null
    taxonomy?: string | null
    goal?: string | null
    list?: string | null
    check?: string | null
    action?: string | null
    // an sql expression, so a literal comes in quoted
    kind?: string | null
  }
  const above = (ids: Above) =>
    [
      [ids.project, 'project_id'],
      [ids.subproject, 'subproject_id'],
      [ids.place, 'place_id'],
      [ids.parentPlace, 'parent_place_id'],
      [ids.taxonomy, 'taxonomy_id'],
      [ids.goal, 'goal_id'],
      [ids.list, 'list_id'],
      [ids.check, 'check_id'],
      [ids.action, 'action_id'],
      [ids.kind, 'kind'],
    ]
      .map(
        ([expression, name]) =>
          `${expression ?? (name === 'kind' ? 'NULL::text' : 'NULL::uuid')} AS ${name}`,
      )
      .join(', ')

  const placeLabel =
    "coalesce(nullif(p.label, ''), nullif(p.name, ''), p.place_id::text)"
  const projectLabel =
    "coalesce(nullif(name, ''), nullif(label, ''), project_id::text)"
  const taxonLabel =
    "coalesce(nullif(t.name, ''), nullif(t.label, ''), t.taxon_id::text)"
  const fileLabel =
    "coalesce(nullif(f.name, ''), nullif(f.label, ''), f.file_id::text)"
  const chartLabel =
    "coalesce(nullif(ch.name, ''), nullif(ch.label, ''), ch.chart_id::text)"
  const listLabel =
    "coalesce(nullif(l.name, ''), nullif(l.label, ''), l.list_id::text)"
  const userLabel =
    "coalesce(nullif(u.name, ''), nullif(u.email, ''), u.user_id::text)"

  const nameable = (alias: string): Match[] => [
    unaccented(`${alias}.label`),
    unaccented(`${alias}.name`),
  ]
  // checks, actions and their reports: findable by what is above them, and
  // by their own date
  const dated = (alias: string): Match[] => [
    folded(`${alias}.search_text`),
    own(`${alias}.label`, true),
  ]

  const arms = [
    `SELECT 1 AS ord, 'projects' AS entity, project_id AS id, ${projectLabel} AS label, ${rank(projectLabel)} AS rank,
       ${above({ project: 'project_id' })}
     FROM projects
     WHERE ${where([own('name'), own('label')])}`,

    `SELECT 2 AS ord, 'subprojects' AS entity, sp.subproject_id AS id, sp.label AS label, ${rank('sp.label')} AS rank,
       ${above({ project: 'sp.project_id', subproject: 'sp.subproject_id' })}
     FROM subprojects sp
     WHERE ${where([unaccented('sp.label')])}`,

    // a place's search_text holds its own names too
    `SELECT 3 AS ord, 'places' AS entity, p.place_id AS id, ${placeLabel} AS label, ${rank(placeLabel)} AS rank,
       ${above({
         project: 'sp.project_id',
         subproject: 'p.subproject_id',
         place: 'p.place_id',
         parentPlace: 'p.parent_id',
       })}
     FROM places p
     JOIN subprojects sp USING (subproject_id)
     WHERE ${where([folded('p.search_text')])}`,

    `SELECT 4 AS ord, 'checks' AS entity, c.check_id AS id, c.label AS label, ${rank('c.label')} AS rank,
       ${above({
         project: 'sp.project_id',
         subproject: 'p.subproject_id',
         place: 'p.place_id',
         parentPlace: 'p.parent_id',
       })}
     FROM checks c
     JOIN places p USING (place_id)
     JOIN subprojects sp USING (subproject_id)
     WHERE ${where(dated('c'))}`,

    `SELECT 5 AS ord, 'actions' AS entity, a.action_id AS id, a.label AS label, ${rank('a.label')} AS rank,
       ${above({
         project: 'sp.project_id',
         subproject: 'p.subproject_id',
         place: 'p.place_id',
         parentPlace: 'p.parent_id',
       })}
     FROM actions a
     JOIN places p USING (place_id)
     JOIN subprojects sp USING (subproject_id)
     WHERE ${where(dated('a'))}`,

    `SELECT 6 AS ord, 'goals' AS entity, g.goal_id AS id, g.label AS label, ${rank('g.label')} AS rank,
       ${above({ project: 'sp.project_id', subproject: 'g.subproject_id' })}
     FROM goals g
     JOIN subprojects sp USING (subproject_id)
     WHERE ${where([unaccented('g.label')])}`,

    // 7 reports of every kind, each labelled by its year
    `SELECT 7 AS ord, 'reports' AS entity, gr.goal_report_id AS id, gr.label AS label, ${rank('gr.label')} AS rank,
       ${above({
         project: 'sp.project_id',
         subproject: 'g.subproject_id',
         goal: 'g.goal_id',
         kind: "'goal'",
       })}
     FROM goal_reports gr
     JOIN goals g USING (goal_id)
     JOIN subprojects sp USING (subproject_id)
     WHERE ${where([own('gr.label', true)])}`,

    `SELECT 7 AS ord, 'reports' AS entity, sr.subproject_report_id AS id, sr.label AS label, ${rank('sr.label')} AS rank,
       ${above({
         project: 'sp.project_id',
         subproject: 'sr.subproject_id',
         kind: "'subproject'",
       })}
     FROM subproject_reports sr
     JOIN subprojects sp USING (subproject_id)
     WHERE ${where([own('sr.label', true)])}`,

    `SELECT 7 AS ord, 'reports' AS entity, pr.project_report_id AS id, pr.label AS label, ${rank('pr.label')} AS rank,
       ${above({ project: 'pr.project_id', kind: "'project'" })}
     FROM project_reports pr
     WHERE ${where([own('pr.label', true)])}`,

    `SELECT 7 AS ord, 'reports' AS entity, cr.place_check_report_id AS id, cr.label AS label, ${rank('cr.label')} AS rank,
       ${above({
         project: 'sp.project_id',
         subproject: 'p.subproject_id',
         place: 'p.place_id',
         parentPlace: 'p.parent_id',
         kind: "'check'",
       })}
     FROM check_reports cr
     JOIN places p USING (place_id)
     JOIN subprojects sp USING (subproject_id)
     WHERE ${where(dated('cr'))}`,

    `SELECT 7 AS ord, 'reports' AS entity, ar.place_action_report_id AS id, ar.label AS label, ${rank('ar.label')} AS rank,
       ${above({
         project: 'sp.project_id',
         subproject: 'p.subproject_id',
         place: 'p.place_id',
         parentPlace: 'p.parent_id',
         kind: "'action'",
       })}
     FROM action_reports ar
     JOIN places p USING (place_id)
     JOIN subprojects sp USING (subproject_id)
     WHERE ${where(dated('ar'))}`,

    `SELECT 8 AS ord, 'taxa' AS entity, t.taxon_id AS id, ${taxonLabel} AS label, ${rank(taxonLabel)} AS rank,
       ${above({ project: 'tx.project_id', taxonomy: 't.taxonomy_id' })}
     FROM taxa t
     JOIN taxonomies tx USING (taxonomy_id)
     WHERE ${where(nameable('t'))}`,

    // a file hangs off exactly one of project, subproject, place, check, action
    `SELECT 9 AS ord, 'files' AS entity, f.file_id AS id, ${fileLabel} AS label, ${rank(fileLabel)} AS rank,
       ${above({
         project: 'coalesce(f.project_id, sp.project_id)',
         subproject: 'coalesce(f.subproject_id, p.subproject_id)',
         place: 'p.place_id',
         parentPlace: 'p.parent_id',
         check: 'f.check_id',
         action: 'f.action_id',
       })}
     FROM files f
     LEFT JOIN checks c ON c.check_id = f.check_id
     LEFT JOIN actions a ON a.action_id = f.action_id
     LEFT JOIN places p ON p.place_id = coalesce(f.place_id, c.place_id, a.place_id)
     LEFT JOIN subprojects sp ON sp.subproject_id = coalesce(f.subproject_id, p.subproject_id)
     WHERE ${where(nameable('f'))}`,

    `SELECT 10 AS ord, 'charts' AS entity, ch.chart_id AS id, ${chartLabel} AS label, ${rank(chartLabel)} AS rank,
       ${above({
         project: 'ch.project_id',
         subproject: 'ch.subproject_id',
         kind: "CASE WHEN ch.for_subprojects THEN 'template' END",
       })}
     FROM charts ch
     WHERE ${where(nameable('ch'))}`,

    `SELECT 11 AS ord, 'lists' AS entity, l.list_id AS id, ${listLabel} AS label, ${rank(listLabel)} AS rank,
       ${above({ project: 'l.project_id', list: 'l.list_id' })}
     FROM lists l
     WHERE ${where(nameable('l'))}`,

    `SELECT 12 AS ord, 'list_values' AS entity, lv.list_value_id AS id, lv.label AS label, ${rank('lv.label')} AS rank,
       ${above({ project: 'l.project_id', list: 'lv.list_id' })}
     FROM list_values lv
     JOIN lists l USING (list_id)
     WHERE ${where([unaccented('lv.label')])}`,

    `SELECT 13 AS ord, 'users' AS entity, u.user_id AS id, ${userLabel} AS label, ${rank(userLabel)} AS rank,
       ${above({})}
     FROM users u
     WHERE ${where(nameable('u'))}`,
  ]

  const sql = `
    WITH hits AS (
      ${arms.join('\n      UNION ALL\n')}
    ), ranked AS (
      SELECT *,
             row_number() OVER (PARTITION BY entity ORDER BY rank, label, id) AS position,
             count(*) OVER (PARTITION BY entity) AS total
      FROM hits
    )
    SELECT * FROM ranked
    WHERE position <= ${hitsPerGroup}
    ORDER BY ord, rank, label, id`

  return { sql, params }
}

type HitRow = {
  entity: string
  id: string
  label: string | null
  rank: number | string
  position: number | string
  total: number | string
  project_id: string | null
  subproject_id: string | null
  place_id: string | null
  parent_place_id: string | null
  taxonomy_id: string | null
  goal_id: string | null
  list_id: string | null
  check_id: string | null
  action_id: string | null
  kind: string | null
}

const toHit = (row: HitRow): SearchHit => ({
  entity: row.entity as SearchEntityKey,
  id: row.id,
  label: row.label,
  rank: Number(row.rank),
  position: Number(row.position),
  total: Number(row.total),
  path: null,
  projectId: row.project_id,
  subprojectId: row.subproject_id,
  placeId: row.place_id,
  parentPlaceId: row.parent_place_id,
  taxonomyId: row.taxonomy_id,
  goalId: row.goal_id,
  listId: row.list_id,
  checkId: row.check_id,
  actionId: row.action_id,
  kind: row.kind,
})

// ---------------------------------------------------------------------------
// the names above a hit
// ---------------------------------------------------------------------------

type PathKind = 'place' | 'subproject' | 'project'

// which row's names sit above the hit. `ancestors` leaves that row out: a
// place is told apart by what lies above it, a check by the place itself.
const pathSource = (
  hit: SearchHit,
): { kind: PathKind; id: string | null; part: 'ancestors' | 'path' } | null => {
  const place = { kind: 'place', id: hit.placeId, part: 'path' } as const
  const subproject = {
    kind: 'subproject',
    id: hit.subprojectId,
    part: 'path',
  } as const
  const project = {
    kind: 'project',
    id: hit.projectId,
    part: 'path',
  } as const

  switch (hit.entity) {
    case 'projects':
    case 'users':
      return null
    case 'places':
      return { kind: 'place', id: hit.placeId, part: 'ancestors' }
    case 'subprojects':
      return { kind: 'subproject', id: hit.id, part: 'ancestors' }
    case 'checks':
    case 'actions':
      return place
    case 'goals':
      return subproject
    case 'reports':
      if (hit.kind === 'check' || hit.kind === 'action') return place
      return hit.kind === 'project' ? project : subproject
    case 'files':
      if (hit.placeId) return place
      return hit.subprojectId ? subproject : project
    case 'charts':
      return hit.subprojectId ? subproject : project
    default:
      return project
  }
}

const unique = (values: (string | null | undefined)[]) => [
  ...new Set(values.filter((value): value is string => !!value)),
]

type PathRow = {
  kind: PathKind
  id: string
  ancestors: string | null
  path: string | null
}

type Path = { ancestors: string | null; path: string | null }

// one statement for the few hits that are shown, joined on their ids
const fetchPaths = async (
  db: QueryableDb,
  hits: SearchHit[],
): Promise<Map<string, Path>> => {
  const sources = hits
    .map((hit) => pathSource(hit))
    .filter((source): source is NonNullable<typeof source> => source !== null)
  const idsOf = (kind: PathKind) =>
    unique(sources.filter((source) => source.kind === kind).map((s) => s.id))
  const places = idsOf('place')
  const subprojects = idsOf('subproject')
  const projects = idsOf('project')
  if (!places.length && !subprojects.length && !projects.length) {
    return new Map()
  }

  const res = await db.query<PathRow>(
    `SELECT 'place' AS kind, p.place_id AS id,
        concat_ws(' / ', nullif(sp.label, ''),
          CASE WHEN p.level = 2 THEN nullif(pp.label, '') END) AS ancestors,
        concat_ws(' / ', nullif(sp.label, ''),
          CASE WHEN p.level = 2 THEN nullif(pp.label, '') END,
          nullif(p.label, '')) AS path
      FROM places p
      LEFT JOIN subprojects sp USING (subproject_id)
      LEFT JOIN places pp ON pp.place_id = p.parent_id
      WHERE p.place_id = ANY($1::uuid[])
      UNION ALL
      SELECT 'subproject', sp.subproject_id, nullif(pr.name, ''),
        concat_ws(' / ', nullif(pr.name, ''), nullif(sp.label, ''))
      FROM subprojects sp
      LEFT JOIN projects pr USING (project_id)
      WHERE sp.subproject_id = ANY($2::uuid[])
      UNION ALL
      SELECT 'project', pr.project_id, NULL, nullif(pr.name, '')
      FROM projects pr
      WHERE pr.project_id = ANY($3::uuid[])`,
    [places, subprojects, projects],
  )

  return new Map(
    res.rows.map((row) => [
      `${row.kind}:${row.id}`,
      { ancestors: row.ancestors, path: row.path },
    ]),
  )
}

/** the hits for a term, in group order, at most hitsPerGroup per group */
export const search = async (
  db: QueryableDb,
  input: string,
): Promise<SearchHit[]> => {
  const built = buildSearchSql(input)
  if (!built) return []
  const hits = (await db.query<HitRow>(built.sql, built.params)).rows.map(toHit)
  const paths = await fetchPaths(db, hits)
  return hits.map((hit) => {
    const source = pathSource(hit)
    if (!source?.id) return hit
    const path = paths.get(`${source.kind}:${source.id}`)
    return {
      ...hit,
      path:
        (source.part === 'ancestors' ? path?.ancestors : path?.path) ?? null,
    }
  })
}

// ---------------------------------------------------------------------------
// the form of a hit
// ---------------------------------------------------------------------------

const placeIds = (hit: SearchHit): PlaceIds | null =>
  hit.projectId && hit.subprojectId && hit.placeId ?
    {
      projectId: hit.projectId,
      subprojectId: hit.subprojectId,
      placeId: hit.placeId,
      parentPlaceId: hit.parentPlaceId,
    }
  : null

/** null when the browser lacks a row the route needs */
export const searchTarget = (hit: SearchHit): SearchTarget | null => {
  const ids = placeIds(hit)
  const scope: ScopeIds | null =
    hit.projectId && hit.subprojectId ?
      { projectId: hit.projectId, subprojectId: hit.subprojectId }
    : null

  switch (hit.entity) {
    case 'projects':
      return hit.projectId ? projectRoute(hit.projectId) : null
    case 'subprojects':
      return scope ? subprojectRoute(scope) : null
    case 'places':
    case 'checks':
    case 'actions': {
      // ownFormRoute names the tables in the singular
      const ownTable =
        hit.entity === 'places' ? 'place'
        : hit.entity === 'checks' ? 'check'
        : 'action'
      return ids ?
          ownFormRoute(
            ownTable,
            hit.id,
            ids.projectId,
            ids.subprojectId,
            ids.placeId,
            ids.parentPlaceId,
          )
        : null
    }
    case 'goals':
      return scope ? goalRoute(scope, hit.id) : null
    case 'reports':
      if (hit.kind === 'goal') {
        return scope && hit.goalId ?
            goalReportRoute(scope, hit.goalId, hit.id)
          : null
      }
      if (hit.kind === 'subproject') {
        return scope ? subprojectReportRoute(scope, hit.id) : null
      }
      if (hit.kind === 'project') {
        return hit.projectId ? projectReportRoute(hit.projectId, hit.id) : null
      }
      if (hit.kind === 'check')
        return ids ? checkReportRoute(ids, hit.id) : null
      return hit.kind === 'action' && ids ?
          actionReportRoute(ids, hit.id)
        : null
    case 'taxa':
      return hit.projectId && hit.taxonomyId ?
          taxonRoute(hit.projectId, hit.taxonomyId, hit.id)
        : null
    case 'files':
      // a file on a check or an action needs that row's place: falling back
      // to the subproject would open a route the file is not in
      if (hit.checkId) {
        return ids ? checkFileRoute(ids, hit.checkId, hit.id) : null
      }
      if (hit.actionId) {
        return ids ? actionFileRoute(ids, hit.actionId, hit.id) : null
      }
      if (ids) return placeFileRoute(ids, hit.id)
      if (scope) return subprojectFileRoute(scope, hit.id)
      return hit.projectId ? projectFileRoute(hit.projectId, hit.id) : null
    case 'charts':
      if (scope) return subprojectChartRoute(scope, hit.id)
      return hit.projectId ?
          projectChartRoute(hit.projectId, hit.id, hit.kind === 'template')
        : null
    case 'lists':
      return hit.projectId ? listRoute(hit.projectId, hit.id) : null
    case 'list_values':
      return hit.projectId && hit.listId ?
          listValueRoute(hit.projectId, hit.listId, hit.id)
        : null
    case 'users':
      return userRoute(hit.id)
  }
}

// ---------------------------------------------------------------------------
// highlighting
// ---------------------------------------------------------------------------

export type LabelPart = { text: string; match: boolean }

// case and accents ignored, like the search itself. Unlike unaccent() this
// leaves characters such as ß alone, so a match may go unhighlighted — the
// hit is still found, which is what matters.
const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

/** the label split into the parts that match one of the words and the rest */
export const highlightLabel = (
  label: string,
  words: SearchWord[],
): LabelPart[] => {
  // the folded label, character by character, so a match found in it can be
  // mapped back onto the label. A combining mark folds to nothing.
  const lengths = Array.from(label, (char) => fold(char).length)
  const folded = Array.from(label, (char) => fold(char)).join('')

  const needles = unique(
    words.flatMap((word) => [
      fold(word.raw),
      word.labelDate ? fold(word.labelDate) : null,
    ]),
  ).sort((a, b) => b.length - a.length)

  const matched = new Array<boolean>(folded.length).fill(false)
  for (const needle of needles) {
    for (
      let at = folded.indexOf(needle);
      at !== -1;
      at = folded.indexOf(needle, at + 1)
    ) {
      matched.fill(true, at, at + needle.length)
    }
  }

  const parts: LabelPart[] = []
  let at = 0
  Array.from(label).forEach((char, index) => {
    const length = lengths[index] ?? 0
    // a combining mark belongs to the letter it completes
    const isMatch =
      length === 0 ? (parts.at(-1)?.match ?? false) : (matched[at] ?? false)
    at += length
    const last = parts.at(-1)
    if (last && last.match === isMatch) last.text += char
    else parts.push({ text: char, match: isMatch })
  })
  return parts
}
