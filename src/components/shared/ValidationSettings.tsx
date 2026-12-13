import { useState } from 'react'
import { useIntl } from 'react-intl'
import { useLiveQuery, usePGlite } from '@electric-sql/pglite-react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import {
  Button,
  Dialog,
  DialogSurface,
  DialogBody,
  DialogTitle,
  DialogContent,
  DialogActions,
} from '@fluentui/react-components'

import { addOperationAtom, languageAtom, userIdAtom } from '../../store.ts'
import type { ValidationSetting } from '../../modules/validationAccess.ts'
import { getPlaceFallbackNames } from '../../modules/placeNameFallback.ts'
import {
  filterReadsValidation,
  isToValidateFilter,
  setToValidateViewShown,
  type ToValidateViewTable,
} from '../../modules/toValidateView.ts'
import { SwitchField } from './SwitchField.tsx'
import { Loading } from './Loading.tsx'
import { ValidationEnrollment } from './ValidationEnrollment.tsx'

type Level = {
  place_level_id: string
  project_id: string
  level: number
  name: string | null
  checks: boolean | null
  actions: boolean | null
  table_views: Record<string, boolean> | null
  validate_table_views: Record<string, boolean>
  validate_places: boolean
  validate_checks: boolean
  validate_actions: boolean
}
type Kind = 'places' | 'checks' | 'actions'

// Lists what the project uses, as the tree does (usePlaceNavData): the
// level's own name, checks and actions only where the level has them, the
// views enabled on the level. A scope that is on stays listed, so it can be
// switched off after its table was. The "to validate" view is project
// configuration: offered to those who may write it (write-all and up, as the
// server's enforce_project_write), not to a validator who only reads.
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
  const userId = useAtomValue(userIdAtom)
  const [error, setError] = useState('')
  const levels = useLiveQuery<Level>(
    `SELECT pl.*, to_jsonb(pl)->>('name_plural_' || $2) AS name
     FROM place_levels pl WHERE project_id = $1 AND ($3::uuid IS NULL OR place_level_id = $3) ORDER BY level`,
    [projectId, language, levelId ?? null],
  )
  const views = useLiveQuery<{
    id: string
    name: string | null
    table_name: Kind
    filter: unknown
  }>(
    `SELECT table_view_id AS id, CASE WHEN table_name = 'places'
       THEN coalesce(to_jsonb(tv)->>('name_singular_' || $2), name_singular_de, label)
       ELSE coalesce(to_jsonb(tv)->>('name_plural_' || $2), name_plural_de) END AS name, table_name, filter
     FROM table_views tv WHERE project_id = $1 AND table_name IN ('places','checks','actions') ORDER BY sort, label`,
    [projectId, language],
  )
  const project = useLiveQuery<{
    project_id: string
    type: string | null
    occurrences: boolean | null
    validate_observations: boolean
  }>(
    'SELECT project_id, type, occurrences, validate_observations FROM projects WHERE project_id = $1',
    [projectId],
  )?.rows[0]
  const canConfigureViews = !!useLiveQuery(
    `SELECT 1 FROM project_roles WHERE project_id = $1 AND role >= 'write-all'
     AND project_user_id IN (SELECT project_user_id FROM user_project_user_ids($2)) LIMIT 1`,
    [projectId, userId],
  )?.rows.length
  if (!levels || !views || !project) return <Loading />

  const save = async (
    level: Level | null,
    column: ValidationSetting | 'validate_observations',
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
        prev: level ?? project,
      })
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  const showToValidateView = async (
    level: Level,
    tableName: ToValidateViewTable,
    show: boolean,
  ) => {
    try {
      await setToValidateViewShown({
        db,
        addOperation,
        projectId,
        level,
        tableName,
        show,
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
  const showObservations =
    project.occurrences !== false || project.validate_observations
  return (
    <>
      <p>
        {formatMessage({
          id: 'validationScopeHelp',
          defaultMessage:
            'Wähle ganze Tabellen oder einzelne Ansichten, so wie das Projekt sie verwendet. Nur neue oder neu passende Einträge werden zur Validierung vorgemerkt.',
        })}
      </p>
      {!levelId && showObservations && (
        <SwitchField
          label={formatMessage({
            id: 'validationObservationsEnabled',
            defaultMessage: 'Beobachtungen im Projekt validieren',
          })}
          value={project.validate_observations}
          hint={project.occurrences === false ? inactiveHint : undefined}
          onChange={(_, data) =>
            void save(null, 'validate_observations', data?.checked === true)
          }
        />
      )}
      {!levelId && project.validate_observations && (
        <ValidationEnrollment
          projectId={projectId}
          table="observations"
          label={formatMessage({
            id: 'validationObservationsEnabled',
            defaultMessage: 'Beobachtungen im Projekt validieren',
          })}
        />
      )}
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
            name: formatMessage({ id: 'oPMDm+', defaultMessage: 'Kontrollen' }),
            active: !!level.checks,
          },
          {
            kind: 'actions',
            name: formatMessage({ id: 'eJfllL', defaultMessage: 'Massnahmen' }),
            active: !!level.actions,
          },
        ]
        return (
          <fieldset key={level.place_level_id}>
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
              const toValidateShown = kindViews.some(
                (view) =>
                  isToValidateFilter(view.filter) &&
                  level.table_views?.[view.id] === true,
              )
              const validated =
                wholeTable ||
                kindViews.some((view) => level.validate_table_views[view.id])
              return (
                <div key={kind}>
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
                  {kindViews
                    .filter(
                      (view) =>
                        level.table_views?.[view.id] === true &&
                        (!filterReadsValidation(view.filter) ||
                          level.validate_table_views[view.id]),
                    )
                    .map((view) => (
                      <SwitchField
                        key={view.id}
                        label={formatMessage(
                          {
                            id: 'validationView',
                            defaultMessage: 'Ansicht: {name}',
                          },
                          { name: view.name ?? name },
                        )}
                        disabled={wholeTable}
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
                    ))}
                  {kind !== 'places' &&
                    canConfigureViews &&
                    ((active && validated) || toValidateShown) && (
                      <SwitchField
                        label={formatMessage(
                          {
                            id: 'validationShowToValidateView',
                            defaultMessage:
                              'Ansicht «{view}» im Baum zeigen',
                          },
                          {
                            view: formatMessage({
                              id: 'validationToValidate',
                              defaultMessage: 'Zu validieren',
                            }),
                          },
                        )}
                        value={toValidateShown}
                        hint={formatMessage({
                          id: 'validationShowToValidateViewHint',
                          defaultMessage:
                            'Listet unter jedem Ort, was zu validieren ist.',
                        })}
                        onChange={(_, data) =>
                          void showToValidateView(
                            level,
                            kind,
                            data?.checked === true,
                          )
                        }
                      />
                    )}
                  {validated && (
                    <ValidationEnrollment
                      projectId={projectId}
                      table={kind}
                      levelId={level.place_level_id}
                      label={`${levelName}: ${name}`}
                    />
                  )}
                </div>
              )
            })}
          </fieldset>
        )
      })}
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
