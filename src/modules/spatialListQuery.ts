// Both the open list and its folder count must use exactly the same scope.
// Keep the count row even when no records match (e.g. "0/12", not "0/0").
// `select` carries the columns an order needs too; a list's rows leave them
// out: `listFieldsOnly` keeps the three of every list, `listFields` names them.
export const spatialListQuery = ({
  open,
  select,
  from,
  where,
  filter,
  orderBy = 'label',
  listFieldsOnly = false,
  listFields,
}: {
  open: boolean
  select: string
  from: string
  where: string
  filter: string
  orderBy?: string
  listFieldsOnly?: boolean
  listFields?: string[]
}) => {
  const counts = `count(*)::int AS count_unfiltered, count(*) FILTER (WHERE included)::int AS count_filtered`
  const scoped = `SELECT ${open ? `${select},` : ''} (${filter || 'TRUE'}) AS included FROM ${from} WHERE ${where}`
  const columns =
    listFields ? listFields.map((field) => `scoped.${field}`).join(', ')
    : listFieldsOnly ? 'scoped.id, scoped.label, scoped.validation_mark'
    : 'scoped.*'
  return open ?
      `WITH scoped AS (${scoped}), counts AS (SELECT ${counts} FROM scoped)
     SELECT ${columns}, counts.* FROM counts LEFT JOIN scoped ON included ORDER BY ${orderBy}`
    : `SELECT ${counts} FROM (${scoped}) scoped`
}
