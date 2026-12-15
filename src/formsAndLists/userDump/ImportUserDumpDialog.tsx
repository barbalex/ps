import { useEffect, useState } from 'react'
import * as fluentUiReactComponents from '@fluentui/react-components'
const {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Dropdown,
  Field,
  Option,
} = fluentUiReactComponents
import { useIntl } from 'react-intl'

import { createAccount } from '../../modules/createRows.ts'
import type { Account, CheckedUserDump } from './useImportUserDump.ts'
import styles from './ImportUserDumpDialog.module.css'

type Props = {
  checked: CheckedUserDump | null
  accounts: Account[]
  userId: string | null | undefined
  /** an account was made: the list is to be read again */
  onAccountMade: () => void
  onImport: (accountId: string) => void
  onClose: () => void
}

const SHOWN_PROJECTS = 5

/**
 * What a user data export holds and what the import will make of it — found
 * out before anything is written — with the account it all goes into. The
 * import starts from here, or the file is dropped.
 */
export const ImportUserDumpDialog = ({
  checked,
  accounts,
  userId,
  onAccountMade,
  onImport,
  onClose,
}: Props) => {
  const intl = useIntl()
  const [selected, setSelected] = useState('')
  const [makingAccount, setMakingAccount] = useState(false)
  const [error, setError] = useState('')

  // the first account by default, as soon as there is one
  useEffect(() => {
    if (!selected && accounts[0]) setSelected(accounts[0].account_id)
  }, [accounts, selected])

  const makeAccount = async () => {
    if (!userId) return
    setMakingAccount(true)
    setError('')
    try {
      const accountId = await createAccount({ userId })
      await onAccountMade()
      setSelected(accountId)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setMakingAccount(false)
    }
  }

  if (!checked) return null
  const { report } = checked
  const { formatMessage } = intl
  const rowsOf = (table: string) =>
    report.tables.find(({ table: found }) => found === table)?.rows ?? 0
  const projectNames = report.projects.map(({ id, name }) => name ?? id)
  const { model, skipped } = report
  const notes = [
    ...(report.accountsInFile > 1 ?
      [
        formatMessage(
          {
            id: 'udImportAccountsMerged',
            defaultMessage:
              'Die Datei enthält {count} Konten. Alles wird dem gewählten Konto zugeordnet.',
          },
          { count: report.accountsInFile },
        ),
      ]
    : []),
    ...(skipped.existingProjects.length ?
      [
        formatMessage(
          {
            id: 'udImportExistingProjects',
            defaultMessage:
              'Schon vorhanden, wird nicht erneut importiert: {names}',
          },
          {
            names: skipped.existingProjects
              .map(({ id, name }) => name ?? id)
              .join(', '),
          },
        ),
      ]
    : []),
    ...(skipped.existingDefinitions.length ?
      [
        formatMessage(
          {
            id: 'udImportExistingDefinitions',
            defaultMessage:
              '{count} Qualitätskontrollen, Exporte oder Felder sind schon vorhanden und werden nicht erneut importiert.',
          },
          { count: skipped.existingDefinitions.length },
        ),
      ]
    : []),
    ...(skipped.installationDefinitions || skipped.rootActivations ?
      [
        formatMessage(
          {
            id: 'udImportInstallation',
            defaultMessage:
              'Nicht importiert: {definitions} Einstellungen der Installation (sie sind auf jeder Installation vorhanden) und {activations} Aktivierungen ohne Projekt.',
          },
          {
            definitions: skipped.installationDefinitions,
            activations: skipped.rootActivations,
          },
        ),
      ]
    : []),
    ...skipped.references.map(({ table, column, into, rows }) =>
      formatMessage(
        {
          id: 'udImportReferences',
          defaultMessage:
            '{rows} Zeilen von {table} verweisen auf {column} eines Eintrags, den der Server nicht hat, und bleiben aus.',
        },
        { rows, table, column: `${into}.${column}` },
      ),
    ),
    ...(model.removedTables.length || model.removedColumns.length ?
      [
        formatMessage(
          {
            id: 'udImportRemoved',
            defaultMessage:
              'Seit dem Export aus der App entfernt und heute ohne Platz: {tables} Tabellen mit {rows} Zeilen, {columns} Spalten mit {values} Werten.',
          },
          {
            tables: model.removedTables.length,
            rows: model.removedTables.reduce((sum, { rows }) => sum + rows, 0),
            columns: model.removedColumns.length,
            values: model.removedColumns.reduce(
              (sum, { values }) => sum + values,
              0,
            ),
          },
        ),
      ]
    : []),
    ...(model.addedColumns ?
      [
        formatMessage(
          {
            id: 'udImportAdded',
            defaultMessage:
              '{count} Spalten gab es zur Zeit des Exports noch nicht. Sie bleiben leer.',
          },
          { count: model.addedColumns },
        ),
      ]
    : []),
    ...(report.validatedRows ?
      [
        formatMessage(
          {
            id: 'udImportValidated',
            defaultMessage:
              '{count} geprüfte Datensätze gelten nach dem Import als zu prüfen. Prüfungen werden nicht übernommen.',
          },
          { count: report.validatedRows },
        ),
      ]
    : []),
  ]
  const nothing = report.rowCount === 0
  const canImport = !!selected && !nothing && model.blocking.length === 0
  const selectedAccount = accounts.find(
    ({ account_id }) => account_id === selected,
  )

  return (
    <Dialog
      open={true}
      onOpenChange={(_event, data) => {
        if (!data.open) onClose()
      }}
    >
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>
            {formatMessage({
              id: 'udImportTitle',
              defaultMessage: 'Daten importieren',
            })}
          </DialogTitle>
          <DialogContent className={styles.content}>
            {report.exportedAt && (
              <p className={styles.paragraph}>
                {formatMessage(
                  {
                    id: 'udImportExported',
                    defaultMessage: 'Exportiert am {date}.',
                  },
                  {
                    date: intl.formatDate(report.exportedAt, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    }),
                  },
                )}
              </p>
            )}
            <p className={styles.paragraph}>
              {nothing ?
                formatMessage({
                  id: 'udImportNothing',
                  defaultMessage:
                    'Alles in dieser Datei ist schon vorhanden. Es gibt nichts zu importieren.',
                })
              : formatMessage(
                  {
                    id: 'udImportContains',
                    defaultMessage:
                      'Enthalten: {projects} Projekte ({names}), {qcs} Qualitätskontrollen, {exports} Exporte, {fields} Felder — insgesamt {rows} Zeilen.',
                  },
                  {
                    projects: report.projects.length,
                    names:
                      projectNames.slice(0, SHOWN_PROJECTS).join(', ') +
                      (projectNames.length > SHOWN_PROJECTS ? ', …' : ''),
                    qcs: rowsOf('qcs'),
                    exports: rowsOf('exports'),
                    fields: rowsOf('fields'),
                    rows: report.rowCount,
                  },
                )
              }
            </p>
            {notes.length > 0 && (
              <ul className={styles.list}>
                {notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            )}
            {model.blocking.length > 0 && (
              <>
                <p className={`${styles.paragraph} ${styles.error}`}>
                  {formatMessage({
                    id: 'udImportBlocking',
                    defaultMessage: 'Der Import ist nicht möglich:',
                  })}
                </p>
                <ul className={styles.list}>
                  {model.blocking.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </>
            )}
            {!nothing && (
              <>
                <p className={styles.paragraph}>
                  {formatMessage({
                    id: 'udImportRoles',
                    defaultMessage:
                      'Zugriffsrechte werden nicht übernommen: Du wirst Eigentümer:in der Projekte.',
                  })}
                </p>
                <Field
                  label={formatMessage({
                    id: 'udImportAccount',
                    defaultMessage: 'Konto',
                  })}
                  validationMessage={error || undefined}
                  validationState={error ? 'error' : 'none'}
                  className={styles.account}
                >
                  <div className={styles.accountChoice}>
                    <Dropdown
                      value={selectedAccount?.label ?? ''}
                      selectedOptions={selected ? [selected] : []}
                      onOptionSelect={(_event, data) =>
                        setSelected(data.optionValue ?? '')
                      }
                      disabled={!accounts.length}
                    >
                      {accounts.map((account) => (
                        <Option
                          key={account.account_id}
                          value={account.account_id}
                        >
                          {account.label ?? account.account_id}
                        </Option>
                      ))}
                    </Dropdown>
                    <Button
                      appearance="secondary"
                      onClick={() => void makeAccount()}
                      disabled={makingAccount || !userId}
                    >
                      {makingAccount ?
                        formatMessage({
                          id: 'udImportMakingAccount',
                          defaultMessage: 'Konto wird erstellt…',
                        })
                      : formatMessage({
                          id: 'udImportNewAccount',
                          defaultMessage: 'Neues Konto',
                        })
                      }
                    </Button>
                  </div>
                </Field>
                {!accounts.length && (
                  <p className={styles.hint}>
                    {formatMessage({
                      id: 'udImportNoAccount',
                      defaultMessage:
                        'Du hast noch kein Konto. Erstelle hier eines für den Import.',
                    })}
                  </p>
                )}
                <p className={styles.hint}>
                  {formatMessage({
                    id: 'udImportTimes',
                    defaultMessage:
                      'Änderungszeit und -person werden auf den Import gesetzt.',
                  })}
                </p>
              </>
            )}
          </DialogContent>
          <DialogActions>
            <Button
              appearance="secondary"
              onClick={onClose}
            >
              {formatMessage({ id: 'cancel', defaultMessage: 'Abbrechen' })}
            </Button>
            {!nothing && (
              <Button
                appearance="primary"
                onClick={() => canImport && onImport(selected)}
                disabled={!canImport}
              >
                {formatMessage({
                  id: 'udImportAction',
                  defaultMessage: 'Importieren',
                })}
              </Button>
            )}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
