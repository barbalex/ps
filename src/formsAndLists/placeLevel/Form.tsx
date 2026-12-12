import { useIntl } from 'react-intl'
import { useLiveQuery } from '@electric-sql/pglite-react'

import { TextField } from '../../components/shared/TextField.tsx'
import { SwitchField } from '../../components/shared/SwitchField.tsx'
import { RadioGroupField } from '../../components/shared/RadioGroupField.tsx'
import { Section } from '../../components/shared/Section.tsx'
import { SectionLevel2 } from '../../components/shared/SectionLevel2.tsx'
import { SectionDescription } from '../../components/shared/SectionDescription.tsx'
import { RowPresentationEditor } from '../../components/shared/RowPresentationEditor.tsx'
import { useMayConfigureValidation } from '../../modules/useMayValidatePlace.ts'
import { ValidationSettings } from '../../components/shared/ValidationSettings.tsx'
import type { LabelElement } from '../../components/shared/LabelCreator/index.tsx'
import type PlaceLevels from '../../models/public/PlaceLevels.ts'

import '../../form.css'
import type { FieldChangeHandler } from '../../components/shared/fieldChange.ts'

type Props = {
  row: PlaceLevels
  onChange: FieldChangeHandler
  onChangeLabelRecipe: (value: LabelElement[] | null) => Promise<void>
  validations?: Record<string, { state: 'error'; message: string }>
  autoFocusRef?: React.Ref<HTMLInputElement>
}

type TableView = {
  table_view_id: string
  table_name: string | null
  name_singular_de: string | null
  name_singular_en: string | null
  name_singular_fr: string | null
  name_singular_it: string | null
  name_plural_de: string | null
  name_plural_en: string | null
  name_plural_fr: string | null
  name_plural_it: string | null
}

export const PlaceLevelForm = ({
  row,
  onChange,
  onChangeLabelRecipe,
  validations,
  autoFocusRef,
}: Props) => {
  const { formatMessage, locale } = useIntl()
  const mayConfigureValidation = useMayConfigureValidation(row.project_id)
  const lang = locale.split('-')[0]
  const projectResult = useLiveQuery<{
    places_label_by: string | null
    places_label_recipe: unknown
    places_order_by: string | null
  }>(
    'SELECT places_label_by, places_label_recipe, places_order_by FROM projects WHERE project_id = $1',
    [row.project_id],
  )
  const project = projectResult?.rows[0]
  const legacyField = project?.places_label_by
  const legacyRecipe = [
    {
      type: 'field' as const,
      value:
        legacyField === 'name' ? 'column:name'
        : legacyField === 'level' ? 'column:level'
        : !legacyField || legacyField === 'id' ? 'column:place_id'
        : `data:${legacyField}`,
    },
  ]

  const resTableViews = useLiveQuery(
    `SELECT table_view_id, table_name, name_singular_de, name_singular_en, name_singular_fr, name_singular_it, name_plural_de, name_plural_en, name_plural_fr, name_plural_it
     FROM table_views
     WHERE project_id = $1
     ORDER BY sort, label`,
    [row.project_id],
  )
  const tableViews = (resTableViews?.rows ?? []) as TableView[]
  const tableViewsMap = (row.table_views ?? {}) as Record<string, boolean>
  const anyTableViewEnabled = tableViews.some(
    (view) => tableViewsMap[view.table_view_id] === true,
  )
  const altInOwnFormNavMessage = formatMessage({
    id: 'altInOwnFormNav',
    defaultMessage:
      'Alternative: In eigenem Formular anzeigen, mit eigenem Ordner im Navigationsbaum',
  })
  const checksLabel = formatMessage({
    id: 'sK0PjF',
    defaultMessage: 'Kontrollen',
  })
  const actionsLabel = formatMessage({
    id: 'pH7MgC',
    defaultMessage: 'Massnahmen',
  })

  const placeNameSingular = String(
    (row as unknown as Record<string, unknown>)?.[`name_singular_${lang}`] ??
      row?.name_singular_de ??
      'Ort',
  )
  const placeName = String(
    (row as unknown as Record<string, unknown>)?.[`name_plural_${lang}`] ??
      row?.name_plural_de ??
      'Orte',
  )

  return (
    <>
      <SectionDescription>
        {formatMessage({
          id: 'pR0UwN',
          defaultMessage:
            'Es können ein oder zwei Ort-Stufen definiert werden. Beispiel für Arten: Population/Teil-Population.',
        })}
      </SectionDescription>
      <RadioGroupField
        label={formatMessage({ id: 'Lv9nRx', defaultMessage: 'Stufe' })}
        name="level"
        list={[1, 2] as unknown as string[]}
        value={(row.level ?? '') as unknown as string}
        onChange={onChange}
        validationState={validations?.level?.state}
        validationMessage={validations?.level?.message}
      />
      {project && (
        <RowPresentationEditor
          projectId={row.project_id}
          table="places"
          level={row.level}
          name="label_recipe"
          recipe={
            row.label_recipe ?? project.places_label_recipe ?? legacyRecipe
          }
          onChange={(_event, data) => onChangeLabelRecipe(data?.value ?? [])}
          validation={validations?.label_recipe}
          orderBy={row.order_by}
          inheritedOrder={project.places_order_by}
          onOrderChange={onChange}
          orderValidation={validations?.order_by}
        />
      )}
      <Section title={formatMessage({ id: 'XkV5yZ', defaultMessage: 'Name' })}>
        <SectionDescription>
          {formatMessage({
            id: 'nP8QrS',
            defaultMessage:
              'Hier wird der Name für diese Ort-Stufe definiert. Damit er überall korrekt angezeigt werden kann, braucht es Einzahl, Mehrzahl und Kurzform, in allen verwendeten Sprachen. Fehlt eine Sprache, wird Deutsch verwendet.',
          })}
        </SectionDescription>
        <TextField
          label={formatMessage({
            id: 'bT3YsO',
            defaultMessage: 'Deutsch: Einzahl',
          })}
          name="name_singular_de"
          value={row.name_singular_de ?? ''}
          onChange={onChange}
          autoFocus
          ref={autoFocusRef}
          validationState={validations?.name_singular_de?.state}
          validationMessage={validations?.name_singular_de?.message}
        />
        <TextField
          label={formatMessage({
            id: 'cU4ZtP',
            defaultMessage: 'Deutsch: Mehrzahl',
          })}
          name="name_plural_de"
          value={row.name_plural_de ?? ''}
          onChange={onChange}
          validationState={validations?.name_plural_de?.state}
          validationMessage={validations?.name_plural_de?.message}
        />
        <TextField
          label={formatMessage({
            id: 'eW6BvR',
            defaultMessage: 'Englisch: Einzahl',
          })}
          name="name_singular_en"
          value={row.name_singular_en ?? ''}
          onChange={onChange}
          validationState={validations?.name_singular_en?.state}
          validationMessage={validations?.name_singular_en?.message}
        />
        <TextField
          label={formatMessage({
            id: 'fX7CwS',
            defaultMessage: 'Englisch: Mehrzahl',
          })}
          name="name_plural_en"
          value={row.name_plural_en ?? ''}
          onChange={onChange}
          validationState={validations?.name_plural_en?.state}
          validationMessage={validations?.name_plural_en?.message}
        />
        <TextField
          label={formatMessage({
            id: 'hZ9EyU',
            defaultMessage: 'Französisch: Einzahl',
          })}
          name="name_singular_fr"
          value={row.name_singular_fr ?? ''}
          onChange={onChange}
          validationState={validations?.name_singular_fr?.state}
          validationMessage={validations?.name_singular_fr?.message}
        />
        <TextField
          label={formatMessage({
            id: 'iA0FzV',
            defaultMessage: 'Französisch: Mehrzahl',
          })}
          name="name_plural_fr"
          value={row.name_plural_fr ?? ''}
          onChange={onChange}
          validationState={validations?.name_plural_fr?.state}
          validationMessage={validations?.name_plural_fr?.message}
        />
        <TextField
          label={formatMessage({
            id: 'kC2HbX',
            defaultMessage: 'Italienisch: Einzahl',
          })}
          name="name_singular_it"
          value={row.name_singular_it ?? ''}
          onChange={onChange}
          validationState={validations?.name_singular_it?.state}
          validationMessage={validations?.name_singular_it?.message}
        />
        <TextField
          label={formatMessage({
            id: 'lD3IcY',
            defaultMessage: 'Italienisch: Mehrzahl',
          })}
          name="name_plural_it"
          value={row.name_plural_it ?? ''}
          onChange={onChange}
          validationState={validations?.name_plural_it?.state}
          validationMessage={validations?.name_plural_it?.message}
        />
      </Section>
      <Section
        title={formatMessage({ id: 'yR6TsL', defaultMessage: 'Fähigkeiten' })}
      >
        <SectionDescription>
          {formatMessage({
            id: 'qS1VxO',
            defaultMessage:
              'Du kannst die folgenden Fähigkeiten nach deinen Bedürfnissen ein- oder ausschalten. Nicht benötigte deaktivieren ist empfohlen, weil es die Benutzeroberfläche im normalen Bearbeitungs-Modus vereinfacht. Im Design-Modus sind alle Fähigkeiten aktiviert.',
          })}
        </SectionDescription>
        <SectionLevel2 title={placeName}>
          <SwitchField
            label={formatMessage({
              id: 'vN3SmI',
              defaultMessage: 'Beobachtungen zugeordnet',
            })}
            name="observations"
            value={Boolean(row.observations ?? false)}
            onChange={onChange}
            validationState={validations?.observations?.state}
            validationMessage={validations?.observations?.message}
          />
          <SwitchField
            label={formatMessage({ id: 'aB1CdE', defaultMessage: 'Dateien' })}
            name="place_files"
            value={Boolean(row.place_files ?? false)}
            onChange={onChange}
            validationState={validations?.place_files?.state}
            validationMessage={validations?.place_files?.message}
          />
          {Boolean(row.place_files) && (
            <SwitchField
              label={formatMessage({
                id: 'placeFilesOffline',
                defaultMessage: 'Dateien offline verfügbar',
              })}
              name="place_files_offline"
              value={Boolean(row.place_files_offline ?? false)}
              onChange={onChange}
              validationState={validations?.place_files_offline?.state}
              validationMessage={validations?.place_files_offline?.message}
            />
          )}
          <SwitchField
            label={formatMessage(
              {
                id: 'rP1UsQ',
                defaultMessage:
                  '{placeNameSingular}-Benutzer in {placeNameSingular} anzeigen',
              },
              { placeNameSingular },
            )}
            name="place_roles_in_place"
            value={Boolean(
              (row as unknown as Record<string, unknown>)
                .place_roles_in_place ?? true,
            )}
            onChange={onChange}
            validationState={validations?.place_roles_in_place?.state}
            validationMessage={
              validations?.place_roles_in_place?.message ??
              altInOwnFormNavMessage
            }
          />
          {Boolean(row.place_files) && (
            <SwitchField
              label={formatMessage(
                {
                  id: 'wQ9LmN',
                  defaultMessage: 'Dateien in {placeNameSingular} anzeigen',
                },
                { placeNameSingular },
              )}
              name="place_files_in_place"
              value={Boolean(row.place_files_in_place ?? true)}
              onChange={onChange}
              validationState={validations?.place_files_in_place?.state}
              validationMessage={
                validations?.place_files_in_place?.message ??
                altInOwnFormNavMessage
              }
            />
          )}
        </SectionLevel2>
        <SectionLevel2 title={checksLabel}>
          <SwitchField
            label={checksLabel}
            name="checks"
            value={Boolean(row.checks ?? false)}
            onChange={onChange}
            validationState={validations?.checks?.state}
            validationMessage={validations?.checks?.message}
          />
          {tableViews
            .filter(
              (view) =>
                view.table_name === 'checks' ||
                view.table_name === 'actions' ||
                view.table_name === 'places',
            )
            .map((view) => {
              const viewLabel =
                (view.table_name === 'places' ?
                  ((view as Record<string, string | null>)[
                    `name_singular_${lang}`
                  ] ?? view?.name_singular_de)
                : ((view as Record<string, string | null>)[
                    `name_plural_${lang}`
                  ] ?? view?.name_plural_de)) ?? view.table_view_id
              return (
                <SwitchField
                  key={view.table_view_id}
                  label={viewLabel}
                  name={`table_view_${view.table_view_id}`}
                  value={tableViewsMap[view.table_view_id] === true}
                  onChange={onChange}
                />
              )
            })}
          {(row.checks || anyTableViewEnabled) && (
            <>
              <SwitchField
                label={formatMessage({
                  id: 'tL1QkG',
                  defaultMessage: 'Kontroll-Mengen',
                })}
                name="check_quantities"
                value={Boolean(row.check_quantities ?? false)}
                onChange={onChange}
                validationState={validations?.check_quantities?.state}
                validationMessage={validations?.check_quantities?.message}
              />
              {row.check_quantities && (
                <SwitchField
                  label={formatMessage({
                    id: 'dR0VsL',
                    defaultMessage: 'Kontroll-Mengen in Kontrolle anzeigen',
                  })}
                  name="check_quantities_in_check"
                  value={Boolean(row.check_quantities_in_check ?? true)}
                  onChange={onChange}
                  validationState={
                    validations?.check_quantities_in_check?.state
                  }
                  validationMessage={
                    validations?.check_quantities_in_check?.message ??
                    altInOwnFormNavMessage
                  }
                />
              )}
              <SwitchField
                label={formatMessage({ id: 'uM2RlH', defaultMessage: 'Taxa' })}
                name="check_taxa"
                value={Boolean(row.check_taxa ?? false)}
                onChange={onChange}
                validationState={validations?.check_taxa?.state}
                validationMessage={validations?.check_taxa?.message}
              />
              {row.check_taxa && (
                <SwitchField
                  label={formatMessage({
                    id: 'gE4ItL',
                    defaultMessage: 'Taxa in Kontrolle anzeigen',
                  })}
                  name="check_taxa_in_check"
                  value={Boolean(row.check_taxa_in_check ?? true)}
                  onChange={onChange}
                  validationState={validations?.check_taxa_in_check?.state}
                  validationMessage={
                    validations?.check_taxa_in_check?.message ??
                    altInOwnFormNavMessage
                  }
                />
              )}
              <SwitchField
                label={formatMessage({
                  id: 'kL3MnO',
                  defaultMessage: 'Dateien',
                })}
                name="check_files"
                value={Boolean(row.check_files ?? false)}
                onChange={onChange}
                validationState={validations?.check_files?.state}
                validationMessage={validations?.check_files?.message}
              />
              {row.check_files && (
                <SwitchField
                  label={formatMessage({
                    id: 'checkFilesOffline',
                    defaultMessage: 'Dateien offline verfügbar',
                  })}
                  name="check_files_offline"
                  value={Boolean(row.check_files_offline ?? false)}
                  onChange={onChange}
                  validationState={validations?.check_files_offline?.state}
                  validationMessage={validations?.check_files_offline?.message}
                />
              )}
              {row.check_files && (
                <SwitchField
                  label={formatMessage({
                    id: 'rN5QwT',
                    defaultMessage: 'Dateien in Kontrolle anzeigen',
                  })}
                  name="check_files_in_check"
                  value={Boolean(row.check_files_in_check ?? true)}
                  onChange={onChange}
                  validationState={validations?.check_files_in_check?.state}
                  validationMessage={
                    validations?.check_files_in_check?.message ??
                    altInOwnFormNavMessage
                  }
                />
              )}
              <SwitchField
                label={formatMessage({
                  id: 'nF5KeA',
                  defaultMessage: 'Berichte',
                })}
                name="check_reports"
                value={Boolean(row.check_reports ?? false)}
                onChange={onChange}
                validationState={validations?.check_reports?.state}
                validationMessage={validations?.check_reports?.message}
              />
              {row.check_reports && (
                <>
                  <SwitchField
                    label={formatMessage({
                      id: 'oG6LfB',
                      defaultMessage: 'Bericht-Mengen',
                    })}
                    name="check_report_quantities"
                    value={Boolean(row.check_report_quantities ?? false)}
                    onChange={onChange}
                    validationState={
                      validations?.check_report_quantities?.state
                    }
                    validationMessage={
                      validations?.check_report_quantities?.message
                    }
                  />
                  {row.check_report_quantities && (
                    <SwitchField
                      label={formatMessage({
                        id: 'qH7MpR4',
                        defaultMessage: 'Bericht-Mengen im Bericht anzeigen',
                      })}
                      name="check_report_quantities_in_report"
                      value={Boolean(
                        row.check_report_quantities_in_report ?? true,
                      )}
                      onChange={onChange}
                      validationState={
                        validations?.check_report_quantities_in_report?.state
                      }
                      validationMessage={
                        validations?.check_report_quantities_in_report
                          ?.message ?? altInOwnFormNavMessage
                      }
                    />
                  )}
                </>
              )}
            </>
          )}
        </SectionLevel2>
        <SectionLevel2 title={actionsLabel}>
          <SwitchField
            label={actionsLabel}
            name="actions"
            value={Boolean(row.actions ?? false)}
            onChange={onChange}
            validationState={validations?.actions?.state}
            validationMessage={validations?.actions?.message}
          />
          {row.actions && (
            <>
              <SwitchField
                label={formatMessage({
                  id: 'qI8NhD',
                  defaultMessage: 'Massnahmen-Mengen',
                })}
                name="action_quantities"
                value={Boolean(row.action_quantities ?? false)}
                onChange={onChange}
                validationState={validations?.action_quantities?.state}
                validationMessage={validations?.action_quantities?.message}
              />
              {row.action_quantities && (
                <SwitchField
                  label={formatMessage({
                    id: 'fD5OsU',
                    defaultMessage: 'Massnahmen-Mengen in Massnahme anzeigen',
                  })}
                  name="action_quantities_in_action"
                  value={Boolean(row.action_quantities_in_action ?? true)}
                  onChange={onChange}
                  validationState={
                    validations?.action_quantities_in_action?.state
                  }
                  validationMessage={
                    validations?.action_quantities_in_action?.message ??
                    altInOwnFormNavMessage
                  }
                />
              )}
              <SwitchField
                label={formatMessage({ id: 'pQ2RsT', defaultMessage: 'Taxa' })}
                name="action_taxa"
                value={Boolean(row.action_taxa ?? false)}
                onChange={onChange}
                validationState={validations?.action_taxa?.state}
                validationMessage={validations?.action_taxa?.message}
              />
              {row.action_taxa && (
                <SwitchField
                  label={formatMessage({
                    id: 'rS3TuV',
                    defaultMessage: 'Taxa in Massnahme anzeigen',
                  })}
                  name="action_taxa_in_action"
                  value={Boolean(row.action_taxa_in_action ?? true)}
                  onChange={onChange}
                  validationState={validations?.action_taxa_in_action?.state}
                  validationMessage={
                    validations?.action_taxa_in_action?.message ??
                    altInOwnFormNavMessage
                  }
                />
              )}
              <SwitchField
                label={formatMessage({
                  id: 'fG2HiJ',
                  defaultMessage: 'Dateien',
                })}
                name="action_files"
                value={Boolean(row.action_files ?? false)}
                onChange={onChange}
                validationState={validations?.action_files?.state}
                validationMessage={validations?.action_files?.message}
              />
              {row.action_files && (
                <SwitchField
                  label={formatMessage({
                    id: 'actionFilesOffline',
                    defaultMessage: 'Dateien offline verfügbar',
                  })}
                  name="action_files_offline"
                  value={Boolean(row.action_files_offline ?? false)}
                  onChange={onChange}
                  validationState={validations?.action_files_offline?.state}
                  validationMessage={validations?.action_files_offline?.message}
                />
              )}
              {row.action_files && (
                <SwitchField
                  label={formatMessage({
                    id: 'gH3IjK',
                    defaultMessage: 'Dateien in Massnahme anzeigen',
                  })}
                  name="action_files_in_action"
                  value={Boolean(row.action_files_in_action ?? true)}
                  onChange={onChange}
                  validationState={validations?.action_files_in_action?.state}
                  validationMessage={
                    validations?.action_files_in_action?.message ??
                    altInOwnFormNavMessage
                  }
                />
              )}
              <SwitchField
                label={formatMessage({
                  id: 'eV3FxH',
                  defaultMessage: 'Berichte',
                })}
                name="action_reports"
                value={Boolean(row.action_reports ?? false)}
                onChange={onChange}
                validationState={validations?.action_reports?.state}
                validationMessage={validations?.action_reports?.message}
              />
              {row.action_reports && (
                <>
                  <SwitchField
                    label={formatMessage({
                      id: 'fW4GyI',
                      defaultMessage: 'Bericht-Mengen',
                    })}
                    name="action_report_quantities"
                    value={Boolean(row.action_report_quantities ?? false)}
                    onChange={onChange}
                    validationState={
                      validations?.action_report_quantities?.state
                    }
                    validationMessage={
                      validations?.action_report_quantities?.message
                    }
                  />
                  {row.action_report_quantities && (
                    <SwitchField
                      label={formatMessage({
                        id: 'gX5HzJ',
                        defaultMessage: 'Bericht-Mengen im Bericht anzeigen',
                      })}
                      name="action_report_quantities_in_report"
                      value={Boolean(
                        row.action_report_quantities_in_report ?? true,
                      )}
                      onChange={onChange}
                      validationState={
                        validations?.action_report_quantities_in_report?.state
                      }
                      validationMessage={
                        validations?.action_report_quantities_in_report
                          ?.message ?? altInOwnFormNavMessage
                      }
                    />
                  )}
                </>
              )}
            </>
          )}
        </SectionLevel2>
        {mayConfigureValidation && row.project_id && (
          <SectionLevel2
            title={formatMessage({
              id: 'validationConfigureTitle',
              defaultMessage: 'Validierung',
            })}
          >
            <ValidationSettings projectId={row.project_id} levelId={row.place_level_id} />
          </SectionLevel2>
        )}
      </Section>
    </>
  )
}
