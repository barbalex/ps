import type { default as QcsLevelEnum } from './QcsLevelEnum.ts';
import type { AccountsAccountId } from './Accounts.ts';

/** Identifier type for public.qcs */
export type QcsQcsId = string & { __brand: 'public.qcs' };

/**
 * Represents the table public.qcs
 * Quality control rules for data validation. No history tracking needed as these are root-level configuration managed by administrators.
 */
export default interface Qcs {
  qcs_id: QcsQcsId;

  name_de: string | null;

  name_en: string | null;

  name_fr: string | null;

  name_it: string | null;

  level: QcsLevelEnum | null;

  filter_by_year: boolean | null;

  sql: string | null;

  /** The account that made this quality control through the app: it is exported with that account and goes when the account goes. NULL: the installation's, as the seeds are. */
  account_id: AccountsAccountId | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period: string;

  created_at: Date;

  updated_at: Date;

  updated_by: string | null;
}

/**
 * Represents the initializer for the table public.qcs
 * Quality control rules for data validation. No history tracking needed as these are root-level configuration managed by administrators.
 */
export interface QcsInitializer {
  /** Default value: uuidv7() */
  qcs_id?: QcsQcsId;

  name_de?: string | null;

  name_en?: string | null;

  name_fr?: string | null;

  name_it?: string | null;

  level?: QcsLevelEnum | null;

  /** Default value: false */
  filter_by_year?: boolean | null;

  sql?: string | null;

  /** The account that made this quality control through the app: it is exported with that account and goes when the account goes. NULL: the installation's, as the seeds are. */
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
 * Represents the mutator for the table public.qcs
 * Quality control rules for data validation. No history tracking needed as these are root-level configuration managed by administrators.
 */
export interface QcsMutator {
  qcs_id?: QcsQcsId;

  name_de?: string | null;

  name_en?: string | null;

  name_fr?: string | null;

  name_it?: string | null;

  level?: QcsLevelEnum | null;

  filter_by_year?: boolean | null;

  sql?: string | null;

  /** The account that made this quality control through the app: it is exported with that account and goes when the account goes. NULL: the installation's, as the seeds are. */
  account_id?: AccountsAccountId | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period?: string;

  created_at?: Date;

  updated_at?: Date;

  updated_by?: string | null;
}