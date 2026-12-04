import type { PrimitiveType } from 'react-intl'

type FormatMessage = (
  descriptor: { id: string; defaultMessage: string },
  values?: Record<string, PrimitiveType>,
) => string

type BuildFieldTableLabelMapParams = {
  formatMessage: FormatMessage
  language: string
  projectType: string
  subprojectsLabel: string
  singular1: string
  singular2: string
  plural1: string
  plural2: string
}

type ResolveFieldTableContextParams = {
  formatMessage: FormatMessage
  language: string
  projectType?: string | null
  projectNamePlural?: string | null
  placeLevel1Singular?: string | null
  placeLevel1Plural?: string | null
  placeLevel2Singular?: string | null
  placeLevel2Plural?: string | null
}

export const placeScopedFieldTables = new Set([
  'places',
  'checks',
  'check_taxa',
  'check_reports',
  'actions',
  'action_reports',
  'observations',
  'files',
])

export const getFieldTableOptionKey = ({
  tableName,
  level,
}: {
  tableName?: string | null
  level?: number | null
}) => {
  if (!tableName) return ''
  if (level != null && placeScopedFieldTables.has(tableName)) {
    return `${tableName}_${level}`
  }
  return tableName
}

/**
 * Fields of place-scoped tables exist once per place level under the same
 * name. Surfaces addressing fields by name (view filters, label_by) want
 * each name only once — this keeps the first row per name. Fields without
 * a name can't be addressed by name and are dropped.
 */
export const uniqFieldsByName = <T extends { name: string | null }>(
  fields: T[],
): T[] =>
  fields.filter(
    (field, index, all) =>
      field.name != null &&
      all.findIndex((f) => f.name === field.name) === index,
  )

export const resolveFieldTableContext = ({
  formatMessage,
  projectType,
  projectNamePlural,
  placeLevel1Singular,
  placeLevel1Plural,
  placeLevel2Singular,
  placeLevel2Plural,
}: ResolveFieldTableContextParams) => {
  const resolvedProjectType = projectType ?? 'species'
  const fallbackSubprojects = formatMessage({
    id: 'field.fallbackSubprojects',
    defaultMessage: 'Teil-Projekt',
  })
  const fallbackPlaceLevel1 = formatMessage({
    id: 'field.fallbackPlaceLevel1',
    defaultMessage: 'Ort Stufe 1',
  })
  const fallbackPlaceLevel2 = formatMessage({
    id: 'field.fallbackPlaceLevel2',
    defaultMessage: 'Ort Stufe 2',
  })

  const subprojectsLabel = projectNamePlural ?? fallbackSubprojects

  return {
    projectType: resolvedProjectType,
    subprojectsLabel,
    singular1: placeLevel1Singular ?? fallbackPlaceLevel1,
    plural1: placeLevel1Plural ?? fallbackPlaceLevel1,
    singular2: placeLevel2Singular ?? fallbackPlaceLevel2,
    plural2: placeLevel2Plural ?? fallbackPlaceLevel2,
  }
}

export const buildFieldTableLabelMap = ({
  formatMessage,
  subprojectsLabel,
  singular1,
  singular2,
  plural1,
  plural2,
}: BuildFieldTableLabelMapParams) => ({
  places_1: plural1,
  places_2: plural2,
  actions_1: formatMessage(
    { id: 'field.actions', defaultMessage: '{place}: Massnahmen' },
    { place: singular1 },
  ),
  actions_2: formatMessage(
    { id: 'field.actions', defaultMessage: '{place}: Massnahmen' },
    { place: singular2 },
  ),
  action_reports_1: formatMessage(
    {
      id: 'field.actionReports',
      defaultMessage: '{place}: Massnahmen-Berichte',
    },
    { place: singular1 },
  ),
  action_reports_2: formatMessage(
    {
      id: 'field.actionReports',
      defaultMessage: '{place}: Massnahmen-Berichte',
    },
    { place: singular2 },
  ),
  checks_1: formatMessage(
    { id: 'field.checks', defaultMessage: '{place}: Kontrollen' },
    { place: singular1 },
  ),
  checks_2: formatMessage(
    { id: 'field.checks', defaultMessage: '{place}: Kontrollen' },
    { place: singular2 },
  ),
  check_taxa_1: formatMessage(
    { id: 'field.checkTaxa', defaultMessage: '{place}: Kontroll-Taxa' },
    { place: singular1 },
  ),
  check_taxa_2: formatMessage(
    { id: 'field.checkTaxa', defaultMessage: '{place}: Kontroll-Taxa' },
    { place: singular2 },
  ),
  check_reports_1: formatMessage(
    { id: 'field.checkReports', defaultMessage: '{place}: Kontroll-Berichte' },
    { place: singular1 },
  ),
  check_reports_2: formatMessage(
    { id: 'field.checkReports', defaultMessage: '{place}: Kontroll-Berichte' },
    { place: singular2 },
  ),
  observations_1: formatMessage(
    { id: 'field.observations', defaultMessage: '{place}: Beobachtungen' },
    { place: singular1 },
  ),
  observations_2: formatMessage(
    { id: 'field.observations', defaultMessage: '{place}: Beobachtungen' },
    { place: singular2 },
  ),
  files_1: formatMessage(
    { id: 'field.files', defaultMessage: '{place}: Dateien' },
    { place: singular1 },
  ),
  files_2: formatMessage(
    { id: 'field.files', defaultMessage: '{place}: Dateien' },
    { place: singular2 },
  ),
  subprojects: subprojectsLabel,
  goals: formatMessage({ id: 'field.goals', defaultMessage: 'Art: Ziele' }),
  goal_reports: formatMessage({
    id: 'field.goalReports',
    defaultMessage: 'Art: Ziel-Berichte',
  }),
  project_reports: formatMessage({
    id: 'field.projectReports',
    defaultMessage: 'Projekt: Berichte',
  }),
  subproject_reports: formatMessage({
    id: 'field.subprojectReports',
    defaultMessage: 'Art: Berichte',
  }),
  taxa: formatMessage({ id: 'field.taxa', defaultMessage: 'Art: Taxa' }),
  taxonomies: formatMessage({
    id: 'field.taxonomies',
    defaultMessage: 'Projekt: Taxonomien',
  }),
  lists: formatMessage({
    id: 'field.lists',
    defaultMessage: 'Projekt: Listen',
  }),
  projects: formatMessage({ id: 'qc.projects', defaultMessage: 'Projekte' }),
})

export const buildFieldNavItemLabel = ({
  tableLabel,
  fieldName,
  fallback,
}: {
  tableLabel?: string | null
  fieldName?: string | null
  fallback?: string | null
}) => {
  if (tableLabel && fieldName) return `${tableLabel}: ${fieldName}`
  if (fieldName) return fieldName
  if (tableLabel) return tableLabel
  return fallback ?? ''
}
