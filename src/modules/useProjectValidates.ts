import { useLiveQuery } from '@electric-sql/pglite-react'

import { projectValidatesCondition } from './validatedOnly.ts'

/**
 * Whether the project validates anything — or, for null, whether any
 * project does (the root's exports reach every project). Outputs offer
 * "validated records only" only then.
 */
export const useProjectValidates = (projectId: string | null | undefined) => {
  const res = useLiveQuery<{ validates: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM projects p
       WHERE ($1::uuid IS NULL OR p.project_id = $1::uuid)
         AND ${projectValidatesCondition('p')}
     ) AS validates`,
    [projectId ?? null],
  )
  return !!res?.rows?.[0]?.validates
}
