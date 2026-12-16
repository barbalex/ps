import { usePGlite } from '@electric-sql/pglite-react'

import { useNavRollups } from './navRollupsContext.ts'
import {
  projectRowOrder,
  siblingQuery,
  type DatedTable,
  type ProjectOrderRow,
} from './rowOrder.ts'

/**
 * The row of the project in scope, as far as it carries the designed orders
 * of its dated tables. It comes from the shared rollups (NavDataProvider).
 */
export const useProjectOrderRow = (
  projectId: string | undefined,
): ProjectOrderRow | undefined => {
  const { projectRow } = useNavRollups()
  return projectId ? projectRow(projectId) : undefined
}

/**
 * A dated table in the order its project designs it — for the nav data.
 * The previous and next arrows walk the same order (useSiblingRows).
 */
export const useProjectRowOrder = (
  table: DatedTable,
  projectId: string | undefined,
  firstParam = 1,
) => projectRowOrder(table, useProjectOrderRow(projectId), firstParam)

/** A dated table's rows in the order its list shows them, for the arrows */
export const useSiblingRows = (
  table: DatedTable,
  projectId: string | undefined,
) => {
  const db = usePGlite()
  const project = useProjectOrderRow(projectId)
  return async <Row>(
    where: string,
    whereParams: readonly unknown[] = [],
  ): Promise<Row[]> => {
    const query = siblingQuery(table, project, where, whereParams)
    return (await db.query<Row>(query.sql, query.params)).rows
  }
}
