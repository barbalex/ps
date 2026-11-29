import { useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { usePGlite } from '@electric-sql/pglite-react'
import { useSetAtom } from 'jotai'
import { useIntl } from 'react-intl'
import * as fluentUiReactComponents from '@fluentui/react-components'
import { MdDesignServices, MdEdit } from 'react-icons/md'

import { createFormDesign } from '../../../modules/createRows.ts'
import { useFormDesigns } from './useFormDesigns.ts'
import type { FormDesignRow } from './useFormDesignRow.ts'
import { addOperationAtom, addNotificationAtom } from '../../../store.ts'
import styles from './FormDesign.module.css'

const { Button, ToggleButton, Tooltip } = fluentUiReactComponents

/**
 * The design controls shown at the top of a form while the project is in
 * editing mode: create/edit the form design and toggle between the
 * auto-generated and the designed form (project-wide). The print button of
 * the designed form sits in the form header (useFormDesignPrintMenu).
 */
export const FormDesignToolbar = ({
  designRow,
  table,
  tableViewId,
  designing,
}: {
  designRow?: FormDesignRow
  table: string
  tableViewId?: string
  designing: boolean
}) => {
  const { projectId } = useParams({ strict: false })
  const navigate = useNavigate()
  const currentSearch = useSearch({ strict: false }) as Record<string, unknown>
  const db = usePGlite()
  const addOperation = useSetAtom(addOperationAtom)
  const addNotification = useSetAtom(addNotificationAtom)
  const { formatMessage } = useIntl()
  // loaded with the project's designs (FormDesignsProvider), so the toolbar
  // renders together with the form instead of popping in after it
  const { mayDesign: userMayDesign } = useFormDesigns()

  const openEditor = () =>
    navigate({ search: { ...currentSearch, formDesign: '1' } as never })

  // nothing to show outside editing mode, nor for users who may not design
  // (the print button of the designed form sits in the form header)
  if (!userMayDesign || !designing) return null

  const startDesigning = async () => {
    if (!projectId) return
    try {
      await createFormDesign({
        projectId,
        tableName: table,
        tableViewId,
      })
    } catch (error) {
      addNotification({
        intent: 'error',
        title: formatMessage({
          id: 'bFwXyQ',
          defaultMessage: 'Formular-Design konnte nicht erstellt werden',
        }),
        body: error instanceof Error ? error.message : String(error),
      })
      return
    }
    openEditor()
  }

  const onToggleActive = async () => {
    if (!designRow) return
    const value = !designRow.active
    const prevRes = await db.query(
      `SELECT * FROM form_designs WHERE form_design_id = $1`,
      [designRow.form_design_id],
    )
    const prev = (prevRes?.rows?.[0] ?? {}) as Record<string, unknown>
    try {
      await db.query(
        `UPDATE form_designs SET active = $1 WHERE form_design_id = $2`,
        [value, designRow.form_design_id],
      )
    } catch (error) {
      addNotification({
        intent: 'error',
        title: formatMessage({
          id: 'bFxYzR',
          defaultMessage: 'Formular-Design konnte nicht gespeichert werden',
        }),
        body: error instanceof Error ? error.message : String(error),
      })
      return
    }
    addOperation({
      table: 'form_designs',
      rowIdName: 'form_design_id',
      rowId: designRow.form_design_id,
      operation: 'update',
      draft: { active: value },
      prev,
    })
  }

  return (
    <div className={`${styles.toolbar} print-hide`}>
      {designRow ?
        <div className={styles.designGroup}>
          <Tooltip
            content={formatMessage({
              id: 'bFsTuM',
              defaultMessage:
                'Zwischen automatisch generiertem und eigenem Formular wechseln (für alle)',
            })}
            relationship="label"
          >
            <ToggleButton
              checked={designRow.active}
              onClick={onToggleActive}
            >
              {formatMessage({
                id: 'bFtUvN',
                defaultMessage: 'Eigenes Formular',
              })}
            </ToggleButton>
          </Tooltip>
          <Tooltip
            content={formatMessage({
              id: 'bFuVwO',
              defaultMessage: 'Formular gestalten',
            })}
            relationship="label"
          >
            <Button
              size="medium"
              icon={<MdEdit />}
              onClick={openEditor}
            />
          </Tooltip>
        </div>
      : <Button
          size="medium"
          icon={<MdDesignServices />}
          onClick={startDesigning}
        >
          {formatMessage({
            id: 'bFuVwO',
            defaultMessage: 'Formular gestalten',
          })}
        </Button>
      }
    </div>
  )
}
