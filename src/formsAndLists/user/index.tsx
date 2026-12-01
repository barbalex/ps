import { useUrlFilter } from '../../modules/useUrlFilter.ts'
import { useRef, useState } from 'react'
import {
  Outlet,
  useLocation,
  useNavigate,
  useParams,
} from '@tanstack/react-router'
import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom, useSetAtom } from 'jotai'
import * as fluentUiReactComponents from '@fluentui/react-components'
const { Button } = fluentUiReactComponents
import { useIntl } from 'react-intl'
import { FaPlus } from 'react-icons/fa'

import { TextField } from '../../components/shared/TextField.tsx'
import { Section } from '../../components/shared/Section.tsx'
import { FilterButton } from '../../components/shared/FilterButton.tsx'
import { Accounts } from '../accounts.tsx'
import { createAccount } from '../../modules/createRows.ts'
import { filterStringFromFilter } from '../../modules/filterStringFromFilter.ts'
import { getValueFromChange } from '../../modules/getValueFromChange.ts'
import { Header } from './Header.tsx'
import { Loading } from '../../components/shared/Loading.tsx'
import { NotFound } from '../../components/NotFound.tsx'
import { addOperationAtom, userIdAtom } from '../../store.ts'
import type Users from '../../models/public/Users.ts'

import styles from './index.module.css'
import '../../form.css'
import type { FieldChangeData } from '../../components/shared/fieldChange.ts'

/**
 * A user's record. On the signed-in user's own record the e-mail is only
 * shown: it is the login address, changed on the settings page
 * (/data/settings), which also holds the app settings and the data export
 * and deletion.
 */
export const User = () => {
  const intl = useIntl()
  const { userId } = useParams({ strict: false })
  const location = useLocation()
  const navigate = useNavigate()
  const addOperation = useSetAtom(addOperationAtom)
  const [validations, setValidations] = useState<
    Record<string, { state: 'error'; message: string }>
  >({})
  const [accountsFilter] = useUrlFilter('accounts')

  const [currentUserId] = useAtom(userIdAtom)
  const isOwnUser = currentUserId === userId

  const autoFocusRef = useRef<HTMLInputElement>(null)

  const db = usePGlite()
  const res = useLiveQuery(`SELECT * FROM users WHERE user_id = $1`, [userId])
  const row: Users | undefined = res?.rows?.[0] as Users | undefined

  const accountsCountRes = useLiveQuery(
    `SELECT count(*)::int AS count FROM accounts WHERE user_id = $1`,
    [userId],
  )
  const accountsCount = accountsCountRes?.rows?.[0]?.count ?? 0

  const accountsUrl = `/data/users/${userId}/accounts`
  const isAccountsOpen =
    location.pathname === accountsUrl ||
    location.pathname.startsWith(`${accountsUrl}/`)
  const isAccountsList = /\/accounts\/?$/.test(location.pathname)

  const accountsIsFiltered = !!filterStringFromFilter(accountsFilter)
  const newLabel = intl.formatMessage({ id: 'Yt5rMs', defaultMessage: 'neu' })

  const onClickAddAccount = async () => {
    const id = await createAccount({ userId: userId! })
    if (!id) return
    navigate({ to: `${accountsUrl}/${id}` })
  }

  const accountsHeaderActions =
    isAccountsList ?
      <>
        <FilterButton isFiltered={accountsIsFiltered} />
        <Button
          size="medium"
          title={newLabel}
          icon={<FaPlus />}
          onClick={onClickAddAccount}
        />
      </>
    : undefined

  const onChange = async (
    e: React.ChangeEvent<HTMLElement>,
    data?: FieldChangeData,
  ) => {
    const { name, value } = getValueFromChange(e, data)
    // only change if value has changed: maybe only focus entered and left
    if ((row as unknown as Record<string, unknown>)[name] === value) return
    const sql = `UPDATE users SET ${name} = $1 WHERE user_id = $2`
    try {
      await db.query(sql, [value, userId])
    } catch (error) {
      setValidations((prev) => ({
        ...prev,
        [name]: {
          state: 'error',
          message: error instanceof Error ? error.message : String(error),
        },
      }))
      return
    }
    setValidations((prev) => {
      const { [name]: _, ...rest } = prev
      return rest
    })
    addOperation({
      table: 'users',
      rowIdName: 'user_id',
      rowId: userId,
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
        id={userId}
      />
    )

  // When accounts_in_user is false but we are on an accounts route, show
  // the accounts view standalone (same pattern as account form / project-fields)
  if (isAccountsOpen && !row.accounts_in_user) {
    return <Outlet />
  }

  return (
    <div className="form-outer-container">
      <Header autoFocusRef={autoFocusRef} />
      <div className="form-container">
        <>
          <TextField
            label="Email"
            name="email"
            type="email"
            value={row.email ?? ''}
            onChange={onChange}
            autoFocus
            ref={autoFocusRef}
            readOnly={isOwnUser}
            hint={
              isOwnUser ?
                intl.formatMessage({
                  id: 'user.email.readOnly.hint',
                  defaultMessage: 'Ändern kannst du sie unter Einstellungen.',
                })
              : undefined
            }
            validationState={validations?.email?.state}
            validationMessage={validations?.email?.message}
          />

          {row.accounts_in_user && (
            <Section
              title={`${intl.formatMessage({ id: '/40i9A', defaultMessage: 'Konten' })} (${accountsCount})`}
              parentUrl={`/data/users/${userId}`}
              listUrl={accountsUrl}
              isOpen={isAccountsOpen}
              titleClassName={styles.sectionTitle}
              childrenClassName={styles.sectionChildren}
              headerActions={accountsHeaderActions}
            >
              {isAccountsOpen &&
                (isAccountsList ? <Accounts hideHeader /> : <Outlet />)}
            </Section>
          )}
        </>
      </div>
    </div>
  )
}
