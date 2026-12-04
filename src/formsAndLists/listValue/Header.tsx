import { useParams, useNavigate } from '@tanstack/react-router'
import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useRef, useEffect } from 'react'
import { useIntl } from 'react-intl'

import { createListValue } from '../../modules/createRows.ts'
import { FormHeader } from '../../components/FormHeader/index.tsx'
import { HistoryToggleButton } from '../../components/shared/HistoryCompare/HistoryToggleButton.tsx'
import { useRequestRowDelete } from '../../modules/deleteRow.ts'

export const Header = ({ autoFocusRef }: { autoFocusRef?: React.RefObject<HTMLInputElement | null> }) => {
  const { projectId, listId, listValueId } = useParams({ strict: false })
  const navigate = useNavigate()
  const requestDelete = useRequestRowDelete()
  const { formatMessage } = useIntl()

  const db = usePGlite()

  // Keep a ref to the current listValueId so it's always fresh in callbacks
  // without this users can only click toNext or toPrevious once
  const listValueIdRef = useRef(listValueId)
  useEffect(() => {
    listValueIdRef.current = listValueId
  }, [listValueId])

  const countRes = useLiveQuery(
    `SELECT COUNT(*) as count FROM list_values WHERE list_id = '${listId}'`,
  )
  const rowCount = Number(countRes?.rows?.[0]?.count ?? 2)

  const addRow = async () => {
    const id = await createListValue({ listId: listId! })
    console.log('New list value id:', id)
    if (!id) return
    navigate({
      to: `../${id}`,
      params: (prev) => ({ ...prev, listValueId: id }),
    })
    autoFocusRef?.current?.focus()
  }

  const deleteRow = () =>
    requestDelete({
      table: 'list_values',
      rowIdName: 'list_value_id',
      rowId: listValueId!,
      navigateTo: '..',
    })

  const toNext = async () => {
    try {
      const res = await db.query(
        `SELECT list_value_id FROM list_values WHERE list_id = $1 ORDER BY sort NULLS LAST, label, list_value_id`,
        [listId],
      )
      const listValues = res?.rows as { list_value_id: string }[]
      const len = listValues.length
      const index = listValues.findIndex(
        (p) => p.list_value_id === listValueIdRef.current,
      )
      const next = listValues[(index + 1) % len]
      navigate({
        to: `../${next.list_value_id}`,
        params: (prev) => ({ ...prev, listValueId: next.list_value_id }),
      })
    } catch (error) {
      console.error(error)
    }
  }

  const toPrevious = async () => {
    try {
      const res = await db.query(
        `SELECT list_value_id FROM list_values WHERE list_id = $1 ORDER BY sort NULLS LAST, label, list_value_id`,
        [listId],
      )
      const listValues = res?.rows as { list_value_id: string }[]
      const len = listValues.length
      const index = listValues.findIndex(
        (p) => p.list_value_id === listValueIdRef.current,
      )
      const previous = listValues[(index + len - 1) % len]
      navigate({
        to: `../${previous.list_value_id}`,
        params: (prev) => ({ ...prev, listValueId: previous.list_value_id }),
      })
    } catch (error) {
      console.error(error)
    }
  }

  const basePath = `/data/projects/${projectId}/lists/${listId}/values/${listValueId}`

  return (
    <FormHeader
      title={formatMessage({ id: 'QMOyrE', defaultMessage: 'Listen-Wert' })}
      addRow={addRow}
      deleteRow={deleteRow}
      toNext={toNext}
      toPrevious={toPrevious}
      toNextDisabled={rowCount <= 1}
      toPreviousDisabled={rowCount <= 1}
      tableName="list value"
      siblings={
        <HistoryToggleButton
          historiesPath={`${basePath}/histories`}
          formPath={basePath}
          historyTable="list_values_history"
          rowIdField="list_value_id"
          rowId={listValueId}
        />
      }
    />
  )
}
