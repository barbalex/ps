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

// Own vector layers are created by server-side PostgreSQL triggers on
// project INSERT and place_levels INSERT/UPDATE. Those skip data written
// under electric.syncing (fixtures, seeds, imports), and the observation
// layers need observations to exist first. So once the initial sync is done
// the client completes every project's set by the place levels'
// configuration — see modules/ensureOwnVectorLayers.ts — and again whenever
// a place level changes: a table switched on gets its layer at once.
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

  // cheap existence probe instead of COUNT(*): this live query re-runs on
  // every observation write, and a full-table count on a GBIF-sized table
  // scanned all rows each time. EXISTS stops at the first row, and as a
  // boolean dependency it only re-fires the effect below when observations
  // appear/disappear — the effect itself reads fresh data anyway
  const observationExistsResult = useLiveQuery<{ has_observations: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM observations) AS has_observations`,
  )
  const hasObservations: boolean =
    observationExistsResult?.rows?.[0]?.has_observations ?? false

  // what the place levels activate decides which own layers a project needs
  // (modules/ensureOwnVectorLayers.ts). A table switched on in the place
  // level form gets its layer at once, not at the next load: so the run is
  // due again whenever a level's configuration changes. One key over all
  // levels, sorted: the rows' order would otherwise make it change at random
  const placeLevelsResult = useLiveQuery<{
    project_id: string
    level: number | null
    observations: boolean | null
    actions: boolean | null
    checks: boolean | null
  }>(
    `SELECT project_id, level, observations, actions, checks FROM place_levels`,
  )
  const placeLevelsKey = (placeLevelsResult?.rows ?? [])
    .map(
      (row) =>
        `${row.project_id}:${row.level}:${row.observations}:${row.actions}:${row.checks}`,
    )
    .sort()
    .join('|')

  // If there are already queued insert ops for vector_layers for a project,
  // those ops will reach the server and Electric will sync the rows back.
  // Creating new ones here would cause (project_id, name) unique-constraint 409s.
  const operationsQueue = useAtomValue(operationsQueueAtom)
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
  // query would see count=0 and create duplicate vector layers / 409 conflicts.
  const isRunningRef = useRef(false)
  const needsRunRef = useRef(false)

  useEffect(() => {
    // if this runs on first render it can race with triggers and lead to multiple vector_layers
    if (firstRender) return
    // only once the boot gate is open and the initial sync's last stage applied
    if (sqlInitializing) return
    if (initialSyncing) return
    if (!initialSyncApplied) return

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
    placeLevelsKey,
    hasObservations,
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
