// The own vector layers of a project are made by the server's triggers
// (07_triggers.sql: projects_create_vector_layers_trigger and
// place_levels_create_vector_layers_trigger) — which skip every write under
// electric.syncing. Fixtures, seeds and imports come in that way, so such a
// project has places, checks and actions but no layer to draw the checks and
// actions from: places got theirs when the first place was created, nothing
// did that for the other tables, and the layer menus found no layer.
//
// So the client completes the set by the triggers' rules, as queued
// operations: the level-1 places/actions/checks layers whatever the place
// levels say (the project trigger makes them before any level is
// configured), a level-2 layer once that level exists and has the table
// switched on. The observation layers need observations to draw.
// createVectorLayer dedups by name, so running again is free. A layer that
// has no display draws nothing: it gets one here too.
import { operationsQueueAtom, pgliteDbAtom, store } from '../store.ts'
import {
  createVectorLayer,
  createVectorLayerDefaultDisplay,
} from './createRows.ts'

type PlaceLevelRow = {
  level: number | null
  observations: boolean | null
  actions: boolean | null
  checks: boolean | null
}

type OwnLayer = {
  ownTable: string
  // null: the layer spans all levels
  level: 1 | 2 | null
  name: string
}

// observation layers without a level
const OBSERVATION_OWN_TABLES = [
  'observations_to_assess',
  'observations_not_to_assign',
]

// the layers a project needs, each named own_table + '_' + level
const ownLayersNeeded = ({
  placeLevels,
  hasObservations,
}: {
  placeLevels: PlaceLevelRow[]
  hasObservations: boolean
}): OwnLayer[] => {
  const placeLevel = (level: 1 | 2) =>
    placeLevels.find((pl) => pl.level === level)
  const layers: OwnLayer[] = []

  // level 1, whatever its place_levels row says: the project trigger makes
  // these before any level is configured
  for (const ownTable of ['places', 'actions', 'checks']) {
    layers.push({ ownTable, level: 1, name: `${ownTable}_1` })
  }

  // level 2: places always, the other tables when the level has them on
  const level2 = placeLevel(2)
  if (level2) {
    layers.push({ ownTable: 'places', level: 2, name: 'places_2' })
    if (level2.actions) {
      layers.push({ ownTable: 'actions', level: 2, name: 'actions_2' })
    }
    if (level2.checks) {
      layers.push({ ownTable: 'checks', level: 2, name: 'checks_2' })
    }
  }

  // observations: a layer per place level that has them, and the level-less pair
  for (const level of [1, 2] as const) {
    if (!placeLevel(level)?.observations || !hasObservations) continue
    for (const ownTable of [
      'observations_assigned',
      'observations_assigned_lines',
    ]) {
      layers.push({ ownTable, level, name: `${ownTable}_${level}` })
    }
  }
  if (hasObservations) {
    for (const ownTable of OBSERVATION_OWN_TABLES) {
      layers.push({ ownTable, level: null, name: ownTable })
    }
  }

  return layers
}

// returns how many layers were created
export const ensureOwnVectorLayers = async (
  projectIds: string[],
  userId: string | null,
): Promise<number> => {
  const db = store.get(pgliteDbAtom)
  if (!db) return 0

  // read fresh: a deferred run (TableLayersProvider) carries a stale closure
  const obsCountRes = await db.query<{ count: number }>(
    `SELECT COUNT(*) FROM observations`,
  )
  const hasObservations = (obsCountRes?.rows?.[0]?.count ?? 0) > 0

  let created = 0
  for (const projectId of projectIds) {
    if (!projectId) continue
    // Skip projects whose vector_layers are already in the ops queue —
    // they will be synced to the server and Electric will bring them back.
    // Creating new ones here would cause (project_id, name) unique-constraint 409s.
    if (
      store
        .get(operationsQueueAtom)
        .some(
          (op) =>
            op.table === 'vector_layers' &&
            op.operation === 'insert' &&
            (op.draft as Record<string, unknown> | undefined)?.project_id ===
              projectId,
        )
    )
      continue

    // vector_layers take write-all+ on the project, here as on the server
    // (enforce_project_write). Without the check a lesser role's insert is
    // reverted right away — by the client's write check (addOperationAtom)
    // or by the server's rejection — and with the queue changed the
    // provider runs this again, only to queue it anew.
    const writeRes = await db.query<{ allowed: boolean }>(
      `SELECT user_can_write_project($1, $2) AS allowed`,
      [projectId, userId],
    )
    if (!writeRes.rows?.[0]?.allowed) continue

    const resPL = await db.query<PlaceLevelRow>(
      `
      SELECT
        level,
        observations,
        actions,
        checks
      FROM place_levels
      WHERE project_id = $1`,
      [projectId],
    )
    const resVL = await db.query<{
      vector_layer_id: string
      own_table: string | null
      own_table_level: number | null
      displays: number
    }>(
      `SELECT vl.vector_layer_id, vl.own_table, vl.own_table_level,
              (SELECT count(*)::int FROM vector_layer_displays d WHERE d.vector_layer_id = vl.vector_layer_id) AS displays
       FROM vector_layers vl
       WHERE vl.project_id = $1 AND vl.type = 'own'`,
      [projectId],
    )
    // a layer is found by own_table and level — what LayerMenu and the map's
    // Layer look it up by. Not by its name: fixtures name their own layers
    // freely, and such a layer draws the table all the same
    const findLayer = (layer: OwnLayer) =>
      (resVL?.rows ?? []).find(
        (row) =>
          row.own_table === layer.ownTable &&
          (layer.level === null || row.own_table_level === layer.level),
      )

    const layers = ownLayersNeeded({
      placeLevels: resPL?.rows ?? [],
      hasObservations,
    })
    for (const layer of layers) {
      const existing = findLayer(layer)
      if (!existing) {
        await createVectorLayer({
          projectId,
          type: 'own',
          ownTable: layer.ownTable,
          ownTableLevel: layer.level,
          name: layer.name,
        })
        created++
        continue
      }
      // A layer without a display draws nothing. Layer and display are two
      // operations, flushed in two batches: a client that closed between
      // them left the layer alone on the server. Complete it
      if (existing.displays === 0) {
        await createVectorLayerDefaultDisplay(existing.vector_layer_id)
      }
    }
  }
  return created
}
