import { useState } from 'react'
import * as fluentUiReactComponents from '@fluentui/react-components'
const { Field, TagGroup, Tag } = fluentUiReactComponents
import { useParams } from '@tanstack/react-router'
import { usePGlite, useLiveQuery } from '@electric-sql/pglite-react'
import { useSetAtom } from 'jotai'

import { DropdownField } from './DropdownField.tsx'
import { uniqFieldsByName } from '../../../modules/fieldTableLabel.ts'
import { addOperationAtom } from '../../../store.ts'

interface Props {
  name: string
  label: string
  table: string
  fieldsTable: string
  id: string
  idField: string
  // the column holds a comma separated list (seeds may also write a jsonb
  // array or a postgres array literal) - see usePlacesNavData
  value: string | string[] | null | undefined
  from: string
}

type TagGroupProps = React.ComponentProps<typeof TagGroup>

const toArray = (value: Props['value']): string[] =>
  Array.isArray(value) ? value.map(String).filter(Boolean)
  : typeof value === 'string' ?
    value
      .replace(/^\{|\}$/g, '')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean)
  : []

export const FieldList = ({
  name,
  label,
  table,
  fieldsTable,
  id,
  idField,
  value,
}: Props) => {
  const valueArray = toArray(value)
  const { projectId } = useParams({ strict: false })
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const addOperation = useSetAtom(addOperationAtom)

  const db = usePGlite()
  const res = useLiveQuery(
    `
      SELECT name 
      FROM fields 
      WHERE project_id = $1 AND table_name = $2 
      ORDER BY table_name, label`,
    [projectId, fieldsTable],
  )
  const fieldNames = (res?.rows ?? []) as { name: string | null }[]
  const options = uniqFieldsByName(fieldNames)
    .map(({ name }) => name)
    .filter((name): name is string => !!name)
  const unusedOptions = options.filter((o) => !valueArray.includes(o))

  const save = async (next: string[]) => {
    const joined = next.length ? next.join(',') : null
    setSaving(true)
    try {
      const prevRes = await db.query<Record<string, unknown>>(
        `SELECT * FROM ${table} WHERE ${idField} = $1`,
        [id],
      )
      const prev = prevRes.rows[0]
      if (!prev) throw new Error(`Could not find ${table} row ${id}`)
      await db.query(`UPDATE ${table} SET ${name} = $1 WHERE ${idField} = $2`, [
        joined,
        id,
      ])
      addOperation({
        table,
        rowIdName: idField,
        rowId: id,
        operation: 'update',
        draft: { [name]: joined },
        prev,
      })
      setError(null)
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  const removeItem: TagGroupProps['onDismiss'] = (_e, { value: removed }) =>
    void save(valueArray.filter((v) => v !== removed))

  const onChange = ({
    value: next,
    previousValue,
  }: {
    value?: string
    previousValue?: string
  }) => {
    let val = [...valueArray]
    if (!next) {
      val = val.filter((v) => v !== previousValue)
    } else {
      // replace the previous value with the new value
      const index = val.findIndex((v) => v === previousValue)
      if (index !== -1) {
        val[index] = next
      } else {
        val.push(next)
      }
    }
    void save(val)
  }

  return (
    <Field
      label={label ?? '(no label provided)'}
      validationState={error ? 'error' : 'none'}
      validationMessage={
        error ?? <>
          <div>{`Add multiple items in the order you want ${fieldsTable} to be ordered.`}</div>
          <div>{`If no value is set, ${fieldsTable} are ordered by label.`}</div>
        </>
      }
    >
      <TagGroup onDismiss={removeItem}>
        {valueArray.map((value) => (
          <Tag
            key={value}
            dismissible
            disabled={saving}
            dismissIcon={{ 'aria-label': 'remove' }}
            value={value}
            secondaryText={
              !options.includes(value) ? 'not defined in fields' : undefined
            }
          >
            {value}
          </Tag>
        ))}
        {unusedOptions.length > 0 && (
          <DropdownField
            placeholder="Select an option"
            value={''}
            onChange={onChange}
            options={unusedOptions}
            disabled={saving}
          />
        )}
      </TagGroup>
    </Field>
  )
}
