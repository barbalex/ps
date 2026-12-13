import type { IntlShape } from 'react-intl'

import { getPlaceFallbackNames } from './placeNameFallback.ts'
import type { ValidationScope } from './validationScopes.ts'

export const validationScopeTitle = (
  scope: Pick<
    ValidationScope,
    'table_name' | 'name' | 'project_type' | 'level'
  >,
  formatMessage: IntlShape['formatMessage'],
) =>
  formatMessage(
    { id: 'validationScopeTitle', defaultMessage: '{name} zu validieren' },
    {
      name:
        scope.name ??
        (scope.table_name === 'observations' ?
          formatMessage({
            id: 'validationQueueObservations',
            defaultMessage: 'Beobachtungen',
          })
        : scope.table_name === 'places' ?
          getPlaceFallbackNames(scope.project_type, scope.level, formatMessage)
            .plural
        : scope.table_name === 'checks' ?
          formatMessage({ id: 'oPMDm+', defaultMessage: 'Kontrollen' })
        : scope.table_name === 'check_reports' ?
          formatMessage({ id: 'bCSxTz', defaultMessage: 'Kontroll-Berichte' })
        : scope.table_name === 'action_reports' ?
          formatMessage({
            id: 'mARBts',
            defaultMessage: 'Massnahmen-Berichte',
          })
        : formatMessage({ id: 'eJfllL', defaultMessage: 'Massnahmen' })),
    },
  )
