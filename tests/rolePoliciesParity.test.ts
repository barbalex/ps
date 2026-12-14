import { describe, expect, it } from 'vitest'

import { shapeDefinitions } from '../backend/auth/shapeDefinitions.mjs'
import {
  asAppUser,
  asSuperuser,
  getPolicyFixture,
} from './helpers/rolePoliciesFixture.ts'

/**
 * What the API role sees of a table must be what the sync shape delivers for
 * it, live and in the history tables: the shapes scope Electric, the
 * policies scope PostgREST, and the two must not drift apart.
 */

const f = await getPolicyFixture()

const { ids, extra } = f
const users = [
  ['reader', ids.reader],
  ['writer', ids.writer],
  ['designer', ids.designer],
  ['outsider: a subproject role but no project role', ids.outsider],
  ['stranger: a place role but no project role', ids.stranger],
  [
    'member of one subproject: specific on the project, writer there',
    extra.pinned,
  ],
] as const

const primaryKeyOf = (table: string) =>
  shapeDefinitions[table as keyof typeof shapeDefinitions]?.primaryKey[0] ??
  `${table.slice(0, -1)}_id`

// every table a shape scopes, except the two the API role has no access to
// at all (asserted in rolePolicies.test.ts)
const shapedTables = Object.keys(shapeDefinitions).filter((table) => {
  const definition = shapeDefinitions[table as keyof typeof shapeDefinitions]
  return (
    definition.where && table !== 'auth_sessions' && table !== 'auth_accounts'
  )
})

/** the shape's own where clause, evaluated without policies */
const keysByShape = async (table: string, userId: string, history: boolean) => {
  await asSuperuser(f.db)
  const definition = shapeDefinitions[table as keyof typeof shapeDefinitions]
  const where = definition.where!.replaceAll('$1', `'${userId}'::uuid`)
  const relation = history ? `${table}_history` : table
  return (
    await f.db.query(
      `SELECT ${primaryKeyOf(table)}::text AS id FROM "${relation}" WHERE ${where} ORDER BY 1`,
    )
  ).rows.map((row) => row.id)
}

const keysByPolicy = async (
  table: string,
  userId: string,
  history: boolean,
) => {
  await asAppUser(f.db, userId)
  const relation = history ? `${table}_history` : table
  return (
    await f.db.query(
      `SELECT ${primaryKeyOf(table)}::text AS id FROM "${relation}" ORDER BY 1`,
    )
  ).rows.map((row) => row.id)
}

const hasHistory = async (table: string) =>
  (
    await f.db.query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1`,
      [`${table}_history`],
    )
  ).rows.length > 0

describe('role policies deliver what the sync shapes deliver', () => {
  for (const [name, userId] of users) {
    describe(`as ${name}`, () => {
      for (const table of shapedTables) {
        it(table, async () => {
          expect(await keysByPolicy(table, userId, false)).toEqual(
            await keysByShape(table, userId, false),
          )
          if (await hasHistory(table)) {
            expect(await keysByPolicy(table, userId, true)).toEqual(
              await keysByShape(table, userId, true),
            )
          }
        })
      }
    })
  }

  it('and the assignments are not compared vacuously: a subproject’s go with the subproject, not with its project', async () => {
    for (const [table, id] of Object.entries(f.sibling.assignments)) {
      const key = primaryKeyOf(table)
      for (const [userId, expected] of [
        [ids.reader, [id]],
        [extra.pinned, []],
      ] as const) {
        expect(
          (await keysByShape(table, userId, false)).filter((k) => k === id),
          `${table}, shape`,
        ).toEqual(expected)
        await asAppUser(f.db, userId)
        expect(
          (
            await f.db.query(`SELECT 1 FROM "${table}" WHERE "${key}" = $1`, [
              id,
            ])
          ).rows.length,
          `${table}, policy`,
        ).toBe(expected.length)
      }
    }
  })

  it('and the comparison is not vacuous: a reader sees every seeded row of the fixture project and none of the other project', async () => {
    await asAppUser(f.db, f.ids.reader)
    // users, accounts and user_messages belong to a person, not to a project
    const personal = new Set(['users', 'accounts', 'user_messages'])
    for (const { table, scope, id } of f.rows) {
      if (personal.has(table)) continue
      const key = primaryKeyOf(table)
      const visible = (
        await f.db.query(`SELECT 1 FROM "${table}" WHERE "${key}" = $1`, [id])
      ).rows.length
      expect(visible, `${table}, ${scope}`).toBe(scope === 'own' ? 1 : 0)
    }
  })
})
