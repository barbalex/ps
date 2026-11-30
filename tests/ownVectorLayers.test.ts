import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { v7 as uuidv7 } from 'uuid'

import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'

/**
 * Own vector layers follow the place levels' configuration — the rule is
 * stated once, in own_vector_layers_needed, and applied by
 * reconcile_own_vector_layers: on the server through the triggers of
 * 29_ownVectorLayerTriggers.sql, on the client by the provider.
 */

let ctx: TestFixture
let projectId: string
let subprojectId: string

type OwnLayer = {
  vector_layer_id: string
  name: string | null
  own_table: string | null
  own_table_level: number | null
  table_view_id: string | null
  displays: number
}

const ownLayers = async (): Promise<OwnLayer[]> =>
  (
    await ctx.db.query<OwnLayer>(
      `SELECT vl.vector_layer_id::text AS vector_layer_id, vl.name, vl.own_table::text AS own_table,
              vl.own_table_level, vl.table_view_id::text AS table_view_id,
              (SELECT count(*)::int FROM vector_layer_displays d WHERE d.vector_layer_id = vl.vector_layer_id) AS displays
       FROM vector_layers vl
       WHERE vl.project_id = $1 AND vl.own_table IS NOT NULL
         AND vl.own_table <> 'current_project_area'
       ORDER BY vl.name`,
      [projectId],
    )
  ).rows

const ownLayerNames = async () => (await ownLayers()).map((row) => row.name)

const reconcile = async () =>
  ctx.db.query(`SELECT reconcile_own_vector_layers($1)`, [projectId])

const needed = async () =>
  (
    await ctx.db.query(
      `SELECT own_table, own_table_level, table_view_id::text AS table_view_id, name, ready
       FROM own_vector_layers_needed($1) ORDER BY name`,
      [projectId],
    )
  ).rows

type LevelFlags = {
  observations?: boolean
  actions?: boolean
  checks?: boolean
}

// a place level as the place level form saves it: a plain write, so the
// triggers run
const addPlaceLevel = async (level: 1 | 2, flags: LevelFlags = {}) => {
  const id = uuidv7()
  await ctx.db.query(
    `INSERT INTO place_levels (place_level_id, project_id, level, observations, actions, checks)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      id,
      projectId,
      level,
      flags.observations ?? false,
      flags.actions ?? false,
      flags.checks ?? false,
    ],
  )
  return id
}

const setFlags = async (level: 1 | 2, flags: LevelFlags) => {
  await ctx.db.query(
    `UPDATE place_levels SET observations = $3, actions = $4, checks = $5
     WHERE project_id = $1 AND level = $2`,
    [
      projectId,
      level,
      flags.observations ?? false,
      flags.actions ?? false,
      flags.checks ?? false,
    ],
  )
}

const addTableView = async (tableName: string) => {
  const id = uuidv7()
  await ctx.db.query(
    `INSERT INTO table_views (table_view_id, project_id, table_name, name_plural_de, name_plural_en, sort)
     VALUES ($1, $2, $3, 'Ansicht', 'View', 1)`,
    [id, projectId, tableName],
  )
  return id
}

const enableView = async (
  level: 1 | 2,
  tableViewId: string,
  enabled: boolean,
) => {
  await ctx.db.query(
    `UPDATE place_levels
        SET table_views = coalesce(table_views, '{}'::jsonb) || jsonb_build_object($3::text, $4::boolean)
      WHERE project_id = $1 AND level = $2`,
    [projectId, level, tableViewId, enabled],
  )
}

const addObservation = async () => {
  const importId = uuidv7()
  await ctx.db.query(
    `INSERT INTO observation_imports (observation_import_id, subproject_id, name) VALUES ($1, $2, 'test')`,
    [importId, subprojectId],
  )
  await ctx.db.query(
    `INSERT INTO observations (observation_id, observation_import_id) VALUES ($1, $2)`,
    [uuidv7(), importId],
  )
}

beforeAll(async () => {
  ctx = await createTestDb(['08_syncIgnoreDuplicateInsertTriggers.sql'])
  projectId = ctx.ids.project
  subprojectId = ctx.ids.subproject
  // the server's triggers: the client applies the rule through the provider
  await ctx.db.exec(
    readFileSync(
      new URL(
        '../backend/db/init/29_ownVectorLayerTriggers.sql',
        import.meta.url,
      ),
      'utf8',
    ),
  )
}, 120_000)

afterAll(async () => {
  await ctx?.db.close()
})

describe('own vector layers follow the place levels', () => {
  it('a project needs the base only: the level-1 places layer', async () => {
    // the fixture project came in before the triggers were loaded: the old
    // project trigger would have made places_1, actions_1 and checks_1 here
    expect(await ownLayerNames()).toEqual([])
    expect(await needed()).toEqual([
      {
        own_table: 'places',
        own_table_level: 1,
        table_view_id: null,
        name: 'places_1',
        ready: true,
      },
    ])
    const old = await ctx.db.query(
      `SELECT tgname FROM pg_trigger WHERE tgname IN ('projects_create_vector_layers_trigger', 'place_levels_create_vector_layers_trigger')`,
    )
    expect(old.rows).toEqual([])

    // a new project gets its base at once, with its display
    const fresh = '00000000-0000-7000-8000-0000000000b1'
    await ctx.db.query(
      `INSERT INTO projects (project_id, name) VALUES ($1, 'fresh')`,
      [fresh],
    )
    const layers = await ctx.db.query(
      `SELECT vl.name,
              (SELECT count(*)::int FROM vector_layer_displays d WHERE d.vector_layer_id = vl.vector_layer_id) AS displays
       FROM vector_layers vl
       WHERE vl.project_id = $1 AND vl.own_table <> 'current_project_area'`,
      [fresh],
    )
    expect(layers.rows).toEqual([{ name: 'places_1', displays: 1 }])
    await ctx.db.query(`DELETE FROM projects WHERE project_id = $1`, [fresh])
  })

  it('a place level makes its layers, with a display, where its flags are on', async () => {
    // the fixture project is brought in line by the first change to its levels
    await addPlaceLevel(1)
    expect(await ownLayerNames()).toEqual(['places_1'])
    expect((await ownLayers())[0]).toMatchObject({
      displays: 1,
      own_table: 'places',
      own_table_level: 1,
    })

    await setFlags(1, { actions: true })
    expect(await ownLayerNames()).toEqual(['actions_1', 'places_1'])
    await setFlags(1, { actions: true, checks: true })
    expect(await ownLayerNames()).toEqual(['actions_1', 'checks_1', 'places_1'])
  })

  it('switching a table off removes its layer, with its display', async () => {
    const actions1 = (await ownLayers()).find(
      (row) => row.name === 'actions_1',
    )!
    await setFlags(1, { checks: true })
    expect(await ownLayerNames()).toEqual(['checks_1', 'places_1'])
    expect(
      (
        await ctx.db.query(
          `SELECT count(*)::int AS n FROM vector_layer_displays WHERE vector_layer_id = $1`,
          [actions1.vector_layer_id],
        )
      ).rows[0],
    ).toEqual({ n: 0 })
  })

  it('the second place level makes the level-2 layers; deleting it takes them all, places_2 included', async () => {
    await addPlaceLevel(2, { actions: true, checks: true })
    expect(await ownLayerNames()).toEqual([
      'actions_2',
      'checks_1',
      'checks_2',
      'places_1',
      'places_2',
    ])
    await ctx.db.query(
      `DELETE FROM place_levels WHERE project_id = $1 AND level = 2`,
      [projectId],
    )
    // configured for no level any more. Its places stay in the database —
    // off the map, like that level's actions and checks
    expect(await ownLayerNames()).toEqual(['checks_1', 'places_1'])
  })

  it('observation layers wait for observations, are kept without them, then follow their flag', async () => {
    await setFlags(1, { checks: true, observations: true })
    // configured, not ready
    expect(
      (await needed()).filter((row) => !row.ready).map((row) => row.name),
    ).toEqual([
      'observations_assigned_1',
      'observations_assigned_lines_1',
      'observations_not_to_assign',
      'observations_to_assess',
    ])
    expect(await ownLayerNames()).toEqual(['checks_1', 'places_1'])

    await addObservation()
    // nothing triggers on observations: the next reconcile, or the client,
    // makes them
    await reconcile()
    const withObservations = [
      'checks_1',
      'observations_assigned_1',
      'observations_assigned_lines_1',
      'observations_not_to_assign',
      'observations_to_assess',
      'places_1',
    ]
    expect(await ownLayerNames()).toEqual(withObservations)
    expect((await ownLayers()).every((row) => row.displays === 1)).toBe(true)

    // the observations gone: still configured, so kept — until the flag goes
    await ctx.db.query(`DELETE FROM observations`)
    await reconcile()
    expect(await ownLayerNames()).toEqual(withObservations)

    await setFlags(1, { checks: true, observations: false })
    expect(await ownLayerNames()).toEqual(['checks_1', 'places_1'])
  })

  it('a layer with a name of its own is left alone, and counts as the table’s layer', async () => {
    // as fixtures name them
    const ownId = uuidv7()
    await ctx.db.query(
      `INSERT INTO vector_layers (vector_layer_id, project_id, type, name, own_table, own_table_level)
       VALUES ($1, $2, 'own', 'E2eOwnLayer', 'actions', 1)`,
      [ownId, projectId],
    )
    await setFlags(1, { checks: true, actions: true })
    expect(await ownLayerNames()).toEqual([
      'E2eOwnLayer',
      'checks_1',
      'places_1',
    ])

    await setFlags(1, { checks: true, actions: false })
    expect(await ownLayerNames()).toEqual([
      'E2eOwnLayer',
      'checks_1',
      'places_1',
    ])
  })

  it('the base is never removed — nor a places layer without a level, from before there were levels', async () => {
    // a places_2 of a project that has no second place level: nothing asks
    // for it
    await ctx.db.query(
      `INSERT INTO vector_layers (vector_layer_id, project_id, type, name, own_table, own_table_level)
       VALUES ($1, $2, 'own', 'places_2', 'places', 2),
              ($3, $2, 'own', 'places', 'places', NULL)`,
      [uuidv7(), projectId, uuidv7()],
    )

    await reconcile()

    // E2eOwnLayer: the previous test's, left alone as before
    expect(await ownLayerNames()).toEqual([
      'E2eOwnLayer',
      'checks_1',
      'places',
      'places_1',
    ])
  })

  it('the project area is never touched', async () => {
    // every project carries it, made when the project was created
    const count = async () =>
      (
        await ctx.db.query(
          `SELECT count(*)::int AS n FROM vector_layers WHERE project_id = $1 AND own_table = 'current_project_area'`,
          [projectId],
        )
      ).rows[0]
    expect(await count()).toEqual({ n: 1 })
    await reconcile()
    expect(await count()).toEqual({ n: 1 })
  })
})

describe('table views', () => {
  it('a view gets a layer for each place level it is enabled on', async () => {
    const viewId = await addTableView('checks')
    expect(await ownLayerNames()).not.toContain(`view_1_${viewId}`)

    await enableView(1, viewId, true)
    const layer = (await ownLayers()).find(
      (row) => row.name === `view_1_${viewId}`,
    )
    expect(layer).toMatchObject({
      own_table: 'checks',
      own_table_level: 1,
      table_view_id: viewId,
      displays: 1,
    })
    expect(
      (
        await ctx.db.query(
          `SELECT label_de, label_en FROM vector_layers WHERE vector_layer_id = $1`,
          [layer!.vector_layer_id],
        )
      ).rows[0],
    ).toEqual({ label_de: 'Ansicht', label_en: 'View' })

    await addPlaceLevel(2, { checks: true })
    await enableView(2, viewId, true)
    expect(await ownLayerNames()).toContain(`view_2_${viewId}`)

    // switched off for the first level: that layer goes
    await enableView(1, viewId, false)
    expect(await ownLayerNames()).not.toContain(`view_1_${viewId}`)
    expect(await ownLayerNames()).toContain(`view_2_${viewId}`)
  })

  it('a renamed view renames its layers', async () => {
    const viewId = (await ownLayers()).find((row) =>
      row.name?.startsWith('view_2_'),
    )!.table_view_id!
    await ctx.db.query(
      `UPDATE table_views SET name_plural_de = 'Kontrollen' WHERE table_view_id = $1`,
      [viewId],
    )
    expect(
      (
        await ctx.db.query(
          `SELECT label_de FROM vector_layers WHERE table_view_id = $1`,
          [viewId],
        )
      ).rows,
    ).toEqual([{ label_de: 'Kontrollen' }])
  })

  it('a deleted view takes its layers, with their displays', async () => {
    const viewId = (await ownLayers()).find((row) =>
      row.name?.startsWith('view_2_'),
    )!.table_view_id!
    const layerId = (await ownLayers()).find(
      (row) => row.table_view_id === viewId,
    )!.vector_layer_id
    await ctx.db.query(`DELETE FROM table_views WHERE table_view_id = $1`, [
      viewId,
    ])
    expect(await ownLayerNames()).not.toContain(`view_2_${viewId}`)
    expect(
      (
        await ctx.db.query(
          `SELECT count(*)::int AS n FROM vector_layer_displays WHERE vector_layer_id = $1`,
          [layerId],
        )
      ).rows[0],
    ).toEqual({ n: 0 })
    await ctx.db.query(
      `DELETE FROM place_levels WHERE project_id = $1 AND level = 2`,
      [projectId],
    )
  })

  it('a view on a table without geometries gets no layer; a layer needs its view', async () => {
    const viewId = await addTableView('subprojects')
    await enableView(1, viewId, true)
    expect(await ownLayerNames()).not.toContain(`view_1_${viewId}`)
    await expect(
      ctx.db.query(
        `INSERT INTO vector_layers (project_id, type, name, own_table, table_view_id)
         VALUES ($1, 'own', 'nowhere', 'checks', $2)`,
        [projectId, uuidv7()],
      ),
    ).rejects.toThrow(/vector_layers_table_view_id_fkey/)
  })
})

describe('reconcile outside the triggers', () => {
  it('a place level written under electric.syncing gets its layers with the next reconcile', async () => {
    const fresh = '00000000-0000-7000-8000-0000000000a1'
    await ctx.db.transaction(async (tx) => {
      await tx.exec(`SET LOCAL electric.syncing = 'true'`)
      await tx.query(
        `INSERT INTO projects (project_id, name) VALUES ($1, 'imported')`,
        [fresh],
      )
      // every flag explicit: the column defaults are on
      await tx.query(
        `INSERT INTO place_levels (place_level_id, project_id, level, observations, actions, checks)
         VALUES ($1, $2, 1, false, true, false)`,
        [uuidv7(), fresh],
      )
    })
    const count = async () =>
      (
        await ctx.db.query(
          `SELECT string_agg(vl.name || ':' || (SELECT count(*) FROM vector_layer_displays d WHERE d.vector_layer_id = vl.vector_layer_id), ',' ORDER BY vl.name) AS layers
           FROM vector_layers vl WHERE vl.project_id = $1 AND vl.table_view_id IS NULL`,
          [fresh],
        )
      ).rows[0].layers
    expect(await count()).toBeNull()

    // as the backfill does it: under electric.syncing
    await ctx.db.transaction(async (tx) => {
      await tx.exec(`SET LOCAL electric.syncing = 'true'`)
      await tx.query(`SELECT reconcile_own_vector_layers($1)`, [fresh])
    })
    expect(await count()).toBe('actions_1:1,places_1:1')
    await ctx.db.query(`DELETE FROM projects WHERE project_id = $1`, [fresh])
  })
})
