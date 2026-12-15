import { useState } from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import { usePGlite } from '@electric-sql/pglite-react'
import { useNavigate } from '@tanstack/react-router'
import { useIntl } from 'react-intl'

import {
  userIdAtom,
  addNotificationAtom,
  postgrestClientAtom,
  syncPausedAtom,
} from '../../store.ts'
import { backgroundTasks } from '../../modules/backgroundTasks.ts'
import {
  restoreMapPreferencesOnServer,
  snapshotFormatOf,
  waitForOperationsQueue,
} from '../../modules/importUpload.ts'
import { notifyAllLiveTables } from '../../modules/gateLiveNotifyTriggers.ts'
import type { ExportedMapPreferences } from '../../modules/mapPreferencesExport.ts'
import type { ExportDatabase } from '../../modules/userDump/scratchDb.ts'
import type {
  ImportReport,
  PrunedImport,
} from '../../modules/userDump/importPreflight.ts'
import { UserDumpError } from '../../modules/userDump/UserDumpError.ts'

const ARRIVAL_TIMEOUT_MS = 60 * 60_000
const ARRIVAL_POLL_MS = 3_000

/** what checking a file leaves: what there is to know, and where the rows are */
export type CheckedUserDump = {
  report: ImportReport
  /** the file, loaded, brought up to date and cut down to what will go in */
  scratch: ExportDatabase
  mapPreferences: ExportedMapPreferences[]
}

export type Account = { account_id: string; label: string | null }

const accountsOf = async (db: ReturnType<typeof usePGlite>, userId: string) =>
  (
    await db.query<Account>(
      `SELECT account_id, label FROM accounts WHERE user_id = $1 ORDER BY label`,
      [userId],
    )
  ).rows

/**
 * Returns what the settings page needs to import a user data export: a
 * callback for the file — it checks the file and keeps what it found — and
 * the check's result, the accounts, and callbacks to import into one of them
 * or to drop the check.
 */
export const useImportUserDump = () => {
  const { formatMessage } = useIntl()
  const db = usePGlite()
  const navigate = useNavigate()
  const userId = useAtomValue(userIdAtom)
  const postgrestClient = useAtomValue(postgrestClientAtom)
  const addNotification = useSetAtom(addNotificationAtom)
  const setSyncPaused = useSetAtom(syncPausedAtom)

  const [checked, setChecked] = useState<CheckedUserDump | null>(null)
  const [accounts, setAccounts] = useState<Account[]>([])

  /** with `said`: why, in so many words — else taken from the error */
  const fail = (error: unknown, said?: string) => {
    const dumpError = error instanceof UserDumpError ? error : null
    const body =
      said ??
      (dumpError?.reason === 'invalid' ?
        formatMessage({
          id: 'udImportInvalid',
          defaultMessage: 'Die Datei ist kein Datenexport dieser App.',
        })
      : dumpError?.reason === 'offline' ?
        formatMessage({
          id: 'pdImportOffline',
          defaultMessage: 'Der Import benötigt eine Verbindung zum Server.',
        })
      : dumpError?.reason === 'upgrade' ?
        formatMessage(
          {
            id: 'udImportUpgrade',
            defaultMessage:
              'Das Datenmodell dieser Datei konnte nicht auf den Stand von heute gebracht werden. Es wurde nichts importiert. ({step})',
          },
          { step: dumpError.message },
        )
      : (error as Error).message)
    addNotification({
      title: formatMessage({
        id: 'udImportError',
        defaultMessage: 'Import fehlgeschlagen',
      }),
      body,
      intent: 'error',
      duration: 15000,
    })
  }

  const readAccounts = async () => {
    if (userId) setAccounts(await accountsOf(db, userId))
  }

  // the file is loaded into a database of the import's own and brought up to
  // date, then compared with today's model and with what the browser has;
  // the result is shown before anything is written
  const checkFile = async (file: File) => {
    // the other export format of this app: said before anything is read
    const snapshot = snapshotFormatOf(file)
    if (snapshot) {
      fail(
        new Error(`${file.name}: a ${snapshot} snapshot`),
        formatMessage(
          {
            id: 'importSnapshotFormat',
            defaultMessage:
              'Die Datei «{name}» ist ein {format}-Export: eine Kopie für andere Programme. Importiert werden kann nur die SQL-Datei (.sql).',
          },
          { name: file.name, format: snapshot },
        ),
      )
      return
    }
    const taskId = 'import-user-dump-check'
    backgroundTasks.add(
      taskId,
      formatMessage({
        id: 'udImportChecking',
        defaultMessage: 'Prüfe Datenexport…',
      }),
      1,
    )
    let scratch: ExportDatabase | null = null
    try {
      const [{ createExportDatabase, openExportDatabase }, { reportImport }] =
        await Promise.all([
          import('../../modules/userDump/scratchDb.ts'),
          import('../../modules/userDump/importPreflight.ts'),
        ])
      scratch = await createExportDatabase()
      const parsed = await openExportDatabase(scratch, await file.text())
      const report = await reportImport(scratch, db, parsed.exportedAt)
      await readAccounts()
      backgroundTasks.complete(taskId)
      setChecked({ report, scratch, mapPreferences: parsed.mapPreferences })
    } catch (error) {
      await scratch?.close().catch(() => undefined)
      backgroundTasks.remove(taskId)
      fail(error)
    }
  }

  const dropCheck = async () => {
    const current = checked
    setChecked(null)
    await current?.scratch.close().catch(() => undefined)
  }

  // Second phase, shown as its own task: the server streams the data back
  // over minutes (Electric evaluates each row against every subquery shape).
  // Polls the local count of the projects' rows until all uploaded rows are
  // there, then kicks the live queries so the UI shows them.
  const trackArrival = async (
    report: PrunedImport,
    projects: { name: string | null }[],
    total: number,
  ) => {
    if (!total) return
    const taskId = 'import-user-dump-arrival'
    backgroundTasks.add(
      taskId,
      formatMessage({
        id: 'udArrivalTask',
        defaultMessage: 'Empfange importierte Daten',
      }),
      total,
    )
    const { countProjectRows } =
      await import('../../modules/userDump/importUserDump.ts')
    const startedAt = Date.now()
    let arrived = 0
    while (arrived < total && Date.now() - startedAt < ARRIVAL_TIMEOUT_MS) {
      await new Promise((r) => setTimeout(r, ARRIVAL_POLL_MS))
      try {
        arrived = await countProjectRows(db, report)
      } catch {
        // a query lost to a busy worker: the next poll retries
      }
      backgroundTasks.updateProgress(taskId, Math.min(arrived, total))
    }
    if (arrived >= total) {
      backgroundTasks.complete(taskId)
      void notifyAllLiveTables(db).catch(() => undefined)
      addNotification({
        title: formatMessage({
          id: 'udArrivalDoneTitle',
          defaultMessage: 'Daten synchronisiert',
        }),
        body: formatMessage(
          {
            id: 'udArrivalDoneBody',
            defaultMessage:
              'Die importierten Daten ({projects} Projekte) sind jetzt vollständig verfügbar.',
          },
          { projects: projects.length },
        ),
        intent: 'success',
        duration: 10000,
      })
    } else {
      backgroundTasks.error(
        taskId,
        formatMessage(
          {
            id: 'pdArrivalIncomplete',
            defaultMessage:
              'Nach einer Stunde sind {arrived} von {total} Zeilen angekommen. Die Synchronisation läuft weiter.',
          },
          { arrived, total },
        ),
      )
    }
  }

  const runImport = async (accountId: string) => {
    const current = checked
    if (!current) return
    const { report, scratch, mapPreferences } = current
    const taskId = 'import-user-dump-upload'
    backgroundTasks.add(
      taskId,
      formatMessage({ id: 'udImportTask', defaultMessage: 'Importiere Daten' }),
      report.rowCount,
    )
    try {
      // local edits still queued must reach the server first — among them
      // the account that was just made for this import
      await waitForOperationsQueue()
      // the upload is a flood of inserts across every FK level; streamed
      // back live they would arrive child-before-parent (see syncPausedAtom).
      // Paused, the staged restart afterwards catches up in FK order
      setSyncPaused(true)
      // leaving mid-upload leaves half of the data on the server (cleaned up
      // on the next start, but the import has to be repeated)
      const warnBeforeUnload = (event: BeforeUnloadEvent) => {
        event.preventDefault()
      }
      window.addEventListener('beforeunload', warnBeforeUnload)
      let result
      try {
        const { importUserDump } =
          await import('../../modules/userDump/importUserDump.ts')
        result = await importUserDump({
          scratch,
          local: db,
          pruned: report,
          accountId,
          mapPreferences,
          onProgress: ({ rows }) =>
            backgroundTasks.updateProgress(taskId, rows),
          restoreMapPreferences: (projectId, preferences) =>
            restoreMapPreferencesOnServer(
              postgrestClient,
              userId,
              projectId,
              preferences,
            ),
        })
      } finally {
        window.removeEventListener('beforeunload', warnBeforeUnload)
        setSyncPaused(false)
        // the file's database has given what it had
        await scratch.close().catch(() => undefined)
      }
      backgroundTasks.complete(taskId)
      addNotification({
        title: formatMessage({
          id: 'udImportDoneTitle',
          defaultMessage: 'Daten hochgeladen',
        }),
        body: formatMessage(
          {
            id: 'udImportDoneBody',
            defaultMessage:
              '{projects} Projekte mit {rows} Zeilen sind an den Server übertragen. Der Server bereitet die Daten nun für die Synchronisation vor — der Fortschritt wird unten rechts angezeigt.',
          },
          { projects: result.projects.length, rows: result.rowCount },
        ),
        intent: 'success',
        duration: 15000,
      })
      const skipped =
        result.skippedProjects.length + result.skippedDefinitions.length
      if (skipped) {
        const names = (items: { name: string | null }[]) =>
          items
            .map(({ name }) => name ?? '')
            .filter(Boolean)
            .join(', ')
        addNotification({
          title: formatMessage({
            id: 'udImportSkippedTitle',
            defaultMessage: 'Einiges existierte bereits',
          }),
          body: [
            result.skippedProjects.length ?
              formatMessage(
                {
                  id: 'udImportSkippedProjectsBody',
                  defaultMessage:
                    '{count} Projekte waren schon vorhanden und wurden nicht importiert: {names}',
                },
                {
                  count: result.skippedProjects.length,
                  names: names(result.skippedProjects),
                },
              )
            : '',
            result.skippedDefinitions.length ?
              formatMessage(
                {
                  id: 'udImportSkippedBody',
                  defaultMessage:
                    '{count} Qualitätskontrollen oder Exporte waren schon vorhanden und wurden nicht importiert: {names}',
                },
                {
                  count: result.skippedDefinitions.length,
                  names: names(result.skippedDefinitions),
                },
              )
            : '',
          ]
            .filter(Boolean)
            .join(' '),
          intent: 'warning',
          duration: 20000,
        })
      }
      setChecked(null)
      // the data arrives with the restarted sync; its forms would be empty
      // until then, so go to the list
      navigate({ to: '/data/projects' })
      void trackArrival(report, result.projects, result.projectRows)
    } catch (error) {
      setSyncPaused(false)
      backgroundTasks.error(taskId, (error as Error).message)
      await dropCheck()
      fail(error)
    }
  }

  return {
    checked,
    accounts,
    checkFile,
    dropCheck,
    readAccounts,
    runImport,
  }
}
