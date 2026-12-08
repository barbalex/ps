import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { diagnosticsOf, type SyncFacts } from '../src/agent/diagnostics.ts'
import { syncFieldViews } from '../src/agent/fieldViews.ts'
import { projectsOf } from '../src/agent/overview.ts'
import { chooseSubprojects, subprojectsOf } from '../src/agent/workingSet.ts'
import { applyGisSchema } from '../src/agent/gis.ts'
import {
  POINT,
  addAnotherSubproject,
  anotherSubproject,
  asSync,
  collection,
  createAgentDb,
  ids,
  resetFixture,
  views,
} from './helpers.ts'

// The working set (src/agent/workingSet.ts): which of a project's subprojects
// the GIS is offered — the choice written, the layers brought in line with it
// in the same transaction, and what the overview and a diagnostics report say
// of it. The round on its own is test/fieldViews.test.ts.

let db: PGlite

// the schema is set up once per file: it takes seconds, the reset does not
beforeAll(async () => {
  db = await createAgentDb()
})

beforeEach(async () => {
  await resetFixture(db)
})

afterAll(async () => {
  await db.close()
})

/** the five layers of the fixture, with the project areas — as the catalog lists them */
const FIXTURE = [
  'projects',
  views.actionsPoints,
  views.checksPolygons,
  views.placesPoints,
  views.placesPolygons,
  views.childPoints,
]

/** the second subproject’s layer (helpers.ts, addAnotherSubproject) */
const B = 'test_project_b_populations_points'

const NOTHING = { created: [], extended: [], recreated: [], dropped: [] }

const quiet = { count: 0, last: null }
/** a sync that applied nothing and erred in no way */
const noSync: SyncFacts = {
  lastAppliedAt: null,
  errorsByKind: { refused: quiet, apply: quiet, timeout: quiet, other: quiet },
}

/** the views of the gis schema a GIS lists */
const inGis = async () =>
  (
    await db.query<{ view: string }>(
      `SELECT c.relname AS view FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'gis' AND c.relkind = 'v' AND c.relname <> 'field_columns'
       ORDER BY 1`,
    )
  ).rows.map((row) => row.view)

/** a project’s subprojects as the agent lists them */
const listedFor = (projectId: string) =>
  db.transaction((tx) => subprojectsOf(tx, projectId))
const listed = () => listedFor(ids.project)

/** the local data’s projects by name, each with how many of its subprojects the GIS offers */
const shown = async () =>
  (await db.transaction((tx) => projectsOf(tx))).map(({ name, chosen }) => ({
    name,
    chosen,
  }))

/** what the working set’s tables hold: the reduced projects, and the chosen subprojects */
const written = async () =>
  (
    await db.query<{
      kind: string
      project: string
      subproject: string | null
    }>(
      `SELECT 'reduced' AS kind, project_id::text AS project, NULL::text AS subproject
         FROM ps_gis.reduced_projects
       UNION ALL
       SELECT 'chosen', project_id::text, subproject_id::text
         FROM ps_gis.chosen_subprojects
       ORDER BY 1, 2, 3`,
    )
  ).rows

const sync = () => db.transaction((tx) => syncFieldViews(tx))

describe('the working set — the subprojects the GIS is offered', () => {
  it('lists a project’s subprojects by name, with their places and whether the GIS offers each', async () => {
    await addAnotherSubproject(db)
    // the fixture’s subproject: three places of the first level — one without a
    // geometry — and a child of the second
    expect(await listed()).toEqual([
      { id: ids.subproject, name: 'A subproject', places: 4, inGis: true },
      { id: anotherSubproject, name: 'B', places: 1, inGis: true },
    ])
    // reduced to B: A is listed still, and not offered
    await chooseSubprojects(db, ids.project, [anotherSubproject])
    expect(await listed()).toEqual([
      { id: ids.subproject, name: 'A subproject', places: 4, inGis: false },
      { id: anotherSubproject, name: 'B', places: 1, inGis: true },
    ])
  })

  it('says of the local data’s projects how many subprojects the GIS offers — null where a project is whole', async () => {
    expect(await shown()).toEqual([
      { name: 'Other Project', chosen: null },
      { name: 'Test Project', chosen: null },
    ])
    await addAnotherSubproject(db)
    await chooseSubprojects(db, ids.project, [anotherSubproject])
    expect(await shown()).toEqual([
      { name: 'Other Project', chosen: null },
      { name: 'Test Project', chosen: 1 },
    ])
    await chooseSubprojects(db, ids.project, null)
    expect(await shown()).toEqual([
      { name: 'Other Project', chosen: null },
      { name: 'Test Project', chosen: null },
    ])
  })

  it('reduces a project to the subprojects named — their layers stay, the others’ go with the choice, and the answer says so', async () => {
    await addAnotherSubproject(db)
    await sync()
    expect(
      await chooseSubprojects(db, ids.project, [anotherSubproject]),
    ).toEqual({ chosen: 1, dropped: 5, created: 0 })
    // the project areas stay: no subproject carries them
    expect(await inGis()).toEqual(['projects', B])
    expect(await written()).toEqual([
      { kind: 'chosen', project: ids.project, subproject: anotherSubproject },
      { kind: 'reduced', project: ids.project, subproject: null },
    ])
    // no round is left for: the next has nothing to do
    expect(await sync()).toEqual(NOTHING)
  })

  it('makes with the choice the layer of a subproject whose rows no round saw yet', async () => {
    // B arrived, and no round ran since
    await addAnotherSubproject(db)
    expect(
      await chooseSubprojects(db, ids.project, [anotherSubproject]),
    ).toEqual({ chosen: 1, dropped: 5, created: 1 })
    expect(await inGis()).toEqual(['projects', B])
    expect(await sync()).toEqual(NOTHING)
  })

  it('makes a project whole again where it is told null — the layers of every subproject come back', async () => {
    await addAnotherSubproject(db)
    await chooseSubprojects(db, ids.project, [ids.subproject])
    expect(await inGis()).toEqual(FIXTURE)
    expect(await chooseSubprojects(db, ids.project, null)).toEqual({
      chosen: null,
      dropped: 0,
      created: 1,
    })
    expect(await inGis()).toEqual([...FIXTURE, B].sort())
    expect(await written()).toEqual([])
  })

  it('takes an empty list: the project offers none of its subprojects', async () => {
    expect(await chooseSubprojects(db, ids.project, [])).toEqual({
      chosen: 0,
      dropped: 5,
      created: 0,
    })
    expect(await inGis()).toEqual(['projects'])
  })

  it('names the same twice over without harm, and widens and narrows the choice', async () => {
    await addAnotherSubproject(db)
    await sync()
    expect(
      await chooseSubprojects(db, ids.project, [
        anotherSubproject,
        anotherSubproject,
      ]),
    ).toEqual({ chosen: 1, dropped: 5, created: 0 })
    // widened
    expect(
      await chooseSubprojects(db, ids.project, [
        anotherSubproject,
        ids.subproject,
      ]),
    ).toEqual({ chosen: 2, dropped: 0, created: 5 })
    expect(await inGis()).toEqual([...FIXTURE, B].sort())
    // narrowed
    expect(await chooseSubprojects(db, ids.project, [ids.subproject])).toEqual({
      chosen: 1,
      dropped: 1,
      created: 0,
    })
    expect(await inGis()).toEqual(FIXTURE)
  })

  it('keeps an id the local data has not yet — its subproject may not have arrived — and gives it its layer when it does', async () => {
    const LATER = '20000000-0000-7000-8000-0000000000ee'
    expect(await chooseSubprojects(db, ids.project, [LATER])).toEqual({
      chosen: 0,
      dropped: 5,
      created: 0,
    })
    expect(await written()).toEqual([
      { kind: 'chosen', project: ids.project, subproject: LATER },
      { kind: 'reduced', project: ids.project, subproject: null },
    ])
    await asSync(
      db,
      `INSERT INTO subprojects (subproject_id, project_id, name)
         VALUES ('${LATER}', '${ids.project}', 'Later');
       INSERT INTO places (place_id, subproject_id, level, name, geometry) VALUES
         ('30000000-0000-7000-8000-0000000000e1', '${LATER}', 1, 'Later’s point', ${collection(POINT)});`,
    )
    // the round after: its layer is made, and no other
    expect((await sync()).created).toEqual([
      'test_project_later_populations_points',
    ])
    expect(await inGis()).toEqual([
      'projects',
      'test_project_later_populations_points',
    ])
    expect(await listed()).toEqual([
      { id: ids.subproject, name: 'A subproject', places: 4, inGis: false },
      { id: LATER, name: 'Later', places: 1, inGis: true },
    ])
  })

  it('refuses an id that is another project’s subproject — and writes nothing', async () => {
    const ELSEWHERE = '20000000-0000-7000-8000-0000000000f1'
    await asSync(
      db,
      `INSERT INTO subprojects (subproject_id, project_id, name)
         VALUES ('${ELSEWHERE}', '${ids.otherProject}', 'Elsewhere');`,
    )
    await expect(
      chooseSubprojects(db, ids.project, [ids.subproject, ELSEWHERE]),
    ).rejects.toThrow('1 of the subprojects are not this project’s')
    expect(await written()).toEqual([])
    expect(await inGis()).toEqual(FIXTURE)
  })

  it('refuses a project the local data has not — it may not have arrived yet', async () => {
    const MISSING = '10000000-0000-7000-8000-0000000000ff'
    await expect(listedFor(MISSING)).rejects.toThrow(
      'the local data has no such project — it may not have arrived yet',
    )
    await expect(
      chooseSubprojects(db, MISSING, [ids.subproject]),
    ).rejects.toThrow(
      'the local data has no such project — it may not have arrived yet',
    )
    expect(await written()).toEqual([])
  })

  it('is in a diagnostics report: the projects that are reduced, each with how many of its subprojects the GIS offers', async () => {
    expect((await diagnosticsOf(db, noSync)).workingSet).toEqual([])
    await addAnotherSubproject(db)
    await chooseSubprojects(db, ids.project, [anotherSubproject])
    expect((await diagnosticsOf(db, noSync)).workingSet).toEqual([
      // no name comes with it: a report repeats none
      { chosen: 1, subprojects: 2 },
    ])
    await chooseSubprojects(db, ids.project, null)
    expect((await diagnosticsOf(db, noSync)).workingSet).toEqual([])
  })

  it('is answered whole from a database an earlier companion made, which has not the working set’s tables', async () => {
    // as 0.1.4 left it (companion-v0.1.4): no working set. The one run over a
    // directory applies no schema (localData.ts), and answers all the same
    await db.exec(`
      DROP FUNCTION ps_gis.in_working_set(uuid, uuid);
      DROP TABLE ps_gis.chosen_subprojects;
      DROP TABLE ps_gis.reduced_projects;
    `)
    try {
      expect(await shown()).toEqual([
        { name: 'Other Project', chosen: null },
        { name: 'Test Project', chosen: null },
      ])
      expect((await diagnosticsOf(db, noSync)).workingSet).toEqual([])
    } finally {
      // as the next start does
      await applyGisSchema(db)
    }
    expect(await written()).toEqual([])
  })
})
