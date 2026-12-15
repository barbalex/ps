import { useEffect, useRef } from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import { useIntl, type MessageDescriptor } from 'react-intl'

import {
  addNotificationAtom,
  onlineAtom,
  sqlInitializingAtom,
  syncObjectAtom,
} from '../store.ts'
import {
  clearPendingImport,
  deleteProjectOnServer,
  readPendingImport,
} from '../modules/projectDump/importProjectDump.ts'
import {
  clearPendingUserDumpImport,
  readPendingUserDumpImport,
  removeUserDumpImport,
} from '../modules/userDump/importUserDump.ts'
import { useSession } from '../modules/authClient.ts'

/**
 * An upload interrupted by a reload or tab close — a project dump's, a user
 * data export's — leaves half of the data on the server (each request is its
 * own transaction), and the marker the import wrote to localStorage. Once
 * online and syncing, this removes that again and tells the user to import
 * once more.
 */
export const InterruptedImportCleanup = () => {
  const { formatMessage } = useIntl()
  const online = useAtomValue(onlineAtom)
  const sqlInitializing = useAtomValue(sqlInitializingAtom)
  const syncObject = useAtomValue(syncObjectAtom)
  const addNotification = useSetAtom(addNotificationAtom)
  const { data: session } = useSession()
  const ran = useRef(false)

  useEffect(() => {
    if (ran.current || !online || sqlInitializing || !syncObject) return
    if (!session?.user) return
    const project = readPendingImport()
    const userDump = readPendingUserDumpImport()
    if (!project && !userDump) return
    ran.current = true

    // removes what the marker names, clears it and tells; a removal the
    // server refuses leaves the marker: retried on the next start
    const cleanup = (
      remove: () => Promise<{ status: string; detail: string | null }[]>,
      clear: () => void,
      title: MessageDescriptor,
      body: string,
      duration: number,
    ) =>
      remove()
        .then((results) => {
          const refused = results.find(
            (result) =>
              result.status !== 'applied' && result.status !== 'no-row',
          )
          if (refused) throw new Error(refused.detail ?? refused.status)
          clear()
          // nothing was left behind: the upload had finished after all
          if (!results.some((result) => result.status === 'applied')) return
          addNotification({
            title: formatMessage(title),
            body,
            intent: 'warning',
            duration,
          })
        })
        .catch((error: unknown) => {
          // the marker stays: retried on the next start
          ran.current = false
          console.error('InterruptedImportCleanup:', error)
        })

    if (project) {
      void cleanup(
        () => deleteProjectOnServer(project.projectId),
        clearPendingImport,
        { id: 'pdInterruptedTitle', defaultMessage: 'Import unterbrochen' },
        formatMessage(
          {
            id: 'pdInterruptedBody',
            defaultMessage:
              'Der Import von "{name}" wurde durch das Schliessen oder Neuladen der App abgebrochen. Das unvollständige Projekt wurde wieder entfernt — bitte die Dumpdatei erneut importieren.',
          },
          { name: project.projectName ?? '' },
        ),
        30000,
      )
    }
    if (userDump) {
      void cleanup(
        () => removeUserDumpImport(userDump),
        clearPendingUserDumpImport,
        { id: 'udInterruptedTitle', defaultMessage: 'Import unterbrochen' },
        formatMessage(
          {
            id: 'udInterruptedBody',
            defaultMessage:
              'Der Import von {projects} Projekten wurde durch das Schliessen oder Neuladen der App abgebrochen. Das Unvollständige wurde wieder entfernt — bitte die Datei erneut importieren.',
          },
          { projects: userDump.projects.length },
        ),
        30000,
      )
    }
  }, [
    addNotification,
    formatMessage,
    online,
    session?.user,
    sqlInitializing,
    syncObject,
  ])

  return null
}
