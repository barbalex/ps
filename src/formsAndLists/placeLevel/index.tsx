import { useRef, useState } from 'react'
import { useParams } from '@tanstack/react-router'
import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useSetAtom, useAtom } from 'jotai'
import { useIntl } from 'react-intl'

import { getValueFromChange } from '../../modules/getValueFromChange.ts'
import { Header } from './Header.tsx'
import { PlaceLevelForm } from './Form.tsx'
import { Loading } from '../../components/shared/Loading.tsx'
import { NotFound } from '../../components/NotFound.tsx'
import { addOperationAtom, designingAtom } from '../../store.ts'
import type PlaceLevels from '../../models/public/PlaceLevels.ts'

import '../../form.css'
import type { FieldChangeData } from '../../components/shared/fieldChange.ts'

export const PlaceLevel = () => {
  const { placeLevelId } = useParams({ strict: false })
  const addOperation = useSetAtom(addOperationAtom)
  useAtom(designingAtom)
  const { formatMessage } = useIntl()

  const [validations, setValidations] = useState<
    Record<string, { state: 'error'; message: string }>
  >({})

  const autoFocusRef = useRef<HTMLInputElement>(null)

  const db = usePGlite()
  const res = useLiveQuery(
    `SELECT * FROM place_levels WHERE place_level_id = $1`,
    [placeLevelId],
  )
  const row: PlaceLevels | undefined = res?.rows?.[0] as PlaceLevels | undefined

  const onChange = async (
    e: React.ChangeEvent<HTMLElement>,
    data?: FieldChangeData,
  ) => {
    const { name, value } = getValueFromChange(e, data)
    await updateField(name, value)
  }

  const updateField = async (name: string, value: unknown) => {
    // only change if value has changed: maybe only focus entered and left
    if ((row as unknown as Record<string, unknown>)[name] === value) return

    // filtered view toggles update the table_views jsonb map
    if (name.startsWith('table_view_')) {
      const tableViewId = name.substring('table_view_'.length)
      const currentMap = (row?.table_views ?? {}) as Record<string, boolean>
      const newMap = { ...currentMap, [tableViewId]: value === true }
      await db.query(
        `UPDATE place_levels SET table_views = $1 WHERE place_level_id = $2`,
        [newMap, placeLevelId],
      )
      addOperation({
        table: 'place_levels',
        rowIdName: 'place_level_id',
        rowId: placeLevelId,
        operation: 'update',
        draft: { table_views: newMap },
        prev: { ...row },
      })
      return
    }

    try {
      await db.query(
        `UPDATE place_levels SET ${name} = $1 WHERE place_level_id = $2`,
        [value, placeLevelId],
      )
    } catch (error) {
      setValidations((prev) => ({
        ...prev,
        [name]: {
          state: 'error',
          message: error instanceof Error ? error.message : String(error),
        },
      }))
      return
    }
    setValidations((prev) => {
      const { [name]: _, ...rest } = prev
      return rest
    })
    addOperation({
      table: 'place_levels',
      rowIdName: 'place_level_id',
      rowId: placeLevelId,
      operation: 'update',
      draft: { [name]: value },
      prev: { ...row },
    })
    // NOTE: own vector-layer labels are derived from place_levels at render time,
    // so renaming a place level updates them automatically — no write needed here.
  }

  if (!res) return <Loading />

  if (!row) {
    return (
      <NotFound
        table={formatMessage({ id: 'Lf+2pw', defaultMessage: 'Ort-Stufe' })}
        id={placeLevelId}
      />
    )
  }

  // console.log('place level', row)

  return (
    <div className="form-outer-container">
      <Header
        autoFocusRef={autoFocusRef as React.RefObject<HTMLInputElement>}
      />
      <div className="form-container">
        <PlaceLevelForm
          row={row}
          onChange={onChange}
          onChangeLabelRecipe={(value) => updateField('label_recipe', value)}
          validations={validations}
          autoFocusRef={autoFocusRef}
        />
      </div>
    </div>
  )
}
