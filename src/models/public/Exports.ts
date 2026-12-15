import type { default as ExportsLevelEnum } from './ExportsLevelEnum.ts';
import type { AccountsAccountId } from './Accounts.ts';

/** Identifier type for public.exports */
export type ExportsExportsId = string & { __brand: 'public.exports' };

/**
 * Represents the table public.exports
 * Predefined exports available to all projects if assigned. Created by root administrators.
 */
export default interface Exports {
  exports_id: ExportsExportsId;

  name_de: string | null;

  name_en: string | null;

  name_fr: string | null;

  name_it: string | null;

  level: ExportsLevelEnum | null;

  filter_by_year: boolean | null;

  /** The main table this export queries. Used to apply the current app filter when running the export. */
  base_table: string | null;

  sql: string | null;

  /** Describe the query so that an ai agent can build the sql. */
  description: string | null;

  /** The account that made this export through the app: it is exported with that account and goes when the account goes. NULL: the installation's, as the seeds are. */
  account_id: AccountsAccountId | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period: string;

  created_at: Date;

  updated_at: Date;

  updated_by: string | null;
}

/**
 * Represents the initializer for the table public.exports
 * Predefined exports available to all projects if assigned. Created by root administrators.
 */
export interface ExportsInitializer {
  /** Default value: uuidv7() */
  exports_id?: ExportsExportsId;

  name_de?: string | null;

  name_en?: string | null;

  name_fr?: string | null;

  name_it?: string | null;

  level?: ExportsLevelEnum | null;

  /** Default value: false */
  filter_by_year?: boolean | null;

  /** The main table this export queries. Used to apply the current app filter when running the export. */
  base_table?: string | null;

  sql?: string | null;

  /** Describe the query so that an ai agent can build the sql. */
  description?: string | null;

  /** The account that made this export through the app: it is exported with that account and goes when the account goes. NULL: the installation's, as the seeds are. */
  account_id?: AccountsAccountId | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period: string;

  /** Default value: now() */
  created_at?: Date;

  /** Default value: now() */
  updated_at?: Date;

  updated_by?: string | null;
}

/**
 * Represents the mutator for the table public.exports
 * Predefined exports available to all projects if assigned. Created by root administrators.
 */
export interface ExportsMutator {
  exports_id?: ExportsExportsId;

  name_de?: string | null;

  name_en?: string | null;

  name_fr?: string | null;

  name_it?: string | null;

  level?: ExportsLevelEnum | null;

  filter_by_year?: boolean | null;

  /** The main table this export queries. Used to apply the current app filter when running the export. */
  base_table?: string | null;

  sql?: string | null;

  /** Describe the query so that an ai agent can build the sql. */
  description?: string | null;

  /** The account that made this export through the app: it is exported with that account and goes when the account goes. NULL: the installation's, as the seeds are. */
  account_id?: AccountsAccountId | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period?: string;

  created_at?: Date;

  updated_at?: Date;

  updated_by?: string | null;
}