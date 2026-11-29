import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
} from '@fluentui/react-components'
import { useCallback, useEffect, useRef, useState } from 'react'
import { FormattedMessage, useIntl } from 'react-intl'
import { MdClose, MdFingerprint, MdPassword } from 'react-icons/md'

import {
  authClient,
  getAuthBaseUrl,
  getAuthRequestHeaders,
} from '../../../../modules/authClient.ts'
import {
  countWaysIn,
  isOtherAccountsProvider,
  linkReturnUrls,
  PROVIDER_LABEL,
  type LinkedAccount,
  type Provider,
} from '../../../../modules/signInMethods.ts'
import type { UserDialogRequest } from './userDialog.ts'

import styles from './SignInMethodsDialog.module.css'

type Props = {
  open: boolean
  onClose: () => void
  /** the other dialogs of the user menu, which two of the rows lead to */
  openDialog: (request: UserDialogRequest) => void
}

const PROVIDERS: Provider[] = ['google', 'microsoft']

// the marks as the login page shows them (Sso.tsx)
const GoogleMark = () => (
  <svg
    aria-hidden="true"
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 48 48"
    width="20"
    height="20"
  >
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.18 1.48-4.97 2.31-8.16 2.31-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
  </svg>
)

const MicrosoftMark = () => (
  <svg
    aria-hidden="true"
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 23 23"
    width="20"
    height="20"
  >
    <path
      fill="#f25022"
      d="M1 1h10v10H1z"
    />
    <path
      fill="#7fba00"
      d="M12 1h10v10H12z"
    />
    <path
      fill="#00a4ef"
      d="M1 12h10v10H1z"
    />
    <path
      fill="#ffb900"
      d="M12 12h10v10H12z"
    />
  </svg>
)

const MARK: Record<Provider, () => React.JSX.Element> = {
  google: GoogleMark,
  microsoft: MicrosoftMark,
}

// a request to the auth server: its JSON, or the code it failed with
const postJson = async (path: string, body: Record<string, unknown>) => {
  const response = await fetch(`${getAuthBaseUrl()}${path}`, {
    method: 'POST',
    headers: getAuthRequestHeaders({
      'Content-Type': 'application/json',
    }),
    credentials: 'include',
    body: JSON.stringify(body),
  })
  const text = await response.text()
  let data: {
    url?: unknown
    error?: { code?: string }
    code?: string
    message?: string
  } = {}
  try {
    data = JSON.parse(text) as typeof data
  } catch {
    data = {}
  }
  return response.ok ?
      { ok: true as const, data }
    : {
        ok: false as const,
        code: data.error?.code ?? data.code ?? data.message ?? '',
      }
}

type Loaded = {
  accounts: LinkedAccount[]
  /** the providers the server has credentials for */
  providers: string[]
  passkeyCount: number
}

/**
 * "Anmeldemethoden": the ways into the account on one page. A Google or
 * Microsoft account gets linked for this account — with any address, the
 * user is signed in and proves the provider account (the server allows that
 * for this flow only). A provider account that already has an account of
 * its own here is refused by the server; uniting two accounts would be a
 * merge.
 */
export const SignInMethodsDialog = ({ open, onClose, openDialog }: Props) => {
  const intl = useIntl()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  /** the provider whose link is about to be removed, once confirmed */
  const [confirming, setConfirming] = useState<Provider | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const closeButtonRef = useRef<HTMLButtonElement>(null)

  const load = useCallback(async (): Promise<Loaded> => {
    const headers = getAuthRequestHeaders()
    const [accountsResponse, providersResponse, passkeys] = await Promise.all([
      fetch(`${getAuthBaseUrl()}/auth/list-accounts`, {
        headers,
        credentials: 'include',
      }),
      fetch(`${getAuthBaseUrl()}/auth/sso-providers`, {
        headers,
        credentials: 'include',
      }),
      authClient.passkey.listUserPasskeys(),
    ])
    if (!accountsResponse.ok) {
      throw new Error('listing the accounts failed')
    }
    const providers =
      providersResponse.ok ?
        (((await providersResponse.json()) as { providers?: string[] })
          .providers ?? [])
      : []
    const passkeyResult = passkeys as {
      data?: unknown[] | null
      error?: unknown
    }
    return {
      accounts: (await accountsResponse.json()) as LinkedAccount[],
      providers,
      passkeyCount:
        passkeyResult.error ? 0 : (
          ((passkeyResult.data ?? []) as unknown[]).length
        ),
    }
  }, [])

  useEffect(() => {
    if (!open) return
    let isActive = true
    setLoaded(null)
    setLoadFailed(false)
    setBusy(null)
    setConfirming(null)
    setError('')
    setMessage('')
    load().then(
      (result) => {
        if (isActive) setLoaded(result)
      },
      () => {
        if (isActive) setLoadFailed(true)
      },
    )
    return () => {
      isActive = false
    }
  }, [open, load])

  const providerAccount = (provider: string) =>
    loaded?.accounts.find((account) => account.providerId === provider)
  const hasPassword = Boolean(providerAccount('credential'))
  const waysIn = loaded ? countWaysIn(loaded.accounts, loaded.passkeyCount) : 0

  const link = async (provider: Provider) => {
    setBusy(`link:${provider}`)
    setError('')
    // the round trip through the provider ends back on this page; what it
    // came back with is read there (SocialLinkResult)
    const result = await postJson('/auth/link-social', {
      provider,
      ...linkReturnUrls(window.location.href, provider),
    })
    if (!result.ok || typeof result.data.url !== 'string') {
      setError(
        result.ok ?
          intl.formatMessage({
            id: 'signInMethodsActionFailed',
            defaultMessage: 'Das hat nicht geklappt. Bitte erneut versuchen.',
          })
        : isOtherAccountsProvider(result.code) ?
          intl.formatMessage(
            {
              id: 'signInMethodsOtherAccount',
              defaultMessage:
                'Dieses {provider}-Konto gehört schon zu einem anderen Konto und kann nicht verknüpft werden.',
            },
            { provider: PROVIDER_LABEL[provider] },
          )
        : intl.formatMessage({
            id: 'signInMethodsActionFailed',
            defaultMessage: 'Das hat nicht geklappt. Bitte erneut versuchen.',
          }),
      )
      setBusy(null)
      return
    }
    window.location.assign(result.data.url)
  }

  const unlink = async (provider: Provider) => {
    const account = providerAccount(provider)
    if (!account) return
    setBusy(`unlink:${provider}`)
    setError('')
    const result = await postJson('/auth/unlink-account', {
      accountId: account.id,
    })
    setConfirming(null)
    setBusy(null)
    if (!result.ok) {
      setError(
        intl.formatMessage({
          id: 'signInMethodsActionFailed',
          defaultMessage: 'Das hat nicht geklappt. Bitte erneut versuchen.',
        }),
      )
      return
    }
    setMessage(
      intl.formatMessage(
        {
          id: 'signInMethodsUnlinked',
          defaultMessage: '{provider} ist abgetrennt.',
        },
        { provider: PROVIDER_LABEL[provider] },
      ),
    )
    const fresh = await load().catch(() => null)
    if (fresh) setLoaded(fresh)
    // the button that was pressed is gone; without this the dialog would
    // lose the focus, and with it the Escape key
    requestAnimationFrame(() => closeButtonRef.current?.focus())
  }

  // the other dialogs of the user menu replace this one
  const leadTo = (request: UserDialogRequest) => {
    onClose()
    // let this dialog finish closing: two modal dialogs at once would fight
    // over the focus
    window.setTimeout(() => openDialog(request), 250)
  }

  const isBusy = busy !== null

  return (
    <Dialog
      open={open}
      onOpenChange={(_event, data) => {
        if (!data.open && !isBusy) onClose()
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>
            <FormattedMessage
              id="signInMethodsDialogTitle"
              defaultMessage="Anmeldemethoden"
            />
          </DialogTitle>
          <DialogContent>
            <div className={styles.form}>
              <p className={styles.help}>
                <FormattedMessage
                  id="signInMethodsDialogDescription"
                  defaultMessage="Mit jeder verknüpften Methode öffnest du dasselbe Konto."
                />
              </p>

              {error && <div className={styles.error}>{error}</div>}
              {message && <div className={styles.success}>{message}</div>}

              {loadFailed ?
                <p className={styles.help}>
                  <FormattedMessage
                    id="signInMethodsLoadFailed"
                    defaultMessage="Die Anmeldemethoden konnten nicht geladen werden."
                  />
                </p>
              : !loaded ?
                <p className={styles.help}>
                  <FormattedMessage
                    id="signInMethodsLoading"
                    defaultMessage="Lade Anmeldemethoden…"
                  />
                </p>
              : <>
                  <ul className={styles.list}>
                    <li className={styles.item}>
                      <span className={styles.icon}>
                        <MdPassword />
                      </span>
                      <span className={styles.info}>
                        <span className={styles.name}>
                          <FormattedMessage
                            id="signInMethodsPassword"
                            defaultMessage="Passwort"
                          />
                        </span>
                        <span className={styles.meta}>
                          {hasPassword ?
                            <FormattedMessage
                              id="signInMethodsPasswordSet"
                              defaultMessage="gesetzt"
                            />
                          : <FormattedMessage
                              id="signInMethodsPasswordNone"
                              defaultMessage="keins"
                            />
                          }
                        </span>
                      </span>
                      <Button
                        appearance="secondary"
                        size="small"
                        className={styles.action}
                        disabled={isBusy}
                        onClick={() => leadTo({ dialog: 'password' })}
                      >
                        {hasPassword ?
                          <FormattedMessage
                            id="signInMethodsChange"
                            defaultMessage="ändern"
                          />
                        : <FormattedMessage
                            id="signInMethodsSet"
                            defaultMessage="setzen"
                          />
                        }
                      </Button>
                    </li>

                    {PROVIDERS.filter((provider) =>
                      loaded.providers.includes(provider),
                    ).map((provider) => {
                      const account = providerAccount(provider)
                      const Mark = MARK[provider]
                      // removing the last way in would lock the account out
                      const removable = waysIn > 1
                      return (
                        <li
                          key={provider}
                          className={styles.item}
                        >
                          <span className={styles.icon}>
                            <Mark />
                          </span>
                          <span className={styles.info}>
                            <span className={styles.name}>
                              {PROVIDER_LABEL[provider]}
                            </span>
                            <span className={styles.meta}>
                              {account ?
                                <FormattedMessage
                                  id="signInMethodsLinked"
                                  defaultMessage="verknüpft"
                                />
                              : <FormattedMessage
                                  id="signInMethodsNotLinked"
                                  defaultMessage="nicht verknüpft"
                                />
                              }
                            </span>
                          </span>
                          {account ?
                            <Button
                              appearance="secondary"
                              size="small"
                              className={styles.action}
                              disabled={isBusy || !removable}
                              title={
                                removable ? undefined : (
                                  intl.formatMessage({
                                    id: 'signInMethodsLastMethod',
                                    defaultMessage:
                                      'Die letzte Möglichkeit, dich anzumelden, kann nicht entfernt werden.',
                                  })
                                )
                              }
                              onClick={() => {
                                if (removable) {
                                  setError('')
                                  setMessage('')
                                  setConfirming(provider)
                                }
                              }}
                            >
                              <FormattedMessage
                                id="signInMethodsUnlink"
                                defaultMessage="Verknüpfung aufheben"
                              />
                            </Button>
                          : <Button
                              appearance="secondary"
                              size="small"
                              className={styles.action}
                              disabled={isBusy}
                              onClick={() => void link(provider)}
                            >
                              <FormattedMessage
                                id="signInMethodsLink"
                                defaultMessage="Verknüpfen"
                              />
                            </Button>
                          }
                        </li>
                      )
                    })}

                    <li className={styles.item}>
                      <span className={styles.icon}>
                        <MdFingerprint />
                      </span>
                      <span className={styles.info}>
                        <span className={styles.name}>
                          <FormattedMessage
                            id="passkeysDialogTitle"
                            defaultMessage="Passkeys"
                          />
                        </span>
                        <span className={styles.meta}>
                          <FormattedMessage
                            id="signInMethodsPasskeysCount"
                            defaultMessage="{count} eingerichtet"
                            values={{ count: loaded.passkeyCount }}
                          />
                        </span>
                      </span>
                      <Button
                        appearance="secondary"
                        size="small"
                        className={styles.action}
                        disabled={isBusy}
                        onClick={() => leadTo({ dialog: 'passkey' })}
                      >
                        <FormattedMessage
                          id="signInMethodsManage"
                          defaultMessage="verwalten"
                        />
                      </Button>
                    </li>
                  </ul>

                  {confirming && (
                    <div className={styles.confirm}>
                      <p className={styles.confirmText}>
                        <FormattedMessage
                          id="signInMethodsUnlinkConfirm"
                          defaultMessage="{provider} wirklich abtrennen? Damit kannst du dich nicht mehr damit anmelden."
                          values={{ provider: PROVIDER_LABEL[confirming] }}
                        />
                      </p>
                      <div className={styles.confirmActions}>
                        <Button
                          appearance="secondary"
                          size="small"
                          icon={<MdClose />}
                          disabled={isBusy}
                          onClick={() => setConfirming(null)}
                        >
                          <FormattedMessage
                            id="signInMethodsUnlinkCancel"
                            defaultMessage="Abbrechen"
                          />
                        </Button>
                        <Button
                          appearance="primary"
                          size="small"
                          disabled={isBusy}
                          onClick={() => void unlink(confirming)}
                        >
                          {busy === `unlink:${confirming}` ?
                            <FormattedMessage
                              id="authPleaseWait"
                              defaultMessage="Bitte warten..."
                            />
                          : <FormattedMessage
                              id="signInMethodsUnlinkConfirmBtn"
                              defaultMessage="Abtrennen"
                            />
                          }
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              }
            </div>
          </DialogContent>
          <DialogActions>
            <Button
              ref={closeButtonRef}
              appearance="secondary"
              onClick={onClose}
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
