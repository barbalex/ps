// The own vector layers of a project are made by the server's triggers
// (07_triggers.sql: projects_create_vector_layers_trigger and
// place_levels_create_vector_layers_trigger) — which skip every write under
// electric.syncing. Fixtures, seeds and imports come in that way, so such a
// project has places, checks and actions but no layer to draw the checks and
// actions from: places got theirs when the first place was created, nothing
// did that for the other tables, and the layer menus found no layer.
//
// So the client completes the set by the place levels' configuration, as
// queued operations: every level has its places layer, and actions, checks
// and observations get one for each level that has the table switched on.
// TableLayersProvider runs this again when a place level changes, so
// switching a table on builds its layer at once. The observation layers
// need observations to draw.
//
// What the server has is the measure, read from the server — not the local
// copy, which can lack layers the server has: while it is still syncing
// (the boot gate opens before the sync is done), or when another device
// made one in the meantime. A layer built after such a copy was a duplicate
// on the server, which passes as done, and its display's insert — for a
// layer id the server never got — was refused: "Not authorized … Project
// write permission required". Worse: every name is taken once per project
// here too, so the server's layer of that name could no longer arrive — the
// sync stopped on it. Such a leftover is removed (removeOrphanOwnVectorLayers),
// and nothing is built before the sync has applied (TableLayersProvider).
//
// A layer without any display draws nothing. Layer and display are two
// operations, flushed in separate batches, and a client that closed between
// them left the layer alone on the server. One the server holds without a
// display — its displays are read with it — gets the default one here.
import { operationsQueueAtom, pgliteDbAtom, store } from '../store.ts'
import {
  createVectorLayer,
  createVectorLayerDefaultDisplay,
} from './createRows.ts'
import type { ServerVectorLayer } from './fetchServerVectorLayers.ts'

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

type LocalOwnLayer = {
  vector_layer_id: string
  name: string | null
  own_table: string | null
  own_table_level: number | null
  // only read where the displays matter
  displays?: number
}

// observation layers without a level
const OBSERVATION_OWN_TABLES = [
  'observations_to_assess',
  'observations_not_to_assign',
]

// the layers a project needs, each named own_table + '_' + level: what the
// project's place levels activate. Every level has places. Actions, checks
// and observations are switched on per level (place_levels); a level that
// has a table off gets no layer for it. The observation layers need
// observations to draw.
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

  for (const level of [1, 2] as const) {
    const row = placeLevel(level)
    // level 2 only once it exists. Level 1 is the base: its places are there
    // before any level is configured
    if (level === 2 && !row) continue
    layers.push({ ownTable: 'places', level, name: `places_${level}` })
    if (!row) continue
    for (const ownTable of ['actions', 'checks'] as const) {
      if (row[ownTable]) {
        layers.push({ ownTable, level, name: `${ownTable}_${level}` })
      }
    }
  }

  // observations: a layer per place level that has them, and the level-less
  // pair — which belongs to the observations table as a whole, so only where
  // some place level has them
  for (const level of [1, 2] as const) {
    if (!placeLevel(level)?.observations || !hasObservations) continue
    for (const ownTable of [
      'observations_assigned',
      'observations_assigned_lines',
    ]) {
      layers.push({ ownTable, level, name: `${ownTable}_${level}` })
    }
  }
  if (hasObservations && placeLevels.some((pl) => pl.observations)) {
    for (const ownTable of OBSERVATION_OWN_TABLES) {
      layers.push({ ownTable, level: null, name: ownTable })
    }
  }

  return layers
}

// every layer name is taken once per project, on the server
const isOnServer = (
  serverLayers: ServerVectorLayer[],
  projectId: string,
  name: string | null,
) =>
  name !== null &&
  serverLayers.some(
    (layer) => layer.project_id === projectId && layer.name === name,
  )

/**
 * Removes the own layers that exist here only, under a name the server
 * gives a layer of its own: what ensureOwnVectorLayers left behind on a
 * copy that lagged. Their ids are unknown to the server and not queued, so
 * they will never get there; and the server's layer of that name cannot
 * arrive while they are. Returns how many were removed. Nothing happens
 * while the server cannot be asked. fetchServerLayers reads the server's
 * layers (fetchServerVectorLayers); a test stands in its own server.
 */
export const removeOrphanOwnVectorLayers = async (
  projectIds: string[],
  fetchServerLayers: () => Promise<ServerVectorLayer[] | null>,
): Promise<number> => {
  const db = store.get(pgliteDbAtom)
  if (!db) return 0

  const serverLayers = await fetchServerLayers()
  if (!serverLayers) return 0
  const serverIds = new Set(serverLayers.map((layer) => layer.vector_layer_id))
  // a layer on its way to the server is not an orphan
  const queuedIds = new Set(
    store
      .get(operationsQueueAtom)
      .filter((op) => op.table === 'vector_layers')
      .map((op) =>
        String(
          (op.draft as Record<string, unknown> | undefined)?.vector_layer_id ??
            op.rowId,
        ),
      ),
  )

  let removed = 0
  for (const projectId of projectIds) {
    if (!projectId) continue
    const local = (
      await db.query<LocalOwnLayer>(
        `SELECT vector_layer_id, name FROM vector_layers
       WHERE project_id = $1 AND type = 'own'`,
        [projectId],
      )
    ).rows
    for (const row of local) {
      if (serverIds.has(row.vector_layer_id)) continue
      if (queuedIds.has(row.vector_layer_id)) continue
      if (!isOnServer(serverLayers, projectId, row.name)) continue
      // its displays and presentations go with it (on delete cascade)
      await db.query(`DELETE FROM vector_layers WHERE vector_layer_id = $1`, [
        row.vector_layer_id,
      ])
      removed++
    }
  }
  return removed
}

// returns how many layers were created
export const ensureOwnVectorLayers = async (
  projectIds: string[],
  userId: string | null,
  fetchServerLayers: () => Promise<ServerVectorLayer[] | null>,
): Promise<number> => {
  const db = store.get(pgliteDbAtom)
  if (!db) return 0

  // the server's layers are the measure, so they are read once, up front.
  // Not readable (offline, no token): creating from the local copy alone is
  // what left the orphans, so nothing is created — the provider runs again
  const serverLayers = await fetchServerLayers()
  if (!serverLayers) return 0
  const serverOwn = serverLayers.filter((layer) => layer.type === 'own')
  // displays still on their way to the server are not missing there
  const queuedDisplays = new Set(
    store
      .get(operationsQueueAtom)
      .filter(
        (op) =>
          op.table === 'vector_layer_displays' && op.operation === 'insert',
      )
      .map((op) =>
        String(
          (op.draft as Record<string, unknown> | undefined)?.vector_layer_id ??
            op.rowId,
        ),
      ),
  )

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
    const local = (
      await db.query<LocalOwnLayer>(
        `SELECT vl.vector_layer_id, vl.name, vl.own_table, vl.own_table_level,
                (SELECT count(*)::int FROM vector_layer_displays d WHERE d.vector_layer_id = vl.vector_layer_id) AS displays
         FROM vector_layers vl
         WHERE vl.project_id = $1 AND vl.type = 'own'`,
        [projectId],
      )
    ).rows
    const ofProject = serverOwn.filter(
      (layer) => layer.project_id === projectId,
    )
    const localDisplays = new Map(
      local.map((row) => [row.vector_layer_id, row.displays ?? 0]),
    )

    // a layer is found by own_table and level — what LayerMenu and the map's
    // Layer look it up by. Not by its name: fixtures name their own layers
    // freely, and such a layer draws the table all the same. Here as on the
    // server: one the copy lacks is not built a second time
    const ofTableAndLevel =
      (layer: OwnLayer) =>
      (row: Pick<LocalOwnLayer, 'own_table' | 'own_table_level'>) =>
        row.own_table === layer.ownTable &&
        (layer.level === null || row.own_table_level === layer.level)
    const isMissing = (layer: OwnLayer) =>
      ![...local, ...ofProject].some(ofTableAndLevel(layer)) &&
      // and every name is taken once per project
      !isOnServer(serverLayers, projectId, layer.name)

    const layers = ownLayersNeeded({
      placeLevels: resPL?.rows ?? [],
      hasObservations,
    })
    for (const layer of layers) {
      if (isMissing(layer)) {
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
      // present — here, on the server or both. Complete what the server
      // holds without any display (a layer displayed by a field keeps to its
      // per-value displays: those count). Its display may exist here already
      // or still be on its way, and the layer has to be here for the insert
      const onServer = ofProject.find(ofTableAndLevel(layer))
      if (onServer?.vector_layer_displays?.length !== 0) continue
      if (localDisplays.get(onServer.vector_layer_id) !== 0) continue
      if (queuedDisplays.has(onServer.vector_layer_id)) continue
      await createVectorLayerDefaultDisplay(onServer.vector_layer_id)
    }
  }
  return created
}
