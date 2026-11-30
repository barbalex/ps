import { useEffect, useRef } from 'react'
import type Projects from '../models/public/Projects.ts'
import { useAtomValue } from 'jotai'
import { useLiveQuery } from '@electric-sql/pglite-react'

import { ensureOwnVectorLayers } from '../modules/ensureOwnVectorLayers.ts'
import { dedupeVectorLayerDisplays } from '../modules/dedupeVectorLayerDisplays.ts'
import { fetchServerVectorLayers } from '../modules/fetchServerVectorLayers.ts'
import { repairOwnVectorLayers } from '../modules/ownLayerRepair.ts'
import { useFirstRender } from '../modules/useFirstRender.ts'
import {
  initialSyncAppliedAtom,
  initialSyncingAtom,
  onlineAtom,
  pgliteDbAtom,
  sqlInitializingAtom,
  operationsQueueAtom,
  store,
  userIdAtom,
} from '../store.ts'

// Own vector layers follow the place levels' configuration. The rule is the
// database's (own_vector_layers_needed) and the server's triggers apply it to
// every change saved through them. What they cannot do, the client does once
// the initial sync is done, and again whenever it becomes due — see
// modules/ensureOwnVectorLayers.ts: seeds and imports, which the triggers
// skip (electric.syncing); the observation layers, which wait for
// observations; a server that does not run the triggers yet. So a table
// switched on gets its layer at once, and one switched off loses it.
// "Done" is initialSyncAppliedAtom, not the boot gate: that also opens on a
// database still syncing (inactivity fallback, sync error, a tab that does
// not sync) — and on such a one this used to rebuild layers the server has,
// under new ids. Their leftovers are removed as soon as the app is usable,
// gate or no gate: the server's layers cannot arrive while they are.
// Own layers carry a stable, language-neutral `name` (e.g. 'observations_assigned_1');
// their localized display label is derived at render time (see vectorLayerLabel.ts),
// so there is nothing to "correct" or sync here anymore.
export const TableLayersProvider = () => {
  const initialSyncing = useAtomValue(initialSyncingAtom)
  const initialSyncApplied = useAtomValue(initialSyncAppliedAtom)
  const sqlInitializing = useAtomValue(sqlInitializingAtom)
  const online = useAtomValue(onlineAtom)
  const userId = useAtomValue(userIdAtom)

  // every project needs vector_layers and vector_layer_displays for the geometry tables
  // do not include vector_layers and vector_layer_displays in this query
  // as the effect will run every time these tables change
  const projectsResult = useLiveQuery<{ project_id: Projects['project_id'] }>(
    `SELECT project_id FROM projects`,
  )
  const projectIds = (projectsResult?.rows ?? []).map((p) => p.project_id)

  // What makes a run due again. The rule's answer is read from the database
  // when the run starts; these keys only trigger it. One key over all rows,
  // sorted: the rows' order would otherwise make it change at random.
  //
  // the configuration: a level added or removed, a table switched on or off
  // (place_levels), a view added, renamed or deleted (table_views) — and a
  // view enabled for a level (place_levels.table_views)
  const placeLevelsResult = useLiveQuery<{
    project_id: string
    level: number | null
    observations: boolean | null
    actions: boolean | null
    checks: boolean | null
    table_views: string | null
  }>(
    `SELECT project_id, level, observations, actions, checks, table_views::text AS table_views FROM place_levels`,
  )
  const tableViewsResult = useLiveQuery<{
    project_id: string | null
    table_view_id: string
    table_name: string | null
    name_plural_de: string | null
    name_plural_en: string | null
    name_plural_fr: string | null
    name_plural_it: string | null
  }>(
    `SELECT project_id, table_view_id, table_name, name_plural_de, name_plural_en, name_plural_fr, name_plural_it FROM table_views`,
  )
  const configurationKey = [
    ...(placeLevelsResult?.rows ?? []).map(
      (row) =>
        `level:${row.project_id}:${row.level}:${row.observations}:${row.actions}:${row.checks}:${row.table_views}`,
    ),
    ...(tableViewsResult?.rows ?? []).map(
      (row) =>
        `view:${row.project_id}:${row.table_view_id}:${row.table_name}:${row.name_plural_de}:${row.name_plural_en}:${row.name_plural_fr}:${row.name_plural_it}`,
    ),
  ]
    .sort()
    .join('|')

  // the observation layers wait for observations to draw: due again when a
  // project gets its first. Only the projects with a level that has them.
  // Both existence checks stop at the first row and start from the project's
  // side, like the rule's own (project_has_observations) — never from the
  // observations, which a GBIF-sized import fills while this re-runs
  const observationsResult = useLiveQuery<{ project_id: string }>(
    `SELECT l.project_id
       FROM (SELECT DISTINCT project_id FROM place_levels WHERE observations) l
      WHERE EXISTS (
              SELECT 1 FROM subprojects s
                JOIN observation_imports oi ON oi.subproject_id = s.subproject_id
                JOIN observations o ON o.observation_import_id = oi.observation_import_id
               WHERE s.project_id = l.project_id)
         OR EXISTS (
              SELECT 1 FROM subprojects s
                JOIN places p ON p.subproject_id = s.subproject_id
                JOIN observations o ON o.place_id = p.place_id
               WHERE s.project_id = l.project_id)`,
  )
  const projectsWithObservations = (observationsResult?.rows ?? [])
    .map((row) => row.project_id)
    .sort()
    .join('|')

  const operationsQueue = useAtomValue(operationsQueueAtom)

  // A run waits for the configuration's own operations to be applied. The
  // server's triggers make or remove the layers in the very write that
  // saves a level, a view or a new project; a layer built before that
  // arrived as a duplicate under an id of its own — which kept the server's
  // layer of that name from arriving.
  const configurationPending = operationsQueue.some((op) =>
    ['projects', 'place_levels', 'table_views'].includes(op.table),
  )

  // If there are already queued insert ops for vector_layers for a project,
  // those ops will reach the server and Electric will sync the rows back.
  // Creating new ones here would cause (project_id, name) unique-constraint 409s.
  const pendingVLProjectIds = new Set(
    operationsQueue
      .filter((op) => op.table === 'vector_layers' && op.operation === 'insert')
      .map(
        (op) => (op.draft as Record<string, unknown> | undefined)?.project_id,
      )
      .filter(Boolean),
  )

  const firstRender = useFirstRender()

  // leftover own layers of a run on a database that was still syncing
  // (see modules/ensureOwnVectorLayers.ts). On the first render too: with
  // such a layer around the sync stops, nothing changes afterwards — and
  // the boot gate has opened by then in any case
  useEffect(() => {
    if (sqlInitializing || initialSyncing) return
    repairOwnVectorLayers(projectIds).catch((error) => {
      console.error('repairOwnVectorLayers failed', error)
    })
    // use projects.length as dependency to run this effect only when projects change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSyncing, sqlInitializing, online, userId, projectIds.length])

  // Prevent concurrent effect runs: a second fire while run() is awaiting a db
  // query would see count=0 and create duplicate vector_layers / 409 conflicts.
  const isRunningRef = useRef(false)
  const needsRunRef = useRef(false)

  useEffect(() => {
    // if this runs on first render it can race with triggers and lead to multiple vector_layers
    if (firstRender) return
    // only once the boot gate is open and the initial sync's last stage applied
    if (sqlInitializing) return
    if (initialSyncing) return
    if (!initialSyncApplied) return
    if (configurationPending) return

    if (isRunningRef.current) {
      // Another invocation is already in flight — schedule a re-run once it finishes.
      needsRunRef.current = true
      return
    }

    const runOnce = async () => {
      isRunningRef.current = true
      needsRunRef.current = false
      try {
        await run()
      } finally {
        isRunningRef.current = false
        // If the deps changed while we were running, fire once more.
        if (needsRunRef.current) {
          needsRunRef.current = false
          runOnce()
        }
      }
    }

    const run = async () => {
      // read fresh: a run deferred behind one in flight starts from the
      // closure of the render that started that one. The live query is not
      // notified of the rows the sync writes until the sync settles, so the
      // first run — at "applied" — still sees no project, and the re-run
      // that the settling asks for found the same empty list
      const db = store.get(pgliteDbAtom)
      if (!db) return
      const projects = await db.query<{ project_id: string }>(
        `SELECT project_id FROM projects`,
      )
      await ensureOwnVectorLayers(
        projects.rows.map((row) => row.project_id),
        store.get(userIdAtom),
        fetchServerVectorLayers,
      )
    }
    runOnce()
    // what makes the run due again: run reads its inputs itself (see above),
    // so these only trigger it
  }, [
    projectIds.length,
    configurationKey,
    projectsWithObservations,
    configurationPending,
    initialSyncing,
    initialSyncApplied,
    sqlInitializing,
    firstRender,
    pendingVLProjectIds.size,
    userId,
  ])

  // Layers created on a client used to get two displays without a value (see
  // modules/dedupeVectorLayerDisplays.ts). Once the sync is done they are left
  // with one — here and on the server
  useEffect(() => {
    if (firstRender || sqlInitializing || initialSyncing) return
    if (!initialSyncApplied) return
    dedupeVectorLayerDisplays().catch((error) => {
      console.error('dedupeVectorLayerDisplays failed', error)
    })
  }, [firstRender, initialSyncing, initialSyncApplied, sqlInitializing])

  return null
}
