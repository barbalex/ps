import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtomValue } from 'jotai'

import { languageAtom, userIdAtom } from '../store.ts'
import { useStringSearchParam } from './useUrlSearchParam.ts'
import {
  validationQueueFilter,
  validationQueueSql,
  validationScopeQueueQuery,
  type ValidationQueueRow,
  type ValidationRecordRef,
} from './validationQueue.ts'
import {
  validationScopeOrderSql,
  type ValidationScopeOrder,
} from './validationScopes.ts'

export const useValidationQueue = (
  subprojectId?: string,
  scope?: string,
  parentId?: string,
  current?: ValidationRecordRef,
) => {
  const userId = useAtomValue(userIdAtom)
  const language = useAtomValue(languageAtom)
  const [state, setState] = useStringSearchParam('validationQueueState')
  const [table, setTable] = useStringSearchParam('validationQueueTable')
  const [text, setText] = useStringSearchParam('validationQueueText')
  const filter = validationQueueFilter(state, table, text)
  if (scope) filter.table = ''
  const config = useLiveQuery<ValidationScopeOrder>(
    subprojectId && userId && scope ?
      validationScopeOrderSql
    : 'SELECT NULL WHERE false',
    subprojectId && userId && scope ?
      [subprojectId, parentId ?? null, language, scope]
    : [],
  )
  const order = config?.rows[0]
  const scopedQuery = order ? validationScopeQueueQuery(order) : undefined
  const ready = subprojectId && userId && (!scope || scopedQuery)
  const result = useLiveQuery<ValidationQueueRow>(
    ready ?
      (scopedQuery?.sql ?? validationQueueSql)
    : 'SELECT NULL WHERE false',
    ready ?
      [
        subprojectId,
        userId,
        language,
        filter.state,
        filter.table,
        filter.text,
        ...(scope && scopedQuery ?
          [
            scope,
            parentId ?? null,
            current?.row_id ?? null,
            ...scopedQuery.params,
          ]
        : []),
      ]
    : [],
  )
  return {
    result: scope && !config ? undefined : result,
    filter,
    text,
    setState,
    setTable,
    setText,
  }
}
