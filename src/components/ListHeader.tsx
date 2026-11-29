import type { ComponentProps, FC, ReactNode } from 'react'
import { FaTimes, FaTrash } from 'react-icons/fa'
import { Checkbox, Tooltip } from '@fluentui/react-components'
import { useIntl } from 'react-intl'

import type { RowSelection } from '../modules/useRowSelection.ts'
import { Delete } from './FormMenu/Delete.tsx'
import { FormMenu } from './FormMenu/index.tsx'
import { MenuBar as MenuBarComponent } from './MenuBar/index.tsx'
import { TooltipButton } from './shared/TooltipButton.tsx'
import { SectionDescription } from './shared/SectionDescription.tsx'
import styles from './ListHeader.module.css'

// MenuBar's props are still untyped upstream
const MenuBar = MenuBarComponent as FC<
  Partial<ComponentProps<typeof MenuBarComponent>>
>

interface Props {
  label: string
  nameSingular: string
  description?: string
  addRow?: () => void
  addRowDisabled?: boolean
  addRowDisabledReason?: string
  deleteRow?: () => void
  deleteRowDisabled?: boolean
  deleteLabel?: string
  deleteConfirmLabel?: string
  menus?: ReactNode
  info?: unknown
  hideTitle?: boolean
  // desktop bulk delete: while rows are selected the header turns into the
  // selection bar (see modules/useRowSelection.ts)
  selection?: RowSelection
}

// replaces the header while rows are selected: select all, delete the
// selection (behind the same confirm menu the form header uses), clear
const SelectionBar: FC<{ selection: RowSelection }> = ({ selection }) => {
  const { formatMessage } = useIntl()
  const selectAllLabel = formatMessage({
    id: 'selectAll',
    defaultMessage: 'Alle auswählen',
  })
  // what gets deleted, by count ("3 Einträge")
  const rowsLabel = formatMessage(
    {
      id: 'deleteRowsCount',
      defaultMessage: '{count, plural, one {# Eintrag} other {# Einträge}}',
    },
    { count: selection.count },
  )

  return (
    <>
      <div className={styles.selection}>
        <Tooltip content={selectAllLabel} relationship="label">
          <Checkbox
            checked={selection.allSelected ? true : 'mixed'}
            onChange={selection.toggleAll}
            aria-label={selectAllLabel}
          />
        </Tooltip>
        <h1>
          {formatMessage(
            { id: 'selectionCount', defaultMessage: '{count} ausgewählt' },
            { count: selection.count },
          )}
        </h1>
      </div>
      <MenuBar collapseOffset={20}>
        <Delete
          deleteRow={selection.deleteSelected}
          icon={<FaTrash />}
          deleteLabel={formatMessage(
            { id: 'deleteRowsLabel', defaultMessage: '{name} löschen' },
            { name: rowsLabel },
          )}
          deleteConfirmLabel={formatMessage(
            { id: 'deleteRowsConfirm', defaultMessage: '{name} löschen?' },
            { name: rowsLabel },
          )}
        />
        <TooltipButton
          icon={<FaTimes />}
          label={formatMessage({
            id: 'selectionClear',
            defaultMessage: 'Auswahl aufheben',
          })}
          onClick={selection.clear}
        />
      </MenuBar>
    </>
  )
}

// this is the version of ListViewHeader that is used with used...NavData hooks
export const ListHeader = ({
  label,
  nameSingular,
  description,
  addRow,
  addRowDisabled,
  addRowDisabledReason,
  deleteRow,
  deleteRowDisabled,
  deleteLabel,
  deleteConfirmLabel,
  menus,
  info,
  hideTitle = false,
  selection,
}: Props) => (
  <>
    <div className="list-view-header">
      {selection && selection.count > 0 ? (
        <SelectionBar selection={selection} />
      ) : (
        <>
          {!hideTitle && <h1>{label}</h1>}
          <FormMenu
            addRow={addRow}
            addRowDisabled={addRowDisabled}
            addRowDisabledReason={addRowDisabledReason}
            deleteRow={deleteRow}
            deleteRowDisabled={deleteRowDisabled}
            deleteLabel={deleteLabel}
            deleteConfirmLabel={deleteConfirmLabel}
            nameSingular={nameSingular}
            siblings={menus}
          />
        </>
      )}
    </div>
    {description && (
      <div className={styles.descriptionWrapper}>
        <SectionDescription>{description}</SectionDescription>
      </div>
    )}
    {info && info}
  </>
)
