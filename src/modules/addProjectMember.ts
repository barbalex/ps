import type { PGliteInterface, Transaction } from '@electric-sql/pglite'
import { v7 as uuidv7 } from 'uuid'

import type UserRolesEnum from '../models/public/UserRolesEnum.ts'
import { checkWritePermission } from './checkWritePermission.ts'

export type MemberScope =
  | { kind: 'project'; projectId: string }
  | { kind: 'subproject'; projectId: string; subprojectId: string }
  | { kind: 'place'; projectId: string; placeId: string }

export type InitialRole = Exclude<UserRolesEnum, 'own'>
type Level = MemberScope['kind']
type RoleLocation = { level: Level; id: string }
type MemberInsert = {
  table: 'project_users' | `${Level}_roles`
  operation: 'insert'
  draft: Record<string, string>
}

export const projectOwnerSql = `SELECT EXISTS (
  SELECT FROM project_roles WHERE project_id = $1 AND role = 'own'
    AND project_user_id IN (SELECT project_user_id FROM user_project_user_ids($2))
) AS owner`

export class MemberGrantError extends Error {
  constructor(
    readonly reason: 'scope' | 'email' | 'permission' | 'existingChildren',
  ) {
    super(reason)
  }
}

async function rolePath(tx: Transaction, scope: MemberScope) {
  const path: RoleLocation[] = [{ level: 'project', id: scope.projectId }]
  if (scope.kind === 'project') return path
  const result =
    scope.kind === 'place' ?
      await tx.query<{ subproject_id: string; parent_id: string | null }>(
        `SELECT s.subproject_id, p.parent_id FROM places p
       JOIN subprojects s USING (subproject_id)
       WHERE s.project_id = $1 AND p.place_id = $2 AND (p.parent_id IS NULL OR EXISTS (
         SELECT FROM places parent WHERE parent.place_id = p.parent_id AND parent.subproject_id = s.subproject_id))`,
        [scope.projectId, scope.placeId],
      )
    : await tx.query<{ subproject_id: string; parent_id: null }>(
        `SELECT subproject_id, NULL AS parent_id FROM subprojects WHERE project_id = $1 AND subproject_id = $2`,
        [scope.projectId, scope.subprojectId],
      )
  const row = result.rows[0]
  if (!row) throw new MemberGrantError('scope')
  path.push({ level: 'subproject', id: row.subproject_id })
  if (row.parent_id) path.push({ level: 'place', id: row.parent_id })
  if (scope.kind === 'place') path.push({ level: 'place', id: scope.placeId })
  return path
}

// In an incomplete legacy membership, inserting a missing parent role can
// cascade over existing descendants. Never repair that by changing their access.
const hasDescendants = {
  project: `SELECT FROM subproject_roles WHERE project_user_id = $1 AND subproject_id IN
    (SELECT subproject_id FROM subprojects WHERE project_id = $2)
    UNION ALL SELECT FROM place_roles JOIN places USING (place_id) JOIN subprojects USING (subproject_id)
    WHERE project_user_id = $1 AND project_id = $2 LIMIT 1`,
  subproject: `SELECT FROM place_roles JOIN places USING (place_id) WHERE project_user_id = $1 AND subproject_id = $2 LIMIT 1`,
  place: `SELECT FROM place_roles JOIN places USING (place_id) WHERE project_user_id = $1 AND parent_id = $2 LIMIT 1`,
}

const existingRole = async (
  tx: Transaction,
  memberId: string,
  { level, id }: RoleLocation,
) =>
  (
    await tx.query<{ id: string }>(
      `SELECT ${level}_role_id AS id FROM ${level}_roles WHERE ${level}_id = $1 AND project_user_id = $2`,
      [id, memberId],
    )
  ).rows[0]?.id

export const addProjectMember = (
  db: Pick<PGliteInterface, 'transaction'>,
  userId: string,
  scope: MemberScope,
  email: string,
  role: InitialRole,
) =>
  db.transaction(async (tx) => {
    const path = await rolePath(tx, scope)
    const normalized = email.trim().toLowerCase()
    if (!normalized) throw new MemberGrantError('email')
    const directory = await tx.query<{ project_user_id: string }>(
      'SELECT project_user_id FROM project_users WHERE project_id = $1 AND email = $2',
      [scope.projectId, normalized],
    )
    const existing = directory.rows[0]
    const memberId = existing?.project_user_id ?? uuidv7()
    const operations: MemberInsert[] = []
    if (existing) {
      const target = await existingRole(tx, memberId, path[path.length - 1])
      if (target)
        return {
          createdId: scope.kind === 'project' ? memberId : target,
          operations,
        }
    }
    const insert = async (
      table: MemberInsert['table'],
      draft: MemberInsert['draft'],
    ) => {
      const permission = await checkWritePermission(
        tx,
        userId,
        table,
        draft,
        'insert',
      )
      if (!permission.allowed) throw new MemberGrantError('permission')
      const keys = Object.keys(draft)
      await tx.query(
        `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')})`,
        Object.values(draft),
      )
      operations.push({ table, operation: 'insert', draft })
    }
    if (!existing) {
      await insert('project_users', {
        project_user_id: memberId,
        project_id: scope.projectId,
        email: normalized,
      })
    }

    let createdId = memberId
    for (const [i, { level, id }] of path.entries()) {
      const target = i === path.length - 1
      const pk = `${level}_role_id`
      const fk = `${level}_id`
      const table = `${level}_roles` as const
      if (
        !target &&
        existing &&
        (await existingRole(tx, memberId, { level, id }))
      )
        continue
      if (
        existing &&
        (await tx.query(hasDescendants[level], [memberId, id])).rows.length
      ) {
        throw new MemberGrantError('existingChildren')
      }
      if (
        target &&
        role === 'design' &&
        !(
          await tx.query<{ owner: boolean }>(projectOwnerSql, [
            scope.projectId,
            userId,
          ])
        ).rows[0]?.owner
      ) {
        throw new MemberGrantError('permission')
      }
      const roleId = uuidv7()
      await insert(table, {
        [pk]: roleId,
        [fk]: id,
        project_user_id: memberId,
        role: target ? role : 'read-specific',
      })
      if (target && level !== 'project') createdId = roleId
    }
    return { createdId, operations }
  })
