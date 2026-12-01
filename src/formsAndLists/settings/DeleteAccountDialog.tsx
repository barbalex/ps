import * as fluentUiReactComponents from '@fluentui/react-components'
const {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
} = fluentUiReactComponents
import { useState } from 'react'
import { FormattedMessage, useIntl } from 'react-intl'

import { store, postgrestClientAtom } from '../../store.ts'
import { clearLocalSyncedData } from '../../modules/clearLocalSyncedData.ts'
import { fetchPostgrestToken } from '../../modules/fetchPostgrestToken.ts'

import dangerStyles from './dangerButton.module.css'
import styles from './DeleteAccountDialog.module.css'

type Props = {
  open: boolean
  onClose: () => void
  userId: string
  /** the account's e-mail address: typed in by the user, it unlocks the deletion */
  email: string | null | undefined
}

// the same address, whoever typed it: surrounding space and case don't matter
const normalize = (value: string) => value.trim().toLowerCase()

/**
 * Asks for the account's e-mail address before "Konto dauerhaft löschen" can
 * be pressed: the deletion cannot be undone, so it must not happen by accident.
 */
export const DeleteAccountDialog = ({
  open,
  onClose,
  userId,
  email,
}: Props) => {
  const intl = useIntl()
  const [error, setError] = useState('')
  const [isDeleting, setIsDeleting] = useState(false)
  const [typedEmail, setTypedEmail] = useState('')

  const expectedEmail = normalize(email ?? '')
  // an account without an e-mail address cannot be asked for it
  const isConfirmed =
    expectedEmail === '' || normalize(typedEmail) === expectedEmail

  const handleClose = () => {
    if (isDeleting) return
    setError('')
    setTypedEmail('')
    onClose()
  }

  const onConfirm = async () => {
    if (!isConfirmed) return
    setError('')
    setIsDeleting(true)
    const token = await fetchPostgrestToken()
    const postgrestClient = store.get(postgrestClientAtom) as {
      from: (table: string) => {
        delete: () => {
          setHeader: (
            key: string,
            value: string,
          ) => {
            eq: (
              col: string,
              val: string,
            ) => Promise<{ error: { message: string } | null }>
          }
          // the query filters with eq, whether or not a header was set
          eq: (
            col: string,
            val: string,
          ) => Promise<{ error: { message: string } | null }>
        }
      }
    } | null
    if (!postgrestClient) {
      setError(
        intl.formatMessage({
          id: 'deleteAccountFailed',
          defaultMessage: 'Konto konnte nicht gelöscht werden.',
        }),
      )
      setIsDeleting(false)
      return
    }
    try {
      const deleteQuery = postgrestClient.from('users').delete()
      if (token) deleteQuery.setHeader('Authorization', `Bearer ${token}`)
      const { error: deleteError } = await deleteQuery.eq('user_id', userId)
      if (deleteError) throw new Error(deleteError.message)
    } catch (e) {
      setError(
        (e as Error)?.message ??
          intl.formatMessage({
            id: 'deleteAccountFailed',
            defaultMessage: 'Konto konnte nicht gelöscht werden.',
          }),
      )
      setIsDeleting(false)
      return
    }
    await clearLocalSyncedData()
    window.location.assign('/')
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(_, data) => {
        if (!data.open) handleClose()
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>
            <FormattedMessage
              id="deleteAccountTitle"
              defaultMessage="Konto löschen"
            />
          </DialogTitle>
          <DialogContent>
            <p>
              <FormattedMessage
                id="deleteAccountWarning"
                defaultMessage="Das Löschen deines Kontos entfernt alle deine Daten dauerhaft und kann nicht rückgängig gemacht werden."
              />
            </p>
            <p>
              <FormattedMessage
                id="deleteAccountExportHint"
                defaultMessage="Wenn du deine Daten behalten möchtest, exportiere sie bitte zuerst."
              />
            </p>
            {expectedEmail !== '' && (
              <Field
                label={intl.formatMessage({
                  id: 'deleteAccountTypeEmailLabel',
                  defaultMessage:
                    'Gib deine E-Mail-Adresse ein, um das Löschen zu bestätigen.',
                })}
              >
                <Input
                  value={typedEmail}
                  onChange={(_event, data) => setTypedEmail(data.value)}
                  placeholder={email ?? undefined}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={isDeleting}
                  className={styles.confirmInput}
                />
              </Field>
            )}
            {error && (
              <p style={{ color: 'var(--colorStatusDangerForeground1)' }}>
                {error}
              </p>
            )}
          </DialogContent>
          <DialogActions>
            <Button
              appearance="secondary"
              onClick={handleClose}
              disabled={isDeleting}
            >
              <FormattedMessage
                id="deleteAccountCancelBtn"
                defaultMessage="Abbrechen"
              />
            </Button>
            <Button
              appearance="outline"
              className={dangerStyles.dangerOutline}
              onClick={onConfirm}
              disabled={isDeleting || !isConfirmed}
            >
              {isDeleting ?
                <FormattedMessage
                  id="deleteAccountPleaseWait"
                  defaultMessage="Bitte warten..."
                />
              : <FormattedMessage
                  id="deleteAccountConfirmBtn"
                  defaultMessage="Konto dauerhaft löschen"
                />
              }
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
