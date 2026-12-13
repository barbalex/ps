import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtomValue } from 'jotai'
import { useIntl } from 'react-intl'

import { languageAtom } from '../store.ts'
import {
  validationScopeNavSql,
  type ValidationScope,
} from './validationScopes.ts'
import { validationScopeTitle } from './validationScopeTitle.tsx'
import { validationQueueUrl } from './validationQueue.ts'

export type ValidationScopeParams = {
  projectId: string
  subprojectId: string
  validationScope: string
  placeId?: string
  placeId2?: string
}

export const useValidationScopeNavs = (
  subprojectId: string,
  placeId?: string,
) => {
  const language = useAtomValue(languageAtom)
  const { formatMessage } = useIntl()
  const result = useLiveQuery<ValidationScope & { count: number }>(
    validationScopeNavSql,
    [subprojectId, placeId ?? null, language],
  )
  return {
    loading: !result,
    navs: (result?.rows ?? []).map((scope) => ({
      ...scope,
      id: `validation/${scope.id}`,
      scopeId: scope.id,
      title: validationScopeTitle(scope, formatMessage),
      label: `${validationScopeTitle(scope, formatMessage)} (${scope.count})`,
      validation_counts: undefined,
    })),
  }
}

export const useValidationScopeNavData = ({
  projectId,
  subprojectId,
  validationScope,
  placeId,
  placeId2,
}: ValidationScopeParams) => {
  const { formatMessage } = useIntl()
  const { loading, navs } = useValidationScopeNavs(
    subprojectId,
    placeId2 ?? placeId,
  )
  const scope = navs.find((nav) => nav.scopeId === validationScope)
  const ownUrl = validationQueueUrl(
    projectId,
    subprojectId,
    validationScope,
    `${placeId ? `/places/${placeId}` : ''}${placeId2 ? `/places/${placeId2}` : ''}`,
  )
  return {
    loading,
    scope,
    navData: {
      ownUrl,
      label:
        scope?.label ??
        (loading ? '…' : (
          formatMessage({ id: 'p+ORxp', defaultMessage: 'Nicht gefunden' })
        )),
    },
  }
}
