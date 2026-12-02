import type { ProjectsProjectId } from './Projects.ts';

/** Identifier type for public.field_sorts */
export type FieldSortsFieldSortId = string & { __brand: 'public.field_sorts' };

/**
 * Represents the table public.field_sorts
 * Stores the sort order of fields per table_name
 */
export default interface FieldSorts {
  field_sort_id: FieldSortsFieldSortId;

  project_id: ProjectsProjectId | null;

  table_name: string | null;

  /** The sorted data fields (fields.field_id) of the table, in order. Kept in step with sorted_items, which also holds them */
  sorted_field_ids: string[] | null;

  /** The order of the auto-generated form of the table: its real columns next to its data fields. Values name the items like the components of form_designs.design do: "field_<fields.field_id>" and "column_<column name>". Null = no order was saved, the form shows its fixed layout. Example: {"column_name","field_018f...","column_relevant_for_reports"} */
  sorted_items: string[] | null;

  sys_period: string | null;

  created_at: Date;

  updated_at: Date;

  updated_by: string | null;
}

/**
 * Represents the initializer for the table public.field_sorts
 * Stores the sort order of fields per table_name
 */
export interface FieldSortsInitializer {
  /** Default value: uuidv7() */
  field_sort_id?: FieldSortsFieldSortId;

  project_id?: ProjectsProjectId | null;

  table_name?: string | null;

  /** The sorted data fields (fields.field_id) of the table, in order. Kept in step with sorted_items, which also holds them */
  sorted_field_ids?: string[] | null;

  /** The order of the auto-generated form of the table: its real columns next to its data fields. Values name the items like the components of form_designs.design do: "field_<fields.field_id>" and "column_<column name>". Null = no order was saved, the form shows its fixed layout. Example: {"column_name","field_018f...","column_relevant_for_reports"} */
  sorted_items?: string[] | null;

  sys_period?: string | null;

  /** Default value: now() */
  created_at?: Date;

  /** Default value: now() */
  updated_at?: Date;

  updated_by?: string | null;
}

/**
 * Represents the mutator for the table public.field_sorts
 * Stores the sort order of fields per table_name
 */
export interface FieldSortsMutator {
  field_sort_id?: FieldSortsFieldSortId;

  project_id?: ProjectsProjectId | null;

  table_name?: string | null;

  /** The sorted data fields (fields.field_id) of the table, in order. Kept in step with sorted_items, which also holds them */
  sorted_field_ids?: string[] | null;

  /** The order of the auto-generated form of the table: its real columns next to its data fields. Values name the items like the components of form_designs.design do: "field_<fields.field_id>" and "column_<column name>". Null = no order was saved, the form shows its fixed layout. Example: {"column_name","field_018f...","column_relevant_for_reports"} */
  sorted_items?: string[] | null;

  sys_period?: string | null;

  created_at?: Date;

  updated_at?: Date;

  updated_by?: string | null;
}