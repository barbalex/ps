import { openDocs } from '../modules/docsReturn.ts'
import { useUrlFilter } from '../modules/useUrlFilter.ts'
import { useStringSearchParam } from '../modules/useUrlSearchParam.ts'
import { useState, useEffect } from 'react'
import { useParams } from '@tanstack/react-router'
import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom, useSetAtom } from 'jotai'
import { useIntl } from 'react-intl'
import * as fluentUiReactComponents from '@fluentui/react-components'

import { Loading } from '../components/shared/Loading.tsx'
import {
  languageAtom,
  subprojectExportsRunFilteredCountAtom,
} from '../store.ts'
import { Dismiss16Regular } from '@fluentui/react-icons'
import { MdMenuBook } from 'react-icons/md'
import { useSubprojectExportsRunNavData } from '../modules/useSubprojectExportsRunNavData.ts'
import { filterStringFromFilter } from '../modules/filterStringFromFilter.ts'
import { namesValidatedRecords, queryExport } from '../modules/validatedOnly.ts'
import { useNotifyExportError } from '../modules/useNotifyExportError.ts'
import { useProjectValidates } from '../modules/useProjectValidates.ts'
import styles from './subprojectExportsRun.module.css'

import '../form.css'

const { Button, Checkbox, Input, Field, Text } = fluentUiReactComponents

type ExportRow = {
  exports_id: string
  label: string | null
  sql: string | null
  filter_by_year: boolean | null
  is_project_export: boolean
  base_table: string | null
}

type ExportFormat = 'csv' | 'xlsx' | 'ods'

function HighlightedLabel({
  text,
  term,
}: {
  text: string
  term: string
}): React.ReactElement {
  if (!term.trim()) return <span>{text}</span>
  const regex = new RegExp(
    `(${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`,
    'gi',
  )
  const parts = text.split(regex)
  return (
    <span>
      {parts.map((part, i) =>
        regex.test(part) ?
          <mark
            key={i}
            className={styles.highlight}
          >
            {part}
          </mark>
        : <span key={i}>{part}</span>,
      )}
    </span>
  )
}

async function runAndDownload({
  db,
  sql,
  year,
  label,
  format,
  subprojectId,
  filterByYear,
  baseTable,
  filterString,
  validatedOnly,
}: {
  db: ReturnType<typeof usePGlite>
  sql: string
  year: string
  label: string
  format: ExportFormat
  subprojectId: string
  filterByYear: boolean | null
  baseTable?: string | null
  filterString?: string
  validatedOnly?: boolean
}) {
  const params: (string | number)[] = []
  if (sql.includes('$1')) params.push(subprojectId)
  if (filterByYear && sql.includes('$2')) {
    const yearNum = parseInt(year, 10)
    if (!isNaN(yearNum)) params.push(yearNum)
  }

  // loaded on demand: xlsx is a large bundle and only needed once an
  // export actually runs
  const XLSX = await import('@e965/xlsx')

  // tables are shadowed by filtered CTEs: the export's SQL reads only the
  // rows of the current app filter and, if asked, validated records — and
  // is refused where it reads a narrowed table around them
  const rows = await queryExport(db, {
    sql,
    params,
    baseTable,
    filterString,
    validatedOnly,
  })

  if (rows.length === 0) return

  const headers = Object.keys(rows[0])
  const data = [headers, ...rows.map((row) => headers.map((h) => row[h]))]

  const ws = XLSX.utils.aoa_to_sheet(data)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Export')

  const fileName = `${label.replace(/[^a-z0-9äöüÄÖÜ_\- ]/gi, '_')}`

  if (format === 'csv') {
    const csv = XLSX.utils.sheet_to_csv(ws)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${fileName}.csv`
    a.click()
    URL.revokeObjectURL(url)
  } else {
    const bookType = format === 'ods' ? 'ods' : 'xlsx'
    XLSX.writeFile(wb, `${fileName}.${format}`, { bookType })
  }
}

export const SubprojectExportsRun = (_: { from: string }) => {
  const { projectId, subprojectId } = useParams({ strict: false })
  const { navData } = useSubprojectExportsRunNavData({
    projectId: projectId!,
    subprojectId: subprojectId!,
  })
  const { formatMessage } = useIntl()
  const [language] = useAtom(languageAtom)
  const [labelFilter, setLabelFilter] = useStringSearchParam('subprojectExportsRunLabel')
  const setFilteredCount = useSetAtom(subprojectExportsRunFilteredCountAtom)
  const db = usePGlite()
  const notifyExportError = useNotifyExportError()

  const currentYear = new Date().getFullYear().toString()
  const [year, setYear] = useState(currentYear)
  const [applyFilter, setApplyFilter] = useState<Record<string, boolean>>({})
  const [validatedOnly, setValidatedOnly] = useState<Record<string, boolean>>(
    {},
  )
  const projectValidates = useProjectValidates(projectId)

  const [projectsFilter] = useUrlFilter('projects')
  const [subprojectsFilter] = useUrlFilter('subprojects')
  const [places1Filter] = useUrlFilter('places1')

  const filtersByTable: Record<string, Record<string, unknown>[]> = {
    projects: projectsFilter,
    subprojects: subprojectsFilter,
    places: places1Filter,
  }

  const getFilterString = (baseTable: string | null): string => {
    if (!baseTable) return ''
    const filter = filtersByTable[baseTable]
    if (!filter?.length) return ''
    return filterStringFromFilter(filter, undefined)
  }

  const hasActiveFilter = (baseTable: string | null): boolean => {
    if (!baseTable) return false
    return !!getFilterString(baseTable)
  }

  // Load assigned subproject-level exports for this subproject
  const exportsRes = useLiveQuery(
    `SELECT e.exports_id AS exports_id,
            COALESCE(NULLIF(e.name_${language}, ''), e.name_de) AS label,
            e.sql,
            e.filter_by_year,
            e.base_table,
            false AS is_project_export
     FROM export_assignments ea
     JOIN exports e ON e.exports_id = ea.exports_id
     WHERE ea.subproject_id = $1
       AND e.level = 'subproject'
       AND e.sql IS NOT NULL
       AND e.sql != ''
     ORDER BY label`,
    [subprojectId],
  )

  // Load project-specific exports for this subproject
  const projectExportsRes = useLiveQuery(
    `SELECT pe.project_exports_id AS exports_id,
            COALESCE(NULLIF(pe.name_${language}, ''), pe.name_de) AS label,
            pe.sql,
            pe.filter_by_year,
            pe.base_table,
            true AS is_project_export
     FROM project_export_assignments pea
     JOIN project_exports pe ON pe.project_exports_id = pea.project_exports_id
     WHERE pea.subproject_id = $1
       AND pe.sql IS NOT NULL
       AND pe.sql != ''
     ORDER BY label`,
    [subprojectId],
  )

  const loading = exportsRes === undefined || projectExportsRes === undefined

  const exportRows: ExportRow[] = [
    ...((exportsRes?.rows ?? []) as ExportRow[]),
    ...((projectExportsRes?.rows ?? []) as ExportRow[]),
  ].sort((a, b) => (a.label ?? '').localeCompare(b.label ?? ''))

  const labelFilteredExports =
    labelFilter.trim() ?
      exportRows.filter((e) =>
        (e.label ?? '').toLowerCase().includes(labelFilter.toLowerCase()),
      )
    : exportRows

  useEffect(() => {
    setFilteredCount(labelFilteredExports.length)
  }, [labelFilteredExports.length, setFilteredCount])

  if (loading) return <Loading />

  const handleDownload = async (e: ExportRow, format: ExportFormat) => {
    if (!e.sql) return
    const filterStr =
      applyFilter[e.exports_id] ? getFilterString(e.base_table) : undefined
    try {
      await runAndDownload({
        db,
        sql: e.sql,
        year,
        label: e.label ?? e.exports_id,
        format,
        subprojectId: subprojectId!,
        filterByYear: e.filter_by_year,
        baseTable: e.base_table,
        filterString: filterStr || undefined,
        validatedOnly: validatedOnly[e.exports_id] ?? false,
      })
    } catch (error) {
      notifyExportError(error)
    }
  }

  return (
    <div className="list-view">
      <div className="list-view-header">
        <h1>{navData.label}</h1>
        <Button
          icon={<MdMenuBook />}
          title={formatMessage({
            id: 'exports.openDocs',
            defaultMessage: 'Dokumentation öffnen',
          })}
          onClick={() => openDocs('/docs/exports')}
        />
      </div>

      <div className="list-container">
        <div className={styles.filters}>
          <Field
            label={formatMessage({
              id: 'exportsRun.year',
              defaultMessage: 'Bericht Jahr',
            })}
          >
            <Input
              value={year}
              onChange={(_, data) => setYear(data.value)}
              className={styles.yearInput}
              appearance="underline"
              type="number"
            />
          </Field>
          <Field
            label={formatMessage({
              id: 'exportsRun.filter',
              defaultMessage: 'Nach Label filtern',
            })}
          >
            <Input
              value={labelFilter}
              onChange={(_, data) => setLabelFilter(data.value)}
              placeholder={formatMessage({
                id: 'exportsRun.filterPlaceholder',
                defaultMessage: 'Filter...',
              })}
              appearance="underline"
              contentAfter={
                labelFilter ?
                  <Dismiss16Regular
                    className={styles.clearFilter}
                    onClick={() => setLabelFilter('')}
                    aria-label={formatMessage({
                      id: 'exportsRun.clearFilter',
                      defaultMessage: 'Filter leeren',
                    })}
                  />
                : undefined
              }
            />
          </Field>
        </div>

        <div className={styles.exportList}>
          {labelFilteredExports.length === 0 ?
            <Text>
              {formatMessage({
                id: 'exportsRun.empty',
                defaultMessage: 'Keine Exporte vorhanden',
              })}
            </Text>
          : labelFilteredExports.map((e) => (
              <div
                key={e.exports_id}
                className={styles.exportRow}
              >
                <Text className={styles.exportLabel}>
                  <HighlightedLabel
                    text={e.label ?? e.exports_id}
                    term={labelFilter}
                  />
                </Text>
                {hasActiveFilter(e.base_table) && (
                  <Checkbox
                    label={formatMessage({
                      id: 'exportsRun.applyFilter',
                      defaultMessage: 'Aktuellen Filter anwenden',
                    })}
                    checked={applyFilter[e.exports_id] ?? false}
                    onChange={(_, data) =>
                      setApplyFilter((prev) => ({
                        ...prev,
                        [e.exports_id]: !!data.checked,
                      }))
                    }
                    size="medium"
                  />
                )}
                {projectValidates && namesValidatedRecords(e.sql) && (
                  <Checkbox
                    label={formatMessage({
                      id: 'exportsRun.validatedOnly',
                      defaultMessage: 'Nur validierte Datensätze',
                    })}
                    checked={validatedOnly[e.exports_id] ?? false}
                    onChange={(_, data) =>
                      setValidatedOnly((prev) => ({
                        ...prev,
                        [e.exports_id]: !!data.checked,
                      }))
                    }
                    size="medium"
                  />
                )}
                <div className={styles.formatButtons}>
                  <Button
                    appearance="subtle"
                    size="small"
                    onClick={() => handleDownload(e, 'csv')}
                  >
                    CSV
                  </Button>
                  <Button
                    appearance="subtle"
                    size="small"
                    onClick={() => handleDownload(e, 'xlsx')}
                  >
                    XLSX
                  </Button>
                  <Button
                    appearance="subtle"
                    size="small"
                    onClick={() => handleDownload(e, 'ods')}
                  >
                    ODS
                  </Button>
                </div>
              </div>
            ))
          }
        </div>
      </div>
    </div>
  )
}
