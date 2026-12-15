import * as fluentUiReactComponents from '@fluentui/react-components'
import { useLiveQuery, usePGlite } from '@electric-sql/pglite-react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { useState, type ReactNode } from 'react'
import { FormattedMessage, useIntl } from 'react-intl'
import {
  MdEmail,
  MdFingerprint,
  MdLock,
  MdManageAccounts,
  MdVerifiedUser,
} from 'react-icons/md'

import { FormHeader } from '../../components/FormHeader/index.tsx'
import { Loading } from '../../components/shared/Loading.tsx'
import { NotFound } from '../../components/NotFound.tsx'
import { Section } from '../../components/shared/Section.tsx'
import { SwitchField } from '../../components/shared/SwitchField.tsx'
import type { FieldChangeData } from '../../components/shared/fieldChange.ts'
import {
  authStatusAtom,
  userDialogAtom,
} from '../../components/LayoutProtected/Header/User/userDialog.ts'
import { useSession } from '../../modules/authClient.ts'
import { getValueFromChange } from '../../modules/getValueFromChange.ts'
import { DbDump } from '../appStates/DbDump.tsx'
import { ImportUserDumpButton } from '../userDump/ImportUserDumpButton.tsx'
import { DeleteAccountDialog } from './DeleteAccountDialog.tsx'
import { DesktopCompanions } from './DesktopCompanions.tsx'
import {
  addOperationAtom,
  alwaysShowTreeAtom,
  enforceDesktopNavigationAtom,
  enforceMobileNavigationAtom,
  languageAtom,
  operationsQueueAtom,
  themeModeAtom,
  userIdAtom,
  type Language,
  type ThemeMode,
} from '../../store.ts'
import type Users from '../../models/public/Users.ts'

import dangerStyles from './dangerButton.module.css'
import styles from './index.module.css'
import '../../form.css'

const { Button, Field, Select } = fluentUiReactComponents

// language names are endonyms and stay as they are in every language
const LANGUAGES: { value: Language; label: string }[] = [
  { value: 'de', label: 'Deutsch' },
  { value: 'en', label: 'English' },
  { value: 'fr', label: 'Français' },
  { value: 'it', label: 'Italiano' },
]

/** an account row of the auth server, reduced to what the page needs */
type SignInAccount = {
  provider: string
  providerId?: string
}

type SignInRowProps = {
  icon: ReactNode
  title: ReactNode
  description: ReactNode
  actionLabel: ReactNode
  onClick: () => void
}

// one way into the account: its name and state, the action on the right
const SignInRow = ({
  icon,
  title,
  description,
  actionLabel,
  onClick,
}: SignInRowProps) => (
  <li className={styles.row}>
    <span className={styles.rowIcon}>{icon}</span>
    <span className={styles.rowInfo}>
      <span className={styles.rowTitle}>{title}</span>
      <span className={styles.rowDescription}>{description}</span>
    </span>
    <Button
      appearance="secondary"
      size="small"
      className={styles.rowAction}
      onClick={onClick}
    >
      {actionLabel}
    </Button>
  </li>
)

/**
 * The settings page (/data/settings): everything about the signed-in user
 * and this browser. The header's avatar button leads here and back. The
 * dialogs this page opens belong to UserDialogs, which the header renders.
 */
export const Settings = () => {
  const intl = useIntl()
  const { data: session } = useSession()
  const db = usePGlite()
  const addOperation = useSetAtom(addOperationAtom)
  const [currentUserId] = useAtom(userIdAtom)
  const [authStatus] = useAtom(authStatusAtom)
  const [, setUserDialog] = useAtom(userDialogAtom)
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false)

  const [enforceMobileNavigation, setEnforceMobileNavigation] = useAtom(
    enforceMobileNavigationAtom,
  )
  const [enforceDesktopNavigation, setEnforceDesktopNavigation] = useAtom(
    enforceDesktopNavigationAtom,
  )
  const [alwaysShowTree, setAlwaysShowTree] = useAtom(alwaysShowTreeAtom)
  const [language, setLanguage] = useAtom(languageAtom)
  const [themeMode, setThemeMode] = useAtom(themeModeAtom)
  // pending operations are lost with the local data a sign-out wipes, so the
  // dialogs warn first
  const pendingOperationsCount = useAtomValue(operationsQueueAtom).length

  const res = useLiveQuery(`SELECT * FROM users WHERE user_id = $1`, [
    currentUserId,
  ])
  const row: Users | undefined = res?.rows?.[0] as Users | undefined

  // the header's UserDialogs loads the account status; until it has, the
  // session's accounts say whether there is a password (better-auth's
  // session type does not list them)
  const accounts = (session?.user as { accounts?: SignInAccount[] } | undefined)
    ?.accounts
  const hasPassword =
    authStatus?.hasPassword ??
    accounts?.some(
      (account) =>
        account.provider === 'credential' ||
        account.providerId === 'credential',
    ) ??
    false
  const twoFactorEnabled = authStatus?.twoFactorEnabled ?? false

  const onClickLogout = () =>
    setUserDialog({
      dialog: 'logout',
      step: pendingOperationsCount > 0 ? 'pending' : 'wipe',
      pendingOperationsCount,
    })

  const onChange = async (
    e: React.ChangeEvent<HTMLElement>,
    data?: FieldChangeData,
  ) => {
    const { name, value } = getValueFromChange(e, data)
    // only change if value has changed: maybe only focus entered and left
    if (!row || (row as unknown as Record<string, unknown>)[name] === value)
      return
    const sql = `UPDATE users SET ${name} = $1 WHERE user_id = $2`
    try {
      await db.query(sql, [value, currentUserId])
    } catch (error) {
      // the field stays on the value in the database; nothing shows it
      console.error('Error writing the setting:', error)
      return
    }
    addOperation({
      table: 'users',
      rowIdName: 'user_id',
      rowId: currentUserId!,
      operation: 'update',
      draft: { [name]: value },
      prev: { ...row },
    })
  }

  if (!res) return <Loading />
  if (!row)
    return (
      <NotFound
        table="User"
        id={currentUserId ?? undefined}
      />
    )

  return (
    <div className="form-outer-container">
      <FormHeader
        title={intl.formatMessage({
          id: 'settings.title',
          defaultMessage: 'Einstellungen',
        })}
      />
      <div className="form-container">
        <Section
          title={
            <FormattedMessage
              id="settings.signIn.title"
              defaultMessage="Anmeldung & Sicherheit"
            />
          }
        >
          {/* the session's address, which the dialog changes; the user's row
              in the browser's database follows with the sync */}
          <ul className={styles.list}>
            <SignInRow
              icon={<MdEmail />}
              title={
                <FormattedMessage
                  id="settings.email.label"
                  defaultMessage="E-Mail-Adresse"
                />
              }
              description={
                <>
                  {session?.user?.email ?? row.email}
                  {' — '}
                  <FormattedMessage
                    id="settings.email.hint"
                    defaultMessage="Mit dieser Adresse meldest du dich an."
                  />
                </>
              }
              actionLabel={
                <FormattedMessage
                  id="changeEmailAction"
                  defaultMessage="ändern"
                />
              }
              onClick={() => setUserDialog({ dialog: 'email' })}
            />
            <SignInRow
              icon={<MdManageAccounts />}
              title={
                <FormattedMessage
                  id="signInMethodsDialogTitle"
                  defaultMessage="Anmeldemethoden"
                />
              }
              description={
                <FormattedMessage
                  id="signInMethodsDialogDescription"
                  defaultMessage="Mit jeder verknüpften Methode öffnest du dasselbe Konto."
                />
              }
              actionLabel={
                <FormattedMessage
                  id="signInMethodsManage"
                  defaultMessage="verwalten"
                />
              }
              onClick={() => setUserDialog({ dialog: 'methods' })}
            />
            <SignInRow
              icon={<MdLock />}
              title={
                <FormattedMessage
                  id="signInMethodsPassword"
                  defaultMessage="Passwort"
                />
              }
              description={
                hasPassword ?
                  <FormattedMessage
                    id="signInMethodsPasswordSet"
                    defaultMessage="gesetzt"
                  />
                : <FormattedMessage
                    id="signInMethodsPasswordNone"
                    defaultMessage="keins"
                  />
              }
              actionLabel={
                hasPassword ?
                  <FormattedMessage
                    id="changePasswordAction"
                    defaultMessage="Passwort ändern"
                  />
                : <FormattedMessage
                    id="setPasswordAction"
                    defaultMessage="Passwort setzen"
                  />
              }
              onClick={() => setUserDialog({ dialog: 'password' })}
            />
            {hasPassword && (
              <SignInRow
                icon={<MdVerifiedUser />}
                title={
                  <FormattedMessage
                    id="twoFactorDialogTitle"
                    defaultMessage="Zwei-Faktor-Authentifizierung"
                  />
                }
                description={
                  twoFactorEnabled ?
                    <FormattedMessage
                      id="twoFactorDisableHelp"
                      defaultMessage="2FA ist derzeit aktiv. Du kannst es hier deaktivieren."
                    />
                  : <FormattedMessage
                      id="twoFactorEnableHelp"
                      defaultMessage="2FA ist derzeit deaktiviert. Du kannst es hier aktivieren."
                    />
                }
                actionLabel={
                  twoFactorEnabled ?
                    <FormattedMessage
                      id="twoFactorDisableAction"
                      defaultMessage="2FA deaktivieren"
                    />
                  : <FormattedMessage
                      id="twoFactorEnableAction"
                      defaultMessage="2FA aktivieren"
                    />
                }
                onClick={() => setUserDialog({ dialog: 'twoFactor' })}
              />
            )}
            <SignInRow
              icon={<MdFingerprint />}
              title={
                <FormattedMessage
                  id="passkeysDialogTitle"
                  defaultMessage="Passkeys"
                />
              }
              description={
                <FormattedMessage
                  id="passkeyDialogDescription"
                  defaultMessage="Passkeys ermöglichen eine sichere, passwortlose Anmeldung mit Fingerabdruck, Gesichtserkennung oder PIN."
                />
              }
              actionLabel={
                <FormattedMessage
                  id="passkeysAction"
                  defaultMessage="Passkeys verwalten"
                />
              }
              onClick={() => setUserDialog({ dialog: 'passkey' })}
            />
          </ul>
        </Section>

        <DesktopCompanions />

        <Section
          title={
            <FormattedMessage
              id="user.appSettings"
              defaultMessage="App-Einstellungen"
            />
          }
        >
          <SwitchField
            label={intl.formatMessage({
              id: 'account.projectFieldsInAccount.label',
              defaultMessage: 'Projekt-Felder im Kontoformular',
            })}
            name="project_fields_in_account"
            value={row.project_fields_in_account ?? true}
            onChange={onChange}
            validationMessage={intl.formatMessage({
              id: 'account.projectFieldsInAccount.help',
              defaultMessage:
                'Projekt-Felder im Kontoformular anzeigen statt in einer separaten Navigation.',
            })}
          />
          <SwitchField
            label={intl.formatMessage({
              id: 'user.accountsInUser.label',
              defaultMessage: 'Konten im Benutzerformular',
            })}
            name="accounts_in_user"
            value={row.accounts_in_user ?? false}
            onChange={onChange}
            validationMessage={intl.formatMessage({
              id: 'user.accountsInUser.help',
              defaultMessage:
                'Konten direkt im Benutzerformular anzeigen statt in einer separaten Navigation.',
            })}
          />
          <p className={styles.help}>
            <FormattedMessage
              id="settings.deviceOnly"
              defaultMessage="Die folgenden Einstellungen gelten nur in diesem Browser."
            />
          </p>
          <Field
            label={intl.formatMessage({
              id: 'settings.language.label',
              defaultMessage: 'Sprache',
            })}
          >
            <Select
              value={language}
              onChange={(_, { value }) => setLanguage(value as Language)}
            >
              {LANGUAGES.map(({ value, label }) => (
                <option
                  key={value}
                  value={value}
                >
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label={intl.formatMessage({
              id: 'settings.theme.label',
              defaultMessage: 'Darstellung',
            })}
          >
            <Select
              value={themeMode}
              onChange={(_, { value }) => setThemeMode(value as ThemeMode)}
            >
              <option value="system">
                <FormattedMessage
                  id="settings.theme.system"
                  defaultMessage="Wie System"
                />
              </option>
              <option value="light">
                <FormattedMessage
                  id="settings.theme.light"
                  defaultMessage="Hell"
                />
              </option>
              <option value="dark">
                <FormattedMessage
                  id="settings.theme.dark"
                  defaultMessage="Dunkel"
                />
              </option>
            </Select>
          </Field>
          <SwitchField
            label={intl.formatMessage({
              id: 'user.enforceMobileNavigation.label',
              defaultMessage: 'Mobile Navigation erzwingen',
            })}
            value={enforceMobileNavigation}
            onChange={() =>
              setEnforceMobileNavigation(!enforceMobileNavigation)
            }
            validationMessage={intl.formatMessage({
              id: 'user.enforceMobileNavigation.help',
              defaultMessage:
                'Wenn aktiviert, wird die mobile Navigation erzwungen.',
            })}
          />
          <SwitchField
            label={intl.formatMessage({
              id: 'user.enforceDesktopNavigation.label',
              defaultMessage: 'Desktop-Navigation erzwingen',
            })}
            value={enforceDesktopNavigation}
            onChange={() =>
              setEnforceDesktopNavigation(!enforceDesktopNavigation)
            }
            validationMessage={intl.formatMessage({
              id: 'user.enforceDesktopNavigation.help',
              defaultMessage:
                'Wenn aktiviert, wird die Desktop-Navigation erzwungen.',
            })}
          />
          <SwitchField
            label={intl.formatMessage({
              id: 'user.alwaysShowTree.label',
              defaultMessage: 'Navigationsbaum immer anzeigen',
            })}
            value={alwaysShowTree}
            onChange={() => setAlwaysShowTree(!alwaysShowTree)}
            validationMessage={intl.formatMessage({
              id: 'user.alwaysShowTree.help',
              defaultMessage:
                'Wenn aktiviert, wird der Navigationsbaum immer angezeigt (auf dem Handy wenig praktisch).',
            })}
          />
        </Section>

        {/* above "Deine Daten": used far more often — and a sign-out next to
            "Konto löschen" invites the wrong click */}
        <Section
          title={
            <FormattedMessage
              id="logoutAction"
              defaultMessage="Abmelden"
            />
          }
        >
          <Button
            appearance="outline"
            onClick={onClickLogout}
          >
            <FormattedMessage
              id="logoutAction"
              defaultMessage="Abmelden"
            />
          </Button>
        </Section>

        <Section
          title={
            <FormattedMessage
              id="settings.data.title"
              defaultMessage="Deine Daten"
            />
          }
        >
          <DbDump
            activeUserId={currentUserId}
            viewedUserId={currentUserId}
          />
          <ImportUserDumpButton />
          <Button
            appearance="outline"
            className={dangerStyles.dangerOutline}
            onClick={() => setDeleteAccountOpen(true)}
          >
            <FormattedMessage
              id="deleteAccountBtn"
              defaultMessage="Konto löschen"
            />
          </Button>
          <DeleteAccountDialog
            open={deleteAccountOpen}
            onClose={() => setDeleteAccountOpen(false)}
            userId={row.user_id}
            email={row.email}
          />
        </Section>
      </div>
    </div>
  )
}
