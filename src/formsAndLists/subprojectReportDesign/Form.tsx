import { Suspense, useState, useEffect } from 'react'
import { useParams } from '@tanstack/react-router'
import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useSetAtom, useAtom } from 'jotai'
import { useIntl } from 'react-intl'
import type { Config } from '@puckeditor/core'

import { TextField } from '../../components/shared/TextField.tsx'
import { SwitchField } from '../../components/shared/SwitchField.tsx'
import { Loading } from '../../components/shared/Loading.tsx'
import { LazyPuckEditor } from '../../components/shared/lazyPuck.tsx'
import { NotFound } from '../../components/NotFound.tsx'
import { getValueFromChange } from '../../modules/getValueFromChange.ts'
import { normalizePuckDesign } from '../../modules/normalizePuckDesign.ts'
import { designValidatedOnly } from '../../modules/validatedOnly.ts'
import { useProjectValidates } from '../../modules/useProjectValidates.ts'
import { validatedOnlyRoot } from '../../components/shared/validatedOnlyRoot.tsx'
import {
  useLocalReportDataVersion,
  useReportVersions,
} from '../../components/shared/reportVersions.ts'
import { addOperationAtom, languageAtom } from '../../store.ts'
import { buildData } from '../chart/Chart/buildData/index.ts'
import type { ChartData } from '../../formsAndLists/chart/Chart/buildData/index.ts'
import { groupSeriesBySubject } from '../chart/Chart/buildData/index.ts'
import { SingleChart } from '../chart/Chart/Chart.tsx'
import {
  SubprojectReportContext,
  WrappingTextField,
  buildDataComponents,
} from '../subprojectReport/reportComponents.tsx'
import type Charts from '../../models/public/Charts.ts'
import styles from './Form.module.css'

import type SubprojectReportDesigns from '../../models/public/SubprojectReportDesigns.ts'
import type { FieldChangeData } from '../../components/shared/fieldChange.ts'

type DesignRow = {
  subproject_report_design_id: string
  project_id: string
  name: string | null
  design: ({ content?: unknown[] } & Record<string, unknown>) | null
  active: boolean | null
  fields: { name: string; field_label: string | null }[] | null
  charts:
    | {
        chart_id: string
        name: string | null
        label: string | null
        subjects_single: boolean | null
        validated_only: boolean | null
        subjects: unknown[] | null
      }[]
    | null
  report_data: Record<string, unknown> | null
  [key: string]: unknown
}

export const Form = ({
  autoFocusRef,
}: {
  autoFocusRef?: React.RefObject<HTMLInputElement | null>
  from?: string
}) => {
  const { subprojectReportDesignId, projectId } = useParams({ strict: false })
  const addOperation = useSetAtom(addOperationAtom)
  const [validations, setValidations] = useState<
    Record<string, { state: 'error'; message: string }>
  >({})
  const [chartDataMap, setChartDataMap] = useState<Record<string, ChartData>>(
    {},
  )
  const { formatMessage } = useIntl()
  const [language] = useAtom(languageAtom)

  const db = usePGlite()
  const res = useLiveQuery(
    `SELECT 
      srd.*,
      (SELECT json_agg(f) FROM (
        SELECT field_id, name, field_label, field_type_id, widget_type_id 
        FROM fields 
        WHERE table_name = 'subproject_reports' 
        ORDER BY name
      ) f) as fields,
      (SELECT json_agg(c) FROM (
        SELECT c.chart_id, c.name, c.label, c.subjects_single, c.subjects_stacked, c.percent, c.validated_only,
          (SELECT json_agg(cs ORDER BY cs.sort, cs.name) 
           FROM chart_subjects cs 
           WHERE cs.chart_id = c.chart_id) as subjects
        FROM charts c
        WHERE (c.for_subprojects AND c.subproject_id IS NULL AND c.project_id = srd.project_id)
           OR c.subproject_id IN (SELECT subproject_id FROM subprojects WHERE project_id = srd.project_id)
        ORDER BY c.name
      ) c) as charts,
      (SELECT data FROM subproject_reports 
       WHERE subproject_id IN (SELECT subproject_id FROM subprojects WHERE project_id = srd.project_id)
       ORDER BY year DESC 
       LIMIT 1) as report_data
    FROM subproject_report_designs srd
    WHERE subproject_report_design_id = $1`,
    [subprojectReportDesignId],
  )
  const row = res?.rows?.[0] as DesignRow | undefined
  const fields = row?.fields ?? []
  const charts = row?.charts ?? []
  const reportData = row?.report_data ?? ({} as Record<string, unknown>)
  const chartsJson = JSON.stringify(charts)
  const validatedOnly = designValidatedOnly(row?.design)
  const projectValidates = useProjectValidates(row?.project_id)

  // preview context: the project's first art and its latest report year
  const previewRes = useLiveQuery(
    `SELECT
      (SELECT subproject_id FROM subprojects WHERE project_id = $1 ORDER BY name LIMIT 1) AS subproject_id,
      (SELECT max(year) FROM subproject_reports sr
        WHERE sr.subproject_id IN (SELECT subproject_id FROM subprojects WHERE project_id = $1)) AS year`,
    [row?.project_id],
  )
  const previewRow = previewRes?.rows?.[0] as
    { subproject_id?: string; year?: number | null } | undefined
  const previewSubprojectId = previewRow?.subproject_id
  const previewYear = previewRow?.year ?? null
  // server-side historized versions of the preview art's undated rows —
  // place series and report tables show the state of the preview year
  const { data: versions } = useReportVersions(previewSubprojectId)
  const localDataVersion = useLocalReportDataVersion(previewSubprojectId)

  // Build chart data for all charts
  useEffect(() => {
    const parsedCharts = JSON.parse(chartsJson)
    if (!parsedCharts.length) return

    const buildAllChartData = async () => {
      const dataMap: Record<string, ChartData> = {}
      for (const chart of parsedCharts) {
        if (!chart.subjects || !chart.subjects.length) continue
        const data = await buildData({
          chart,
          subjects: chart.subjects,
          project_id: projectId,
          subproject_id: (previewSubprojectId ?? undefined) as string,
          db,
          placesVersions: versions?.places,
          subprojectsVersions: versions?.subprojects,
          reportYear: previewYear,
          validatedOnly,
        })
        dataMap[chart.chart_id] = data
      }
      setChartDataMap(dataMap)
    }

    buildAllChartData()
  }, [
    chartsJson,
    projectId,
    previewSubprojectId,
    previewYear,
    versions,
    localDataVersion,
    db,
    validatedOnly,
  ])

  // Build Puck config from fields with actual data
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Puck component configs are structurally dynamic
  const components: Record<string, any> = {}
  const categories = {
    fields: {
      title: formatMessage({ id: 'bC8AbC', defaultMessage: 'Felder' }),
      components: [] as string[],
    },
    charts: {
      title: formatMessage({ id: 'bC9BcD', defaultMessage: 'Diagramme' }),
      components: [] as string[],
    },
    dataBlocks: {
      title: formatMessage({ id: 'bGeHcI', defaultMessage: 'Bausteine' }),
      components: [] as string[],
    },
  }

  // data-driven building blocks (tables, title, headings)
  for (const [name, component] of Object.entries(buildDataComponents())) {
    components[name] = component
    categories.dataBlocks.components.push(name)
  }

  fields.forEach((field) => {
    const componentName = `${field.name}Field`
    const fieldValue = reportData[field.name] ?? ''

    components[componentName] = {
      label: field.field_label,
      fields: {
        value: {
          type: 'textarea',
        },
      },
      defaultProps: {
        value: fieldValue,
      },
      render: ({ value }: { value: string }) => {
        return (
          <div className={styles.fieldWrapper}>
            <WrappingTextField
              label={field.field_label || field.name}
              value={value}
            />
          </div>
        )
      },
    }
    categories.fields.components.push(componentName)
  })

  // Add chart components
  charts.forEach((chart) => {
    const componentName = `chart_${chart.chart_id}`

    components[componentName] = {
      label: chart.label,
      fields: {},
      defaultProps: {},
      render: () => {
        const data = chartDataMap[chart.chart_id] ?? {
          data: [],
          years: [],
          series: [],
        }
        return (
          <div className={styles.chartWrapper}>
            <div className={styles.chartTitle}>{chart.label}</div>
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
    categories.charts.components.push(componentName)
  })

  const config = {
    components,
    categories,
    // offered where the project validates, kept where a design has it on
    ...(projectValidates || validatedOnly ?
      { root: validatedOnlyRoot(formatMessage) }
    : {}),
  } as unknown as Config

  const previewContext = {
    projectId: row?.project_id,
    subprojectId: previewSubprojectId,
    year: previewYear,
    validatedOnly,
  }

  const onActiveChange = async (
    e: React.ChangeEvent<HTMLElement>,
    data?: FieldChangeData,
  ) => {
    const { value } = getValueFromChange(e, data)
    if (row!.active === value) return

    try {
      if (value === true) {
        // Deactivate all other designs for this project first, then activate this one
        const prevActive = await db.query<SubprojectReportDesigns>(
          `SELECT * FROM subproject_report_designs WHERE project_id = $1 AND subproject_report_design_id <> $2 AND active = TRUE`,
          [row!.project_id, subprojectReportDesignId],
        )
        await db.query(
          `UPDATE subproject_report_designs SET active = FALSE WHERE project_id = $1 AND subproject_report_design_id <> $2`,
          [row!.project_id, subprojectReportDesignId],
        )
        for (const prevRow of prevActive.rows) {
          addOperation({
            table: 'subproject_report_designs',
            rowIdName: 'subproject_report_design_id',
            rowId: prevRow.subproject_report_design_id,
            operation: 'update',
            draft: { active: false },
            prev: { ...prevRow },
          })
        }
      }
      await db.query(
        `UPDATE subproject_report_designs SET active = $1 WHERE subproject_report_design_id = $2`,
        [value, subprojectReportDesignId],
      )
    } catch (error) {
      setValidations((prev) => ({
        ...prev,
        active: {
          state: 'error',
          message: error instanceof Error ? error.message : String(error),
        },
      }))
      return
    }
    setValidations((prev) => {
      const { active: _, ...rest } = prev
      return rest
    })
    addOperation({
      table: 'subproject_report_designs',
      rowIdName: 'subproject_report_design_id',
      rowId: row!.subproject_report_design_id,
      operation: 'update',
      draft: { active: value },
      prev: { ...row },
    })
  }

  const onChange = async (
    e: React.ChangeEvent<HTMLElement>,
    data?: FieldChangeData,
  ) => {
    const { name, value } = getValueFromChange(e, data)
    // only change if value has changed: maybe only focus entered and left
    if ((row as Record<string, unknown>)[name] === value) return

    try {
      await db.query(
        `UPDATE subproject_report_designs SET ${name} = $1 WHERE subproject_report_design_id = $2`,
        [value, subprojectReportDesignId],
      )
    } catch (error) {
      setValidations((prev) => ({
        ...prev,
        [name]: {
          state: 'error',
          message: error instanceof Error ? error.message : String(error),
        },
      }))
      return
    }
    setValidations((prev) => {
      const { [name]: _, ...rest } = prev
      return rest
    })
    addOperation({
      table: 'subproject_report_designs',
      rowIdName: 'subproject_report_design_id',
      rowId: row!.subproject_report_design_id,
      operation: 'update',
      draft: { [name]: value },
      prev: { ...row },
    })
  }

  const onPuckChange = async (
    data: Parameters<typeof LazyPuckEditor>[0]['data'],
  ) => {
    try {
      await db.query(
        `UPDATE subproject_report_designs SET design = $1 WHERE subproject_report_design_id = $2`,
        [JSON.stringify(data), subprojectReportDesignId],
      )
      addOperation({
        table: 'subproject_report_designs',
        rowIdName: 'subproject_report_design_id',
        rowId: row!.subproject_report_design_id,
        operation: 'update',
        draft: { design: data },
        prev: { ...row },
      })
    } catch (error) {
      console.error('Error saving design:', error)
    }
  }

  if (!res) return <Loading />

  if (!row) {
    return (
      <NotFound
        table="Subproject Report Design"
        id={subprojectReportDesignId}
      />
    )
  }

  return (
    <div className="form-container">
      <TextField
        label={formatMessage({ id: 'XkV5yZ', defaultMessage: 'Name' })}
        name="name"
        value={row.name ?? ''}
        onChange={onChange}
        autoFocus
        ref={autoFocusRef}
        validationState={validations?.name?.state}
        validationMessage={validations?.name?.message}
      />
      <SwitchField
        label={formatMessage({ id: 'bB8NpQ', defaultMessage: 'Aktiv' })}
        name="active"
        value={row.active ?? false}
        onChange={onActiveChange}
        validationState={validations?.active?.state ?? 'success'}
        validationMessage={
          validations?.active?.message ??
          formatMessage({
            id: 'bB9OrS',
            defaultMessage: 'Es kann immer nur ein Design aktiv sein',
          })
        }
      />
      <SubprojectReportContext.Provider value={previewContext}>
        <Suspense fallback={<Loading />}>
          <LazyPuckEditor
            key={language}
            config={config}
            data={
              normalizePuckDesign(row.design ?? { content: [] }) as Parameters<
                typeof LazyPuckEditor
              >[0]['data']
            }
            onChange={onPuckChange}
            previewExtra={
              (!row.design?.content || row.design.content.length === 0) && (
                <div className={styles.emptyPreview}>
                  {formatMessage({
                    id: 'bCCfGh',
                    defaultMessage:
                      'Bausteine, Felder und Diagramme in das Design ziehen',
                  })}
                </div>
              )
            }
          />
        </Suspense>
      </SubprojectReportContext.Provider>
    </div>
  )
}
