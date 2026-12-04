import type { ListsListId } from './Lists.ts';

/** Identifier type for public.list_values */
export type ListValuesListValueId = string & { __brand: 'public.list_values' };

/** Represents the table public.list_values */
export default interface ListValues {
  list_value_id: ListValuesListValueId;

  list_id: ListsListId | null;

  value_integer: number | null;

  value_numeric: string | null;

  value_text: string | null;

  value_date: Date | null;

  value_datetime: Date | null;

  obsolete: boolean | null;

  label: string | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period: string;

  created_at: Date;

  updated_at: Date;

  updated_by: string | null;

  sort: number | null;
}

/** Represents the initializer for the table public.list_values */
export interface ListValuesInitializer {
  /** Default value: uuidv7() */
  list_value_id?: ListValuesListValueId;

  list_id?: ListsListId | null;

  value_integer?: number | null;

  value_numeric?: string | null;

  value_text?: string | null;

  value_date?: Date | null;

  value_datetime?: Date | null;

  /** Default value: false */
  obsolete?: boolean | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period: string;

  /** Default value: now() */
  created_at?: Date;

  /** Default value: now() */
  updated_at?: Date;

  updated_by?: string | null;

  sort?: number | null;
}

/** Represents the mutator for the table public.list_values */
export interface ListValuesMutator {
  list_value_id?: ListValuesListValueId;

  list_id?: ListsListId | null;

  value_integer?: number | null;

  value_numeric?: string | null;

  value_text?: string | null;

  value_date?: Date | null;

  value_datetime?: Date | null;

  obsolete?: boolean | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period?: string;

  created_at?: Date;

  updated_at?: Date;

  updated_by?: string | null;

  sort?: number | null;
}