import type { PGlite } from '@electric-sql/pglite'

import { quoteIdent } from '../projectDump/exportProjectDump.ts'

/**
 * Where the rows of an import go and what they belong to, read from the
 * database's own foreign keys rather than from a list: a list falls behind
 * the schema, and the tables it then lacks would be left out of an import
 * without a word.
 */

export type ForeignKey = {
  table: string
  column: string
  parent: string
  parentColumn: string
}

export type Keys = {
  /** the single-column foreign keys of the public schema */
  foreignKeys: ForeignKey[]
  /** each table's primary key column; absent where a table has none */
  primaryKeys: Map<string, string>
}

export const keysOf = async (db: Pick<PGlite, 'query'>): Promise<Keys> => {
  const foreign = await db.query<ForeignKey>(
    `SELECT c.conrelid::regclass::text AS table, a.attname AS column,
        c.confrelid::regclass::text AS parent, p.attname AS "parentColumn"
     FROM pg_constraint c
     JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
     JOIN pg_attribute p ON p.attrelid = c.confrelid AND p.attnum = ANY(c.confkey)
     WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
       AND array_length(c.conkey, 1) = 1`,
  )
  const primary = await db.query<{ table: string; column: string }>(
    `SELECT i.indrelid::regclass::text AS table, a.attname AS column
     FROM pg_index i
     JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
     WHERE i.indisprimary AND array_length(i.indkey, 1) = 1`,
  )
  return {
    foreignKeys: foreign.rows,
    primaryKeys: new Map(
      primary.rows.map(({ table, column }) => [table, column]),
    ),
  }
}

/**
 * The tables of an import, parents before children. Where tables refer to
 * each other only (projects, lists and units do), the one the most others
 * refer to goes first: projects, so that every row may reference rows
 * uploaded before it, and the few forward ones are set at the end.
 */
export const orderTables = (
  tables: readonly string[],
  foreignKeys: readonly ForeignKey[],
) => {
  const imported = new Set(tables)
  const parentsOf = new Map<string, Set<string>>()
  const dependents = new Map<string, number>()
  for (const { table, parent } of foreignKeys) {
    if (!imported.has(table) || !imported.has(parent) || table === parent) {
      continue
    }
    // one table may refer to another over several columns
    if (parentsOf.get(table)?.has(parent)) continue
    if (!parentsOf.has(table)) parentsOf.set(table, new Set())
    parentsOf.get(table)!.add(parent)
    dependents.set(parent, (dependents.get(parent) ?? 0) + 1)
  }

  const ordered: string[] = []
  const pending = new Set(tables)
  while (pending.size) {
    const ready = [...pending]
      .filter((table) =>
        [...(parentsOf.get(table) ?? [])].every(
          (parent) => !pending.has(parent),
        ),
      )
      .sort()
    let next = ready
    if (!next.length) {
      const most = Math.max(
        ...[...pending].map((table) => dependents.get(table) ?? 0),
      )
      next = [
        [...pending]
          .filter((table) => (dependents.get(table) ?? 0) === most)
          .sort()[0]!,
      ]
    }
    for (const table of next) {
      pending.delete(table)
      ordered.push(table)
    }
  }
  return ordered
}

/**
 * Makes, for the tables of an import, the SQL that selects a table's rows of
 * given projects: by the table's own project_id, or through the foreign keys
 * that lead to one. Null where nothing of a table belongs to a project.
 */
export const projectScope = (
  tablesWithProject: ReadonlySet<string>,
  foreignKeys: readonly ForeignKey[],
) => {
  const parentsOf = (table: string) =>
    foreignKeys.filter((key) => key.table === table && key.parent !== table)

  // from a table up to one with a project_id: the shortest way
  const paths = new Map<string, ForeignKey[] | null>()
  const pathOf = (table: string): ForeignKey[] | null => {
    if (paths.has(table)) return paths.get(table) ?? null
    const queue: { table: string; keys: ForeignKey[] }[] = [{ table, keys: [] }]
    const seen = new Set([table])
    while (queue.length) {
      const { table: at, keys } = queue.shift()!
      if (tablesWithProject.has(at)) {
        paths.set(table, keys)
        return keys
      }
      for (const key of parentsOf(at)) {
        if (seen.has(key.parent)) continue
        seen.add(key.parent)
        queue.push({ table: key.parent, keys: [...keys, key] })
      }
    }
    paths.set(table, null)
    return null
  }

  return (table: string) => {
    const keys = pathOf(table)
    if (!keys?.length) {
      return tablesWithProject.has(table) ?
          `"project_id" = ANY($1::uuid[])`
        : null
    }
    let sql = `"project_id" = ANY($1::uuid[])`
    for (const key of [...keys].reverse()) {
      sql = `${quoteIdent(key.column)} IN (SELECT ${quoteIdent(key.parentColumn)}
        FROM ${quoteIdent(key.parent)} WHERE ${sql})`
    }
    return sql
  }
}
