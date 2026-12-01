import type { FieldProps } from '@fluentui/react-components'
import { Field } from '@fluentui/react-components'
import { useIntl } from 'react-intl'

import { FilterableCombobox } from './FilterableCombobox.tsx'
import type { FilterOption } from '../../modules/filterOptions.ts'

// The layer picker of a WMS/WFS service: the layer dropdown of the forms,
// with a filter — a service like the federal WMS lists several hundred
// layers. See FilterableCombobox for how the filter behaves.
export const ServiceLayerPicker = ({
  name,
  label,
  options,
  value,
  onChange,
  validationMessage,
}: {
  name: string
  label: string
  options: FilterOption[]
  // the name of the chosen layer
  value: string | null
  onChange: (value: string | null, optionText: string | null) => void
  validationMessage?: FieldProps['validationMessage']
}) => {
  const { formatMessage } = useIntl()

  return (
    <Field
      label={label}
      validationMessage={validationMessage}
      validationState="none"
    >
      <FilterableCombobox
        name={name}
        options={options}
        value={value}
        onSelect={onChange}
        placeholder={
          options.length ?
            formatMessage({
              id: 'mapServiceLayerSearch',
              defaultMessage: 'Ebene suchen…',
            })
          : undefined
        }
      />
    </Field>
  )
}
