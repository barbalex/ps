import { useEffect } from 'react'
import { usePGlite } from '@electric-sql/pglite-react'
import { useSetAtom } from 'jotai'

import { firstRunDbInitAtom, sqlInitializingAtom } from '../store.ts'
import { offlineWfsTableSql } from '../modules/offlineMaps/offlineWfsStore.ts'
import {
  dedupLayerPresentationsSql,
  dedupServiceLayersSql,
  healExistingDbSql,
} from '../modules/localDbHeals.ts'

/**
 * The whole routine this component runs — the heal/alter/trigger script, the
 * layer_presentations dedup scan, several idempotent sql files — used to
 * execute on EVERY page load. It now runs only when the sql sources changed:
 * a hash over everything it would execute is stamped into a local-only meta
 * table, and an unchanged stamp skips the routine entirely (one cheap SELECT
 * instead of hundreds of statements per boot).
 *
 * The stamp is written only after every statement succeeded, so a partial
 * run retries on the next load. Changing any of the sql sources (or the
 * scripts below) changes the hash and re-runs the routine once.
 */

const SQL_INIT_STAMP_KEY = 'sql_init_sources_hash'

// FNV-1a 32-bit — change detection for the sql sources, not security
const hashString = (str: string): string => {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16)
}

export const SqlInitializer = () => {
  const db = usePGlite()
  const setSqlInitializing = useSetAtom(sqlInitializingAtom)
  const setFirstRunDbInit = useSetAtom(firstRunDbInitAtom)

  useEffect(() => {
    const run = async () => {
      try {
        // every sql source this initializer can run, loaded up front: they
        // make up the version stamp
        const [
          healTableViewRenameSql,
          syncIgnoreDuplicateInsertTriggersSql,
          syncReplaceStaleUniqueRowsSql,
          syncParkOrphanedRowsSql,
          triggersUpdatedAtSql,
          searchTextSql,
          validationUnsyncedVersionsSql,
          immutableDateSql,
          createTablesSql,
          accountOwnedSql,
          numericFieldSettingsSql,
          fieldFollowupsSql,
          fieldSortItemsSql,
          apfloraValueFieldsSql,
          projectAreaSql,
          ownVectorLayersSql,
          projectAreaLayerSql,
          mapProvidersSql,
          triggersSql,
          placeRoleInheritanceSql,
          labelRecipesSql,
          rowOrderSql,
          rowValidationSql,
          writeAccessHelpersSql,
          repairNestedGeometriesRaw,
        ] = await Promise.all([
          import(`../sql/healFilteredViewsRename.sql?raw`).then(
            (m) => m.default,
          ),
          import(`../sql/syncIgnoreDuplicateInsertTriggers.sql?raw`).then(
            (m) => m.default,
          ),
          import(`../sql/syncReplaceStaleUniqueRows.sql?raw`).then(
            (m) => m.default,
          ),
          import(`../sql/syncParkOrphanedRows.sql?raw`).then((m) => m.default),
          import(`../sql/triggersUpdatedAt.sql?raw`).then((m) => m.default),
          import(`../sql/searchText.sql?raw`).then((m) => m.default),
          import(`../sql/validationUnsyncedVersions.sql?raw`).then(
            (m) => m.default,
          ),
          import(`../sql/immutableDate.sql?raw`).then((m) => m.default),
          import(`../sql/createTables.sql?raw`).then((m) => m.default),
          import(`../sql/accountOwned.sql?raw`).then((m) => m.default),
          import(`../sql/numericFieldSettings.sql?raw`).then((m) => m.default),
          import(`../sql/fieldFollowups.sql?raw`).then((m) => m.default),
          import(`../sql/fieldSortItems.sql?raw`).then((m) => m.default),
          import(`../sql/apfloraValueFields.sql?raw`).then((m) => m.default),
          import(`../sql/projectArea.sql?raw`).then((m) => m.default),
          import(`../sql/ownVectorLayers.sql?raw`).then((m) => m.default),
          import(`../sql/projectAreaLayer.sql?raw`).then((m) => m.default),
          import(`../sql/mapProviders.sql?raw`).then((m) => m.default),
          import(`../sql/triggers.sql?raw`).then((m) => m.default),
          import(`../sql/placeRoleInheritance.sql?raw`).then((m) => m.default),
          import(`../sql/labelRecipes.sql?raw`).then((m) => m.default),
          import(`../sql/rowOrder.sql?raw`).then((m) => m.default),
          import(`../sql/rowValidation.sql?raw`).then((m) => m.default),
          import(`../sql/writeAccessHelpers.sql?raw`).then((m) => m.default),
          // the geometry repair is part of the initialization too: changes
          // to it must re-run the routine
          import(`../modules/repairNestedGeometries.ts?raw`).then(
            (m) => m.default,
          ),
        ])
        const sourcesHash = hashString(
          [
            dedupLayerPresentationsSql,
            healTableViewRenameSql,
            healExistingDbSql,
            syncIgnoreDuplicateInsertTriggersSql,
            syncReplaceStaleUniqueRowsSql,
            syncParkOrphanedRowsSql,
            triggersUpdatedAtSql,
            searchTextSql,
            validationUnsyncedVersionsSql,
            immutableDateSql,
            createTablesSql,
            accountOwnedSql,
            numericFieldSettingsSql,
            fieldFollowupsSql,
            fieldSortItemsSql,
            apfloraValueFieldsSql,
            projectAreaSql,
            ownVectorLayersSql,
            projectAreaLayerSql,
            mapProvidersSql,
            triggersSql,
            placeRoleInheritanceSql,
            labelRecipesSql,
            rowOrderSql,
            rowValidationSql,
            writeAccessHelpersSql,
            repairNestedGeometriesRaw,
          ].join('\n;\n'),
        )

        // local-only meta table — never part of any electric sync shape
        await db.exec(
          `CREATE TABLE IF NOT EXISTS _ps_local_meta(key text PRIMARY KEY, value text)`,
        )
        // the browser's own table of the WFS features of offline maps —
        // never in a shape either, so it is no part of the stamp. It needs
        // PostGIS, which exists only once the schema does: created at each
        // way out of here. A failure must not keep the app from starting: a
        // WFS download reports it
        const ensureOfflineWfs = async () => {
          try {
            await db.exec(offlineWfsTableSql)
          } catch (error) {
            console.error('offline maps: the WFS features table failed', error)
          }
        }
        // the markers of local versions the sync has since brought back
        // stay out of every validation base anyway: dropped at each way out
        // so the table does not grow
        const pruneUnsyncedVersions = async () => {
          try {
            await db.query(`SELECT ps_validation.prune_unsynced_versions()`)
          } catch (error) {
            console.error(
              'validation: pruning the version markers failed',
              error,
            )
          }
        }
        // Earlier existing-db upgrades stored the current stamp without
        // installing these helpers. Check their signatures before skipping.
        const stampRes = await db.query<{ value: string | null }>(
          `SELECT value FROM _ps_local_meta WHERE key = $1
           AND to_regprocedure('public.user_can_write_subproject(uuid,uuid)') IS NOT NULL
           AND to_regprocedure('public.user_can_write_place(uuid,uuid)') IS NOT NULL`,
          [SQL_INIT_STAMP_KEY],
        )
        if (stampRes?.rows?.[0]?.value === sourcesHash) {
          await ensureOfflineWfs()
          await pruneUnsyncedVersions()
          setSqlInitializing(false)
          return
        }

        // stamp only when every statement succeeded — a partial run must
        // retry on the next load
        let allStatementsSucceeded = true
        const exec = async (sql: string, label: string) => {
          try {
            await db.exec(sql)
          } catch (error) {
            allStatementsSucceeded = false
            console.error(`Error executing ${label}:`, error)
          }
        }
        const stamp = async () => {
          if (!allStatementsSucceeded) return
          try {
            await db.query(
              `INSERT INTO _ps_local_meta(key, value) VALUES ($1, $2)
               ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
              [SQL_INIT_STAMP_KEY, sourcesHash],
            )
          } catch (error) {
            console.error('Error storing sql init stamp:', error)
          }
        }

        const resultProjectsTableExists = await db.query<{ exists: boolean }>(
          `
          SELECT EXISTS (
            SELECT FROM pg_tables
            WHERE  schemaname = 'public'
            AND    tablename  = 'projects'
          )
        `,
        )
        const projectsTableExists = resultProjectsTableExists?.rows?.[0]?.exists

        const resultLayerPresentationsTableExists = await db.query<{
          exists: boolean
        }>(
          `
          SELECT EXISTS (
            SELECT FROM pg_tables
            WHERE  schemaname = 'public'
            AND    tablename  = 'layer_presentations'
          )
        `,
        )
        const layerPresentationsTableExists =
          resultLayerPresentationsTableExists?.rows?.[0]?.exists

        // remove duplicate layer_presentations per vector_layer_id
        if (layerPresentationsTableExists) {
          await exec(dedupLayerPresentationsSql, 'layer_presentations dedup')
        }

        await exec(dedupServiceLayersSql, 'service layers dedup + unique')

        if (projectsTableExists) {
          // heal existing local databases
          await exec(projectAreaSql, 'projectArea.sql')
          await exec(numericFieldSettingsSql, 'numericFieldSettings.sql')
          await exec(fieldFollowupsSql, 'fieldFollowups.sql')
          await exec(fieldSortItemsSql, 'fieldSortItems.sql')
          await exec(apfloraValueFieldsSql, 'apfloraValueFields.sql')
          await exec(projectAreaLayerSql, 'projectAreaLayer.sql')
          await exec(mapProvidersSql, 'mapProviders.sql')
          await exec(healTableViewRenameSql, 'healTableViewRenameSql')
          // after the rename healing: it needs table_views. Before the sync
          // guards: it adds a foreign key, and the parked-rows guard is
          // generated from the catalog
          await exec(ownVectorLayersSql, 'ownVectorLayers.sql')
          // gives a database made before it the account of root quality
          // controls and exports, without the key createTables.sql gives a
          // first run. Before the sync guards: the parked-rows guard is
          // generated from the catalog's keys
          await exec(accountOwnedSql, 'accountOwned.sql')
          await exec(
            healExistingDbSql,
            'healExistingDbSql (duplicate-guard triggers et al)',
          )
          await exec(labelRecipesSql, 'labelRecipes.sql')
          await exec(placeRoleInheritanceSql, 'placeRoleInheritance.sql')
          await exec(rowOrderSql, 'rowOrder.sql')
          await exec(rowValidationSql, 'rowValidation.sql')
          await exec(writeAccessHelpersSql, 'writeAccessHelpers.sql')
          await exec(
            syncIgnoreDuplicateInsertTriggersSql,
            'syncIgnoreDuplicateInsertTriggersSql',
          )
          await exec(
            syncReplaceStaleUniqueRowsSql,
            'syncReplaceStaleUniqueRowsSql',
          )
          await exec(
            syncParkOrphanedRowsSql,
            'syncParkOrphanedRowsSql (replayed rows without a parent)',
          )
          // local edits must bump updated_at like the server's triggers do —
          // after the heal script so tables it may create are covered too
          await exec(
            triggersUpdatedAtSql,
            'triggersUpdatedAt.sql (updated_at bump on local writes)',
          )
          // after triggersUpdatedAt.sql in both branches: it recreates the
          // updated_at triggers without their WHEN clause, which this file
          // puts back. It also fills search_text on rows that were already
          // local, and is a no-op for those when nothing is missing.
          await exec(searchTextSql, 'searchText.sql (global search)')
          await exec(
            validationUnsyncedVersionsSql,
            'validationUnsyncedVersions.sql (validation base of local edits)',
          )

          // flatten nested GeometryCollections created by older versions of
          // the draw control — ST_AsGeoJSON fails on them
          try {
            const { repairNestedGeometries } = await import(
              `../modules/repairNestedGeometries.ts`
            )
            await repairNestedGeometries(db)
          } catch (error) {
            allStatementsSucceeded = false
            console.error('Error repairing nested geometries:', error)
          }

          await stamp()
          await ensureOfflineWfs()
          await pruneUnsyncedVersions()
          setSqlInitializing(false)
          return
        }

        // need to create functions, tables and triggers
        setFirstRunDbInit(true)
        await exec(immutableDateSql, 'immutableDateSql')
        await exec(
          `CREATE EXTENSION IF NOT EXISTS postgis;`,
          'postgis extension',
        )
        await exec(createTablesSql, 'createTables.sql')
        // takes the key of the account of root quality controls and exports:
        // before the sync guards, which the parked-rows one is generated
        // from the catalog's keys after
        await exec(accountOwnedSql, 'accountOwned.sql')
        await exec(numericFieldSettingsSql, 'numericFieldSettings.sql')
        await exec(fieldFollowupsSql, 'fieldFollowups.sql')
        await exec(fieldSortItemsSql, 'fieldSortItems.sql')
        await exec(apfloraValueFieldsSql, 'apfloraValueFields.sql')
        await exec(projectAreaSql, 'projectArea.sql')
        await exec(ownVectorLayersSql, 'ownVectorLayers.sql')
        await exec(triggersSql, 'triggers.sql')
        await exec(placeRoleInheritanceSql, 'placeRoleInheritance.sql')
        await exec(labelRecipesSql, 'labelRecipes.sql')
        await exec(rowOrderSql, 'rowOrder.sql')
        await exec(rowValidationSql, 'rowValidation.sql')
        await exec(projectAreaLayerSql, 'projectAreaLayer.sql')
        await exec(mapProvidersSql, 'mapProviders.sql')
        await exec(writeAccessHelpersSql, 'writeAccessHelpers.sql')
        await exec(
          triggersUpdatedAtSql,
          'triggersUpdatedAt.sql (updated_at bump on local writes)',
        )
        // after triggersUpdatedAt.sql, see the existing-db branch above
        await exec(searchTextSql, 'searchText.sql (global search)')
        await exec(
          validationUnsyncedVersionsSql,
          'validationUnsyncedVersions.sql (validation base of local edits)',
        )
        await exec(
          syncIgnoreDuplicateInsertTriggersSql,
          'syncIgnoreDuplicateInsertTriggersSql',
        )
        await exec(
          syncReplaceStaleUniqueRowsSql,
          'syncReplaceStaleUniqueRowsSql',
        )
        await exec(
          syncParkOrphanedRowsSql,
          'syncParkOrphanedRowsSql (replayed rows without a parent)',
        )

        await stamp()
        await ensureOfflineWfs()
        await pruneUnsyncedVersions()
        setSqlInitializing(false)
      } catch (error) {
        // A rejected query or a failed sql-file import must never leave the
        // app stuck on the "Initializing database" step forever.
        console.error('SqlInitializer failed:', error)
        setSqlInitializing(false)
      }
    }
    run()
  }, [db, setSqlInitializing, setFirstRunDbInit])

  return null
}
