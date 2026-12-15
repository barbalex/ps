import { useState } from 'react'
import * as fluentUiReactComponents from '@fluentui/react-components'
const { Button } = fluentUiReactComponents
import { MdFileUpload } from 'react-icons/md'
import { useAtomValue } from 'jotai'
import { FormattedMessage } from 'react-intl'

import { onlineAtom, userIdAtom } from '../../store.ts'
import { ImportDumpDialog } from '../projectDump/ImportDumpDialog.tsx'
import { ImportUserDumpDialog } from './ImportUserDumpDialog.tsx'
import { useImportUserDump } from './useImportUserDump.ts'

// the import uploads to the server (nothing is written locally), so the
// button only exists while online
export const ImportUserDumpButton = () => {
  const online = useAtomValue(onlineAtom)
  const userId = useAtomValue(userIdAtom)
  const [choosing, setChoosing] = useState(false)
  const { checked, accounts, checkFile, dropCheck, readAccounts, runImport } =
    useImportUserDump()

  if (!online) return null

  return (
    <>
      <Button
        size="medium"
        icon={<MdFileUpload />}
        onClick={() => setChoosing(true)}
      >
        <FormattedMessage
          id="udImportTitle"
          defaultMessage="Daten importieren"
        />
      </Button>
      <ImportDumpDialog
        open={choosing}
        onClose={() => setChoosing(false)}
        onFileSelected={(file) => void checkFile(file)}
        title={
          <FormattedMessage
            id="udImportFileTitle"
            defaultMessage="Aus SQL-Datei importieren"
          />
        }
        description={
          <FormattedMessage
            id="udImportFileDesc"
            defaultMessage="Die Datei muss ein mit dieser App exportierter Datenexport sein (.sql). Was sie enthält und was daraus wird, wird vor dem Import angezeigt."
          />
        }
        hint={
          <FormattedMessage
            id="pdImportOffline"
            defaultMessage="Der Import benötigt eine Verbindung zum Server."
          />
        }
      />
      {checked && (
        <ImportUserDumpDialog
          checked={checked}
          accounts={accounts}
          userId={userId}
          onAccountMade={() => void readAccounts()}
          onImport={(accountId) => void runImport(accountId)}
          onClose={() => void dropCheck()}
        />
      )}
    </>
  )
}
