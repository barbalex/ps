import { useLiveQuery } from '@electric-sql/pglite-react'
import { useIntl } from 'react-intl'

import { Section } from '../../../components/shared/Section.tsx'
import { SectionDescription } from '../../../components/shared/SectionDescription.tsx'
import { SectionLevel2 } from '../../../components/shared/SectionLevel2.tsx'
import { ProjectRowOrderEditor } from '../../../components/shared/ProjectRowOrderEditor.tsx'
import type { FieldChangeData } from '../../../components/shared/fieldChange.ts'
import {
  projectOrderColumn,
  type DatedTable,
} from '../../../modules/rowOrder.ts'
import type Projects from '../../../models/public/Projects.ts'

type Props = {
  row: Projects
  subprojectNameSingular: string
  onChange: (e: React.ChangeEvent<HTMLElement>, data?: FieldChangeData) => void
  validations: Record<string, { state: 'error'; message: string }>
}

/**
 * Project configuration section "Reihenfolge": the order of each dated
 * collection the project has — the one the tree, the lists and the previous
 * and next arrows follow.
 */
export const OrderSection = ({
  row,
  subprojectNameSingular,
  onChange,
  validations,
}: Props) => {
  const { formatMessage } = useIntl()
  const reportsLabel = formatMessage({
    id: 'CiJ0SG',
    defaultMessage: 'Berichte',
  })
  // which of the place level's tables the project uses at all
  const levels = useLiveQuery<{
    checks: boolean | null
    actions: boolean | null
    check_reports: boolean | null
    action_reports: boolean | null
  }>(
    `SELECT bool_or(checks) AS checks, bool_or(actions) AS actions,
      bool_or(check_reports) AS check_reports, bool_or(action_reports) AS action_reports
     FROM place_levels WHERE project_id = $1`,
    [row.project_id],
  )
  const used = levels?.rows?.[0]
  const collections: [DatedTable, string, boolean | null | undefined][] = [
    ['project_reports', reportsLabel, row.project_reports],
    [
      'subproject_reports',
      `${subprojectNameSingular}-${reportsLabel}`,
      row.subproject_reports,
    ],
    [
      'goals',
      formatMessage({ id: '3srcwg', defaultMessage: 'Ziele' }),
      row.goals,
    ],
    [
      'goal_reports',
      formatMessage({ id: 'SmwFfB', defaultMessage: 'Ziel-Berichte' }),
      row.goal_reports_in_goal,
    ],
    [
      'observations',
      formatMessage({
        id: 'rowOrderObservations',
        defaultMessage: 'Beobachtungen',
      }),
      row.occurrences,
    ],
    [
      'checks',
      formatMessage({ id: 'oPMDm+', defaultMessage: 'Kontrollen' }),
      used?.checks,
    ],
    [
      'check_reports',
      formatMessage({ id: 'bCSxTz', defaultMessage: 'Kontroll-Berichte' }),
      used?.check_reports,
    ],
    [
      'actions',
      formatMessage({ id: 'eJfllL', defaultMessage: 'Massnahmen' }),
      used?.actions,
    ],
    [
      'action_reports',
      formatMessage({ id: 'mARBts', defaultMessage: 'Massnahmen-Berichte' }),
      used?.action_reports,
    ],
  ]

  return (
    <Section
      title={formatMessage({
        id: 'rowOrderSectionTitle',
        defaultMessage: 'Reihenfolge',
      })}
    >
      <SectionDescription>
        {formatMessage({
          id: 'rowOrderSectionHint',
          defaultMessage:
            'Hier legst du fest, in welcher Reihenfolge die Einträge im Navigationsbaum und in den Listen stehen und wie mit „Weiter“ und „Zurück“ zwischen ihnen gewechselt wird. Standardmässig ist der neueste Eintrag zuoberst. Eine Ansicht von Kontrollen oder Massnahmen hat ihre eigene Reihenfolge.',
        })}
      </SectionDescription>
      {collections
        .filter(([, , active]) => active)
        .map(([table, label]) => {
          const column = projectOrderColumn(table)
          return (
            <SectionLevel2
              key={table}
              title={label}
            >
              <ProjectRowOrderEditor
                projectId={row.project_id}
                table={table}
                value={row[column]}
                onChange={onChange}
                validation={validations[column]}
              />
            </SectionLevel2>
          )
        })}
    </Section>
  )
}
