import { useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { useIntl } from 'react-intl'
import * as fluentUiReactComponents from '@fluentui/react-components'
import { ArrowLeftRegular, PrintRegular } from '@fluentui/react-icons'

import { useFormDesignRow } from './useFormDesignRow.ts'

const { Button, Tooltip } = fluentUiReactComponents

const NO_PRINT_CONTROLS = { printView: false, printMenu: null }

/**
 * The print controls of a custom form, for the header of its form: the
 * button opening the print view and — while it shows — Back and Print
 * instead of the header's other actions, as the report forms do. Nothing
 * where no active design applies to the table, and while the design editor
 * is open: it takes the place of the form and of its print view.
 *
 * Pass a table only where the form follows the header — lists and history
 * comparisons render the same header without it.
 */
export const useFormDesignPrintMenu = (table?: string) => {
  const { projectId, tableViewId } = useParams({ strict: false })
  const currentSearch = useSearch({ strict: false }) as {
    formDesign?: string
    formPrint?: string
  }
  const navigate = useNavigate()
  const { formatMessage } = useIntl()
  const { row: designRow } = useFormDesignRow({
    projectId,
    table: table ?? '',
    tableViewId,
  })

  if (!table || !designRow?.active || currentSearch.formDesign) {
    return NO_PRINT_CONTROLS
  }

  const printView = !!currentSearch.formPrint

  const openPrint = () =>
    navigate({ search: { ...currentSearch, formPrint: '1' } as never })

  const closePrint = () => {
    const { formPrint: _, ...rest } = currentSearch
    navigate({ search: rest as never })
  }

  const printMenu =
    printView ?
      <>
        <Tooltip
          content={formatMessage({ id: 'bFyZsS', defaultMessage: 'Zurück' })}
          relationship="label"
        >
          <Button
            size="medium"
            icon={<ArrowLeftRegular />}
            onClick={closePrint}
          />
        </Tooltip>
        <Tooltip
          content={formatMessage({ id: 'bFzAtT', defaultMessage: 'Drucken' })}
          relationship="label"
        >
          <Button
            size="medium"
            icon={<PrintRegular />}
            onClick={() => window.print()}
          />
        </Tooltip>
      </>
    : <Tooltip
        content={formatMessage({
          id: 'bFvWxP',
          defaultMessage: 'Formular drucken',
        })}
        relationship="label"
      >
        <Button
          size="medium"
          icon={<PrintRegular />}
          onClick={openPrint}
        />
      </Tooltip>

  return { printView, printMenu }
}
