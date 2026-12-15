import type { PGlite } from '@electric-sql/pglite'

import { repairNestedGeometries } from '../repairNestedGeometries.ts'
import {
  dedupLayerPresentationsSql,
  dedupServiceLayersSql,
  healExistingDbSql,
} from '../localDbHeals.ts'
import { UserDumpError } from './UserDumpError.ts'
import accountOwnedSql from '../../sql/accountOwned.sql?raw'
import apfloraValueFieldsSql from '../../sql/apfloraValueFields.sql?raw'
import fieldFollowupsSql from '../../sql/fieldFollowups.sql?raw'
import fieldSortItemsSql from '../../sql/fieldSortItems.sql?raw'
import healTableViewRenameSql from '../../sql/healFilteredViewsRename.sql?raw'
import labelRecipesSql from '../../sql/labelRecipes.sql?raw'
import mapProvidersSql from '../../sql/mapProviders.sql?raw'
import numericFieldSettingsSql from '../../sql/numericFieldSettings.sql?raw'
import ownVectorLayersSql from '../../sql/ownVectorLayers.sql?raw'
import placeRoleInheritanceSql from '../../sql/placeRoleInheritance.sql?raw'
import projectAreaSql from '../../sql/projectArea.sql?raw'
import projectAreaLayerSql from '../../sql/projectAreaLayer.sql?raw'
import rowOrderSql from '../../sql/rowOrder.sql?raw'
import rowValidationSql from '../../sql/rowValidation.sql?raw'
import searchTextSql from '../../sql/searchText.sql?raw'
import syncIgnoreDuplicateInsertTriggersSql from '../../sql/syncIgnoreDuplicateInsertTriggers.sql?raw'
import syncParkOrphanedRowsSql from '../../sql/syncParkOrphanedRows.sql?raw'
import syncReplaceStaleUniqueRowsSql from '../../sql/syncReplaceStaleUniqueRows.sql?raw'
import triggersUpdatedAtSql from '../../sql/triggersUpdatedAt.sql?raw'
import validationUnsyncedVersionsSql from '../../sql/validationUnsyncedVersions.sql?raw'
import writeAccessHelpersSql from '../../sql/writeAccessHelpers.sql?raw'

type Upgradeable = Pick<PGlite, 'query' | 'exec'>

export type UpgradeStep =
  | { label: string; sql: string }
  | { label: string; repair: (db: Upgradeable) => Promise<void> }

/**
 * What SqlInitializer runs on a local database that exists, in its order and
 * under its labels: the two dedup scans, the sql files, the geometry repair.
 *
 * A user data export carries the schema of the day it was made. The import
 * (importUserDump.ts) loads such a file into a database of its own and runs
 * these on it, so the rows come to today's data model the way an older local
 * database does — a renamed table, a backfilled column, a column added since.
 * A test keeps this list equal to the initializer's path: a statement added
 * there goes in here too.
 *
 * Left out on purpose, as not being about the data: the initializer's stamp
 * table, the browser's table of offline map features and the pruning of
 * validation markers.
 */
export const upgradeSteps: readonly UpgradeStep[] = [
  { label: 'layer_presentations dedup', sql: dedupLayerPresentationsSql },
  { label: 'service layers dedup + unique', sql: dedupServiceLayersSql },
  { label: 'projectArea.sql', sql: projectAreaSql },
  { label: 'numericFieldSettings.sql', sql: numericFieldSettingsSql },
  { label: 'fieldFollowups.sql', sql: fieldFollowupsSql },
  { label: 'fieldSortItems.sql', sql: fieldSortItemsSql },
  { label: 'apfloraValueFields.sql', sql: apfloraValueFieldsSql },
  { label: 'projectAreaLayer.sql', sql: projectAreaLayerSql },
  { label: 'mapProviders.sql', sql: mapProvidersSql },
  { label: 'healTableViewRenameSql', sql: healTableViewRenameSql },
  { label: 'ownVectorLayers.sql', sql: ownVectorLayersSql },
  { label: 'accountOwned.sql', sql: accountOwnedSql },
  {
    label: 'healExistingDbSql (duplicate-guard triggers et al)',
    sql: healExistingDbSql,
  },
  { label: 'labelRecipes.sql', sql: labelRecipesSql },
  { label: 'placeRoleInheritance.sql', sql: placeRoleInheritanceSql },
  { label: 'rowOrder.sql', sql: rowOrderSql },
  { label: 'rowValidation.sql', sql: rowValidationSql },
  { label: 'writeAccessHelpers.sql', sql: writeAccessHelpersSql },
  {
    label: 'syncIgnoreDuplicateInsertTriggersSql',
    sql: syncIgnoreDuplicateInsertTriggersSql,
  },
  {
    label: 'syncReplaceStaleUniqueRowsSql',
    sql: syncReplaceStaleUniqueRowsSql,
  },
  {
    label: 'syncParkOrphanedRowsSql (replayed rows without a parent)',
    sql: syncParkOrphanedRowsSql,
  },
  {
    label: 'triggersUpdatedAt.sql (updated_at bump on local writes)',
    sql: triggersUpdatedAtSql,
  },
  { label: 'searchText.sql (global search)', sql: searchTextSql },
  {
    label: 'validationUnsyncedVersions.sql (validation base of local edits)',
    sql: validationUnsyncedVersionsSql,
  },
  { label: 'repairNestedGeometries', repair: repairNestedGeometries },
]

/**
 * Brings a database that was made from an export's own schema up to date.
 * The initializer logs a failed statement and goes on — the app still starts;
 * here one failed statement ends the import, before anything is written: a
 * database brought half up to date would import wrong.
 */
export const upgradeExportDatabase = async (db: Upgradeable) => {
  for (const step of upgradeSteps) {
    try {
      if ('sql' in step) await db.exec(step.sql)
      else await step.repair(db)
    } catch (error) {
      throw new UserDumpError(
        'upgrade',
        `${step.label}: ${(error as Error).message}`,
      )
    }
  }
}
