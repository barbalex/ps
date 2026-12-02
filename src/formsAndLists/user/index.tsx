import { useUrlFilter } from '../../modules/useUrlFilter.ts'
import { useRef } from 'react'
import {
  Outlet,
  useLocation,
  useNavigate,
  useParams,
} from '@tanstack/react-router'
import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtom } from 'jotai'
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
import { Header } from './Header.tsx'
import { Loading } from '../../components/shared/Loading.tsx'
import { NotFound } from '../../components/NotFound.tsx'
import { userIdAtom } from '../../store.ts'
import type Users from '../../models/public/Users.ts'

import styles from './index.module.css'
import '../../form.css'

/**
 * A user's record. The e-mail is only shown: it is the login address, which
 * everyone changes on their own settings page (/data/settings), in two
 * verified steps.
 */
export const User = () => {
  const intl = useIntl()
  const { userId } = useParams({ strict: false })
  const location = useLocation()
  const navigate = useNavigate()
  const [accountsFilter] = useUrlFilter('accounts')

  const [currentUserId] = useAtom(userIdAtom)
  const isOwnUser = currentUserId === userId

  const autoFocusRef = useRef<HTMLInputElement>(null)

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
          {/* the login address: everyone changes their own, in two verified
              steps on the settings page (ChangeEmailDialog) */}
          <TextField
            label="Email"
            name="email"
            type="email"
            value={row.email ?? ''}
            readOnly
            autoFocus
            ref={autoFocusRef}
            hint={
              isOwnUser ?
                intl.formatMessage({
                  id: 'user.email.readOnly.hint',
                  defaultMessage: 'Ändern kannst du sie unter Einstellungen.',
                })
              : intl.formatMessage({
                  id: 'user.email.readOnly.othersHint',
                  defaultMessage:
                    'Die E-Mail-Adresse ändert jede Person selbst, unter Einstellungen.',
                })
            }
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
