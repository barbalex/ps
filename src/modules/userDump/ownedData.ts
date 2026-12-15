import type { PGlite } from '@electric-sql/pglite'

import { quoteIdent } from '../projectDump/exportProjectDump.ts'

// login internals: better-auth's tables (sessions, tokens, passkeys, e-mail
// codes) and the signed-in desktop companions, with their credential hashes
const loginTables = [
  'auth_sessions',
  'auth_accounts',
  'auth_passkeys',
  'auth_two_factors',
  'auth_verifications',
  'auth_desktop_devices',
]

/**
 * The tables an export consists of, parents before children. Left out: the
 * login tables (see pruneToOwnedData), partitions (their rows are read
 * through the parent), tables owned by an extension (spatial_ref_sys) and
 * the local bookkeeping that is never synced.
 */
export const exportableTables = async (tx: Pick<PGlite, 'query'>) => {
  const { rows } = await tx.query<{
    table_name: string
    refers_to: string[] | null
  }>(
    `SELECT c.relname AS table_name,
      array_agg(DISTINCT p.relname)
        FILTER (WHERE p.oid IS NOT NULL AND p.relname <> c.relname) AS refers_to
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_constraint k ON k.conrelid = c.oid AND k.contype = 'f'
    LEFT JOIN pg_class p ON p.oid = k.confrelid
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
      AND NOT c.relispartition
      AND c.relname !~ '^_ps_'
      AND NOT (c.relname = ANY($1))
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
    GROUP BY c.relname`,
    [loginTables],
  )
  const pending = new Map(
    rows.map((r) => [r.table_name, new Set(r.refers_to ?? [])]),
  )
  const pendingParents = (table: string) =>
    [...pending.get(table)!].filter((p) => pending.has(p)).sort()
  const ordered: string[] = []
  while (pending.size) {
    let ready = [...pending.keys()]
      .filter((table) => !pendingParents(table).length)
      .sort()
    if (!ready.length) {
      // tables that only reference each other (projects and units do): walk
      // up the parents until one repeats — that is the cycle — and start
      // with its first table
      const path: string[] = []
      let table = [...pending.keys()].sort()[0]
      while (!path.includes(table)) {
        path.push(table)
        table = pendingParents(table)[0]
      }
      ready = path.slice(path.indexOf(table)).sort().slice(0, 1)
    }
    for (const table of ready) {
      pending.delete(table)
      ordered.push(table)
    }
  }
  return ordered
}

/**
 * Reduces the database, inside the caller's transaction, to the data the user
 * owns: their own user and account rows and the projects attached to their
 * accounts, with everything that belongs to those projects.
 *
 * Other users' rows go first and take their accounts and projects with them
 * (the foreign keys cascade); projects without an account go too. The kept
 * projects lose their other collaborators: their directory rows and, by
 * cascade, their roles.
 *
 * A root quality control or export made through the app carries the account
 * that made it (qcs.account_id, exports.account_id) and goes with that
 * account, as its fields do; the user's own are part of the export. The ones
 * without an account are the installation's, as the seeds are, and stay.
 * Global catalogs (field types, widgets, crs, messages) are not anybody's
 * data and stay. The login tables go entirely, the user's own rows included:
 * an export is passed around, and sessions, tokens, passkeys and e-mail codes
 * are of no use in it.
 *
 * The deletions are real. The caller rolls the transaction back and keeps
 * every other statement out of it until then — db.transaction does that;
 * with a manual BEGIN a sync batch would commit them.
 */
export const pruneToOwnedData = async (
  db: Pick<PGlite, 'query'>,
  userId: string,
) => {
  await db.query(`DELETE FROM users WHERE user_id <> $1`, [userId])
  for (const table of ['user_messages', 'accounts']) {
    await db.query(
      `DELETE FROM ${quoteIdent(table)} WHERE user_id IS NULL OR user_id <> $1`,
      [userId],
    )
  }
  await db.query(
    `DELETE FROM projects
     WHERE account_id IS NULL
        OR account_id NOT IN (SELECT account_id FROM accounts WHERE user_id = $1)`,
    [userId],
  )
  // the user's own directory row: claimed, or not yet claimed but their e-mail
  await db.query(
    `DELETE FROM project_users pu
     WHERE pu.auth_user_id IS DISTINCT FROM $1
       AND NOT EXISTS (
         SELECT 1 FROM users u
         WHERE u.user_id = $1 AND lower(u.email) = lower(pu.email)
       )`,
    [userId],
  )
  const { rows } = await db.query<{ table_name: string }>(
    `SELECT relname AS table_name FROM pg_class
     WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1)`,
    [loginTables],
  )
  for (const { table_name } of rows) {
    await db.query(`DELETE FROM ${quoteIdent(table_name)}`)
  }
}
