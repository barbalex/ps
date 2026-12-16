import { useId } from 'react'
import { Button, Caption1, Select } from '@fluentui/react-components'
import { useIntl } from 'react-intl'

import {
  parseRowOrder,
  serializeRowOrder,
  type OrderField,
} from '../../modules/rowOrder.ts'
import type { FieldChangeHandler } from './fieldChange.ts'
import styles from './RowOrderEditor.module.css'

type Props = {
  options: string[][]
  value: string | null
  /** the order that applies where nothing is designed here: the project's */
  inherited?: string | null
  /** what an empty selection means where nothing is inherited; default: the row label */
  emptyHint?: string
  /** the column the designed order is written to */
  name?: string
  onChange: FieldChangeHandler
  validation?: { state: 'error'; message: string }
}

// An inherited order in the designer's words: each field's name and direction
const describeRowOrder = (raw: string, names: Map<string, string>) => {
  const fields = parseRowOrder(raw).map(
    ({ field, descending }) =>
      `${names.get(field) ?? field.replace(/^(column|data):/, '')} ${descending ? '↓' : '↑'}`,
  )
  return fields.length ? fields.join(', ') : raw
}

export const RowOrderEditor = ({
  options,
  value,
  inherited,
  emptyHint,
  name = 'order_by',
  onChange,
  validation,
}: Props) => {
  const { formatMessage } = useIntl()
  const hintId = useId()
  const fields = parseRowOrder(value)
  const save = (next: OrderField[]) =>
    onChange({ target: { name, type: 'change' } } as never, {
      value: serializeRowOrder(next),
    })
  const move = (index: number, offset: number) => {
    const next = [...fields]
    ;[next[index], next[index + offset]] = [next[index + offset], next[index]]
    save(next)
  }
  const names = new Map(options.map(([key, name]) => [key, name]))
  const add = formatMessage({ id: 'lWQzTz', defaultMessage: 'Feld hinzufügen' })
  return (
    <fieldset
      className={styles.group}
      aria-describedby={hintId}
    >
      <legend>
        {formatMessage({
          id: 'rowOrderTitle',
          defaultMessage: 'Zeilen sortieren nach',
        })}
      </legend>
      <div>
        <ol className={styles.fields}>
          {fields.map(({ field, descending }, index) => (
            <li key={`${field}:${index}`}>
              <span>
                {names.get(field) ?? field.replace(/^(column|data):/, '')}
              </span>{' '}
              <Select
                aria-label={formatMessage({
                  id: 'rowOrderDirection',
                  defaultMessage: 'Sortierrichtung',
                })}
                value={descending ? 'desc' : 'asc'}
                onChange={(_, { value }) =>
                  save(
                    fields.map((entry, i) =>
                      i === index ?
                        { field, descending: value === 'desc' }
                      : entry,
                    ),
                  )
                }
              >
                <option value="asc">
                  {formatMessage({
                    id: 'rowOrderAsc',
                    defaultMessage: 'Aufsteigend',
                  })}
                </option>
                <option value="desc">
                  {formatMessage({
                    id: 'rowOrderDesc',
                    defaultMessage: 'Absteigend',
                  })}
                </option>
              </Select>{' '}
              <Button
                type="button"
                disabled={!index}
                aria-label={formatMessage({
                  id: 'rowOrderUp',
                  defaultMessage: 'Nach oben verschieben',
                })}
                onClick={() => move(index, -1)}
              >
                ↑
              </Button>{' '}
              <Button
                type="button"
                disabled={index === fields.length - 1}
                aria-label={formatMessage({
                  id: 'rowOrderDown',
                  defaultMessage: 'Nach unten verschieben',
                })}
                onClick={() => move(index, 1)}
              >
                ↓
              </Button>{' '}
              <Button
                type="button"
                onClick={() => save(fields.filter((_, i) => i !== index))}
              >
                {formatMessage({
                  id: 'offlineMapsRemove',
                  defaultMessage: 'Entfernen',
                })}
              </Button>
            </li>
          ))}
        </ol>
        <Select
          aria-label={add}
          value=""
          onChange={(_, { value }) =>
            save([...fields, { field: value, descending: false }])
          }
        >
          <option
            value=""
            disabled
          >
            {add}
          </option>
          {options
            .filter(([key]) => !fields.some(({ field }) => field === key))
            .map(([key, name]) => (
              <option
                key={key}
                value={key}
              >
                {name}
              </option>
            ))}
        </Select>
      </div>
      <Caption1 id={hintId}>
        {inherited ?
          formatMessage(
            {
              id: 'rowOrderInherited',
              defaultMessage:
                'Ohne Auswahl gilt die bisherige Projektsortierung: {fields}.',
            },
            { fields: describeRowOrder(inherited, names) },
          )
        : (emptyHint ??
          formatMessage({
            id: 'rowOrderHint',
            defaultMessage:
              'Ohne Auswahl wird nach der Zeilenbeschriftung sortiert.',
          }))
        }
      </Caption1>
      {validation && <div role="alert">{validation.message}</div>}
    </fieldset>
  )
}
