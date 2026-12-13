import { useLiveQuery } from '@electric-sql/pglite-react'
import { useAtomValue } from 'jotai'

import { languageAtom, userIdAtom } from '../store.ts'
import { useStringSearchParam } from './useUrlSearchParam.ts'
import {
  validationQueueFilter,
  validationQueueSql,
  validationScopeQueueSql,
  type ValidationQueueRow,
} from './validationQueue.ts'

export const useValidationQueue = (
  subprojectId?: string,
  scope?: string,
  placeId?: string,
) => {
  const userId = useAtomValue(userIdAtom)
  const language = useAtomValue(languageAtom)
  const [state, setState] = useStringSearchParam('validationQueueState')
  const [table, setTable] = useStringSearchParam('validationQueueTable')
  const [text, setText] = useStringSearchParam('validationQueueText')
  const filter = validationQueueFilter(state, table, text)
  if (scope) filter.table = ''
  const result = useLiveQuery<ValidationQueueRow>(
    subprojectId && userId ?
      scope ? validationScopeQueueSql
      : validationQueueSql
    : 'SELECT NULL WHERE false',
    subprojectId && userId ?
      [
        subprojectId,
        userId,
        language,
        filter.state,
        filter.table,
        filter.text,
        ...(scope ? [scope, placeId ?? null] : []),
      ]
    : [],
  )
  return { result, filter, text, setState, setTable, setText }
}
