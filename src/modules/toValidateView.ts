const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

export const filterReadsValidation = (filter: unknown) =>
  Array.isArray(filter) &&
  filter.some(
    (group) =>
      isPlainObject(group) &&
      Object.keys(group).some((key) => key.startsWith('validation_')),
  )

// Keep links to views made by the former "show in tree" switch working.
// A designer's own state-filtered view keeps its exact filter and name.
export const isLegacyToValidateView = (view: {
  filter: unknown
  name_plural_de: string | null
  name_plural_en: string | null
  name_plural_fr: string | null
  name_plural_it: string | null
}) => {
  if (
    view.name_plural_de !== 'Zu validieren' ||
    view.name_plural_en !== 'To validate' ||
    view.name_plural_fr !== 'À valider' ||
    view.name_plural_it !== 'Da validare' ||
    !Array.isArray(view.filter) ||
    view.filter.length !== 1
  )
    return false
  const group: unknown = view.filter[0]
  return (
    isPlainObject(group) &&
    Object.keys(group).length === 1 &&
    isPlainObject(group.validation_state) &&
    Object.keys(group.validation_state).length === 1 &&
    group.validation_state.$eq === 'to_validate'
  )
}

export const openValidationFilter = [
  { validation_state: { $eq: 'to_validate' } },
  { validation_state: { $eq: 'returned' } },
]
