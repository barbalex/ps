import { useMemo, useState } from 'react'
import { useLiveQuery } from '@electric-sql/pglite-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useIntl } from 'react-intl'
import * as fluentUiReactComponents from '@fluentui/react-components'

import { TextField } from '../../components/shared/TextField.tsx'
import { TextArea } from '../../components/shared/TextArea.tsx'
import { Section } from '../../components/shared/Section.tsx'
import { SectionDescription } from '../../components/shared/SectionDescription.tsx'
import type { FieldChangeData } from '../../components/shared/fieldChange.ts'
import {
  OWN_BASE_COLUMNS_SQL,
  OWN_FIELDS_SQL,
  PROJECT_AREA_COLUMNS,
  ownProperties,
  selectedProperties,
  unpublishedProperties,
  uploadProperties,
} from '../../modules/oapifProperties.mjs'
import { filterKeyFromTableAndLevel } from '../../modules/filterKeyFromTableAndLevel.ts'
import { useUrlFilter } from '../../modules/useUrlFilter.ts'
import { useProjectValidates } from '../../modules/useProjectValidates.ts'
import { filterParts } from '../../modules/publicationFilterText.ts'
import {
  hasListFilter,
  publicationFilter,
  publicationProperties,
} from '../../modules/vectorLayerPublications.ts'
import {
  createOapifCredential,
  listOapifCredentials,
  revokeOapifCredential,
} from '../../modules/oapifCredentials.ts'
import type VectorLayerPublications from '../../models/public/VectorLayerPublications.ts'

import styles from './Form.module.css'
import type VectorLayers from '../../models/public/VectorLayers.ts'

const { Button, Checkbox, Field, Input, MessageBar, MessageBarBody, Spinner } =
  fluentUiReactComponents

type Validations = Record<
  string,
  { state: 'error'; message: string } | undefined
>

/** one address or secret of the access section, with its copy button */
const Copyable = ({ label, value }: { label: string; value: string }) => {
  const { formatMessage } = useIntl()
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  return (
    <div className={styles.copyable}>
      <div className={styles.copyableText}>
        <div className={styles.copyableLabel}>{label}</div>
        <code className={styles.copyableValue}>{value}</code>
      </div>
      <Button
        size="small"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value)
            setState('copied')
          } catch {
            setState('failed')
          }
        }}
      >
        {state === 'copied' ?
          formatMessage({ id: '+V0a8S', defaultMessage: 'Kopiert' })
        : formatMessage({ id: 'pPBxG/', defaultMessage: 'Kopieren' })}
      </Button>
    </div>
  )
}

export const PublicationForm = ({
  row,
  onChange,
  validations = {},
}: {
  row: VectorLayerPublications
  onChange: (
    e: React.ChangeEvent<HTMLElement>,
    // the two columns that hold lists take { value: string[] } as well
    data?: FieldChangeData | { value: unknown },
  ) => void | Promise<void>
  validations?: Validations
}) => {
  const { formatMessage } = useIntl()
  const queryClient = useQueryClient()

  const layerRes = useLiveQuery<VectorLayers>(
    `SELECT * FROM vector_layers WHERE vector_layer_id = $1`,
    [row.vector_layer_id],
  )
  const layer = layerRes?.rows?.[0]

  // what the collection can publish: by the service's rules (oapifProperties.mjs)
  const ownTable =
    layer?.type === 'own' ? (layer.own_table ?? 'places') : 'places'
  const columnsRes = useLiveQuery<{ column_name: string }>(
    OWN_BASE_COLUMNS_SQL,
    [ownTable],
  )
  const fieldsRes = useLiveQuery<{
    name: string
    list_id: string | null
    list_value_type: string | null
  }>(OWN_FIELDS_SQL, [
    ownTable,
    layer?.own_table_level ?? 1,
    layer?.project_id ?? null,
  ])
  const available = useMemo(() => {
    if (!layer) return []
    if (layer.type === 'upload')
      return uploadProperties((layer.properties as string[] | null) ?? [])
    if (layer.own_table === 'current_project_area')
      return ownProperties({
        table: 'current_project_area',
        baseColumns: PROJECT_AREA_COLUMNS,
        fields: [],
      })
    return ownProperties({
      table: ownTable,
      baseColumns: (columnsRes?.rows ?? []).map((column) => column.column_name),
      fields: fieldsRes?.rows ?? [],
    })
  }, [layer, ownTable, columnsRes, fieldsRes])

  // the publication's own list; null when it never got one — then everything is served
  const selected = publicationProperties(row.properties)
  const served = selectedProperties(available, selected)
  const fresh = unpublishedProperties(available, selected)
  const select = (name: string, on: boolean) => {
    // a publication without a list serves everything: that is the list to start from
    const names = selected ?? available.map((property) => property.name)
    const next =
      on ?
        names.includes(name) ?
          names
        : [...names, name]
      : names.filter((entry) => entry !== name)
    onChange({ target: { name: 'properties', type: 'change' } } as never, {
      value: next,
    })
  }
  const selectAll = (on: boolean) =>
    onChange({ target: { name: 'properties', type: 'change' } } as never, {
      value:
        on ?
          [
            ...(selected ?? available.map((property) => property.name)),
            ...fresh,
          ]
        : [],
    })

  // the filter the designer currently has on the layer's list, if the layer has one
  const key = filterKeyFromTableAndLevel({
    table: ownTable,
    level:
      layer?.type === 'own' ? (layer.own_table_level ?? undefined) : undefined,
  })
  const [currentFilter] = useUrlFilter(key)
  const publishFilter = (on: boolean) =>
    onChange({ target: { name: 'filter', type: 'change' } } as never, {
      value: on ? currentFilter : [],
    })
  const groups = useMemo(() => filterParts(row.filter), [row.filter])

  // ─── access: the service's address and the project's credentials ────────
  const projectId = layer?.project_id
  // offered where the project validates, kept where a publication has it on
  const projectValidates = useProjectValidates(projectId)
  const credentials = useQuery({
    queryKey: ['oapif-credentials', projectId],
    queryFn: () => listOapifCredentials(projectId!),
    enabled: !!projectId,
  })
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['oapif-credentials'] })
  const [newLabel, setNewLabel] = useState('')
  const [shownSecret, setShownSecret] = useState<{
    username: string
    secret: string
  } | null>(null)
  const createCredential = useMutation({
    mutationFn: () => createOapifCredential(projectId!, newLabel.trim()),
    onSuccess: (credential) => {
      setNewLabel('')
      // the secret exists here and now; the server keeps a hash only
      setShownSecret({
        username: credential.username,
        secret: credential.secret,
      })
      refresh()
    },
  })
  const revokeCredential = useMutation({
    mutationFn: (credentialId: string) => revokeOapifCredential(credentialId),
    onSuccess: () => {
      setShownSecret(null)
      refresh()
    },
  })

  const serviceUrl = credentials.data?.serviceUrl
  const accessFailed =
    credentials.isError || createCredential.isError || revokeCredential.isError
  const collectionUrl =
    serviceUrl ?
      `${serviceUrl}/collections/${row.vector_layer_publication_id}`
    : null

  return (
    <>
      <Section
        title={formatMessage({ id: 'Fl3jPw', defaultMessage: 'Bezeichnung' })}
      >
        <SectionDescription>
          {formatMessage({
            id: 'quKBQd',
            defaultMessage:
              'Die Bezeichnung der Sammlung in allen Sprachen. Fehlt eine Sprache, wird Deutsch verwendet.',
          })}
        </SectionDescription>
        {(['de', 'en', 'fr', 'it'] as const).map((language) => (
          <TextField
            key={language}
            label={formatMessage({
              id: `vectorLayer.label${language[0].toUpperCase()}${language.slice(1)}`,
            })}
            name={`label_${language}`}
            value={row[`label_${language}`] ?? ''}
            onChange={onChange}
            validationMessage={validations[`label_${language}`]?.message}
            validationState={validations[`label_${language}`]?.state}
          />
        ))}
      </Section>

      <Section
        title={formatMessage({ id: 'NKXIHQ', defaultMessage: 'Beschreibung' })}
      >
        <TextArea
          label={formatMessage({
            id: 'NKXIHQ',
            defaultMessage: 'Beschreibung',
          })}
          name="description"
          value={row.description ?? ''}
          onChange={onChange}
        />
      </Section>

      {hasListFilter(layer ?? { type: 'own', own_table: null }) && (
        <Section
          title={formatMessage({ id: 'q7sd5p', defaultMessage: 'Zeilen' })}
        >
          <SectionDescription>
            {formatMessage({
              id: 'AFMQ4e',
              defaultMessage:
                'Welche Zeilen die Sammlung liefert. Der Filter gilt für das ganze Projekt, für alle Teilprojekte.',
            })}
          </SectionDescription>
          <Checkbox
            label={formatMessage({
              id: 'exportsRun.applyFilter',
              defaultMessage: 'Aktuellen Filter anwenden',
            })}
            checked={publicationFilter(row.filter).length > 0}
            // the list has no filter right now: nothing to apply, the box only takes one away
            disabled={
              currentFilter.length === 0 &&
              publicationFilter(row.filter).length === 0
            }
            onChange={(_event, data) => publishFilter(data.checked === true)}
          />
          {groups.length > 0 ?
            <div className={styles.conditions}>
              {groups.map((conditions, index) => (
                <div
                  key={index}
                  className={styles.conditionGroup}
                >
                  {index > 0 && (
                    <span className={styles.conditionOr}>
                      {formatMessage({ id: 'SrEZsE', defaultMessage: 'ODER' })}
                    </span>
                  )}
                  {conditions.map((part, at) => (
                    <span
                      key={at}
                      className={styles.conditionChip}
                    >
                      {part.kind === 'empty' ?
                        formatMessage(
                          { id: 'x1rmnB', defaultMessage: '{name} ist leer' },
                          { name: part.name },
                        )
                      : part.kind === 'equals' ?
                        formatMessage(
                          {
                            id: '2UzEEy',
                            defaultMessage: '{name} ist {value}',
                          },
                          part,
                        )
                      : part.kind === 'not' ?
                        formatMessage(
                          {
                            id: 'uVB4AO',
                            defaultMessage: '{name} ist nicht {value}',
                          },
                          part,
                        )
                      : part.kind === 'like' ?
                        formatMessage(
                          {
                            id: 'izU7Mw',
                            defaultMessage: '{name} enthält {value}',
                          },
                          part,
                        )
                      : part.kind === 'all' ?
                        formatMessage(
                          {
                            id: 'OWiwC9',
                            defaultMessage: '{name} enthält alle: {value}',
                          },
                          part,
                        )
                      : formatMessage(
                          {
                            id: 'MduT0h',
                            defaultMessage: '{name} enthält eines von: {value}',
                          },
                          part,
                        )
                      }
                    </span>
                  ))}
                </div>
              ))}
              <div>
                <Button
                  size="small"
                  onClick={() => publishFilter(false)}
                >
                  {formatMessage({
                    id: '7G27AY',
                    defaultMessage: 'Filter entfernen',
                  })}
                </Button>
              </div>
            </div>
          : <p className={styles.note}>
              {formatMessage({
                id: '8ClTgl',
                defaultMessage:
                  'Kein Filter gesetzt: Die Sammlung liefert alle Zeilen.',
              })}
            </p>
          }
          {(projectValidates || row.validated_only) && (
            <>
              <Checkbox
                label={formatMessage({
                  id: 'publication.validatedOnly',
                  defaultMessage: 'Nur validierte Datensätze',
                })}
                checked={row.validated_only === true}
                onChange={(_event, data) =>
                  onChange(
                    {
                      target: { name: 'validated_only', type: 'change' },
                    } as never,
                    { value: data.checked === true },
                  )
                }
              />
              <p className={styles.note}>
                {formatMessage({
                  id: 'publication.validatedOnlyHint',
                  defaultMessage:
                    'Wenn aktiviert, liefert die Sammlung keine Zeilen, die noch zu validieren sind oder zurückgegeben wurden. Jede Zeile zählt nach ihrem eigenen Status.',
                })}
              </p>
            </>
          )}
        </Section>
      )}

      <Section
        title={formatMessage({ id: 'Id8H4Y', defaultMessage: 'Eigenschaften' })}
      >
        <SectionDescription>
          {formatMessage({
            id: '+VUXax',
            defaultMessage:
              'Was die Sammlung an jedem Objekt liefert. Eine neue Eigenschaft wird veröffentlicht, sobald sie hier angewählt wird.',
          })}
        </SectionDescription>
        <div className={styles.selectButtons}>
          <Button
            size="small"
            onClick={() => selectAll(true)}
            disabled={fresh.length === 0}
          >
            {formatMessage({ id: 'f5Bd54', defaultMessage: 'Alle auswählen' })}
          </Button>
          <Button
            size="small"
            onClick={() => selectAll(false)}
            disabled={served.length === 0}
          >
            {formatMessage({ id: 'StoHd+', defaultMessage: 'Alle abwählen' })}
          </Button>
        </div>
        <div className={styles.checklist}>
          {served.map(({ property, name }) => (
            <Checkbox
              key={name}
              label={
                property ? name : (
                  `${name} — ${formatMessage({
                    id: '+4szo8',
                    defaultMessage:
                      'Existiert nicht mehr. Abwählen, um es aus der Sammlung zu entfernen.',
                  })}`
                )
              }
              checked
              onChange={(_event, data) => select(name, data.checked === true)}
            />
          ))}
          {fresh.map((name) => (
            <Checkbox
              key={name}
              label={`${name} — ${formatMessage({
                id: 'OmTre4',
                defaultMessage: 'Neu, noch nicht veröffentlicht',
              })}`}
              checked={false}
              onChange={(_event, data) => select(name, data.checked === true)}
            />
          ))}
        </div>
      </Section>

      <Section
        title={formatMessage({ id: 'rEfZcG', defaultMessage: 'Zugriff' })}
      >
        <SectionDescription>
          {formatMessage({
            id: 'A1gTOy',
            defaultMessage:
              'In QGIS oder ArcGIS Pro als OGC API – Features-Verbindung mit dieser Adresse hinzufügen.',
          })}
        </SectionDescription>
        {accessFailed && (
          <MessageBar intent="error">
            <MessageBarBody>
              {createCredential.isError || revokeCredential.isError ?
                formatMessage({
                  id: 'YyJOBo',
                  defaultMessage:
                    'Die Zugangsdaten konnten nicht geändert werden: Eine Verbindung zum Server ist nötig, und eine Designer-Rolle im Projekt.',
                })
              : formatMessage({
                  id: '6H01kr',
                  defaultMessage:
                    'Die Zugangsdaten konnten nicht geladen werden: Eine Verbindung zum Server ist nötig.',
                })
              }
            </MessageBarBody>
          </MessageBar>
        )}
        {credentials.isPending && <Spinner size="tiny" />}
        {serviceUrl && (
          <>
            <Copyable
              label={formatMessage({ id: 'n7yYXG', defaultMessage: 'Service' })}
              value={serviceUrl}
            />
            {collectionUrl && (
              <Copyable
                label={formatMessage({
                  id: 'hgViQU',
                  defaultMessage: 'Sammlung',
                })}
                value={collectionUrl}
              />
            )}
          </>
        )}
        <div className={styles.credentials}>
          <h4 className={styles.credentialsTitle}>
            {formatMessage({ id: 'NmdITu', defaultMessage: 'Zugangsdaten' })}
          </h4>
          <p className={styles.note}>
            {formatMessage({
              id: 'A5MrLO',
              defaultMessage:
                'Jede Zugangsdaten öffnen alle publizierten Sammlungen dieses Projekts. Das Passwort wird einmal angezeigt und nirgends gespeichert.',
            })}
          </p>
          {shownSecret && (
            <div className={styles.secret}>
              <div className={styles.secretTitle}>
                {formatMessage({
                  id: 'vptvaD',
                  defaultMessage:
                    'Dieses Passwort wird nur dieses eine Mal angezeigt: jetzt kopieren.',
                })}
              </div>
              <Copyable
                label={formatMessage({
                  id: 'K5PIYN',
                  defaultMessage: 'Benutzername',
                })}
                value={shownSecret.username}
              />
              <Copyable
                label={formatMessage({
                  id: 'qvan14',
                  defaultMessage: 'Passwort',
                })}
                value={shownSecret.secret}
              />
            </div>
          )}
          {(credentials.data?.credentials ?? []).map((credential) => (
            <div
              key={credential.credentialId}
              className={styles.credential}
            >
              <div className={styles.credentialText}>
                <div>
                  <strong>{credential.label}</strong>{' '}
                  <span className={styles.muted}>{credential.username}</span>{' '}
                  {credential.revokedAt && (
                    <span className={styles.muted}>
                      (
                      {formatMessage({
                        id: 'r0rp9I',
                        defaultMessage: 'widerrufen',
                      })}
                      )
                    </span>
                  )}
                </div>
                <div className={`${styles.credentialDates} ${styles.muted}`}>
                  {formatMessage({ id: 'z6GZkK', defaultMessage: 'Erstellt' })}:{' '}
                  {credential.createdAt.slice(0, 10)}
                  {' · '}
                  {credential.lastUsedAt ?
                    `${formatMessage({ id: 'h5hsVB', defaultMessage: 'Zuletzt benutzt' })}: ${credential.lastUsedAt.slice(0, 10)}`
                  : formatMessage({
                      id: 'YTYRGU',
                      defaultMessage: 'Noch nicht benutzt',
                    })
                  }
                </div>
              </div>
              {!credential.revokedAt && (
                <Button
                  size="small"
                  onClick={() =>
                    revokeCredential.mutate(credential.credentialId)
                  }
                  disabled={revokeCredential.isPending}
                >
                  {formatMessage({
                    id: 'DBFEWl',
                    defaultMessage: 'Widerrufen',
                  })}
                </Button>
              )}
            </div>
          ))}
          {credentials.data?.credentials.length === 0 && (
            <p className={styles.note}>
              {formatMessage({
                id: '2XyIGZ',
                defaultMessage:
                  'Noch keine Zugangsdaten. Neue erstellen, um eine Sammlung in einem GIS öffnen zu können.',
              })}
            </p>
          )}
          <div className={styles.newCredential}>
            <div className={styles.newCredentialField}>
              {/* the plain input, not the shared TextField: that one reports its
                  value when the field is left, and the button beside it has to
                  enable while the designer types */}
              <Field
                label={formatMessage({
                  id: 'H7RpU7',
                  defaultMessage: 'Bezeichnung',
                })}
              >
                <Input
                  name="new-credential-label"
                  value={newLabel}
                  onChange={(_event, data) => setNewLabel(data.value)}
                  placeholder="GIS Kanton"
                />
              </Field>
            </div>
            <Button
              appearance="primary"
              disabled={!newLabel.trim() || createCredential.isPending}
              onClick={() => createCredential.mutate()}
            >
              {formatMessage({
                id: 'kgMxOU',
                defaultMessage: 'Neue Zugangsdaten',
              })}
            </Button>
          </div>
        </div>
      </Section>
    </>
  )
}
