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
  goalId?: string
}

export const useValidationScopeNavs = (
  subprojectId: string,
  parentId?: string,
  scopeId?: string,
) => {
  const language = useAtomValue(languageAtom)
  const { formatMessage } = useIntl()
  const params = [subprojectId, parentId ?? null, language]
  const result = useLiveQuery<ValidationScope & { count: number }>(
    scopeId ?
      `SELECT * FROM (${validationScopeNavSql}) scopes WHERE id = $4`
    : validationScopeNavSql,
    scopeId ? [...params, scopeId] : params,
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
  goalId,
}: ValidationScopeParams) => {
  const { formatMessage } = useIntl()
  const { loading, navs } = useValidationScopeNavs(
    subprojectId,
    goalId ?? placeId2 ?? placeId,
    validationScope,
  )
  const scope = navs.find((nav) => nav.scopeId === validationScope)
  const ownUrl = validationQueueUrl(
    projectId,
    subprojectId,
    validationScope,
    goalId ?
      `/goals/${goalId}`
    : `${placeId ? `/places/${placeId}` : ''}${placeId2 ? `/places/${placeId2}` : ''}`,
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
