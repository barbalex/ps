import { useState } from 'react'
import { useIntl } from 'react-intl'
import { useLiveQuery, usePGlite } from '@electric-sql/pglite-react'
import { useAtom, useSetAtom } from 'jotai'
import {
  Button,
  Dialog,
  DialogSurface,
  DialogBody,
  DialogTitle,
  DialogContent,
  DialogActions,
} from '@fluentui/react-components'

import { addOperationAtom, languageAtom } from '../../store.ts'
import type {
  ValidationSetting,
  ProjectValidationSetting,
} from '../../modules/validationAccess.ts'
import type Projects from '../../models/public/Projects.ts'
import { getPlaceFallbackNames } from '../../modules/placeNameFallback.ts'
import { filterReadsValidation } from '../../modules/toValidateView.ts'
import { SwitchField } from './SwitchField.tsx'
import { Loading } from './Loading.tsx'
import { ValidationEnrollment } from './ValidationEnrollment.tsx'
import styles from './ValidationSettings.module.css'

type Level = {
  place_level_id: string
  project_id: string
  level: number
  name: string | null
  checks: boolean | null
  actions: boolean | null
  check_reports: boolean | null
  action_reports: boolean | null
  table_views: Record<string, boolean> | null
  validate_table_views: Record<string, boolean>
  validate_places: boolean
  validate_checks: boolean
  validate_actions: boolean
  validate_check_reports: boolean
  validate_action_reports: boolean
}
type Kind = 'places' | 'checks' | 'actions' | 'check_reports' | 'action_reports'
type ViewKind = 'places' | 'checks' | 'actions'

// Lists what the project uses, as the tree does (usePlaceNavData): the
// level's own name, checks, actions and their reports only where the level
// has them, the views enabled on the level (reports have none). A scope that is on stays listed, so it can be
// switched off after its table was.
export const ValidationSettings = ({
  projectId,
  levelId,
}: {
  projectId: string
  levelId?: string
}) => {
  const { formatMessage } = useIntl()
  const db = usePGlite()
  const addOperation = useSetAtom(addOperationAtom)
  const [language] = useAtom(languageAtom)
  const [error, setError] = useState('')
  const levels = useLiveQuery<Level>(
    `SELECT pl.*, to_jsonb(pl)->>('name_plural_' || $2) AS name
     FROM place_levels pl WHERE project_id = $1 AND ($3::uuid IS NULL OR place_level_id = $3) ORDER BY level`,
    [projectId, language, levelId ?? null],
  )
  const views = useLiveQuery<{
    id: string
    name: string | null
    table_name: ViewKind
    filter: unknown
  }>(
    `SELECT table_view_id AS id, CASE WHEN table_name = 'places'
       THEN coalesce(to_jsonb(tv)->>('name_singular_' || $2), name_singular_de, label)
       ELSE coalesce(to_jsonb(tv)->>('name_plural_' || $2), name_plural_de) END AS name, table_name, filter
     FROM table_views tv WHERE project_id = $1 AND table_name IN ('places','checks','actions') ORDER BY sort, label`,
    [projectId, language],
  )
  const project = useLiveQuery<Projects>(
    'SELECT * FROM projects WHERE project_id = $1',
    [projectId],
  )?.rows[0]
  if (!levels || !views || !project) return <Loading />

  const save = async (
    level: Level | null,
    column: ValidationSetting | ProjectValidationSetting,
    value: boolean | Record<string, boolean>,
  ) => {
    const table = level ? 'place_levels' : 'projects'
    const rowIdName = level ? 'place_level_id' : 'project_id'
    const rowId = level?.place_level_id ?? projectId
    try {
      await db.query(
        `UPDATE ${table} SET ${column} = $1 WHERE ${rowIdName} = $2`,
        [value, rowId],
      )
      await addOperation({
        table,
        rowIdName,
        rowId,
        operation: 'update',
        separateEdit: true,
        draft: { [column]: value },
        prev: { ...(level ?? project) },
      })
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  const inactiveHint = formatMessage({
    id: 'validationInactiveHint',
    defaultMessage:
      'Im Projekt ausgeschaltet. Neue Einträge werden trotzdem vorgemerkt, bis du das hier ausschaltest.',
  })
  const projectTables = [
    {
      kind: 'observations',
      active: project.occurrences !== false,
      name: formatMessage({
        id: 'validationObservationsEnabled',
        defaultMessage: 'Beobachtungen im Projekt validieren',
      }),
    },
    {
      kind: 'goals',
      active: project.goals !== false,
      name: formatMessage({ id: '3srcwg', defaultMessage: 'Ziele' }),
    },
    {
      kind: 'goal_reports',
      active: project.goals !== false,
      name: formatMessage({ id: 'SmwFfB', defaultMessage: 'Ziel-Berichte' }),
    },
    {
      kind: 'subproject_reports',
      active: project.subproject_reports !== false,
      name: formatMessage({
        id: 'validationSubprojectReports',
        defaultMessage: 'Teilprojekt-Berichte',
      }),
    },
  ] as const
  return (
    <>
      <p>
        {formatMessage({
          id: 'validationScopeHelp',
          defaultMessage:
            'Wähle ganze Tabellen oder einzelne Ansichten, so wie das Projekt sie verwendet. Nur neue oder neu passende Einträge werden zur Validierung vorgemerkt.',
        })}
      </p>
      {!levelId &&
        projectTables.map(
          ({ kind, active, name }) =>
            (active || project[`validate_${kind}`]) && (
              <section
                key={kind}
                className={styles.table}
              >
                <SwitchField
                  label={name}
                  value={project[`validate_${kind}`]}
                  hint={active ? undefined : inactiveHint}
                  onChange={(_, data) =>
                    void save(null, `validate_${kind}`, data?.checked === true)
                  }
                />
                {project[`validate_${kind}`] && (
                  <ValidationEnrollment
                    projectId={projectId}
                    table={kind}
                    label={name}
                  />
                )}
              </section>
            ),
        )}
      <p className={styles.hint}>
        {formatMessage(
          {
            id: 'validationAutomaticNodes',
            defaultMessage:
              'Für jeden eingeschalteten Bereich erscheint automatisch «{name} zu validieren» im Baum. Die Liste enthält auch zurückgegebene Datensätze.',
          },
          { name: '…' },
        )}
      </p>
      <div className={styles.levels}>
        {levels.rows.map((level) => {
          const levelName =
            level.name ??
            getPlaceFallbackNames(
              project.type,
              level.level === 2 ? 2 : 1,
              formatMessage,
            ).plural
          const tables: { kind: Kind; name: string; active: boolean }[] = [
            { kind: 'places', name: levelName, active: true },
            {
              kind: 'checks',
              name: formatMessage({
                id: 'oPMDm+',
                defaultMessage: 'Kontrollen',
              }),
              active: !!level.checks,
            },
            {
              kind: 'actions',
              name: formatMessage({
                id: 'eJfllL',
                defaultMessage: 'Massnahmen',
              }),
              active: !!level.actions,
            },
            {
              kind: 'check_reports',
              name: formatMessage({
                id: 'bCSxTz',
                defaultMessage: 'Kontroll-Berichte',
              }),
              active: !!level.check_reports,
            },
            {
              kind: 'action_reports',
              name: formatMessage({
                id: 'mARBts',
                defaultMessage: 'Massnahmen-Berichte',
              }),
              active: !!level.action_reports,
            },
          ]
          return (
            <fieldset
              key={level.place_level_id}
              className={styles.level}
            >
              <legend>
                {formatMessage(
                  {
                    id: 'validationLevel',
                    defaultMessage: 'Stufe {level}: {name}',
                  },
                  { level: level.level, name: levelName },
                )}
              </legend>
              {tables.map(({ kind, name, active }) => {
                const wholeTable = level[`validate_${kind}`]
                const kindViews = views.rows.filter(
                  (view) => view.table_name === kind,
                )
                const validated =
                  wholeTable ||
                  kindViews.some((view) => level.validate_table_views[view.id])
                const visibleViews = kindViews.filter(
                  (view) =>
                    (level.table_views?.[view.id] === true ||
                      level.validate_table_views[view.id]) &&
                    (!filterReadsValidation(view.filter) ||
                      level.validate_table_views[view.id]),
                )
                if (!active && !wholeTable && !visibleViews.length) return null
                return (
                  <section
                    key={kind}
                    className={styles.table}
                  >
                    {(active || wholeTable) && (
                      <SwitchField
                        label={name}
                        value={wholeTable}
                        hint={active ? undefined : inactiveHint}
                        onChange={(_, data) =>
                          void save(
                            level,
                            `validate_${kind}`,
                            data?.checked === true,
                          )
                        }
                      />
                    )}
                    {visibleViews.map((view) => (
                      <div
                        key={view.id}
                        className={styles.view}
                      >
                        <SwitchField
                          label={formatMessage(
                            {
                              id: 'validationView',
                              defaultMessage: 'Ansicht: {name}',
                            },
                            { name: view.name ?? name },
                          )}
                          disabled={wholeTable}
                          hint={
                            level.table_views?.[view.id] === true ?
                              undefined
                            : inactiveHint
                          }
                          value={
                            wholeTable || !!level.validate_table_views[view.id]
                          }
                          onChange={(_, data) =>
                            void save(level, 'validate_table_views', {
                              ...level.validate_table_views,
                              [view.id]: data?.checked === true,
                            })
                          }
                        />
                      </div>
                    ))}
                    {validated && (
                      <ValidationEnrollment
                        projectId={projectId}
                        table={kind}
                        levelId={level.place_level_id}
                        label={`${levelName}: ${name}`}
                      />
                    )}
                  </section>
                )
              })}
            </fieldset>
          )
        })}
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  )
}

export const ValidationSettingsDialog = ({
  projectId,
  onClose,
}: {
  projectId: string
  onClose: () => void
}) => {
  const { formatMessage } = useIntl()
  return (
    <Dialog
      open
      onOpenChange={(_, data) => {
        if (!data.open) onClose()
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>
            {formatMessage({
              id: 'validationSettings',
              defaultMessage: 'Validierung konfigurieren',
            })}
          </DialogTitle>
          <DialogContent>
            <ValidationSettings projectId={projectId} />
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>
              {formatMessage({
                id: 'validationClose',
                defaultMessage: 'Schliessen',
              })}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
