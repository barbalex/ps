import * as fluentUiReactComponents from '@fluentui/react-components'
const {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Input,
} = fluentUiReactComponents
import { useCallback, useEffect, useState } from 'react'
import { FormattedMessage, useIntl } from 'react-intl'

import { authClient } from '../../../../modules/authClient.ts'
import styles from './PasskeyDialog.module.css'

type Props = {
  open: boolean
  onClose: () => void
}

// one entry of the passkey list, reduced to what the dialog shows
type Passkey = {
  id: string
  name?: string | null
  createdAt?: string | null
  backedUp?: boolean | null
}

type PasskeyError = { code?: string; message?: string } | null

// the passkey client answers either with { error } or with { data, error }
const getError = (result: unknown): PasskeyError => {
  if (!result || typeof result !== 'object') return null
  const { error, data } = result as {
    error?: PasskeyError
    data?: { error?: PasskeyError }
  }
  return error ?? data?.error ?? null
}

export const PasskeyDialog = ({ open, onClose }: Props) => {
  const intl = useIntl()
  // null while the list is being loaded
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null)
  const [listFailed, setListFailed] = useState(false)
  const [newName, setNewName] = useState('')
  const [isAdding, setIsAdding] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  // the passkey whose new name or removal is being saved
  const [busyId, setBusyId] = useState<string | null>(null)
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const addFailedLabel = intl.formatMessage({
    id: 'passkeyAddFailed',
    defaultMessage:
      'Passkey konnte nicht hinzugefügt werden. Bitte erneut versuchen.',
  })
  const updateFailedLabel = intl.formatMessage({
    id: 'passkeyUpdateFailed',
    defaultMessage: 'Passkey konnte nicht geändert werden.',
  })
  const nameInputLabel = intl.formatMessage({
    id: 'passkeyAddNamePlaceholder',
    defaultMessage: 'Name, z. B. Arbeitstelefon (optional)',
  })

  const loadPasskeys = useCallback(async () => {
    const result = await authClient.passkey.listUserPasskeys()
    if (getError(result)) throw new Error('listing the passkeys failed')
    return ((result as { data?: Passkey[] | null }).data ?? []) as Passkey[]
  }, [])

  useEffect(() => {
    let isActive = true

    if (!open) {
      setPasskeys(null)
      setListFailed(false)
      setNewName('')
      setEditingId(null)
      setConfirmingId(null)
      setError('')
      setMessage('')
      return
    }

    loadPasskeys().then(
      (list) => {
        if (isActive) setPasskeys(list)
      },
      () => {
        if (isActive) setListFailed(true)
      },
    )

    return () => {
      isActive = false
    }
  }, [open, loadPasskeys])

  const refreshPasskeys = async () => {
    setPasskeys(await loadPasskeys())
  }

  const isBusy = isAdding || busyId !== null

  const handleClose = () => {
    if (isBusy) return
    setError('')
    setMessage('')
    onClose()
  }

  const handleAddPasskey = async () => {
    setError('')
    setMessage('')
    setIsAdding(true)

    try {
      const result = await authClient.passkey.addPasskey({
        name: newName.trim() || undefined,
      })
      const passkeyError = getError(result)
      if (passkeyError) {
        setError(passkeyError.message || addFailedLabel)
        return
      }

      setNewName('')
      setMessage(
        intl.formatMessage({
          id: 'passkeyAddSuccess',
          defaultMessage: 'Passkey erfolgreich hinzugefügt.',
        }),
      )
      await refreshPasskeys()
    } catch (err) {
      setError(addFailedLabel)
      console.error('Add passkey error:', err)
    } finally {
      setIsAdding(false)
    }
  }

  const handleRename = async () => {
    const name = editName.trim()
    if (!editingId || !name) return

    setError('')
    setMessage('')
    setBusyId(editingId)

    try {
      const result = await authClient.passkey.updatePasskey({
        id: editingId,
        name,
      })
      if (getError(result)) throw new Error('renaming the passkey failed')

      setEditingId(null)
      setMessage(
        intl.formatMessage({
          id: 'passkeyRenamedSuccess',
          defaultMessage: 'Name geändert.',
        }),
      )
      await refreshPasskeys()
    } catch (err) {
      setError(updateFailedLabel)
      console.error('Rename passkey error:', err)
    } finally {
      setBusyId(null)
    }
  }

  const handleDelete = async () => {
    if (!confirmingId) return

    setError('')
    setMessage('')
    setBusyId(confirmingId)

    try {
      const result = await authClient.passkey.deletePasskey({
        id: confirmingId,
      })
      if (getError(result)) throw new Error('deleting the passkey failed')

      setConfirmingId(null)
      setMessage(
        intl.formatMessage({
          id: 'passkeyDeletedSuccess',
          defaultMessage: 'Passkey entfernt.',
        }),
      )
      await refreshPasskeys()
    } catch (err) {
      setError(updateFailedLabel)
      console.error('Delete passkey error:', err)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(_e, data) => {
        if (!data.open) handleClose()
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>
            <FormattedMessage
              id="passkeysDialogTitle"
              defaultMessage="Passkeys"
            />
          </DialogTitle>
          <DialogContent>
            <div className={styles.form}>
              <p className={styles.help}>
                <FormattedMessage
                  id="passkeyDialogDescription"
                  defaultMessage="Passkeys ermöglichen eine sichere, passwortlose Anmeldung mit Fingerabdruck, Gesichtserkennung oder PIN."
                />
              </p>

              {error && <div className={styles.error}>{error}</div>}
              {message && <div className={styles.success}>{message}</div>}

              {listFailed ?
                <p className={styles.help}>
                  <FormattedMessage
                    id="passkeyListFailed"
                    defaultMessage="Passkeys konnten nicht geladen werden."
                  />
                </p>
              : passkeys === null ?
                <p className={styles.help}>
                  <FormattedMessage
                    id="passkeyListLoading"
                    defaultMessage="Lade Passkeys…"
                  />
                </p>
              : passkeys.length === 0 ?
                <p className={styles.help}>
                  <FormattedMessage
                    id="passkeyListEmpty"
                    defaultMessage="Noch kein Passkey registriert."
                  />
                </p>
              : <ul className={styles.list}>
                  {passkeys.map((passkey) => (
                    <li
                      key={passkey.id}
                      className={styles.item}
                    >
                      {editingId === passkey.id ?
                        <div className={styles.renameRow}>
                          <Input
                            value={editName}
                            onChange={(_event, data) => setEditName(data.value)}
                            input={{
                              'aria-label': intl.formatMessage({
                                id: 'passkeyRenameNameLabel',
                                defaultMessage: 'Neuer Name',
                              }),
                            }}
                            disabled={isBusy}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                event.preventDefault()
                                handleRename()
                              }
                            }}
                          />
                          <Button
                            appearance="primary"
                            size="small"
                            onClick={handleRename}
                            disabled={isBusy || !editName.trim()}
                          >
                            <FormattedMessage
                              id="passkeyRenameSaveBtn"
                              defaultMessage="Speichern"
                            />
                          </Button>
                          <Button
                            appearance="secondary"
                            size="small"
                            onClick={() => setEditingId(null)}
                            disabled={isBusy}
                          >
                            <FormattedMessage
                              id="logoutCancelBtn"
                              defaultMessage="Abbrechen"
                            />
                          </Button>
                        </div>
                      : <div className={styles.itemTop}>
                          <div className={styles.info}>
                            <span className={styles.name}>
                              {passkey.name?.trim() ?
                                passkey.name.trim()
                              : <FormattedMessage
                                  id="passkeyUnnamed"
                                  defaultMessage="Passkey ohne Name"
                                />
                              }
                            </span>
                            <span className={styles.meta}>
                              {passkey.createdAt ?
                                intl.formatMessage(
                                  {
                                    id: 'passkeyAddedOn',
                                    defaultMessage: 'Hinzugefügt am {date}',
                                  },
                                  {
                                    date: new Date(
                                      passkey.createdAt,
                                    ).toLocaleDateString(intl.locale),
                                  },
                                )
                              : null}
                              {passkey.backedUp ?
                                ` · ${intl.formatMessage({
                                  id: 'passkeySynced',
                                  defaultMessage: 'synchronisiert',
                                })}`
                              : null}
                            </span>
                          </div>
                          <div className={styles.actions}>
                            <Button
                              appearance="transparent"
                              size="small"
                              onClick={() => {
                                setConfirmingId(null)
                                setEditingId(passkey.id)
                                setEditName(passkey.name ?? '')
                              }}
                              disabled={isBusy}
                            >
                              <FormattedMessage
                                id="passkeyRenameBtn"
                                defaultMessage="Umbenennen"
                              />
                            </Button>
                            <Button
                              appearance="transparent"
                              size="small"
                              onClick={() => {
                                setEditingId(null)
                                setConfirmingId(passkey.id)
                              }}
                              disabled={isBusy}
                            >
                              <FormattedMessage
                                id="passkeyDeleteBtn"
                                defaultMessage="Löschen"
                              />
                            </Button>
                          </div>
                        </div>
                      }

                      {confirmingId === passkey.id && (
                        <div className={styles.confirm}>
                          <p className={styles.confirmText}>
                            <FormattedMessage
                              id="passkeyDeleteConfirm"
                              defaultMessage='Passkey "{name}" entfernen? Ohne ihn kannst du dich mit diesem Gerät nur noch anmelden, wenn du ein Passwort oder einen anderen Passkey hast.'
                              values={{
                                name:
                                  passkey.name?.trim() ||
                                  intl.formatMessage({
                                    id: 'passkeyUnnamed',
                                    defaultMessage: 'Passkey ohne Name',
                                  }),
                              }}
                            />
                          </p>
                          <div className={styles.confirmActions}>
                            <Button
                              appearance="primary"
                              size="small"
                              onClick={handleDelete}
                              disabled={isBusy}
                            >
                              <FormattedMessage
                                id="passkeyDeleteConfirmBtn"
                                defaultMessage="Entfernen"
                              />
                            </Button>
                            <Button
                              appearance="secondary"
                              size="small"
                              onClick={() => setConfirmingId(null)}
                              disabled={isBusy}
                            >
                              <FormattedMessage
                                id="logoutCancelBtn"
                                defaultMessage="Abbrechen"
                              />
                            </Button>
                          </div>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              }

              <div className={styles.addRow}>
                <Input
                  value={newName}
                  onChange={(_event, data) => setNewName(data.value)}
                  placeholder={nameInputLabel}
                  input={{ 'aria-label': nameInputLabel }}
                  disabled={isBusy}
                />
                <Button
                  appearance="primary"
                  onClick={handleAddPasskey}
                  disabled={isBusy}
                >
                  {isAdding ?
                    <FormattedMessage
                      id="authPleaseWait"
                      defaultMessage="Bitte warten..."
                    />
                  : <FormattedMessage
                      id="passkeyDialogAddBtn"
                      defaultMessage="Passkey registrieren"
                    />
                  }
                </Button>
              </div>
            </div>
          </DialogContent>
          <DialogActions>
            <Button
              appearance="secondary"
              onClick={handleClose}
              disabled={isBusy}
            >
              <FormattedMessage
                id="passkeyDialogClose"
                defaultMessage="Schliessen"
              />
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
