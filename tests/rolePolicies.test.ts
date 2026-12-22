import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { shapeDefinitions } from '../backend/auth/shapeDefinitions.mjs'
import {
  asAppUser,
  asSuperuser,
  getPolicyFixture,
} from './helpers/rolePoliciesFixture.ts'

/**
 * Server-side rules of 31_rolePolicies.sql: what the API role may read and
 * write, and that the writes the role triggers make as their caller keep
 * working. What a reader sees is pinned to the sync shapes in
 * rolePoliciesParity.test.ts.
 */

const f = await getPolicyFixture()
const { db, ids, own, other } = f

type Failure = { code: string; message: string }

/** a statement as app_user: what went wrong, or null when it went through */
const attempt = async (
  userId: string,
  sql: string,
  params: unknown[] = [],
  admin = false,
): Promise<Failure | null> => {
  await asAppUser(db, userId, admin)
  try {
    await db.query(sql, params)
    return null
  } catch (error) {
    const failure = error as Failure
    return { code: failure.code, message: failure.message }
  }
}
/** a statement as app_user that goes through: its rows, and how many it touched */
const run = async (
  userId: string,
  sql: string,
  params: unknown[] = [],
  admin = false,
) => {
  await asAppUser(db, userId, admin)
  const result = await db.query(sql, params)
  return {
    rows: result.rows as Record<string, unknown>[],
    affectedRows: result.affectedRows ?? 0,
  }
}
const count = async (sql: string, params: unknown[] = []) => {
  await asSuperuser(db)
  return (await db.query<{ n: number }>(sql, params)).rows[0].n
}
const projectUserOf = async (email: string) =>
  (
    await db.query<{ project_user_id: string }>(
      `SELECT project_user_id FROM project_users WHERE project_id = $1 AND email = $2`,
      [own.project, email],
    )
  ).rows[0].project_user_id

const scopedTables = Object.keys(shapeDefinitions).filter((table) => {
  const definition = shapeDefinitions[table as keyof typeof shapeDefinitions]
  return definition.where
})
const commands = ['select', 'insert', 'update', 'delete']

describe('role policies: coverage', () => {
  it('every scoped table has the four policies for the API role', async () => {
    await asSuperuser(db)
    // no API access at all; and three tables keep the policy of their own file
    const skip = new Set([
      'auth_sessions',
      'auth_accounts',
      'vector_layer_geoms',
      'vector_layer_displays',
      'vector_layer_publications',
    ])
    const policies = (
      await db.query<{
        tablename: string
        policyname: string
        roles: string[]
      }>(
        `SELECT tablename, policyname, roles FROM pg_policies WHERE schemaname = 'public'`,
      )
    ).rows
    for (const table of [...scopedTables, 'project_qc_assignments'].filter(
      (it) => !skip.has(it),
    )) {
      const enabled = (
        await db.query<{ relrowsecurity: boolean }>(
          `SELECT relrowsecurity FROM pg_class WHERE relname = $1`,
          [table],
        )
      ).rows[0].relrowsecurity
      expect(enabled, table).toBe(true)
      for (const command of commands) {
        const policy = policies.find(
          (it) =>
            it.tablename === table && it.policyname === `${command}_in_scope`,
        )
        expect(policy, `${table}: ${command}_in_scope`).toBeDefined()
        expect(policy?.roles).toEqual(['app_user'])
      }
    }
  })

  it('every history table is protected the same way', async () => {
    await asSuperuser(db)
    const historyTables = (
      await db.query<{ tablename: string; relrowsecurity: boolean }>(
        `SELECT c.relname AS tablename, c.relrowsecurity
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'p' AND c.relname LIKE '%\\_history'
         ORDER BY 1`,
      )
    ).rows
    expect(historyTables.length).toBeGreaterThan(50)
    const policies = (
      await db.query<{ tablename: string; policyname: string }>(
        `SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public'`,
      )
    ).rows
    for (const { tablename, relrowsecurity } of historyTables) {
      expect(relrowsecurity, tablename).toBe(true)
      for (const command of commands) {
        expect(
          policies.some(
            (it) =>
              it.tablename === tablename &&
              it.policyname === `${command}_in_scope`,
          ),
          `${tablename}: ${command}_in_scope`,
        ).toBe(true)
      }
    }
  })

  it('the API role has no access to better-auth tables and to history partitions', async () => {
    await asSuperuser(db)
    const closed = [
      'auth_sessions',
      'auth_accounts',
      'auth_verifications',
      'auth_two_factors',
      'auth_passkeys',
      'places_history_default',
    ]
    for (const table of closed) {
      expect(
        (
          await db.query(
            `SELECT has_table_privilege('app_user', $1, 'SELECT') AS ok`,
            [table],
          )
        ).rows[0].ok,
        table,
      ).toBe(false)
    }
    await asAppUser(db, ids.reader)
    await expect(
      db.query(`SELECT count(*) FROM auth_sessions`),
    ).rejects.toMatchObject({
      code: '42501',
      message: expect.stringContaining(
        'permission denied for table auth_sessions',
      ),
    })
    await expect(
      db.query(`SELECT count(*) FROM places_history_default`),
    ).rejects.toMatchObject({ code: '42501' })
  })

  it('reference data stays open, as before', async () => {
    for (const table of [
      'crs',
      'qcs',
      'exports',
      'field_types',
      'widget_types',
      'widgets_for_fields',
    ]) {
      expect(
        await count(
          `SELECT relrowsecurity::int AS n FROM pg_class WHERE relname = $1`,
          [table],
        ),
        table,
      ).toBe(0)
    }
  })
})

describe('role policies: writes', () => {
  it('a writer writes inside their scope, child rows included', async () => {
    const check = randomUUID()
    expect(
      await attempt(
        ids.writer,
        `INSERT INTO checks (check_id, place_id) VALUES ($1, $2)`,
        [check, own.place],
      ),
    ).toBeNull()
    expect(
      await attempt(
        ids.writer,
        `INSERT INTO check_taxa (check_taxon_id, check_id, quantity_numeric) VALUES ($1, $2, 3)`,
        [randomUUID(), check],
      ),
    ).toBeNull()
    expect(
      await attempt(
        ids.writer,
        `UPDATE checks SET date = now() WHERE check_id = $1`,
        [check],
      ),
    ).toBeNull()
    expect(
      await count(
        `SELECT count(*)::int AS n FROM check_taxa WHERE check_id = $1`,
        [check],
      ),
    ).toBe(1)
    expect(
      await attempt(ids.writer, `DELETE FROM checks WHERE check_id = $1`, [
        check,
      ]),
    ).toBeNull()
  })

  it('a reader is refused by the write-permission trigger, with its message', async () => {
    const failure = await attempt(
      ids.reader,
      `UPDATE checks SET date = now() WHERE check_id = $1`,
      [f.rowId('checks', 'own', 'place')],
    )
    expect(failure).toMatchObject({ code: '42501' })
    expect(failure?.message).toContain('Insufficient permissions')
  })

  it('a child table, which has no trigger, is protected by its policy', async () => {
    const failure = await attempt(
      ids.reader,
      `INSERT INTO check_taxa (check_taxon_id, check_id, quantity_numeric) VALUES ($1, $2, 3)`,
      [randomUUID(), f.rowId('checks', 'own', 'place')],
    )
    expect(failure).toMatchObject({ code: '42501' })
    expect(failure?.message).toContain('row-level security policy')
  })

  it('the other project is out of reach: by the trigger, and by the policy where there is none', async () => {
    const byTrigger = await attempt(
      ids.writer,
      `INSERT INTO checks (check_id, place_id) VALUES ($1, $2)`,
      [randomUUID(), other.place],
    )
    expect(byTrigger).toMatchObject({ code: '42501' })
    expect(byTrigger?.message).toContain('Insufficient permissions')

    const byPolicy = await attempt(
      ids.writer,
      `INSERT INTO check_taxa (check_taxon_id, check_id, quantity_numeric) VALUES ($1, $2, 3)`,
      [randomUUID(), f.rowId('checks', 'other', 'place')],
    )
    expect(byPolicy).toMatchObject({ code: '42501' })
    expect(byPolicy?.message).toContain('row-level security policy')
  })

  it('a row outside the read scope is simply not there: no error, no row', async () => {
    const result = await run(
      ids.writer,
      `UPDATE checks SET date = now() WHERE check_id = $1`,
      [f.rowId('checks', 'other', 'place')],
    )
    expect(result.affectedRows).toBe(0)
    expect(
      await count(`SELECT count(*)::int AS n FROM checks WHERE check_id = $1`, [
        f.rowId('checks', 'other', 'place'),
      ]),
    ).toBe(1)
  })

  it('moving a row out of the write scope is refused', async () => {
    const check = randomUUID()
    expect(
      await attempt(
        ids.writer,
        `INSERT INTO checks (check_id, place_id) VALUES ($1, $2)`,
        [check, own.place],
      ),
    ).toBeNull()
    const failure = await attempt(
      ids.writer,
      `UPDATE checks SET place_id = $2 WHERE check_id = $1`,
      [check, other.place],
    )
    expect(failure).toMatchObject({ code: '42501' })
    expect(
      await count(
        `SELECT place_id::text AS n FROM checks WHERE check_id = $1`,
        [check],
      ),
    ).toBe(own.place)
  })
})

describe('role policies: writes the role triggers make as the caller', () => {
  it('a designer can change a place level recipe and relabel its places', async () => {
    const level = f.rowId('place_levels', 'own', 'project')
    expect(await attempt(
      ids.designer,
      'UPDATE place_levels SET label_recipe = $1 WHERE place_level_id = $2',
      [[{ type: 'separator', value: 'Level' }], level],
    )).toBeNull()
    const labels = await run(ids.designer, 'SELECT label FROM places WHERE place_id = $1', [own.place])
    expect(labels.rows[0]?.label).toBe('Level')
    expect(await attempt(ids.designer, 'UPDATE place_levels SET label_recipe = NULL WHERE place_level_id = $1', [level])).toBeNull()
  })

  it('a designer can change the place label recipe and relabel the project', async () => {
    const recipe = [{ type: 'separator', value: 'Place' }]
    expect(
      await attempt(
        ids.designer,
        'UPDATE projects SET places_label_recipe = $1 WHERE project_id = $2',
        [recipe, own.project],
      ),
    ).toBeNull()
    const labels = await run(
      ids.designer,
      'SELECT label FROM places WHERE place_id = $1',
      [own.place],
    )
    expect(labels.rows[0]?.label).toBe('Place')
    expect(
      await attempt(
        ids.designer,
        'UPDATE projects SET places_label_recipe = NULL WHERE project_id = $1',
        [own.project],
      ),
    ).toBeNull()
  })

  it('the owner of an account creates a project and becomes its owner', async () => {
    const project = randomUUID()
    expect(
      await attempt(
        ids.writer,
        `INSERT INTO projects (project_id, name, account_id) VALUES ($1, 'New', $2)`,
        [project, ids.account],
      ),
    ).toBeNull()
    expect(
      await count(
        `SELECT count(*)::int AS n FROM project_users pu
           JOIN project_roles pr USING (project_user_id)
         WHERE pu.project_id = $1 AND pu.email = 'writer@example.com' AND pr.role = 'own'`,
        [project],
      ),
    ).toBe(1)
    // the project area layer, made by triggers as this caller
    const layers = await count(
      `SELECT count(*)::int AS n FROM vector_layers WHERE project_id = $1`,
      [project],
    )
    expect(layers).toBeGreaterThan(0)
    expect(
      await count(
        `SELECT count(*)::int AS n FROM vector_layer_displays d
           JOIN vector_layers l USING (vector_layer_id) WHERE l.project_id = $1`,
        [project],
      ),
    ).toBe(layers)
    expect(
      (
        await run(
          ids.writer,
          `SELECT project_id FROM projects WHERE project_id = $1`,
          [project],
        )
      ).rows,
    ).toHaveLength(1)
  })

  it('a designer creates a subproject: the general members get their rows', async () => {
    const subproject = randomUUID()
    expect(
      await attempt(
        ids.designer,
        `INSERT INTO subprojects (subproject_id, project_id, name) VALUES ($1, $2, 'New')`,
        [subproject, own.project],
      ),
    ).toBeNull()
    const roles = (
      await db.query<{ email: string; role: string; label: string | null }>(
        `SELECT pu.email, sr.role::text AS role, sr.label
         FROM subproject_roles sr JOIN project_users pu USING (project_user_id)
         WHERE sr.subproject_id = $1 ORDER BY 1`,
        [subproject],
      )
    ).rows
    // the general project roles are inherited, specific ones are not
    const generalMembers = (
      await db.query<{ email: string; role: string }>(
        `SELECT pu.email, pr.role::text AS role
         FROM project_roles pr JOIN project_users pu USING (project_user_id)
         WHERE pr.project_id = $1 AND pr.role NOT IN ('read-specific', 'write-specific')
         ORDER BY 1`,
        [own.project],
      )
    ).rows
    expect(generalMembers.length).toBeGreaterThan(2)
    expect(roles.map((row) => `${row.email}: ${row.role}`)).toEqual(
      generalMembers.map((row) => `${row.email}: ${row.role}`),
    )
    // the label triggers ran as the caller and found the rows they labelled
    for (const row of roles) {
      expect(row.label, row.email).toBe(`${row.email} (${row.role})`)
    }
  })

  it('a writer creates a place: every member of the subproject gets a row', async () => {
    const place = randomUUID()
    expect(
      await attempt(
        ids.writer,
        `INSERT INTO places (place_id, subproject_id, level) VALUES ($1, $2, 1)`,
        [place, own.subproject],
      ),
    ).toBeNull()
    const members = await count(
      `SELECT count(*)::int AS n FROM subproject_roles
         WHERE subproject_id = $1 AND role NOT IN ('read-specific', 'write-specific')`,
      [own.subproject],
    )
    expect(members).toBeGreaterThan(3)
    expect(
      await count(
        `SELECT count(*)::int AS n FROM place_roles WHERE place_id = $1 AND label IS NOT NULL`,
        [place],
      ),
    ).toBe(members)
    expect(
      (
        await run(
          ids.reader,
          `SELECT place_id FROM places WHERE place_id = $1`,
          [place],
        )
      ).rows,
    ).toHaveLength(1)
  })

  it('a designer grants a general project role: the cascade reaches the subprojects and places', async () => {
    const stranger = await projectUserOf('stranger@example.com')
    expect(
      await attempt(
        ids.designer,
        `INSERT INTO project_roles (project_id, project_user_id, role) VALUES ($1, $2, 'write-all')`,
        [own.project, stranger],
      ),
    ).toBeNull()
    const subprojects = await count(
      `SELECT count(*)::int AS n FROM subprojects WHERE project_id = $1`,
      [own.project],
    )
    expect(
      await count(
        `SELECT count(*)::int AS n FROM subproject_roles WHERE project_user_id = $1`,
        [stranger],
      ),
    ).toBe(subprojects)
    expect(
      await count(
        `SELECT count(*)::int AS n FROM place_roles WHERE project_user_id = $1 AND label IS NOT NULL`,
        [stranger],
      ),
    ).toBe(
      await count(
        `SELECT count(*)::int AS n FROM places p JOIN subprojects s USING (subproject_id)
           WHERE s.project_id = $1`,
        [own.project],
      ),
    )
    expect(
      (
        await run(
          ids.stranger,
          `SELECT place_id FROM places WHERE place_id = $1`,
          [own.place],
        )
      ).rows,
    ).toHaveLength(1)

    // lowering to a specific role takes the lower rows away again
    expect(
      await attempt(
        ids.designer,
        `UPDATE project_roles SET role = 'read-specific' WHERE project_id = $1 AND project_user_id = $2`,
        [own.project, stranger],
      ),
    ).toBeNull()
    expect(
      await count(
        `SELECT count(*)::int AS n FROM subproject_roles WHERE project_user_id = $1`,
        [stranger],
      ),
    ).toBe(0)
    expect(
      await count(
        `SELECT count(*)::int AS n FROM place_roles WHERE project_user_id = $1`,
        [stranger],
      ),
    ).toBe(0)
  })

  it('a general population role reaches its existing and future children; narrowing or removing it revokes child access', async () => {
    await asSuperuser(db)
    const stranger = await projectUserOf('stranger@example.com')
    const later = randomUUID()
    const grant = (role: string) =>
      attempt(
        ids.designer,
        `INSERT INTO place_roles (place_id, project_user_id, role) VALUES ($1, $2, $3::user_roles_enum)
         ON CONFLICT (project_user_id, place_id) DO UPDATE SET role = EXCLUDED.role, label = EXCLUDED.label`,
        [own.place, stranger, role],
      )
    const rolesAt = async (places: string[]) =>
      (
        await run(
          ids.stranger,
          `SELECT role FROM place_roles WHERE project_user_id = $1 AND place_id = ANY($2) ORDER BY place_id`,
          [stranger, places],
        )
      ).rows.map((r) => r.role)
    for (const [table, column, id] of [
      ['project_roles', 'project_id', own.project],
      ['subproject_roles', 'subproject_id', own.subproject],
    ]) {
      expect(
        await attempt(
          ids.designer,
          `INSERT INTO ${table} (${column}, project_user_id, role) VALUES ($1, $2, 'read-specific')
         ON CONFLICT (project_user_id, ${column}) DO UPDATE SET role = EXCLUDED.role`,
          [id, stranger],
        ),
      ).toBeNull()
    }
    expect(await rolesAt([f.childPlace])).toEqual([])
    expect(await grant('write-all')).toBeNull()
    expect(await rolesAt([f.childPlace])).toEqual(['write-all'])
    expect(await rolesAt([ids.otherPlace])).toEqual([])
    expect(
      (
        await run(
          ids.stranger,
          `SELECT user_can_write_place($1, $2) AS allowed`,
          [f.childPlace, ids.stranger],
        )
      ).rows,
    ).toEqual([{ allowed: true }])
    expect(
      await attempt(
        ids.writer,
        `INSERT INTO places (place_id, parent_id, subproject_id, level) VALUES ($1, $2, $3, 2)`,
        [later, own.place, own.subproject],
      ),
    ).toBeNull()
    const children = [f.childPlace, later]
    expect(await rolesAt(children)).toEqual(['write-all', 'write-all'])
    expect(await grant('read-all')).toBeNull()
    expect(await rolesAt(children)).toEqual(['read-all', 'read-all'])
    expect(await grant('read-specific')).toBeNull()
    expect(await rolesAt(children)).toEqual([])
    expect(await grant('write-all')).toBeNull()
    expect(
      await attempt(
        ids.designer,
        `DELETE FROM place_roles WHERE project_user_id = $1 AND place_id = $2`,
        [stranger, own.place],
      ),
    ).toBeNull()
    expect(await rolesAt(children)).toEqual([])
  })

  it('a new subpopulation does not bypass a specific population role by inheriting from the subproject', async () => {
    const parent = randomUUID()
    const child = randomUUID()
    await run(
      ids.writer,
      `INSERT INTO places (place_id, subproject_id, level) VALUES ($1, $2, 1)`,
      [parent, own.subproject],
    )
    await asSuperuser(db)
    const reader = await projectUserOf('reader@example.com')
    const change = await run(
      ids.designer,
      `UPDATE place_roles SET role = 'read-specific' WHERE project_user_id = $1 AND place_id = $2`,
      [reader, parent],
    )
    expect(change.affectedRows).toBe(1)
    await run(
      ids.writer,
      `INSERT INTO places (place_id, parent_id, subproject_id, level) VALUES ($1, $2, $3, 2)`,
      [child, parent, own.subproject],
    )
    expect(
      (
        await run(
          ids.reader,
          `SELECT place_id FROM places WHERE place_id IN ($1, $2)`,
          [parent, child],
        )
      ).rows,
    ).toEqual([{ place_id: parent }])
    expect(
      await count(
        `SELECT count(*)::int AS n FROM place_roles WHERE place_id = $1 AND project_user_id = $2`,
        [child, reader],
      ),
    ).toBe(0)
  })

  it('only triggers set the owner role', async () => {
    const stranger = await projectUserOf('stranger@example.com')
    const failure = await attempt(
      ids.designer,
      `INSERT INTO project_roles (project_id, project_user_id, role) VALUES ($1, $2, 'own')`,
      [own.project, stranger],
    )
    expect(failure).toMatchObject({ code: '42501' })
    expect(failure?.message).toContain('Only triggers may set the owner role')
  })
})

describe('role policies: history', () => {
  const addHistory = (userId: string, subproject: string) =>
    attempt(
      userId,
      `INSERT INTO places_history (place_id, subproject_id, level) VALUES ($1, $2, 1)`,
      [randomUUID(), subproject],
    )

  it('the API role writes history only where it writes the row', async () => {
    expect(await addHistory(ids.writer, own.subproject)).toBeNull()
    const elsewhere = await addHistory(ids.writer, other.subproject)
    expect(elsewhere).toMatchObject({ code: '42501' })
    expect(elsewhere?.message).toContain('row-level security policy')
    expect(await addHistory(ids.reader, own.subproject)).toMatchObject({
      code: '42501',
    })
  })

  it('a partition made later gets no API access either', async () => {
    await asSuperuser(db)
    // a range no copied row lies in
    await db.exec(
      `CREATE TABLE places_history_zc PARTITION OF places_history
         FOR VALUES FROM ('2001-01-01') TO ('2002-01-01')`,
    )
    expect(
      (
        await db.query(
          `SELECT has_table_privilege('app_user', 'places_history_zc', 'SELECT') AS ok`,
        )
      ).rows[0].ok,
    ).toBe(false)
    await db.query(
      `INSERT INTO places_history (place_id, subproject_id, level, updated_at)
       VALUES ($1, $2, 1, '2001-06-01')`,
      [own.place, own.subproject],
    )
    // directly: refused. Through the parent: in scope like any history row
    expect(
      await attempt(ids.reader, `SELECT count(*) FROM places_history_zc`),
    ).toMatchObject({ code: '42501' })
    const inScope = `SELECT count(*)::int AS n FROM places_history WHERE updated_at = '2001-06-01'`
    expect((await run(ids.reader, inScope)).rows[0].n).toBe(1)
    expect((await run(ids.stranger, inScope)).rows[0].n).toBe(0)
  })
})

describe('role policies: users, accounts, messages', () => {
  it('everyone changes their own user row, an app admin any', async () => {
    expect(
      await attempt(
        ids.writer,
        `UPDATE users SET name = 'Writer' WHERE user_id = $1`,
        [ids.writer],
      ),
    ).toBeNull()
    const somebodyElse = await run(
      ids.writer,
      `UPDATE users SET name = 'Nope' WHERE user_id = $1`,
      [ids.reader],
    )
    expect(somebodyElse.affectedRows).toBe(0)
    expect(
      await attempt(
        f.extra.admin,
        `UPDATE users SET name = 'Reader' WHERE user_id = $1`,
        [ids.reader],
        true,
      ),
    ).toBeNull()
    expect(
      await count(
        `SELECT count(*)::int AS n FROM users WHERE user_id = $1 AND name = 'Reader'`,
        [ids.reader],
      ),
    ).toBe(1)
  })

  it("creating a user row or an account for somebody else is an app admin's", async () => {
    const somebody = randomUUID()
    expect(
      await attempt(
        ids.writer,
        `INSERT INTO users (user_id, email) VALUES ($1, 'somebody@example.com')`,
        [somebody],
      ),
    ).toMatchObject({ code: '42501' })
    expect(
      await attempt(
        f.extra.admin,
        `INSERT INTO users (user_id, email) VALUES ($1, 'somebody@example.com')`,
        [somebody],
        true,
      ),
    ).toBeNull()

    const account = randomUUID()
    expect(
      await attempt(
        ids.writer,
        `INSERT INTO accounts (account_id, user_id, email, type) VALUES ($1, $2, 'reader@example.com', 'free')`,
        [account, ids.reader],
      ),
    ).toMatchObject({ code: '42501' })
    expect(
      await attempt(
        ids.writer,
        `INSERT INTO accounts (account_id, user_id, email, type) VALUES ($1, $2, 'writer@example.com', 'free')`,
        [randomUUID(), ids.writer],
      ),
    ).toBeNull()
    expect(
      await attempt(
        f.extra.admin,
        `INSERT INTO accounts (account_id, user_id, email, type) VALUES ($1, $2, 'reader@example.com', 'premium')`,
        [account, ids.reader],
        true,
      ),
    ).toBeNull()
  })

  it('messages: everybody reads them, only app admins write them', async () => {
    await asSuperuser(db)
    await db.query(
      `INSERT INTO messages (message_id, message) VALUES ($1, 'News')`,
      [randomUUID()],
    )
    expect(
      (await run(ids.stranger, `SELECT message_id FROM messages`)).rows.length,
    ).toBeGreaterThan(0)
    expect(
      await attempt(
        ids.writer,
        `INSERT INTO messages (message_id, message) VALUES ($1, 'Nope')`,
        [randomUUID()],
      ),
    ).toMatchObject({ code: '42501' })
    expect(
      await attempt(
        f.extra.admin,
        `INSERT INTO messages (message_id, message) VALUES ($1, 'Yes')`,
        [randomUUID()],
        true,
      ),
    ).toBeNull()
  })

  it('a member deletes neither another user nor their account: the user and an app admin do', async () => {
    // every member of a project reads the other members' user rows, and the
    // account a project is under. A deleted user takes the login and every
    // project under their accounts along, and no trigger refuses it: the
    // policy is the only gate (22 December 2026)
    await asSuperuser(db)
    await db.exec(`SET electric.syncing TO 'true'`)
    const victim = randomUUID()
    const victimsAccount = randomUUID()
    const victimsProject = randomUUID()
    await db.query(`INSERT INTO users (user_id, email) VALUES ($1, $2)`, [
      victim,
      `${randomUUID()}@example.com`,
    ])
    await db.query(
      `INSERT INTO accounts (account_id, user_id, email, type) VALUES ($1, $2, $3, 'free')`,
      [victimsAccount, victim, `${randomUUID()}@example.com`],
    )
    // a project under that account, which the writer reads
    await db.query(
      `INSERT INTO projects (project_id, name, account_id) VALUES ($1, 'Victim', $2)`,
      [victimsProject, victimsAccount],
    )
    await db.query(
      `INSERT INTO project_users (project_id, email) VALUES ($1, 'writer@example.com')`,
      [victimsProject],
    )
    await db.query(
      `INSERT INTO project_roles (project_id, project_user_id, role)
       SELECT $1, project_user_id, 'read-all' FROM project_users
       WHERE project_id = $1 AND email = 'writer@example.com'`,
      [victimsProject],
    )
    await db.exec(`SET electric.syncing TO DEFAULT`)

    expect(
      (
        await run(ids.writer, `SELECT user_id FROM users WHERE user_id = $1`, [
          victim,
        ])
      ).rows.length,
    ).toBe(1)
    expect(
      (
        await run(
          ids.writer,
          `SELECT account_id FROM accounts WHERE account_id = $1`,
          [victimsAccount],
        )
      ).rows.length,
    ).toBe(1)
    expect(
      (await run(ids.writer, `DELETE FROM users WHERE user_id = $1`, [victim]))
        .affectedRows,
    ).toBe(0)
    expect(
      (
        await run(ids.writer, `DELETE FROM accounts WHERE account_id = $1`, [
          victimsAccount,
        ])
      ).affectedRows,
    ).toBe(0)
    expect(
      await count(`SELECT count(*)::int AS n FROM users WHERE user_id = $1`, [
        victim,
      ]),
    ).toBe(1)
    expect(
      await count(
        `SELECT count(*)::int AS n FROM projects WHERE project_id = $1`,
        [victimsProject],
      ),
    ).toBe(1)

    // one's own rows, and an app admin's
    await asSuperuser(db)
    const mine = randomUUID()
    const theirs = randomUUID()
    const myAccount = randomUUID()
    const theirAccount = randomUUID()
    await db.query(
      `INSERT INTO users (user_id, email) VALUES ($1, $3), ($2, $4)`,
      [
        mine,
        theirs,
        `${randomUUID()}@example.com`,
        `${randomUUID()}@example.com`,
      ],
    )
    await db.query(
      `INSERT INTO accounts (account_id, user_id, email, type)
       VALUES ($1, $2, $3, 'free'), ($4, $5, $6, 'free')`,
      [
        myAccount,
        mine,
        `${randomUUID()}@example.com`,
        theirAccount,
        theirs,
        `${randomUUID()}@example.com`,
      ],
    )
    expect(
      (
        await run(mine, `DELETE FROM accounts WHERE account_id = $1`, [
          myAccount,
        ])
      ).affectedRows,
    ).toBe(1)
    expect(
      (await run(mine, `DELETE FROM users WHERE user_id = $1`, [mine]))
        .affectedRows,
    ).toBe(1)
    expect(
      await attempt(
        f.extra.admin,
        `DELETE FROM accounts WHERE account_id = $1`,
        [theirAccount],
        true,
      ),
    ).toBeNull()
    expect(
      await attempt(
        f.extra.admin,
        `DELETE FROM users WHERE user_id = $1`,
        [theirs],
        true,
      ),
    ).toBeNull()
    expect(
      await count(
        `SELECT count(*)::int AS n FROM users WHERE user_id IN ($1, $2)`,
        [mine, theirs],
      ),
    ).toBe(0)
    expect(
      await count(
        `SELECT count(*)::int AS n FROM accounts WHERE account_id IN ($1, $2)`,
        [myAccount, theirAccount],
      ),
    ).toBe(0)
  })

  it('messages are deleted by app admins only', async () => {
    await asSuperuser(db)
    const message = randomUUID()
    await db.query(
      `INSERT INTO messages (message_id, message) VALUES ($1, 'To go')`,
      [message],
    )
    expect(
      (
        await run(ids.writer, `DELETE FROM messages WHERE message_id = $1`, [
          message,
        ])
      ).affectedRows,
    ).toBe(0)
    expect(
      await count(
        `SELECT count(*)::int AS n FROM messages WHERE message_id = $1`,
        [message],
      ),
    ).toBe(1)
    expect(
      await attempt(
        f.extra.admin,
        `DELETE FROM messages WHERE message_id = $1`,
        [message],
        true,
      ),
    ).toBeNull()
    expect(
      await count(
        `SELECT count(*)::int AS n FROM messages WHERE message_id = $1`,
        [message],
      ),
    ).toBe(0)
  })

  it('a reader deletes no child row of a table without a trigger; a writer deletes their own', async () => {
    // like users and accounts these tables have no write-permission trigger:
    // their policy is the only gate on a delete too
    const withoutTrigger = new Set([
      'check_taxa',
      'check_quantities',
      'action_taxa',
      'action_quantities',
      'check_report_quantities',
      'action_report_quantities',
      'list_values',
      'wms_service_layers',
      'wfs_service_layers',
      'chart_subjects',
    ])
    const seeded = f.rows.filter(
      (row) => withoutTrigger.has(row.table) && row.scope === 'own',
    )
    expect(new Set(seeded.map((row) => row.table)).size).toBe(10)
    for (const { table, id } of seeded) {
      const key =
        shapeDefinitions[table as keyof typeof shapeDefinitions].primaryKey[0]
      expect(
        (await run(ids.reader, `DELETE FROM ${table} WHERE ${key} = $1`, [id]))
          .affectedRows,
        table,
      ).toBe(0)
      expect(
        await count(
          `SELECT count(*)::int AS n FROM ${table} WHERE ${key} = $1`,
          [id],
        ),
        table,
      ).toBe(1)
    }

    // and a writer deletes a child row of their own
    const check = randomUUID()
    const taxon = randomUUID()
    expect(
      await attempt(
        ids.writer,
        `INSERT INTO checks (check_id, place_id) VALUES ($1, $2)`,
        [check, own.place],
      ),
    ).toBeNull()
    expect(
      await attempt(
        ids.writer,
        `INSERT INTO check_taxa (check_taxon_id, check_id, quantity_numeric) VALUES ($1, $2, 3)`,
        [taxon, check],
      ),
    ).toBeNull()
    expect(
      (
        await run(
          ids.writer,
          `DELETE FROM check_taxa WHERE check_taxon_id = $1`,
          [taxon],
        )
      ).affectedRows,
    ).toBe(1)
  })
})

describe('role policies: the OGC API – Features reader role', () => {
  it('still reads the tables its collections are built from', async () => {
    const tables = [
      'projects',
      'subprojects',
      'places',
      'actions',
      'checks',
      'list_values',
    ]
    const total: Record<string, number> = {}
    await asSuperuser(db)
    for (const table of tables) {
      total[table] = await count(`SELECT count(*)::int AS n FROM "${table}"`)
    }
    await db.exec(`SET ROLE oapif_reader`)
    try {
      for (const table of tables) {
        expect(
          (await db.query(`SELECT count(*)::int AS n FROM "${table}"`)).rows[0]
            .n,
          table,
        ).toBe(total[table])
      }
    } finally {
      await db.exec(`RESET ROLE`)
    }
  })
})

describe('role policies: speed', () => {
  it('a one-row update checks the row by probes, not by building the caller’s scope', async () => {
    await asAppUser(db, ids.writer)
    const plan = (
      await db.query(
        `EXPLAIN (FORMAT JSON) UPDATE checks SET date = now() WHERE check_id = $1`,
        [randomUUID()],
      )
    ).rows[0]
    const text = JSON.stringify(plan['QUERY PLAN'])
    expect(text).toContain('user_reads_place')
    // none of the tables a read scope would have had to gather is scanned
    for (const table of [
      'places',
      'place_roles',
      'subprojects',
      'subproject_roles',
      'project_roles',
      'project_users',
    ]) {
      expect(text, table).not.toContain(`"Relation Name": "${table}"`)
    }
  })
})
