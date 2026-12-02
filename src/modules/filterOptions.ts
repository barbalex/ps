// An option of a filterable combobox
// (components/shared/FilterableCombobox.tsx): its value — what is stored —
// and its label — what the list shows
export type FilterOption = { value: string | null; label: string | null }

// the options a search keeps: those whose label or value contains it, either
// way round in case — the label is what the list shows, the value is the
// identifier someone who knows the data searches by (a layer's name, a
// service's url)
export const filterOptions = (
  options: FilterOption[],
  query: string,
): FilterOption[] => {
  const search = query.trim().toLowerCase()
  if (!search) return options
  return options.filter(
    (option) =>
      option.value?.toLowerCase().includes(search) ||
      option.label?.toLowerCase().includes(search),
  )
}
