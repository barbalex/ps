import { useSetAtom } from 'jotai'
import { useIntl } from 'react-intl'

import { addNotificationAtom } from '../store.ts'
import { ExportBypassError } from './validatedOnly.ts'

/** tells the user why an export did not download */
export const useNotifyExportError = () => {
  const { formatMessage } = useIntl()
  const addNotification = useSetAtom(addNotificationAtom)

  return (error: unknown) => {
    console.error('Error running export:', error)
    if (error instanceof ExportBypassError) {
      return addNotification({
        intent: 'error',
        duration: 30000,
        title: formatMessage({
          id: 'exportsRun.bypassTitle',
          defaultMessage: 'Export nicht ausgeführt',
        }),
        body: formatMessage(
          {
            id: 'exportsRun.bypassBody',
            defaultMessage:
              'Dieses Export-SQL liest {tables} an der Einschränkung vorbei: mit Schemanamen (public.…), über eine View oder eine Funktion. «Nur validierte Datensätze» und «Aktuellen Filter anwenden» würden darum nicht greifen. Schreibe die Tabellennamen ohne «public.».',
          },
          { tables: error.tables.join(', ') },
        ),
      })
    }
    addNotification({
      intent: 'error',
      duration: 30000,
      title: formatMessage({
        id: 'exportsRun.failedTitle',
        defaultMessage: 'Export fehlgeschlagen',
      }),
      body: error instanceof Error ? error.message : String(error),
    })
  }
}
