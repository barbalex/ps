import { useState } from 'react'
import { useIntl } from 'react-intl'
import { useLiveQuery, usePGlite } from '@electric-sql/pglite-react'
import { useSetAtom } from 'jotai'
import {
  Button,
  Dialog,
  DialogSurface,
  DialogBody,
  DialogTitle,
  DialogContent,
  DialogActions,
} from '@fluentui/react-components'

import { addOperationAtom } from '../../store.ts'
import type { ValidationSetting } from '../../modules/validationAccess.ts'
import { SwitchField } from './SwitchField.tsx'
import { Loading } from './Loading.tsx'

type Level = {
  place_level_id: string
  project_id: string
  level: number
  name: string | null
  table_views: Record<string, boolean> | null
  validate_table_views: Record<string, boolean>
  validate_places: boolean
  validate_checks: boolean
  validate_actions: boolean
}
type Kind = 'places' | 'checks' | 'actions'

export const ValidationSettings = ({
  projectId,
  levelId,
}: {
  projectId: string
  levelId?: string
}) => {
  const { formatMessage, locale } = useIntl()
  const db = usePGlite()
  const addOperation = useSetAtom(addOperationAtom)
  const [error, setError] = useState('')
  const lang = locale.split('-')[0]
  const levels = useLiveQuery<Level>(
    `SELECT pl.*, coalesce(to_jsonb(pl)->>('name_plural_' || $2), name_plural_de) AS name
     FROM place_levels pl WHERE project_id = $1 AND ($3::uuid IS NULL OR place_level_id = $3) ORDER BY level`,
    [projectId, lang, levelId ?? null],
  )
  const views = useLiveQuery<{ id: string; name: string; table_name: Kind }>(
    `SELECT table_view_id AS id, CASE WHEN table_name = 'places'
       THEN coalesce(to_jsonb(tv)->>('name_singular_' || $2), name_singular_de, label)
       ELSE coalesce(to_jsonb(tv)->>('name_plural_' || $2), label) END AS name, table_name
     FROM table_views tv WHERE project_id = $1 AND table_name IN ('places','checks','actions') ORDER BY sort, label`,
    [projectId, lang],
  )
  const project = useLiveQuery<{
    project_id: string
    validate_observations: boolean
  }>(
    'SELECT project_id, validate_observations FROM projects WHERE project_id = $1',
    [projectId],
  )?.rows[0]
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
  const labels = {
    places: formatMessage({
      id: 'validationPlacesEnabled',
      defaultMessage: 'Orte validieren',
    }),
    checks: formatMessage({
      id: 'validationChecksEnabled',
      defaultMessage: 'Kontrollen validieren',
    }),
    actions: formatMessage({
      id: 'validationActionsEnabled',
      defaultMessage: 'Massnahmen validieren',
    }),
  }
  return (
    <>
      <p>
        {formatMessage({
          id: 'validationScopeHelp',
          defaultMessage:
            'Wähle ganze Tabellen oder einzelne Ansichten. Nur neue oder neu passende Einträge werden zur Validierung vorgemerkt.',
        })}
      </p>
      {!levelId && (
        <SwitchField
          label={formatMessage({
            id: 'validationObservationsEnabled',
            defaultMessage: 'Beobachtungen im Projekt validieren',
          })}
          value={project.validate_observations}
          onChange={(_, data) =>
            void save(null, 'validate_observations', data?.checked === true)
          }
        />
      )}
      {levels.rows.map((level) => (
        <fieldset key={level.place_level_id}>
          <legend>
            {formatMessage(
              {
                id: 'validationLevel',
                defaultMessage: 'Stufe {level}: {name}',
              },
              { level: level.level, name: level.name ?? '' },
            )}
          </legend>
          {(['places', 'checks', 'actions'] as const).map((kind) => (
            <div key={kind}>
              <SwitchField
                label={labels[kind]}
                value={level[`validate_${kind}`]}
                onChange={(_, data) =>
                  void save(level, `validate_${kind}`, data?.checked === true)
                }
              />
              {views.rows
                .filter(
                  (view) =>
                    view.table_name === kind && level.table_views?.[view.id],
                )
                .map((view) => (
                  <SwitchField
                    key={view.id}
                    label={formatMessage(
                      {
                        id: 'validationView',
                        defaultMessage: 'Ansicht: {name}',
                      },
                      { name: view.name },
                    )}
                    disabled={level[`validate_${kind}`]}
                    value={
                      level[`validate_${kind}`] ||
                      !!level.validate_table_views[view.id]
                    }
                    onChange={(_, data) =>
                      void save(level, 'validate_table_views', {
                        ...level.validate_table_views,
                        [view.id]: data?.checked === true,
                      })
                    }
                  />
                ))}
            </div>
          ))}
        </fieldset>
      ))}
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
