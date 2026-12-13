import { Suspense, useState, useEffect } from 'react'
import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import type { Data } from '@puckeditor/core'

import { LazyPuckRender } from '../../components/shared/lazyPuck.tsx'
import { buildData } from '../chart/Chart/buildData/index.ts'
import { groupSeriesBySubject } from '../chart/Chart/buildData/index.ts'
import type { ChartData, ChartSeries } from '../chart/Chart/buildData/index.ts'
import { SingleChart } from '../chart/Chart/Chart.tsx'
import {
  SubprojectReportContext,
  WrappingTextField,
  buildDataComponents,
} from '../subprojectReport/reportComponents.tsx'
import type Charts from '../../models/public/Charts.ts'
import { normalizePuckDesign } from '../../modules/normalizePuckDesign.ts'
import { designValidatedOnly } from '../../modules/validatedOnly.ts'
import {
  useLocalReportDataVersion,
  useReportVersions,
} from '../../components/shared/reportVersions.ts'
import styles from './SubprojectReportsSection.module.css'

interface FieldDef {
  name: string
  field_label: string | null
}

interface SubprojectReportItemProps {
  subprojectId: string
  year: number | null
  fields: FieldDef[]
  // the project report's setting: validated records only, whatever the
  // subproject report's design says
  validatedOnly: boolean
}

// Renders a single subproject's report for a given year, using its active design if available
const SubprojectReportItem = ({
  subprojectId,
  year,
  fields,
  validatedOnly: projectValidatedOnly,
}: SubprojectReportItemProps) => {
  const [chartDataMap, setChartDataMap] = useState<Record<string, ChartData>>(
    {},
  )
  const db = usePGlite()

  const res = useLiveQuery(
    `SELECT
      sr.*,
      (SELECT design FROM subproject_report_designs
       WHERE subproject_report_design_id = sr.subproject_report_design_id) as design,
      (SELECT design FROM subproject_report_designs
       WHERE project_id = (SELECT project_id FROM subprojects WHERE subproject_id = sr.subproject_id) AND active = true
       LIMIT 1) as active_design,
      (SELECT json_agg(c) FROM (
        SELECT c.chart_id, c.name, c.subjects_single, c.subjects_stacked, c.percent, c.validated_only,
          (SELECT json_agg(cs ORDER BY cs.sort, cs.name)
           FROM chart_subjects cs
           WHERE cs.chart_id = c.chart_id) as subjects
        FROM charts c
        WHERE c.subproject_id = sr.subproject_id
          -- project-level chart templates compute against this subproject
          OR (c.for_subprojects AND c.subproject_id IS NULL
              AND c.project_id = (SELECT project_id FROM subprojects WHERE subproject_id = sr.subproject_id))
        ORDER BY c.name
      ) c) as charts
    FROM subproject_reports sr
    WHERE sr.subproject_id = $1 AND sr.year = $2
    LIMIT 1`,
    [subprojectId, year],
  )

  const report = res?.rows?.[0]
  const charts = (report?.charts ?? []) as Charts[]
  const design = (report?.design ?? report?.active_design) as Data | undefined
  const validatedOnly = projectValidatedOnly || designValidatedOnly(design)
  const jsonbData = (report?.data as Record<string, unknown>) ?? {}
  const chartsJson = JSON.stringify(charts)
  // server-side historized versions of the art's undated rows (online only,
  // cached by react-query) — place series count as of each chart year
  const { data: versions } = useReportVersions(subprojectId)
  const localDataVersion = useLocalReportDataVersion(subprojectId)

  useEffect(() => {
    const parsedCharts = JSON.parse(chartsJson)
    if (!parsedCharts.length) return

    const buildAllChartData = async () => {
      const dataMap: Record<string, ChartData> = {}
      for (const chart of parsedCharts) {
        if (!chart.subjects?.length) continue
        const data = await buildData({
          chart,
          subjects: chart.subjects,
          subproject_id: subprojectId,
          db,
          placesVersions: versions?.places,
          subprojectsVersions: versions?.subprojects,
          reportYear: year,
          validatedOnly,
        })
        dataMap[chart.chart_id] = data
      }
      setChartDataMap(dataMap)
    }

    buildAllChartData()
  }, [
    chartsJson,
    subprojectId,
    versions,
    localDataVersion,
    db,
    year,
    validatedOnly,
  ])

  if (!res) return <div className={styles.loading}>Loading...</div>
  if (!report) {
    return (
      <div className={styles.emptyItalic}>
        No report for year {year ?? '–'}.
      </div>
    )
  }

  // Build Puck config from field definitions and chart data
  const components: Record<string, unknown> = Object.assign(
    {},
    buildDataComponents(),
  )

  fields.forEach((field) => {
    const componentName = `${field.name}Field`
    components[componentName] = {
      fields: { value: { type: 'textarea' } },
      defaultProps: { value: '' },
      render: () => {
        const fieldValue = (jsonbData[field.name] as string) ?? ''
        return (
          <div className={styles.fieldWrapper}>
            <WrappingTextField
              label={field.field_label || field.name}
              value={fieldValue}
            />
          </div>
        )
      },
    }
  })

  charts.forEach((chart) => {
    const componentName = `chart_${chart.chart_id}`
    components[componentName] = {
      label: chart.name || 'Chart',
      fields: {},
      defaultProps: {},
      render: () => {
        const data = (chartDataMap[chart.chart_id] ?? {
          data: [],
          years: [],
          series: [],
        }) as unknown as {
          data: ChartData['data']
          years: number[]
          series: ChartSeries[]
        }
        return (
          <div className={styles.chartWrapper}>
            <div className={styles.chartTitle}>{chart.name}</div>
            {chart.subjects_single === true ? (
              groupSeriesBySubject(data.series ?? []).map((series) => (
                <SingleChart
                  key={series[0]?.subject.chart_subject_id}
                  chart={chart as unknown as Charts}
                  series={series}
                  data={data.data}
                  synchronized={true}
                />
              ))
            ) : (
              <SingleChart
                chart={chart as unknown as Charts}
                series={data.series ?? []}
                data={data.data}
              />
            )}
          </div>
        )
      },
    }
  })

  const config = { components } as unknown as Parameters<
    typeof LazyPuckRender
  >[0]['config']

  if (design) {
    return (
      <SubprojectReportContext.Provider
        value={{
          subprojectId,
          year,
          validatedOnly,
        }}
      >
        <Suspense fallback={<div className={styles.loading}>Loading...</div>}>
          <LazyPuckRender config={config} data={normalizePuckDesign(design)} />
        </Suspense>
      </SubprojectReportContext.Provider>
    )
  }

  // Fallback: render fields directly when no design is configured
  return (
    <div>
      {fields.map((field) => {
        const value = (jsonbData[field.name] as string) ?? ''
        if (!value) return null
        return (
          <WrappingTextField
            key={field.name}
            label={field.field_label || field.name}
            value={value}
          />
        )
      })}
    </div>
  )
}

interface SubprojectReportsSectionProps {
  projectId: string
  year: number | null
  validatedOnly?: boolean
}

// Renders all subprojects with their reports for the given year
export const SubprojectReportsSection = ({
  projectId,
  year,
  validatedOnly = false,
}: SubprojectReportsSectionProps) => {
  const res = useLiveQuery(
    `SELECT
      sp.subproject_id,
      sp.name as subproject_name,
      (SELECT json_agg(f) FROM (
        SELECT name, field_label
        FROM fields
        WHERE table_name = 'subproject_reports'
          AND project_id = sp.project_id
        ORDER BY name
      ) f) as fields
    FROM subprojects sp
    WHERE sp.project_id = $1
    ORDER BY sp.name`,
    [projectId],
  )

  const subprojects = (res?.rows ?? []) as {
    subproject_id: string
    subproject_name: string | null
    fields: FieldDef[] | null
  }[]

  if (!res) {
    return <div className={styles.loading}>Loading subproject reports...</div>
  }

  if (!subprojects.length) {
    return <div className={styles.emptyItalic}>No subprojects found.</div>
  }

  return (
    <div>
      {subprojects.map((sp) => (
        <div key={sp.subproject_id} className={styles.subprojectSection}>
          <h3 className={styles.subprojectHeader}>{sp.subproject_name}</h3>
          <SubprojectReportItem
            subprojectId={sp.subproject_id}
            year={year}
            fields={sp.fields ?? []}
            validatedOnly={validatedOnly}
          />
        </div>
      ))}
    </div>
  )
}
