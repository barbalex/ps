import * as fluentUiReactComponents from '@fluentui/react-components'
const {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Spinner,
} = fluentUiReactComponents
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FormattedMessage, useIntl } from 'react-intl'
import { MdComputer } from 'react-icons/md'

import { Section } from '../../components/shared/Section.tsx'
import { SectionDescription } from '../../components/shared/SectionDescription.tsx'
import {
  listDesktopCompanions,
  revokeDesktopCompanion,
  type DesktopCompanion,
} from '../../modules/desktopCompanions.ts'

import dangerStyles from './dangerButton.module.css'
import styles from './index.module.css'

const COMPANIONS = ['desktop-companions'] as const

/**
 * The desktop companions signed in to the account, and the way to end one:
 * it is as powerful as a signed-in browser. What it has on its computer — the
 * local database — stays there.
 */
export const DesktopCompanions = () => {
  const intl = useIntl()
  const queryClient = useQueryClient()
  // the companion the user is asked to confirm
  const [asked, setAsked] = useState<DesktopCompanion | null>(null)

  const companions = useQuery({
    queryKey: COMPANIONS,
    queryFn: listDesktopCompanions,
  })
  const signOut = useMutation({
    mutationFn: (id: string) => revokeDesktopCompanion(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: COMPANIONS }),
  })

  const confirm = () => {
    if (!asked) return
    signOut.mutate(asked.id, { onSuccess: () => setAsked(null) })
  }
  const close = () => {
    if (signOut.isPending) return
    signOut.reset()
    setAsked(null)
  }

  const lastUsed = (companion: DesktopCompanion) =>
    companion.lastUsedAt ?
      `${intl.formatMessage({
        id: 'settings.desktopCompanions.lastUsed',
        defaultMessage: 'Zuletzt benutzt',
      })}: ${companion.lastUsedAt.slice(0, 10)}`
    : intl.formatMessage({
        id: 'settings.desktopCompanions.neverUsed',
        defaultMessage: 'Noch nicht benutzt',
      })

  return (
    <Section
      title={
        <FormattedMessage
          id="settings.desktopCompanions.title"
          defaultMessage="Desktop-Companions"
        />
      }
    >
      <SectionDescription>
        <FormattedMessage
          id="settings.desktopCompanions.description"
          defaultMessage="Companion-Apps, die mit deinem Konto angemeldet sind. Sie halten auf ihrem Computer eine lokale Kopie deiner Daten und schreiben Änderungen zurück."
        />
      </SectionDescription>
      {companions.isPending && <Spinner size="tiny" />}
      {companions.isError && (
        <p
          className={styles.help}
          style={{ color: 'var(--colorStatusDangerForeground1)' }}
        >
          <FormattedMessage
            id="settings.desktopCompanions.failed"
            defaultMessage="Die Companions konnten nicht geladen werden."
          />
        </p>
      )}
      {companions.data?.length === 0 && (
        <p className={styles.help}>
          <FormattedMessage
            id="settings.desktopCompanions.none"
            defaultMessage="Noch kein Companion angemeldet."
          />
        </p>
      )}
      {companions.data && companions.data.length > 0 && (
        <ul
          className={styles.list}
          id="desktopCompanions"
        >
          {companions.data.map((companion) => (
            <li
              key={companion.id}
              className={styles.row}
            >
              <span className={styles.rowIcon}>
                <MdComputer />
              </span>
              <span className={styles.rowInfo}>
                <span className={styles.rowTitle}>{companion.name}</span>
                <span className={styles.rowDescription}>
                  {lastUsed(companion)}
                </span>
              </span>
              <span className={styles.rowAction}>
                <Button
                  id="desktopCompanionSignOutBtn"
                  size="small"
                  appearance="outline"
                  className={dangerStyles.dangerOutline}
                  onClick={() => setAsked(companion)}
                >
                  <FormattedMessage
                    id="settings.desktopCompanions.signOut"
                    defaultMessage="Abmelden"
                  />
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={asked !== null}
        onOpenChange={(_, data) => {
          if (!data.open) close()
        }}
      >
        <DialogSurface>
          <DialogBody>
            <DialogTitle>
              <FormattedMessage
                id="settings.desktopCompanions.signOutTitle"
                defaultMessage="Companion abmelden"
              />
            </DialogTitle>
            <DialogContent>
              <p>
                <FormattedMessage
                  id="settings.desktopCompanions.signOutWarning"
                  defaultMessage="«{name}» wird abgemeldet. Es erhält keine Daten mehr und schreibt keine mehr, bis es sich dort neu anmeldet."
                  values={{ name: asked?.name ?? '' }}
                />
              </p>
              <p>
                <FormattedMessage
                  id="settings.desktopCompanions.signOutKeepsData"
                  defaultMessage="Die lokale Datenbank auf diesem Computer bleibt liegen."
                />
              </p>
              {signOut.isError && (
                <p style={{ color: 'var(--colorStatusDangerForeground1)' }}>
                  <FormattedMessage
                    id="settings.desktopCompanions.signOutFailed"
                    defaultMessage="Das Companion konnte nicht abgemeldet werden."
                  />
                </p>
              )}
            </DialogContent>
            <DialogActions>
              <Button
                appearance="secondary"
                onClick={close}
                disabled={signOut.isPending}
              >
                <FormattedMessage
                  id="settings.desktopCompanions.cancel"
                  defaultMessage="Abbrechen"
                />
              </Button>
              <Button
                id="desktopCompanionSignOutConfirmBtn"
                appearance="outline"
                className={dangerStyles.dangerOutline}
                onClick={confirm}
                disabled={signOut.isPending}
              >
                {signOut.isPending ?
                  <FormattedMessage
                    id="settings.desktopCompanions.pleaseWait"
                    defaultMessage="Bitte warten..."
                  />
                : <FormattedMessage
                    id="settings.desktopCompanions.signOutConfirm"
                    defaultMessage="Companion abmelden"
                  />
                }
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </Section>
  )
}
