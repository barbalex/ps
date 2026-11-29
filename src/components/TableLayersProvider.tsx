import { useEffect, useRef } from 'react'
import type Projects from '../models/public/Projects.ts'
import { useAtomValue } from 'jotai'
import { useLiveQuery } from '@electric-sql/pglite-react'

import { ensureOwnVectorLayers } from '../modules/ensureOwnVectorLayers.ts'
import { dedupeVectorLayerDisplays } from '../modules/dedupeVectorLayerDisplays.ts'
import { useFirstRender } from '../modules/useFirstRender.ts'
import {
  initialSyncingAtom,
  sqlInitializingAtom,
  operationsQueueAtom,
  userIdAtom,
} from '../store.ts'

// Own vector layers are created by server-side PostgreSQL triggers on
// project INSERT and place_levels INSERT/UPDATE. Those skip data written
// under electric.syncing (fixtures, seeds, imports), and the observation
// layers need observations to exist first. So once the initial sync is done
// the client completes every project's set by the triggers' rules — see
// modules/ensureOwnVectorLayers.ts.
// Own layers carry a stable, language-neutral `name` (e.g. 'observations_assigned_1');
// their localized display label is derived at render time (see vectorLayerLabel.ts),
// so there is nothing to "correct" or sync here anymore.
export const TableLayersProvider = () => {
  const initialSyncing = useAtomValue(initialSyncingAtom)
  const sqlInitializing = useAtomValue(sqlInitializingAtom)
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
  // Prevent concurrent effect runs: a second fire while run() is awaiting a db
  // query would see count=0 and create duplicate vector layers / 409 conflicts.
  const isRunningRef = useRef(false)
  const needsRunRef = useRef(false)

  useEffect(() => {
    // if this runs on first render it can race with triggers and lead to multiple vector_layers
    if (firstRender) return
    // only run after syncing is done
    if (sqlInitializing) return
    if (initialSyncing) return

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
      await ensureOwnVectorLayers(projectIds, userId)
    }
    runOnce()
    // use projects.length as dependency to run this effect only when projects change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    projectIds.length,
    hasObservations,
    initialSyncing,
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
    dedupeVectorLayerDisplays().catch((error) => {
      console.error('dedupeVectorLayerDisplays failed', error)
    })
  }, [firstRender, initialSyncing, sqlInitializing])

  return null
}
