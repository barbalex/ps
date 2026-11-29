import type { ReactNode } from 'react'

import { FormMenu } from '../FormMenu/index.tsx'
import { useFormDesignPrintMenu } from '../shared/FormDesign/FormDesignPrintMenu.tsx'
import { SectionDescription } from '../shared/SectionDescription.tsx'
import styles from './index.module.css'

interface Props {
  title?: ReactNode
  description?: ReactNode
  addRow?: () => void
  addRowDisabled?: boolean
  addRowDisabledReason?: string
  deleteRow?: () => void
  toNext?: () => void
  toPrevious?: () => void
  toNextDisabled?: boolean
  toPreviousDisabled?: boolean
  tableName?: string
  siblings?: ReactNode
  /** the table of the form below the header: an active custom form puts
   * its print controls here */
  formDesignTable?: string
}

export const FormHeader = ({
  title,
  description,
  addRow,
  addRowDisabled,
  addRowDisabledReason,
  deleteRow,
  toNext,
  toPrevious,
  toNextDisabled,
  toPreviousDisabled,
  tableName,
  siblings,
  formDesignTable,
}: Props) => {
  // the print controls of a custom form lead the header's actions; while
  // the print view shows, they take the place of the other actions
  const { printView, printMenu } = useFormDesignPrintMenu(formDesignTable)
  const actions =
    printView ? printMenu
    : printMenu || siblings ?
      <>
        {printMenu}
        {siblings}
      </>
    : undefined

  return (
    <>
      <div className="form-header">
        <h1 className={styles.title}>{title}</h1>
        {(addRow || deleteRow || toNext || toPrevious || actions) && (
          <FormMenu
            addRow={addRow}
            addRowDisabled={addRowDisabled}
            addRowDisabledReason={addRowDisabledReason}
            deleteRow={deleteRow}
            toNext={toNext}
            toPrevious={toPrevious}
            toNextDisabled={toNextDisabled}
            toPreviousDisabled={toPreviousDisabled}
            nameSingular={tableName}
            siblings={actions}
          />
        )}
      </div>
      {!!description && (
        <div className={styles.descriptionWrapper}>
          <SectionDescription>{description}</SectionDescription>
        </div>
      )}
    </>
  )
}
