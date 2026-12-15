import { useRef, useState, type ReactNode } from 'react'
import * as fluentUiReactComponents from '@fluentui/react-components'
const {
  Dialog,
  DialogSurface,
  DialogTitle,
  DialogContent,
  DialogBody,
  DialogActions,
  Button,
} = fluentUiReactComponents
import { useIntl } from 'react-intl'

import styles from './ImportDumpDialog.module.css'

interface Props {
  open: boolean
  onClose: () => void
  onFileSelected: (file: File) => void
  /** another import's words; the project dump's where left out */
  title?: ReactNode
  description?: ReactNode
  /** the project dump's hint where left out; none at all: null */
  hint?: ReactNode | null
}

const projectHint = {
  id: 'pdImportHint',
  defaultMessage:
    'Ein Projekt mit derselben ID darf noch nicht existieren. Der Import benötigt eine Verbindung zum Server.',
}

export const ImportDumpDialog = ({
  open,
  onClose,
  onFileSelected,
  title,
  description,
  hint,
}: Props) => {
  const { formatMessage } = useIntl()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [isDragging, setIsDragging] = useState(false)
  const shownHint = hint === undefined ? formatMessage(projectHint) : hint

  const handleFile = (file: File | undefined) => {
    if (!file) return
    onFileSelected(file)
    onClose()
  }

  const onClickDropZone = () => {
    fileInputRef.current?.click()
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const onDragEnter = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(true)
  }
  const onDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)
  }
  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)
    handleFile(e.dataTransfer.files?.[0])
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(_e, data) => {
        if (!data.open) onClose()
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>
            {title ??
              formatMessage({
                id: 'pdImportTitle',
                defaultMessage: 'Aus SQL-Dumpdatei importieren',
              })}
          </DialogTitle>
          <DialogContent>
            <p className={styles.description}>
              {description ??
                formatMessage({
                  id: 'pdImportDesc',
                  defaultMessage:
                    'Die Datei muss ein mit dieser App exportierter Projekt-Dump sein (.sql). Das Projekt wird mit seinen ursprünglichen IDs auf den Server geladen und dem gewählten Konto zugeordnet. Zugriffsrechte werden nicht übernommen: Sie werden Eigentümer:in. Prüfungen werden ebenfalls nicht übernommen: Geprüfte Datensätze gelten danach als zu prüfen.',
                })}
            </p>
            {shownHint !== null && (
              <p className={styles.description}>{shownHint}</p>
            )}
            <input
              type="file"
              accept=".sql"
              ref={fileInputRef}
              className={styles.hiddenInput}
              onChange={(e) => handleFile(e.target.files?.[0])}
            />
            <div
              className={`${styles.dropZone} ${isDragging ? styles.dragging : ''}`}
              onClick={onClickDropZone}
              onDragEnter={onDragEnter}
              onDragLeave={onDragLeave}
              onDragOver={onDragOver}
              onDrop={onDrop}
            >
              {formatMessage({
                id: 'lVImportDrop',
                defaultMessage: 'Datei hier ablegen oder klicken zum Auswählen',
              })}
            </div>
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={onClose}>
              {formatMessage({ id: 'ZSShqa', defaultMessage: 'Abbrechen' })}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  )
}
