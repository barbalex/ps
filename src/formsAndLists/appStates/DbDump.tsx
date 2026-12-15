import { useState } from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import * as fluentUiReactComponents from '@fluentui/react-components'
const {
  Button,
  Menu,
  MenuGroupHeader,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Spinner,
} = fluentUiReactComponents
import { MdFileDownload } from 'react-icons/md'
import { usePGlite } from '@electric-sql/pglite-react'
import { useIntl } from 'react-intl'

import {
  addNotificationAtom,
  onlineAtom,
  postgrestClientAtom,
} from '../../store.ts'
import { readOwnedMapPreferencesForExport } from '../../modules/mapPreferencesExport.ts'
import { dumpOwnedDataSql } from '../../modules/userDump/exportUserSql.ts'

type Props = {
  activeUserId: string | null | undefined
  viewedUserId: string | null | undefined
}

const downloadFile = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.style.display = 'none'
  link.href = url
  link.setAttribute('download', filename)
  document.body.appendChild(link)
  link.click()
  setTimeout(() => {
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }, 200)
}

export const DbDump = ({ activeUserId, viewedUserId }: Props) => {
  const db = usePGlite()
  const { formatMessage } = useIntl()
  const client = useAtomValue(postgrestClientAtom)
  const online = useAtomValue(onlineAtom)
  const addNotification = useSetAtom(addNotificationAtom)

  const [exporting, setExporting] = useState(false)

  const isOwnProfile =
    !!activeUserId && !!viewedUserId && activeUserId === viewedUserId

  // both formats hold the same rows: the user's own data (ownedData.ts)
  const onClick = async (format: 'sql' | 'sqlite') => {
    if (!isOwnProfile || !activeUserId) return
    setExporting(true)
    try {
      const mapPreferences =
        online ?
          await readOwnedMapPreferencesForExport(db, client, activeUserId)
        : []
      if (format === 'sqlite') {
        const { buildUserSqlite } =
          await import('../../modules/userDump/exportUserSqlite.ts')
        const snapshot = await buildUserSqlite(db, activeUserId, mapPreferences)
        downloadFile(snapshot.blob, 'arten-foerdern-owned.sqlite')
        if (snapshot.missingReferences)
          addNotification({
            intent: 'warning',
            title: formatMessage({
              id: 'dbDump.download',
              defaultMessage: 'Alle Daten herunterladen',
            }),
            body: formatMessage(
              {
                id: 'pdMissingReferences',
                defaultMessage:
                  '{count} Verweise zeigen auf Datensätze ausserhalb dieses lokalen Exports.',
              },
              { count: snapshot.missingReferences },
            ),
          })
      } else {
        const sql = await dumpOwnedDataSql(db, activeUserId, mapPreferences)
        downloadFile(
          new Blob([sql], { type: 'application/sql' }),
          'arten-foerdern-owned.sql',
        )
      }
      if (!online) {
        addNotification({
          title: formatMessage({
            id: 'dbDump.download',
            defaultMessage: 'Download all data',
          }),
          body: formatMessage({
            id: 'pdMapPreferencesOmitted',
            defaultMessage:
              'The export was created offline; server-only map preferences were not included.',
          }),
          intent: 'warning',
        })
      }
    } catch (error) {
      addNotification({
        intent: 'error',
        title: formatMessage({
          id: 'dbDump.failedTitle',
          defaultMessage: 'Export failed',
        }),
        body: formatMessage({
          id: 'dbDump.failedBody',
          defaultMessage:
            'Your data export could not be created. Please try again.',
        }),
      })
      console.error('Could not export owned data:', error)
    } finally {
      setExporting(false)
    }
  }

  if (!isOwnProfile) return null

  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <Button
          size="medium"
          icon={exporting ? <Spinner size="tiny" /> : <MdFileDownload />}
          disabled={exporting}
        >
          <div>
            {exporting ?
              formatMessage({
                id: 'dbDump.downloading',
                defaultMessage: 'Alle Daten werden heruntergeladen...',
              })
            : formatMessage({
                id: 'dbDump.download',
                defaultMessage: 'Alle Daten herunterladen',
              })
            }
          </div>
        </Button>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuGroupHeader>
            {formatMessage({
              id: 'pdExportTo',
              defaultMessage: 'Exportieren nach:',
            })}
          </MenuGroupHeader>
          {/* only the SQL file comes back through "Daten importieren" */}
          <MenuItem
            onClick={() => void onClick('sql')}
            secondaryContent={formatMessage({
              id: 'pdFormatImportable',
              defaultMessage: 'Kann wieder importiert werden',
            })}
          >
            {formatMessage({
              id: 'dbDump.formatSql',
              defaultMessage: 'SQL-Datei (.sql)',
            })}
          </MenuItem>
          <MenuItem
            onClick={() => void onClick('sqlite')}
            secondaryContent={formatMessage({
              id: 'pdFormatSnapshot',
              defaultMessage:
                'Für andere Programme, kann nicht importiert werden',
            })}
          >
            {formatMessage({
              id: 'dbDump.formatSqlite',
              defaultMessage: 'SQLite-Datenbank (.sqlite)',
            })}
          </MenuItem>
        </MenuList>
      </MenuPopover>
    </Menu>
  )
}
