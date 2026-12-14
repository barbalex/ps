import type { PGlite } from '@electric-sql/pglite'

import {
  asOfYear,
  parseSysPeriod,
  statusCode,
  type VersionedRow,
} from '../../../../components/shared/reportVersions.ts'
import { countPlacesPerYear } from './countPlacesRows.ts'
import type Charts from '../../../../models/public/Charts.ts'
import type ChartSubjects from '../../../../models/public/ChartSubjects.ts'
import type Places from '../../../../models/public/Places.ts'
import { andValidated } from '../../../../modules/validatedOnly.ts'

export type ChartSeries = {
  /** key of this series' values within the returned data rows */
  key: string
  /** label shown in the chart legend */
  label: string
  /** the subject the series was built from */
  subject: ChartSubjects
  /** stroke and fill color (auto-split series with a fixed color scheme) */
  color?: string
}

export type ChartData = {
  data: { year: number; [key: string]: number | undefined }[]
  years: number[]
  series: ChartSeries[]
  /**
   * the unit the values were summed in — the subproject's zielrelevant
   * EK-Zähleinheit when one was resolved, else the subject's value_unit.
   * The chart's y-axis label should use it, not the subject's raw unit.
   */
  unit_id?: string
}

/**
 * Groups series back by the subject they were built from — for charts that
 * render each subject in its own diagram (charts.subjects_single).
 */
export const groupSeriesBySubject = (series: ChartSeries[]) => {
  const groups = new Map<string, ChartSeries[]>()
  for (const singleSeries of series) {
    const subjectId = singleSeries.subject.chart_subject_id
    if (!groups.has(subjectId)) groups.set(subjectId, [])
    groups.get(subjectId)!.push(singleSeries)
  }

  return [...groups.values()]
}

type Props = {
  chart: Charts
  subjects: ChartSubjects[]
  subproject_id: string
  project_id?: string
  /** accepts plain PGlite instances as well as the live-extended one */
  db: Pick<PGlite, 'query'>
  /**
   * Server-side historized place versions (live + history). When given,
   * place series count, per year, the places as they were at the end of
   * that year; without it the current local state is used.
   */
  placesVersions?: VersionedRow[]
  /** historized subproject versions (for per-year start_jahr, like apf2) */
  subprojectsVersions?: VersionedRow[]
  /**
   * Year of the report the chart is built for. Like apflora, report charts
   * only show years with historizations, up to the report year — plus the
   * current year, if it is the report year (the live rows cover it).
   */
  reportYear?: number | null
  /**
   * Count validated records only (a report's setting); the chart's own
   * validated_only asks for the same. Each record counts by its own state —
   * places that only qualify another record (a pop for its tpops, a tpop for
   * its reports) are not filtered.
   */
  validatedOnly?: boolean
}

/** label for a series that comes from a single subject (not auto-split) */
const subjectLabel = (subject: ChartSubjects) =>
  subject.name ?? subject.label ?? subject.chart_subject_id

/** sql fragment restricting places to a level, if the subject chose one */
const placeLevelFilter = (level: string | null | undefined) =>
  level === '1'
    ? 'p.parent_id IS NULL'
    : level === '2'
      ? 'p.parent_id IS NOT NULL'
      : 'TRUE'

/** level restriction for versioned place rows (level never changes) */
const versionLevelFilter = (level: string | null | undefined) => (row: VersionedRow) =>
  level === '1'
    ? row.parent_id == null
    : level === '2'
      ? row.parent_id != null
      : true

/** the status code of a versioned place row (from its data jsonb) */
const statusCodeOf = (row: VersionedRow): number | null => {
  const data = row.data as Record<string, unknown> | null
  return statusCode((data?.status as string | null) ?? null)
}

/** first year any of the versions or their since values reaches back to */
const minVersionYear = (rows: VersionedRow[]) => {
  const thisYear = new Date().getFullYear()
  const sinces = rows
    .map((row) => row.since as number | null | undefined)
    .filter((since): since is number => since != null)
  const lowerYears = rows
    .map((row) => parseSysPeriod(row.sys_period).lower)
    .filter((lower): lower is number => lower != null)
    .map((lower) => new Date(lower).getUTCFullYear())
  const all = [...sinces, ...lowerYears]
  return all.length ? Math.min(...all) : thisYear
}

/**
 * The places a chart year counts, mirroring apf2's chart functions
 * (tpop_kontrolliert_for_jber / pop_nach_status_for_jber): the year's
 * historization snapshot, without potential places (status 300) and without
 * places lacking bekannt_seit; tpops additionally need a non-potential,
 * known pop of that year and report relevance — and erloschen ones
 * (101/202) count only in the first year of that status.
 */
export const qualifyingRowsOfYear = (
  rows: VersionedRow[],
  year: number,
  level: string | null | undefined,
): VersionedRow[] => {
  const levelOk = versionLevelFilter(level)
  const yearRows = asOfYear(rows, year, 'place_id')
  const popsOfYear = new Map(
    yearRows
      .filter((row) => row.parent_id == null)
      .map((row) => [row.place_id as string, row]),
  )
  const prevRows = new Map(
    asOfYear(rows, year - 1, 'place_id').map((row) => [
      row.place_id as string,
      row,
    ]),
  )
  return yearRows.filter((row) => {
    if (!levelOk(row)) return false
    // ohne bekannt_seit zählt ein Ort nie (wie in apf2s SQL-Vergleichen)
    const since = row.since as number | null | undefined
    if (since == null || since > year) return false
    const code = statusCodeOf(row)
    if (code == null || code >= 300) return false
    if (row.parent_id == null) return true
    const pop = popsOfYear.get(row.parent_id as string)
    if (!pop) return false
    const popSince = pop.since as number | null | undefined
    if (popSince == null || popSince > year) return false
    const popCode = statusCodeOf(pop)
    if (popCode == null || popCode >= 300) return false
    if (row.relevant_for_reports === false) return false
    if (code === 101 || code === 202) {
      const prev = prevRows.get(row.place_id as string)
      if (prev && statusCodeOf(prev) === code) return false
    }
    return true
  })
}

/** per chart year, how many places count (apf2 rules, see above) */
const countPlaceVersionsPerYear = (
  rows: VersionedRow[],
  maxYear = new Date().getFullYear(),
  level?: string | null,
  // places not to count (pending validation); they still qualify others
  excluded?: Set<string>,
): Record<number, number> => {
  const data: Record<number, number> = {}
  for (let year = minVersionYear(rows); year <= maxYear; year++) {
    const counted = qualifyingRowsOfYear(rows, year, level ?? null)
    data[year] =
      excluded?.size ?
        counted.filter((row) => !excluded.has(row.place_id as string)).length
      : counted.length
  }
  return data
}

/** per year, places as of that year split by a data field's values */
const countPlaceVersionsByFieldPerYear = (
  rows: VersionedRow[],
  field: string,
  maxYear = new Date().getFullYear(),
): { name: string; values: Record<number, number> }[] => {
  const perGroup = new Map<string, Record<number, number>>()
  for (let year = minVersionYear(rows); year <= maxYear; year++) {
    for (const row of asOfYear(rows, year, 'place_id')) {
      const since = row.since as number | null | undefined
      if (since != null && since > year) continue
      const data = row.data as Record<string, unknown> | null
      const name = ((data?.[field] as string | undefined) ?? '(leer)').trim() || '(leer)'
      const values = perGroup.get(name) ?? {}
      values[year] = (values[year] ?? 0) + 1
      perGroup.set(name, values)
    }
  }
  return [...perGroup.entries()].map(([name, values]) => ({ name, values }))
}

/** turns {year, count} rows into a year→value record */
const rowsToRecord = (rows: { year: number; count: number }[]) => {
  const data: Record<number, number> = {}
  for (const row of rows) {
    if (row.year == null) continue
    data[row.year] = (data[row.year] ?? 0) + row.count
  }

  return data
}

const totalOf = (data: Record<number, number>) =>
  Object.values(data).reduce((acc, value) => acc + value, 0)

/** the chart years for a report: the historized years up to the report
 *  year, plus the current year when it is the report year */
const historizationYears = (
  versions: VersionedRow[],
  reportYear: number,
): number[] => {
  const years = new Set(
    versions
      .map((row) => parseSysPeriod(row.sys_period).lower)
      .filter((lower): lower is number => lower != null)
      .map((lower) => new Date(lower).getUTCFullYear())
      .filter((year) => year <= reportYear),
  )
  if (reportYear === new Date().getFullYear()) years.add(reportYear)
  return [...years].sort((a, b) => a - b)
}

/**
 * apf2's pop_nach_status_for_jber series: populations per historization year
 * in the six A-table categories. The vor/nach-AP split uses the start year
 * of the subproject's version of that year; pops need a report-relevant,
 * known tpop of that year (the SQL's inner join).
 */
const POP_STATUS_SERIES: { label: string; color: string }[] = [
  { label: 'ursprünglich, aktuell', color: '#2e7d32' },
  { label: 'angesiedelt (vor Beginn AP)', color: 'rgba(245,141,66,1)' },
  { label: 'angesiedelt (nach Beginn AP)', color: 'rgba(245,141,66,1)' },
  { label: 'Ansaatversuch', color: 'brown' },
  {
    label: 'erloschen (nach 1950): zuvor autochthon oder vor AP angesiedelt',
    color: 'rgba(46,125,50,0.5)',
  },
  {
    label: 'erloschen (nach 1950): nach Beginn Aktionsplan angesiedelt',
    color: 'rgba(245,141,66,0.5)',
  },
]

const popStatusSeriesPerYear = (
  places: VersionedRow[],
  subprojects: VersionedRow[],
  reportYear: number,
  // pops not to count (pending validation); tpops still qualify their pop
  excluded?: Set<string>,
): { name: string; values: Record<number, number>; color: string }[] => {
  const groups = POP_STATUS_SERIES.map(({ label, color }) => ({
    name: label,
    color,
    values: {} as Record<number, number>,
  }))
  const groupByLabel = new Map(groups.map((g) => [g.name, g]))

  for (const year of historizationYears(places, reportYear)) {
    for (const group of groups) group.values[year] = 0
    const startYear = (() => {
      const subproject = asOfYear(subprojects, year, 'subproject_id')[0]
      return (subproject?.start_year as number | null | undefined) ?? null
    })()
    const yearRows = asOfYear(places, year, 'place_id')
    // pops need a report-relevant, known tpop of that year (inner join);
    // the tpop's own status does not matter here
    const parentsWithRelevantTpop = new Set(
      yearRows
        .filter(
          (row) =>
            row.parent_id != null &&
            row.since != null &&
            (row.since as number) <= year &&
            row.relevant_for_reports !== false,
        )
        .map((row) => row.parent_id as string),
    )
    for (const pop of yearRows) {
      if (pop.parent_id != null) continue
      if (excluded?.has(pop.place_id as string)) continue
      const since = pop.since as number | null | undefined
      if (since == null || since > year) continue
      if (!parentsWithRelevantTpop.has(pop.place_id as string)) continue
      const code = statusCodeOf(pop)
      const label = (() => {
        if (code === 100) return 'ursprünglich, aktuell'
        if (code === 201) return 'Ansaatversuch'
        if (startYear == null) return null
        if (code === 200) {
          return since < startYear ?
              'angesiedelt (vor Beginn AP)'
            : 'angesiedelt (nach Beginn AP)'
        }
        if (code === 101) {
          return 'erloschen (nach 1950): zuvor autochthon oder vor AP angesiedelt'
        }
        if (code === 202) {
          return since < startYear ?
              'erloschen (nach 1950): zuvor autochthon oder vor AP angesiedelt'
            : 'erloschen (nach 1950): nach Beginn Aktionsplan angesiedelt'
        }
        return null
      })()
      const group = label != null ? groupByLabel.get(label) : undefined
      if (group) group.values[year] = (group.values[year] ?? 0) + 1
    }
  }
  return groups
}

/** apf2 population nr: the leading number of a population's name ("16 ..." → 16) */
const leadingNumberOf = (name: string): number | null => {
  const match = /^(\d+)/.exec(name)
  return match ? Number(match[1]) : null
}

type PopMengeGroup = {
  name: string
  values: Record<number, number>
  color: string
  /** population is ursprünglich (status code < 200) — those stack on top */
  urspruenglich: boolean
  /** the population's apf2 nr: the leading number of its name */
  nr: number | null
}

/**
 * apf2's ap_ausw_pop_menge (Triebe total): per historization year, every
 * qualifying tpop carries its LATEST zaehlung (counts of the zielrelevant
 * unit, from a year whose own historization qualified) up to that year —
 * plus the year's anpflanzung planting if it had no zaehlung. Series per
 * population, colored ursprünglich (translucent green) or angesiedelt.
 */
/**
 * The unit apf2 counts a subproject's reports in: its zielrelevant
 * EK-Zähleinheit (subprojects.data.zielrelevant_einheit), but only if some
 * check already counts it — mirroring the report path, the caller falls back
 * to the chart subject's value_unit otherwise.
 */
const resolveZielrelevantUnit = async (
  db: Pick<PGlite, 'query'>,
  subproject_id: string,
): Promise<string | null> => {
  const unitRes = await db.query(
    `SELECT ct.unit_id
     FROM check_taxa ct
       JOIN checks c USING (check_id)
       JOIN places p ON c.place_id = p.place_id
     WHERE p.subproject_id = $1 AND ct.unit_id = (
       SELECT u.unit_id FROM subprojects s
         JOIN LATERAL (
           SELECT u2.unit_id FROM units u2
           WHERE u2.name = s.data ->> 'zielrelevant_einheit'
             AND u2.project_id = s.project_id
           LIMIT 1
         ) u ON TRUE
       WHERE s.subproject_id = $1
     ) LIMIT 1`,
    [subproject_id],
  )
  return (unitRes?.rows?.[0] as { unit_id?: string } | undefined)?.unit_id ?? null
}

const popMengeSeriesPerYear = async (
  db: Pick<PGlite, 'query'>,
  subproject_id: string,
  places: VersionedRow[],
  reportYear: number,
  // the caller resolves this: the subproject's zielrelevant unit, falling
  // back to the chart subject's value_unit
  effectiveUnit: string | null | undefined,
  validatedOnly = false,
): Promise<PopMengeGroup[]> => {
  if (!effectiveUnit) return []
  const zaehlRes = await db.query(
    `SELECT c.place_id, extract(year from c.date)::int AS year, sum(ct.quantity_numeric) AS total
     FROM check_taxa ct
       JOIN checks c USING (check_id)
       JOIN places p ON c.place_id = p.place_id
     WHERE p.subproject_id = $1 AND ct.unit_id = $2
       AND ct.quantity_numeric IS NOT NULL
       AND COALESCE(c.data ->> 'apber_nicht_relevant', 'false') <> 'true'${andValidated(validatedOnly, 'c')}
     GROUP BY 1, 2`,
    [subproject_id, effectiveUnit],
  )
  const massnRes = await db.query(
    `SELECT a.place_id, extract(year from a.date)::int AS year,
       sum((a.data ->> 'zieleinheit_anzahl')::double precision) AS total
     FROM actions a
       JOIN places p ON a.place_id = p.place_id
     WHERE p.subproject_id = $1
       AND a.data ->> 'typ' IN ('Ansiedlung: Anpflanzung', 'Ansiedlung: Ansaat und Auspflanzung')
       AND a.data ->> 'zieleinheit_einheit' = (SELECT name FROM units WHERE unit_id = $2)
       AND a.data ->> 'zieleinheit_anzahl' IS NOT NULL${andValidated(validatedOnly, 'a')}
     GROUP BY 1, 2`,
    [subproject_id, effectiveUnit],
  )

  // per tpop and year: the sums, kept only if the tpop's historization of
  // THAT year qualified (apf2 joins each row on the year's own snapshot)
  // asOfYear filters all versions on every call — cache each year's rows as
  // an id map: they are needed per tpop, and re-filtering every version for
  // every tpop of every year is what made chart building take half a minute
  const yearRowsCache = new Map<number, Map<string, VersionedRow>>()
  const rowsOfYearById = (year: number) => {
    let byId = yearRowsCache.get(year)
    if (!byId) {
      byId = new Map(
        asOfYear(places, year, 'place_id').map((row) => [
          row.place_id as string,
          row,
        ]),
      )
      yearRowsCache.set(year, byId)
    }
    return byId
  }
  const qualifyingTpopsOfYear = (year: number, statuses: number[]) => {
    const ids = new Set<string>()
    for (const row of rowsOfYearById(year).values()) {
      if (row.parent_id == null) continue
      if (row.relevant_for_reports === false) continue
      if (statuses.includes(statusCodeOf(row) ?? -1)) {
        ids.add(row.place_id as string)
      }
    }
    return ids
  }
  const sumMaps = (
    rows: { place_id: string; year: number; total: number }[],
    statuses: number[],
  ) => {
    const perYearIds = new Map<number, Set<string>>()
    const maps = new Map<string, Map<number, number>>()
    for (const row of rows) {
      if (row.year == null) continue
      let ids = perYearIds.get(row.year)
      if (!ids) {
        ids = qualifyingTpopsOfYear(row.year, statuses)
        perYearIds.set(row.year, ids)
      }
      if (!ids.has(row.place_id)) continue
      const byYear = maps.get(row.place_id) ?? new Map<number, number>()
      byYear.set(row.year, (byYear.get(row.year) ?? 0) + Number(row.total))
      maps.set(row.place_id, byYear)
    }
    return maps
  }
  const zaehlungen = sumMaps(
    (zaehlRes?.rows ?? []) as { place_id: string; year: number; total: number }[],
    [100, 200, 201],
  )
  const massnahmen = sumMaps(
    (massnRes?.rows ?? []) as { place_id: string; year: number; total: number }[],
    [200, 201],
  )
  // the latest year's sum at or before the year (apf2's lookback) — a newer,
  // lower count replaces an older higher one
  const latestUpTo = (byYear: Map<number, number> | undefined, year: number) => {
    if (!byYear) return 0
    let latestYear = -Infinity
    let sum = 0
    for (const [y, value] of byYear) {
      if (y <= year && y > latestYear) {
        latestYear = y
        sum = value
      }
    }
    return sum
  }

  const groups = new Map<string, PopMengeGroup>()
  for (const year of historizationYears(places, reportYear)) {
    const rowsById = rowsOfYearById(year)
    for (const tpop of rowsById.values()) {
      if (tpop.parent_id == null) continue
      if (tpop.relevant_for_reports === false) continue
      const code = statusCodeOf(tpop)
      if (code !== 100 && code !== 200 && code !== 201) continue
      const zaehlung = latestUpTo(zaehlungen.get(tpop.place_id as string), year)
      const massnahme =
        zaehlung > 0 ? (massnahmen.get(tpop.place_id as string)?.get(year) ?? 0)
          : latestUpTo(massnahmen.get(tpop.place_id as string), year)
      const value = zaehlung + massnahme
      if (!value) continue
      const popId = tpop.parent_id as string
      const pop = rowsById.get(popId)
      const name = (pop?.name as string | null) ?? popId
      const popCode = pop ? statusCodeOf(pop) : null
      const urspruenglich = popCode != null && popCode < 200
      const group = groups.get(popId) ?? {
        name,
        values: {},
        color: urspruenglich ? 'rgba(46,125,50,0.3)' : 'rgba(245,141,66,1)',
        urspruenglich,
        nr: leadingNumberOf(name),
      }
      group.values[year] = (group.values[year] ?? 0) + value
      groups.set(popId, group)
    }
  }
  // like apflora's PopMenge chart: ursprünglich populations (translucent
  // green) stack on top; within each status group by nr, descending in series
  // order — the stack reads ascending nr from top to bottom, like apf2's
  // sort-by-nr-then-reverse. Populations without an nr land at the bottom of
  // their group (es-toolkit's sortBy puts nullish last, apf2 reverses)
  return [...groups.values()].sort((a, b) => {
    if (a.urspruenglich !== b.urspruenglich) return a.urspruenglich ? 1 : -1
    if (a.nr == null || b.nr == null) {
      if (a.nr !== b.nr) return a.nr == null ? -1 : 1
    } else if (a.nr !== b.nr) {
      return b.nr - a.nr
    }
    return b.name.localeCompare(a.name)
  })
}

export const buildData = async ({
  chart,
  subjects,
  subproject_id,
  db,
  placesVersions,
  subprojectsVersions,
  reportYear,
  validatedOnly: validatedOnlyProp = false,
}: Props): Promise<ChartData> => {
  if (!subproject_id) return { data: [], years: [], series: [] }
  const validatedOnly = validatedOnlyProp || !!chart?.validated_only

  // the historized place versions are counted by the places' current state
  let pendingPlaces: Set<string> | undefined
  const pendingPlaceIds = async () => {
    if (!validatedOnly) return undefined
    if (!pendingPlaces) {
      const res = await db.query(
        `SELECT place_id FROM places
         WHERE subproject_id = $1
           AND validation_state IN ('to_validate', 'returned')`,
        [subproject_id],
      )
      pendingPlaces = new Set(
        ((res?.rows ?? []) as { place_id: string }[]).map((row) => row.place_id),
      )
    }
    return pendingPlaces
  }

  const series: ChartSeries[] = []
  // first resolved unit wins — the y-axis label follows the first series
  let chartUnitId: string | undefined
  const valuesPerSeries: Record<string, Record<number, number>> = {}

  const addSeries = (
    key: string,
    label: string,
    subject: ChartSubjects,
    values: Record<number, number>,
    color?: string,
  ) => {
    series.push({ key, label, subject, color })
    valuesPerSeries[key] = values
  }

  /**
   * Auto-split subjects produce one series per distinct value / per place.
   * Largest total first so it lands at the bottom of a stack.
   */
  const addSplitSeries = (
    subject: ChartSubjects,
    groups: { name: string; values: Record<number, number> }[],
  ) => {
    const sorted = groups.sort(
      (a, b) => totalOf(b.values) - totalOf(a.values) || a.name.localeCompare(b.name),
    )
    for (const group of sorted) {
      addSeries(`${subject.chart_subject_id}:${group.name}`, group.name, subject, group.values)
    }
  }

  for (const subject of subjects) {
    switch (subject.calc_method) {
      case 'count_rows': {
        switch (subject.table_name) {
          case 'places': {
            if (placesVersions) {
              // pass all versions: qualifyingRowsOfYear filters by level
              // itself and needs the level-1 rows to qualify each tpop's pop
              addSeries(
                subjectLabel(subject),
                subjectLabel(subject),
                subject,
                countPlaceVersionsPerYear(
                  placesVersions,
                  reportYear ?? undefined,
                  subject.table_level,
                  await pendingPlaceIds(),
                ),
              )
              break
            }
            const res = await db.query(
              `SELECT * FROM places p WHERE p.subproject_id = $1 AND ${placeLevelFilter(subject.table_level)}${andValidated(validatedOnly, 'p')}`,
              [subproject_id],
            )
            const places = res?.rows as unknown as Places[]
            addSeries(
              subjectLabel(subject),
              subjectLabel(subject),
              subject,
              countPlacesPerYear(places),
            )
            break
          }
          case 'checks':
          case 'actions': {
            const res = await db.query(
              `
                SELECT extract(year from t.date)::int AS year,
                  count(DISTINCT t.place_id)::int AS count
                FROM ${subject.table_name} t
                  INNER JOIN places p ON t.place_id = p.place_id
                WHERE p.subproject_id = $1 AND ${placeLevelFilter(subject.table_level)}${andValidated(validatedOnly, 't')}
                GROUP BY 1
              `,
              [subproject_id],
            )
            addSeries(
              subjectLabel(subject),
              subjectLabel(subject),
              subject,
              rowsToRecord(res?.rows as { year: number; count: number }[]),
            )
            break
          }
          case 'check_reports': {
            // apf2's kontrolliert series counts the yearly place reports
            // (tpopber) on the qualifying tpops of each historization year
            const res = await db.query(
              `SELECT r.place_id, r.year FROM check_reports r
                 INNER JOIN places p ON r.place_id = p.place_id
               WHERE p.subproject_id = $1${andValidated(validatedOnly, 'r')}`,
              [subproject_id],
            )
            const berRows = (res?.rows ?? []) as {
              place_id: string
              year: number | null
            }[]
            if (placesVersions && reportYear != null) {
              const values: Record<number, number> = {}
              for (const year of historizationYears(placesVersions, reportYear)) {
                const ids = new Set(
                  qualifyingRowsOfYear(placesVersions, year, subject.table_level)
                    .filter((row) => row.parent_id != null)
                    .map((row) => row.place_id as string),
                )
                values[year] = berRows.filter(
                  (b) => b.year === year && ids.has(b.place_id),
                ).length
              }
              addSeries(subjectLabel(subject), subjectLabel(subject), subject, values)
            } else {
              const perYear = new Map<number, Set<string>>()
              for (const ber of berRows) {
                if (ber.year == null) continue
                const set = perYear.get(ber.year) ?? new Set<string>()
                set.add(ber.place_id)
                perYear.set(ber.year, set)
              }
              addSeries(
                subjectLabel(subject),
                subjectLabel(subject),
                subject,
                Object.fromEntries([...perYear.entries()].map(([y, set]) => [y, set.size])),
              )
            }
            break
          }
          default:
            break
        }
        break
      }
      case 'count_rows_by_distinct_field_values': {
        // field addresses a key within the table's data jsonb
        const field = subject.field
        if (!field) {
          console.warn(
            'chart subject without field for count_rows_by_distinct_field_values:',
            subject.chart_subject_id,
          )
          break
        }
        switch (subject.table_name) {
          case 'places': {
            if (placesVersions && subprojectsVersions && reportYear != null && subject.table_level === '1') {
              // apf2's Populationen-nach-Status series (pop_nach_status_for_jber)
              for (const group of popStatusSeriesPerYear(
                placesVersions,
                subprojectsVersions,
                reportYear,
                await pendingPlaceIds(),
              )) {
                addSeries(
                  `${subject.chart_subject_id}:${group.name}`,
                  group.name,
                  subject,
                  group.values,
                  group.color,
                )
              }
              break
            }
            if (placesVersions) {
              const excluded = await pendingPlaceIds()
              const rows = placesVersions.filter(
                (row) =>
                  versionLevelFilter(subject.table_level)(row) &&
                  !excluded?.has(row.place_id as string),
              )
              addSplitSeries(
                subject,
                countPlaceVersionsByFieldPerYear(rows, field, reportYear ?? undefined),
              )
              break
            }
            const res = await db.query(
              `SELECT p.data ->> $2 AS value, p.since, p.until FROM places p WHERE p.subproject_id = $1 AND ${placeLevelFilter(subject.table_level)}${andValidated(validatedOnly, 'p')}`,
              [subproject_id, field],
            )
            const rows = res?.rows as unknown as ( {
              value: string | null
            } & Places )[]
            const grouped = new Map<string, Places[]>()
            for (const row of rows) {
              const name = row.value ?? '(leer)'
              if (!grouped.has(name)) grouped.set(name, [])
              grouped.get(name)!.push(row)
            }
            addSplitSeries(
              subject,
              [...grouped.entries()].map(([name, places]) => ({
                name,
                values: countPlacesPerYear(places),
              })),
            )
            break
          }
          case 'checks':
          case 'actions': {
            const res = await db.query(
              `
                SELECT t.data ->> $2 AS value,
                  extract(year from t.date)::int AS year,
                  count(DISTINCT t.place_id)::int AS count
                FROM ${subject.table_name} t
                  INNER JOIN places p ON t.place_id = p.place_id
                WHERE p.subproject_id = $1 AND ${placeLevelFilter(subject.table_level)}${andValidated(validatedOnly, 't')}
                GROUP BY 1, 2
              `,
              [subproject_id, field],
            )
            const rows = res?.rows as {
              value: string | null
              year: number
              count: number
            }[]
            const grouped = new Map<string, { year: number; count: number }[]>()
            for (const row of rows) {
              const name = row.value ?? '(leer)'
              if (!grouped.has(name)) grouped.set(name, [])
              grouped.get(name)!.push({ year: row.year, count: row.count })
            }
            addSplitSeries(
              subject,
              [...grouped.entries()].map(([name, countRows]) => ({
                name,
                values: rowsToRecord(countRows),
              })),
            )
            break
          }
          default:
            break
        }
        break
      }
      case 'sum_values_of_field': {
        const field = subject.field
        if (field !== 'quantity_integer' && field !== 'quantity_numeric') {
          console.warn(
            'chart subject with unsupported field for sum_values_of_field:',
            subject.chart_subject_id,
          )
          break
        }
        switch (subject.table_name) {
          case 'check_quantities':
          case 'check_taxa':
          case 'action_quantities':
          case 'action_taxa': {
            if (
              subject.table_name === 'check_taxa' &&
              placesVersions &&
              subprojectsVersions &&
              reportYear != null
            ) {
              // same unit resolution as below: the subproject's zielrelevant
              // EK-Zähleinheit, falling back to the subject's value_unit
              const effectiveUnit =
                (subject.value_unit ?
                  await resolveZielrelevantUnit(db, subproject_id)
                : null) ?? subject.value_unit
              chartUnitId ??= effectiveUnit ?? undefined
              for (const group of await popMengeSeriesPerYear(
                db,
                subproject_id,
                placesVersions,
                reportYear,
                effectiveUnit,
                validatedOnly,
              )) {
                addSeries(
                  `${subject.chart_subject_id}:${group.name}`,
                  group.name,
                  subject,
                  group.values,
                  group.color,
                )
              }
              break
            }
            // checks/actions hold the date; places provide the grouping level
            const eventTable =
              subject.table_name.startsWith('check') ? 'checks' : 'actions'
            const eventId =
              subject.table_name.startsWith('check') ? 'check_id' : 'action_id'
            const params: (string | number | null)[] = [subproject_id]
            let unitFilter = ''
            if (subject.value_unit) {
              // same unit resolution as the report path: subprojects count
              // their zielrelevant EK-Zähleinheit, which can differ from the
              // chart subject's value_unit (the subject serves every
              // subproject of the project)
              const effectiveUnit =
                (await resolveZielrelevantUnit(db, subproject_id)) ?? subject.value_unit
              chartUnitId ??= effectiveUnit
              unitFilter = 'AND q.unit_id = $2'
              params.push(effectiveUnit)
            }
            // level 1 groups by the parent place (population), level 2 by the
            // checked/treated place itself; without level a single series sums
            // everything
            const split = subject.table_level === '1' || subject.table_level === '2'
            const groupJoin = split
              ? subject.table_level === '1'
                ? 'INNER JOIN places gp ON gp.place_id = coalesce(p.parent_id, p.place_id)'
                : 'INNER JOIN places gp ON gp.place_id = p.place_id'
              : ''
            const groupSelect = split
              ? `, coalesce(nullif(gp.label, ''), nullif(gp.name, ''), gp.place_id::text) AS group_label`
              : ''
            const groupBy = split ? ', gp.place_id, gp.label, gp.name' : ''
            const res = await db.query(
              `
                SELECT extract(year from t.date)::int AS year,
                  sum(q.${field}) AS total${groupSelect}
                FROM ${subject.table_name} q
                  INNER JOIN ${eventTable} t ON q.${eventId} = t.${eventId}
                  INNER JOIN places p ON t.place_id = p.place_id
                  ${groupJoin}
                WHERE p.subproject_id = $1 ${unitFilter}${andValidated(validatedOnly, 't')}
                GROUP BY 1${groupBy}
              `,
              params,
            )
            const rows = res?.rows as { year: number; total: number; group_label?: string }[]
            if (!split) {
              const values: Record<number, number> = {}
              for (const row of rows) {
                if (row.year == null) continue
                values[row.year] = (values[row.year] ?? 0) + Number(row.total ?? 0)
              }
              addSeries(
                subjectLabel(subject),
                subjectLabel(subject),
                subject,
                values,
              )
            } else {
              const grouped = new Map<string, { year: number; count: number }[]>()
              for (const row of rows) {
                const name = row.group_label ?? '(leer)'
                if (!grouped.has(name)) grouped.set(name, [])
                grouped.get(name)!.push({ year: row.year, count: Number(row.total ?? 0) })
              }
              addSplitSeries(
                subject,
                [...grouped.entries()].map(([name, sumRows]) => ({
                  name,
                  values: rowsToRecord(sumRows),
                })),
              )
            }
            break
          }
          default:
            break
        }
        break
      }
      default:
        break
    }
  }

  const years = Object.values(valuesPerSeries).reduce<number[]>(
    (acc, data) => [...acc, ...Object.keys(data).map((k) => +k)],
    [],
  )
  if (!years.length) return { data: [], years: [], series }

  let minYear = Math.min(...years)
  if (chart?.years_since && chart.years_since > minYear) {
    minYear = chart.years_since
  }
  let maxYear = Math.max(...years)
  if (chart?.years_until && chart.years_until < maxYear) {
    maxYear = chart.years_until
  }
  // years_since/years_until can exclude every data year (e.g. a since after
  // the last data year) — an empty range renders an empty chart, Array() with
  // a negative length would throw
  let yearRange =
    minYear > maxYear ?
      []
    : Array(maxYear - minYear + 1)
      .fill(undefined)
      .map((_element, i) => minYear + i)
  if (reportYear != null && placesVersions) {
    yearRange = historizationYears(placesVersions, reportYear)
  }
  if (chart?.years_last_x) {
    yearRange.splice(0, yearRange.length - chart.years_last_x)
  }
  if (chart?.years_specific) {
    yearRange = yearRange.filter((year) => year === chart.years_specific)
  }
  if (chart?.years_current) {
    yearRange = yearRange.filter((year) => year === new Date().getFullYear())
  }
  if (chart?.years_previous) {
    yearRange = yearRange.filter(
      (year) => year === new Date().getFullYear() - 1,
    )
  }

  const data = yearRange.map((year) => {
    const yearsData: { year: number; [key: string]: number | undefined } = {
      year,
    }
    for (const singleSeries of series) {
      const value = valuesPerSeries[singleSeries.key]?.[year]
      if (!value) continue
      yearsData[singleSeries.key] = value
    }

    return yearsData
  })

  return { data, years, series, unit_id: chartUnitId }
}
