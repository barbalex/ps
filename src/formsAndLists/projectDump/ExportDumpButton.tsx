import { useState } from 'react'
import * as fluentUiReactComponents from '@fluentui/react-components'
const {
  Button,
  Menu,
  MenuTrigger,
  MenuPopover,
  MenuList,
  MenuGroupHeader,
  MenuItem,
  Spinner,
} = fluentUiReactComponents
import { MdFileDownload } from 'react-icons/md'
import { useAtomValue, useSetAtom } from 'jotai'
import { usePGlite } from '@electric-sql/pglite-react'
import { useIntl } from 'react-intl'
import { saveAs } from 'file-saver'

import {
  addNotificationAtom,
  onlineAtom,
  postgrestClientAtom,
  userIdAtom,
} from '../../store.ts'
import { readMapPreferencesForExport } from '../../modules/mapPreferencesExport.ts'
import {
  buildProjectDump,
  safeFileName,
  saveProjectDump,
} from '../../modules/projectDump/exportProjectDump.ts'

type Props = { projectId: string }

export const ExportDumpButton = ({ projectId }: Props) => {
  const { formatMessage } = useIntl()
  const db = usePGlite()
  const userId = useAtomValue(userIdAtom)
  const client = useAtomValue(postgrestClientAtom)
  const online = useAtomValue(onlineAtom)
  const addNotification = useSetAtom(addNotificationAtom)
  const [exporting, setExporting] = useState(false)

  const sqlTitle = formatMessage({
    id: 'pdExportTitle',
    defaultMessage: 'SQL-Dumpdatei',
  })

  const title = formatMessage({
    id: 'pdFormatMenu',
    defaultMessage: 'Projekt exportieren',
  })
  const onClick = async (format: 'sql' | 'sqlite' | 'gpkg') => {
    setExporting(true)
    try {
      if (online && !userId) throw new Error('No signed-in user for map export')
      const mapPreferences =
        online && userId ?
          await readMapPreferencesForExport(client, userId, [projectId])
        : []
      let result: { rowCount: number; tableCount: number }
      if (format !== 'sql') {
        const { buildProjectSqlite } =
          await import('../../modules/projectDump/exportProjectSqlite.ts')
        const snapshot = await buildProjectSqlite(
          db,
          projectId,
          format,
          mapPreferences,
        )
        saveAs(
          snapshot.blob,
          `${safeFileName(snapshot.projectName ?? 'project')}_${new Date().toISOString().slice(0, 10)}.${format}`,
        )
        if (snapshot.missingReferences)
          addNotification({
            intent: 'warning',
            title,
            body: formatMessage(
              {
                id: 'pdMissingReferences',
                defaultMessage:
                  '{count} Verweise zeigen auf Datensätze ausserhalb dieses lokalen Exports.',
              },
              { count: snapshot.missingReferences },
            ),
          })
        result = snapshot
      } else {
        const dump = await buildProjectDump(
          db,
          projectId,
          undefined,
          mapPreferences,
        )
        if (!(await saveProjectDump(dump.parts, dump.projectName))) return
        result = dump
      }
      if (!online) {
        addNotification({
          title,
          body: formatMessage({
            id: 'pdMapPreferencesOmitted',
            defaultMessage:
              'The export was created offline; server-only map preferences were not included.',
          }),
          intent: 'warning',
        })
      }
      addNotification({
        title,
        body: formatMessage(
          {
            id: 'pdExportDone',
            defaultMessage:
              '{count} Zeilen aus {tables} Tabellen exportiert (die lokal synchronisierten Daten).',
          },
          { count: result.rowCount, tables: result.tableCount },
        ),
        intent: 'success',
        duration: 10000,
      })
    } catch (error) {
      console.error('ExportDumpButton:', error)
      addNotification({
        title: formatMessage({
          id: 'pdExportError',
          defaultMessage: 'Export fehlgeschlagen',
        }),
        body: (error as Error).message,
        intent: 'error',
        duration: 15000,
      })
    } finally {
      setExporting(false)
    }
  }

  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <Button
          aria-label={title}
          title={title}
          size="medium"
          icon={exporting ? <Spinner size="tiny" /> : <MdFileDownload />}
          disabled={exporting}
        />
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuGroupHeader>
            {formatMessage({
              id: 'pdExportTo',
              defaultMessage: 'Exportieren nach:',
            })}
          </MenuGroupHeader>
          {/* only the SQL file comes back through the project import */}
          <MenuItem
            onClick={() => void onClick('sql')}
            secondaryContent={formatMessage({
              id: 'pdFormatImportable',
              defaultMessage: 'Kann wieder importiert werden',
            })}
          >
            {sqlTitle}
          </MenuItem>
          <MenuItem
            onClick={() => void onClick('sqlite')}
            secondaryContent={formatMessage({
              id: 'pdFormatSnapshot',
              defaultMessage:
                'Für andere Programme, kann nicht importiert werden',
            })}
          >
            SQLite (.sqlite)
          </MenuItem>
          <MenuItem
            onClick={() => void onClick('gpkg')}
            secondaryContent={formatMessage({
              id: 'pdFormatSnapshot',
              defaultMessage:
                'Für andere Programme, kann nicht importiert werden',
            })}
          >
            GeoPackage (.gpkg)
          </MenuItem>
        </MenuList>
      </MenuPopover>
    </Menu>
  )
}
