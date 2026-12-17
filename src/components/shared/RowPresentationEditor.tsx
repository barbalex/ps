import { Field } from '@fluentui/react-components'
import { useIntl } from 'react-intl'

import { LabelCreator, type LabelElement } from './LabelCreator/index.tsx'
import { RowOrderEditor } from './RowOrderEditor.tsx'
import { useRowOrderOptions } from './useRowOrderOptions.tsx'
import type { FieldChangeHandler } from './fieldChange.ts'

type Props = {
  projectId: string | null
  table: 'places' | 'checks' | 'actions'
  level?: number | null
  name: string
  recipe: unknown
  onChange: (
    event: React.ChangeEvent<HTMLElement>,
    data?: { value: LabelElement[] | null },
  ) => Promise<void> | void
  validation?: { state: 'error'; message: string }
  orderBy: string | null
  inheritedOrder?: string | null
  onOrderChange: FieldChangeHandler
  orderValidation?: { state: 'error'; message: string }
}

export const RowPresentationEditor = ({
  projectId,
  table,
  level,
  name,
  recipe,
  onChange,
  validation,
  orderBy,
  inheritedOrder,
  onOrderChange,
  orderValidation,
}: Props) => {
  const { formatMessage } = useIntl()
  const { options, sortOptions } = useRowOrderOptions(projectId, table, level)

  return (
    <>
      <Field
        label={formatMessage({
          id: 'labelRecipeTitle',
          defaultMessage: 'Eigene Zeilenbeschriftung',
        })}
        hint={formatMessage(
          table === 'places' ?
            {
              id: 'placeLabelRecipeHint',
              defaultMessage:
                'Leer: die ID verwenden. Änderungen betreffen nur diese Ort-Stufe.',
            }
          : {
              id: 'labelRecipeHint',
              defaultMessage: 'Leer: nur das Jahr verwenden.',
            },
        )}
        validationState={validation?.state}
        validationMessage={validation?.message}
      >
        <LabelCreator
          label={Array.isArray(recipe) ? (recipe as LabelElement[]) : null}
          fields={options.map(([value]) => value!)}
          fieldNames={Object.fromEntries(options)}
          name={name}
          onChange={({ target }) =>
            onChange(
              { target: { name: target.name, type: 'change' } } as never,
              {
                value: target.value,
              },
            )
          }
        />
      </Field>
      <RowOrderEditor
        options={sortOptions}
        value={orderBy}
        inherited={inheritedOrder}
        onChange={onOrderChange}
        validation={orderValidation}
        // a dated table shows its newest row on top where nothing is designed
        emptyHint={
          table === 'places' ? undefined : (
            formatMessage({
              id: 'rowOrderNewestFirst',
              defaultMessage: 'Ohne Auswahl ist der neueste Eintrag zuoberst.',
            })
          )
        }
      />
    </>
  )
}
