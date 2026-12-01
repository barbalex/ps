import { useEffect, useMemo, useState } from 'react'
import * as fluentUiReactComponents from '@fluentui/react-components'
const { Combobox, Option } = fluentUiReactComponents
import { useIntl } from 'react-intl'

import { filterOptions, type FilterOption } from '../../modules/filterOptions.ts'

// A dropdown with a filter, for lists too long to scroll — a service with
// several hundred layers, the services of a project. The input shows the
// chosen option's label; typing narrows the options by label and by value,
// and closing the list without a choice brings the label back.
//
// The choice stands while the list is narrowed. An editable combobox reports
// its selection cleared as soon as the typed text is no longer the chosen
// label — that report comes from the input, before this component
// re-renders and whether or not the list is open yet, so it is told apart by
// the event's target; the clear icon's click does not come from the input.
export const FilterableCombobox = ({
  name,
  options,
  value,
  onSelect,
  disabled = false,
  autoFocus,
  placeholder,
  noOptionsMessage,
  className,
  ref,
}: {
  name: string
  options: FilterOption[]
  // the value of the chosen option
  value: string | null
  onSelect: (value: string | null, label: string | null) => void
  disabled?: boolean
  autoFocus?: boolean
  placeholder?: string
  // the one option shown when none matches, and when there are none
  noOptionsMessage?: string
  className?: string
  ref?: React.Ref<HTMLInputElement>
}) => {
  const { formatMessage } = useIntl()

  const selectable = useMemo(
    () => options.filter((option) => option.value != null),
    [options],
  )
  const selectedLabel =
    selectable.find((option) => option.value === value)?.label ?? ''
  // the text in the input: the chosen label, or what the user types
  const [query, setQuery] = useState(selectedLabel)
  const [open, setOpen] = useState(false)

  // a choice made elsewhere (a sync, the parent) shows in the input
  useEffect(() => {
    setQuery(selectedLabel)
  }, [selectedLabel])

  const filteredOptions = useMemo(
    () => filterOptions(selectable, query),
    [selectable, query],
  )

  // the user is narrowing the list: it is open and the input shows something
  // other than the chosen label
  const typing = open && query !== selectedLabel

  return (
    <Combobox
      name={name}
      value={query}
      selectedOptions={value ? [value] : []}
      open={open}
      disabled={disabled}
      autoFocus={autoFocus}
      className={className}
      ref={ref}
      placeholder={
        placeholder ??
        formatMessage({ id: 'mapFilterableSearch', defaultMessage: 'Suchen…' })
      }
      onOpenChange={(_event, data) => {
        setOpen(data.open)
        // closed without a choice: the input shows the chosen option again
        if (!data.open) setQuery(selectedLabel)
      }}
      onInput={(event) => {
        setQuery((event.target as HTMLInputElement).value)
        setOpen(true)
      }}
      onOptionSelect={(event, data) => {
        // typed into the input, and not the chosen label: that is narrowing
        const typedIntoInput = (event.target as HTMLInputElement | null)
          ?.value
        if (
          data.optionValue == null &&
          typedIntoInput != null &&
          typedIntoInput !== selectedLabel
        ) {
          return
        }
        setQuery(data.optionText ?? '')
        setOpen(false)
        onSelect(data.optionValue ?? null, data.optionText ?? null)
      }}
      appearance="underline"
      clearable={!typing}
    >
      {filteredOptions.length ?
          filteredOptions.map((option) => (
            <Option
              key={option.value!}
              value={option.value!}
              text={option.label ?? option.value!}
            >
              {option.label ?? option.value}
            </Option>
          ))
        : noOptionsMessage && (
            <Option aria-disabled="true" text="">
              {noOptionsMessage}
            </Option>
          )}
    </Combobox>
  )
}
