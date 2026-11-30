// The own vector layers of a project follow its place levels' configuration.
// The rule is stated once, in the database (own_vector_layers_needed in
// 04_ownVectorLayers.sql), and the server's triggers apply it
// (29_ownVectorLayerTriggers.sql) to every write that is not a sync: a place
// level saved, a view enabled, renamed or deleted, a project created.
//
// What they cannot do is done here, as queued operations:
// - seeds, fixtures and imports write under electric.syncing, where the
//   triggers stand back — a project that arrives that way has places, checks
//   and actions but no layer to draw the checks and actions from;
// - the observation layers need observations to draw, and nothing triggers on
//   those;
// - a server that does not run the triggers yet (a frontend deployed first).
//
// So once the initial sync is done, and again whenever the configuration
// changes (TableLayersProvider), the client brings every project it may write
// in line with the rule: it creates the layers that are missing and removes
// those the rule stops asking for — a table switched off, a view disabled.
// TableLayersProvider lets a run wait until the configuration's own
// operations are applied: the server's triggers make or remove a layer in the
// very write that saves the level, so the run finds it done.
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
import {
  addOperationAtom,
  operationsQueueAtom,
  pgliteDbAtom,
  store,
} from '../store.ts'
import {
  createVectorLayer,
  createVectorLayerDefaultDisplay,
} from './createRows.ts'
import type { ServerVectorLayer } from './fetchServerVectorLayers.ts'

// one answer of own_vector_layers_needed: a layer the configuration asks for
type NeededLayer = {
  project_id: string
  own_table: string
  // null: the layer spans all levels
  own_table_level: number | null
  table_view_id: string | null
  name: string
  label_de: string | null
  label_en: string | null
  label_fr: string | null
  label_it: string | null
  // whether it can be drawn now — false only for the observation layers of
  // a project without observations
  ready: boolean
}

type LocalOwnLayer = {
  vector_layer_id: string
  name: string | null
  type: string | null
  own_table: string | null
  own_table_level: number | null
  table_view_id: string | null
}

// the slot a layer fills: a view at a place level, or a whole table at one
type LayerSlot = Pick<
  LocalOwnLayer,
  'own_table' | 'own_table_level' | 'table_view_id'
>
// a layer as any side reports it: a server read may lack the view column
type SlotLike = Omit<LayerSlot, 'table_view_id'> & {
  table_view_id?: string | null
}

const slotOf = (layer: SlotLike): LayerSlot => ({
  own_table: layer.own_table,
  own_table_level: layer.own_table_level,
  // a server read without the column (undefined) is a layer of a whole table
  table_view_id: layer.table_view_id ?? null,
})

// whether a layer fills a slot. As in the rule (reconcile_own_vector_layers):
// a layer of that table and level counts, whatever its name — fixtures name
// theirs freely, and such a layer draws the table all the same
const fillsSlot = (slot: SlotLike, layer: SlotLike) => {
  const own = slotOf(slot)
  const row = slotOf(layer)
  return own.table_view_id !== null ?
      row.table_view_id === own.table_view_id &&
        row.own_table_level === own.own_table_level
    : row.table_view_id === null &&
        row.own_table === own.own_table &&
        row.own_table_level === own.own_table_level
}

// the tables whose standard-named layers the rule takes away when it stops
// asking for them — places_2 with its place level, as the others with the
// level's flag
const RULE_MANAGED_TABLES = new Set([
  'places',
  'actions',
  'checks',
  'observations_assigned',
  'observations_assigned_lines',
  'observations_to_assess',
  'observations_not_to_assign',
])

// what the rule made, it may take away: the layer of a view, or the
// standard-named layer of one of those tables (own_table + '_' + level). Not
// the base, places_1 — asked for by no level — nor a places layer without a
// level, from before there were levels; not a layer with a name of its own,
// not the project area
const isManaged = (layer: LocalOwnLayer) =>
  layer.table_view_id !== null ||
  (layer.type === 'own' &&
    RULE_MANAGED_TABLES.has(layer.own_table ?? '') &&
    (layer.own_table !== 'places' || (layer.own_table_level ?? 1) !== 1) &&
    layer.name ===
      (layer.own_table_level === null ?
        layer.own_table
      : `${layer.own_table}_${layer.own_table_level}`))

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
      await db.query<{ vector_layer_id: string; name: string | null }>(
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

/**
 * Brings the projects' own layers in line with the rule, as far as the user
 * may write them: creates what is missing (and drawable), gives a layer the
 * server holds without any display its default one, and removes the layers
 * the rule no longer asks for — here, and as a queued delete operation on
 * the server, the same the layer drawer queues. Returns how many layers
 * were created. Nothing happens while the server cannot be asked.
 */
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
  const serverIds = new Set(serverLayers.map((layer) => layer.vector_layer_id))
  const queue = store.get(operationsQueueAtom)
  const vectorLayerOps = queue.filter((op) => op.table === 'vector_layers')
  // layers still on their way to the server. A project with one waits: they
  // will be synced to the server and Electric will bring them back — building
  // more now could give (project_id, name) unique-constraint 409s there
  const queuedInsertProjects = new Set(
    vectorLayerOps
      .filter((op) => op.operation === 'insert')
      .map(
        (op) => (op.draft as Record<string, unknown> | undefined)?.project_id,
      )
      .filter(Boolean),
  )
  // layers on their way out: the server holds them still, for a moment.
  // Asked for again in that time a layer is built anew — the delete goes
  // first — so these do not count as given, nor as holding their name
  const queuedDeleteIds = new Set(
    vectorLayerOps
      .filter((op) => op.operation === 'delete')
      .map((op) => String(op.rowId)),
  )
  const serverStaying = serverLayers.filter(
    (layer) => !queuedDeleteIds.has(layer.vector_layer_id),
  )
  // displays still on their way to the server are not missing there
  const queuedDisplays = new Set(
    queue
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

  let created = 0
  for (const projectId of projectIds) {
    if (!projectId) continue
    if (queuedInsertProjects.has(projectId)) continue

    // vector_layers take write-all+ on the project, here as on the server
    // (enforce_project_write). Without the check a lesser role's insert is
    // reverted right away — by the client's write check (addOperationAtom)
    // or by the server's rejection — and with the queue changed the
    // provider runs this again, only to queue it anew.
    // And only for a project that is here: the rule asks for nothing for
    // one that is not, and what nothing asks for is removed
    const writeRes = await db.query<{ allowed: boolean; here: boolean }>(
      `SELECT user_can_write_project($1, $2) AS allowed,
              EXISTS (SELECT 1 FROM projects WHERE project_id = $1) AS here`,
      [projectId, userId],
    )
    if (!writeRes.rows?.[0]?.allowed || !writeRes.rows[0].here) continue

    // the rule's answer for the project, from the database — the one the
    // server's triggers apply
    const needed = (
      await db.query<NeededLayer>(
        `SELECT project_id, own_table, own_table_level, table_view_id::text AS table_view_id,
                name, label_de, label_en, label_fr, label_it, ready
         FROM own_vector_layers_needed($1)`,
        [projectId],
      )
    ).rows
    const local = (
      await db.query<LocalOwnLayer & { displays: number }>(
        `SELECT vl.vector_layer_id, vl.name, vl.type, vl.own_table, vl.own_table_level,
                vl.table_view_id::text AS table_view_id,
                (SELECT count(*)::int FROM vector_layer_displays d WHERE d.vector_layer_id = vl.vector_layer_id) AS displays
         FROM vector_layers vl
         WHERE vl.project_id = $1 AND vl.type = 'own'`,
        [projectId],
      )
    ).rows
    const ofProject = serverOwn.filter(
      (layer) =>
        layer.project_id === projectId &&
        !queuedDeleteIds.has(layer.vector_layer_id),
    )
    const localDisplays = new Map(
      local.map((row) => [row.vector_layer_id, row.displays]),
    )
    // what exists: here, on the server or both
    const present = [...local, ...ofProject]

    for (const layer of needed) {
      // observation layers of a project without observations: configured,
      // not drawable yet
      if (!layer.ready) continue
      const isMissing =
        !present.some((row) => fillsSlot(layer, row)) &&
        // and every name is taken once per project
        !isOnServer(serverStaying, projectId, layer.name)
      if (isMissing) {
        await createVectorLayer({
          projectId,
          type: 'own',
          ownTable: layer.own_table,
          ownTableLevel: layer.own_table_level,
          name: layer.name,
          // a view's layer carries the view's names: its label, not derived
          // from the place levels like the others
          tableViewId: layer.table_view_id,
          labels: {
            label_de: layer.label_de,
            label_en: layer.label_en,
            label_fr: layer.label_fr,
            label_it: layer.label_it,
          },
        })
        created++
        continue
      }
      // present. Complete what the server holds without any display (a
      // layer displayed by a field keeps to its per-value displays: those
      // count). Its display may exist here already or still be on its way,
      // and the layer has to be here for the insert
      const onServer = ofProject.find((row) => fillsSlot(layer, row))
      if (onServer?.vector_layer_displays?.length !== 0) continue
      if (localDisplays.get(onServer.vector_layer_id) !== 0) continue
      if (queuedDisplays.has(onServer.vector_layer_id)) continue
      await createVectorLayerDefaultDisplay(onServer.vector_layer_id)
    }

    // what the rule no longer asks for — ready or not: an observation layer
    // whose observations are gone is still configured
    const wanted = needed.map(slotOf)
    for (const row of local) {
      if (!isManaged(row)) continue
      if (wanted.some((slot) => fillsSlot(slot, row))) continue
      // its displays and presentations go with it (on delete cascade)
      await db.query(`DELETE FROM vector_layers WHERE vector_layer_id = $1`, [
        row.vector_layer_id,
      ])
      // the server's copy goes as an operation. One the server does not
      // hold, and that is not on its way, has nothing to delete there
      if (serverIds.has(row.vector_layer_id)) {
        store.set(addOperationAtom, {
          table: 'vector_layers',
          rowIdName: 'vector_layer_id',
          rowId: row.vector_layer_id,
          operation: 'delete',
          draft: {},
          prev: { ...row },
        })
      }
    }
  }
  return created
}
