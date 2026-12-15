import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { createTestDb } from './helpers/createTestDb.ts'
import {
  asAppUser,
  asSuperuser,
  createRolePoliciesDb,
} from './helpers/rolePoliciesFixture.ts'

/**
 * 38_assignmentProjectId.sql: a subproject's qc and export assignments carry
 * their project, which the shapes and the role policies reach them by.
 */

const migration = readFileSync(
  new URL('../backend/db/init/38_assignmentProjectId.sql', import.meta.url),
  'utf8',
)
const guard = readFileSync(
  new URL('../src/sql/syncReplaceStaleUniqueRows.sql', import.meta.url),
  'utf8',
)

const qc = '81000000-0000-7000-8000-000000000001'
const projectQc = '82000000-0000-7000-8000-000000000001'
const secondSubproject = '83000000-0000-7000-8000-000000000001'
const exported = '84000000-0000-7000-8000-000000000001'

describe('a subproject assignment on the server', async () => {
  const { db, ids } = await createRolePoliciesDb()
  await asSuperuser(db)
  await db.exec(migration)
  // the fixture rows are seeded under the sync flag: qcs has a
  // write-permission trigger since 2026-12, as subprojects has
  await db.exec(`
    SET electric.syncing TO 'true';
    INSERT INTO qcs (qcs_id, name_de) VALUES ('${qc}', 'Prüfung');
    INSERT INTO project_qcs (project_qc_id, project_id, name_de)
      VALUES ('${projectQc}', '${ids.project}', 'Projekt-Prüfung');
    INSERT INTO subprojects (subproject_id, project_id, name)
      VALUES ('${secondSubproject}', '${ids.project}', 'Second');
    SET electric.syncing TO DEFAULT;
  `)

  it('written without its project, reaches the project’s readers', async () => {
    await asAppUser(db, ids.writer)
    await db.query(
      `INSERT INTO qc_assignments (subproject_id, qc_id) VALUES ($1, $2)`,
      [ids.subproject, qc],
    )

    await asAppUser(db, ids.reader)
    const read = await db.query<{ project_id: string }>(
      `SELECT project_id FROM qc_assignments WHERE qc_id = $1`,
      [qc],
    )
    expect(read.rows).toEqual([{ project_id: ids.project }])

    await asAppUser(db, ids.writer)
    const removed = await db.query(
      `DELETE FROM qc_assignments WHERE qc_id = $1`,
      [qc],
    )
    expect(removed.affectedRows).toBe(1)
  })

  it('lets two subprojects share a project qc, the project level once', async () => {
    await asSuperuser(db)
    await db.query(
      `INSERT INTO project_qc_assignments (subproject_id, project_qc_id)
       VALUES ($1, $3), ($2, $3)`,
      [ids.subproject, secondSubproject, projectQc],
    )
    const rows = await db.query<{ project_id: string }>(
      `SELECT project_id FROM project_qc_assignments WHERE project_qc_id = $1`,
      [projectQc],
    )
    expect(rows.rows).toEqual([
      { project_id: ids.project },
      { project_id: ids.project },
    ])

    const projectLevel = `INSERT INTO project_qc_assignments (project_id, project_qc_id) VALUES ($1, $2)`
    await db.query(projectLevel, [ids.project, projectQc])
    await expect(
      db.query(projectLevel, [ids.project, projectQc]),
    ).rejects.toMatchObject({ code: '23505' })
  })

  it('repairs the rows written before, and again changes nothing', async () => {
    await asSuperuser(db)
    // as a client before the trigger wrote it
    await db.exec(
      `ALTER TABLE export_assignments DISABLE TRIGGER assignments_set_project_id_trigger`,
    )
    await db.exec(`
      SET electric.syncing TO 'true';
      INSERT INTO exports (exports_id, name_de) VALUES ('${exported}', 'Export');
      INSERT INTO export_assignments (subproject_id, exports_id)
        VALUES ('${ids.subproject}', '${exported}');
      SET electric.syncing TO DEFAULT;
    `)
    await db.exec(
      `ALTER TABLE export_assignments ENABLE TRIGGER assignments_set_project_id_trigger`,
    )
    const projectOf = `SELECT project_id FROM export_assignments WHERE exports_id = $1`
    expect((await db.query(projectOf, [exported])).rows).toEqual([
      { project_id: null },
    ])

    await db.exec(migration)
    await db.exec(migration)
    const after = await db.query<{ project_id: string }>(projectOf, [exported])
    expect(after.rows).toEqual([{ project_id: ids.project }])
  })
})

describe('a subproject assignment in the browser', () => {
  it('keeps its sibling of another subproject when the sync delivers it', async () => {
    const { db, ids } = await createTestDb()
    await db.exec(guard)
    await db.exec(`
      SET electric.syncing TO 'true';
      INSERT INTO subprojects (subproject_id, project_id, name)
        VALUES ('${secondSubproject}', '${ids.project}', 'Second');
      INSERT INTO project_qcs (project_qc_id, project_id, name_de)
        VALUES ('${projectQc}', '${ids.project}', 'Projekt-Prüfung');
      INSERT INTO project_qc_assignments (project_id, subproject_id, project_qc_id) VALUES
        ('${ids.project}', '${ids.subproject}', '${projectQc}'),
        ('${ids.project}', '${secondSubproject}', '${projectQc}');
    `)
    const rows = await db.query(`SELECT 1 FROM project_qc_assignments`)
    expect(rows.rows).toHaveLength(2)
  })
})
