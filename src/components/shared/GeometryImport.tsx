import { useState } from 'react'
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
} from '@fluentui/react-components'
import { useIntl } from 'react-intl'

import type { GeometryTarget } from '../../modules/importOwnGeometries.ts'
import { GisUpload } from './GisUpload.tsx'

export function GeometryImportDialog({
  target,
  close,
  label,
}: {
  target: GeometryTarget
  close: () => void
  label?: string
}) {
  const { formatMessage } = useIntl()
  const [busy, setBusy] = useState(false)
  return (
    <Dialog
      open
      onOpenChange={(_, d) => {
        if (!d.open && !busy) close()
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>
            {formatMessage({
              id: 'geometryImport',
              defaultMessage: 'Geometrien importieren',
            })}
            {label && `: ${label}`}
          </DialogTitle>
          <DialogContent>
            <p>
              {'rowIds' in target ?
                formatMessage({
                  id: 'geometryImportList',
                  defaultMessage:
                    'Jede UUID muss zu einem Objekt der gewählten Tabelle oder Ansicht in diesem Bereich gehören. Bei einem Fehler wird nichts geändert.',
                })
              : formatMessage({
                  id: 'geometryImportObject',
                  defaultMessage:
                    'Alle Geometrien der gewählten Ebenen werden gemeinsam in dieses Objekt importiert.',
                })
              }
            </p>
            <GisUpload
              target={target}
              onBusy={setBusy}
            />
          </DialogContent>
          <DialogActions>
            <Button
              disabled={busy}
              onClick={close}
            >
              {formatMessage({
                id: 'qcsResultDialog.close',
                defaultMessage: 'Schliessen',
              })}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
