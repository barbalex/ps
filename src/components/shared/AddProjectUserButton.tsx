import { useRef, useState } from 'react'
import { useLiveQuery, usePGlite } from '@electric-sql/pglite-react'
import { useAtomValue, useSetAtom } from 'jotai'
import { defineMessages, useIntl } from 'react-intl'
import { FaPlus } from 'react-icons/fa'
import * as fluentUiReactComponents from '@fluentui/react-components'

import {
  addProjectMember,
  MemberGrantError,
  projectOwnerSql,
} from '../../modules/addProjectMember.ts'
import type {
  InitialRole,
  MemberScope,
} from '../../modules/addProjectMember.ts'
import { userRoleOptions } from '../../modules/constants.ts'
import { queueCheckedInsertsAtom, userIdAtom } from '../../store.ts'

const {
  Button,
  Dialog,
  DialogSurface,
  DialogBody,
  DialogTitle,
  DialogContent,
  DialogActions,
  Field,
  Input,
  Radio,
  RadioGroup,
  Tooltip,
} = fluentUiReactComponents

const grantErrors = defineMessages({
  scope: {
    id: 'addUser.invalidScope',
    defaultMessage: 'Die gewählte Stelle gehört nicht zu diesem Projekt.',
  },
  email: {
    id: 'addUser.emailRequired',
    defaultMessage: 'Bitte eine E-Mail-Adresse eingeben.',
  },
  permission: {
    id: 'addUser.permission',
    defaultMessage: 'Du darfst diese Rolle hier nicht vergeben.',
  },
  existingChildren: {
    id: 'addUser.existingChildren',
    defaultMessage:
      'Eine übergeordnete Rolle fehlt. Prüfe zuerst die bestehenden untergeordneten Rollen, damit sie erhalten bleiben.',
  },
})

interface Props {
  scope: MemberScope
  /** project_user_id (project) / subproject_role_id / place_role_id */
  onUserCreated: (createdId: string) => void
  disabled?: boolean
}

export const AddProjectUserButton = ({
  scope,
  onUserCreated,
  disabled,
}: Props) => {
  const [open, setOpen] = useState(false)
  const { formatMessage } = useIntl()
  return (
    <>
      <Tooltip
        content={formatMessage({
          id: 'addUser.tooltip',
          defaultMessage: 'Neuen Benutzer erstellen',
        })}
        relationship="label"
      >
        <Button
          appearance="subtle"
          size="small"
          icon={<FaPlus />}
          onClick={() => setOpen(true)}
          disabled={disabled}
        />
      </Tooltip>
      {open && (
        <MemberDialog
          scope={scope}
          onUserCreated={onUserCreated}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

const MemberDialog = ({
  scope,
  onUserCreated,
  onClose,
}: Props & { onClose: () => void }) => {
  const { formatMessage } = useIntl()
  const db = usePGlite()
  const userId = useAtomValue(userIdAtom)
  const queueInserts = useSetAtom(queueCheckedInsertsAtom)
  const owner = useLiveQuery<{ owner: boolean }>(projectOwnerSql, [
    scope.projectId,
    userId,
  ])
  const [role, setRole] = useState<InitialRole | null>(null)
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  const submitting = useRef(false)

  const onSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!role || !userId || submitting.current) return
    submitting.current = true
    setSaving(true)
    setError(undefined)
    try {
      const { createdId, operations } = await addProjectMember(
        db,
        userId,
        scope,
        email,
        role,
      )
      queueInserts(operations)
      onClose()
      onUserCreated(createdId)
    } catch (cause) {
      setError(
        cause instanceof MemberGrantError ?
          formatMessage(grantErrors[cause.reason])
        : cause instanceof Error ? cause.message
        : String(cause),
      )
    } finally {
      submitting.current = false
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(_, data) => {
        if (!data.open && !submitting.current) onClose()
      }}
    >
      <DialogSurface>
        <form onSubmit={onSave}>
          <DialogBody>
            <DialogTitle>
              {formatMessage({
                id: 'addUser.title',
                defaultMessage: 'Neuen Benutzer erstellen',
              })}
            </DialogTitle>
            <DialogContent>
              <Field
                required
                label={formatMessage({
                  id: 'addUser.emailLabel',
                  defaultMessage: 'E-Mail-Adresse',
                })}
              >
                <Input
                  type="email"
                  required
                  autoFocus
                  disabled={saving}
                  value={email}
                  onChange={(_, data) => setEmail(data.value)}
                />
              </Field>
              <Field
                required
                hint={
                  scope.kind === 'project' ?
                    formatMessage({
                      id: 'addUser.projectHint',
                      defaultMessage:
                        'Leser und Schreiber gelten hier für alle Teilprojekte. Soll die Person nur in einem Teilprojekt oder an einem Ort arbeiten, füge sie dort hinzu.',
                    })
                  : undefined
                }
                label={formatMessage(
                  {
                    id: 'addUser.roleAtScope',
                    defaultMessage:
                      '{scope, select, project {Rolle in diesem Projekt} subproject {Rolle in diesem Teilprojekt} other {Rolle an diesem Ort}}',
                  },
                  { scope: scope.kind },
                )}
              >
                <RadioGroup
                  value={role ?? ''}
                  disabled={saving}
                >
                  {userRoleOptions.map(({ value, labelId, defaultMessage }) =>
                    (
                      value === 'own' ||
                      (value === 'design' && !owner?.rows[0]?.owner)
                    ) ?
                      null
                    : <Radio
                        key={value}
                        value={value}
                        label={formatMessage({ id: labelId, defaultMessage })}
                        onChange={() => setRole(value)}
                      />,
                  )}
                </RadioGroup>
              </Field>
              <p>
                {formatMessage({
                  id: 'addUser.existingRole',
                  defaultMessage:
                    'Hat diese Person hier bereits eine Rolle, öffnet sich der bestehende Eintrag unverändert.',
                })}
              </p>
              {error && <p role="alert">{error}</p>}
            </DialogContent>
            <DialogActions>
              <Button
                type="submit"
                appearance="primary"
                disabled={!userId || !role || !email.trim() || saving}
              >
                {formatMessage({
                  id: 'addUser.saveBtn',
                  defaultMessage: 'Speichern',
                })}
              </Button>
              <Button
                type="button"
                appearance="secondary"
                disabled={saving}
                onClick={onClose}
              >
                {formatMessage({ id: 'cancel', defaultMessage: 'Abbrechen' })}
              </Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  )
}
