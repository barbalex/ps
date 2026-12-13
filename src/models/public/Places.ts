import type { SubprojectsSubprojectId } from './Subprojects.ts';

/** Identifier type for public.places */
export type PlacesPlaceId = string & { __brand: 'public.places' };

/**
 * Represents the table public.places
 * Places are where actions and checks are done. They can be organized in a hierarchy of one or two levels.
 */
export default interface Places {
  place_id: PlacesPlaceId;

  /** always set to optimize queries */
  subproject_id: SubprojectsSubprojectId | null;

  /** parent place. null for places of level 1 */
  parent_id: PlacesPlaceId | null;

  /** level of place: 1, 2 */
  level: number | null;

  /** Name of place */
  name: string | null;

  /** start year of place */
  since: number | null;

  /** end year of place */
  until: number | null;

  /** Room for place specific data, defined in "fields" table */
  data: unknown | null;

  /** geometry of place */
  geometry: unknown | null;

  gps_accuracy_m: number | null;

  /** bbox of the geometry. Set client-side on every change of geometry. Used to filter geometries for viewport client-side */
  bbox: unknown | null;

  /** Whether place is relevant for reports. Preset: true */
  relevant_for_reports: boolean | null;

  label: string | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period: string;

  created_at: Date;

  updated_at: Date;

  updated_by: string | null;

  /** NULL when validation is off; otherwise to_validate, validated or returned. */
  validation_state: string | null;

  /** Comment from the most recent validation decision. */
  validation_comment: string | null;

  /** Email of the user who made the most recent validation decision. */
  validation_by: string | null;

  /** Time of the most recent validation decision. */
  validation_at: Date | null;

  validation_discussion: unknown;
}

/**
 * Represents the initializer for the table public.places
 * Places are where actions and checks are done. They can be organized in a hierarchy of one or two levels.
 */
export interface PlacesInitializer {
  /** Default value: uuidv7() */
  place_id?: PlacesPlaceId;

  /** always set to optimize queries */
  subproject_id?: SubprojectsSubprojectId | null;

  /** parent place. null for places of level 1 */
  parent_id?: PlacesPlaceId | null;

  /**
   * level of place: 1, 2
   * Default value: 1
   */
  level?: number | null;

  /** Name of place */
  name?: string | null;

  /** start year of place */
  since?: number | null;

  /** end year of place */
  until?: number | null;

  /** Room for place specific data, defined in "fields" table */
  data?: unknown | null;

  /**
   * geometry of place
   * Default value: NULL::geometry
   */
  geometry?: unknown | null;

  gps_accuracy_m?: number | null;

  /** bbox of the geometry. Set client-side on every change of geometry. Used to filter geometries for viewport client-side */
  bbox?: unknown | null;

  /**
   * Whether place is relevant for reports. Preset: true
   * Default value: true
   */
  relevant_for_reports?: boolean | null;

  label?: string | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period: string;

  /** Default value: now() */
  created_at?: Date;

  /** Default value: now() */
  updated_at?: Date;

  updated_by?: string | null;

  /** NULL when validation is off; otherwise to_validate, validated or returned. */
  validation_state?: string | null;

  /** Comment from the most recent validation decision. */
  validation_comment?: string | null;

  /** Email of the user who made the most recent validation decision. */
  validation_by?: string | null;

  /** Time of the most recent validation decision. */
  validation_at?: Date | null;

  /** Default value: '[]'::jsonb */
  validation_discussion?: unknown;
}

/**
 * Represents the mutator for the table public.places
 * Places are where actions and checks are done. They can be organized in a hierarchy of one or two levels.
 */
export interface PlacesMutator {
  place_id?: PlacesPlaceId;

  /** always set to optimize queries */
  subproject_id?: SubprojectsSubprojectId | null;

  /** parent place. null for places of level 1 */
  parent_id?: PlacesPlaceId | null;

  /** level of place: 1, 2 */
  level?: number | null;

  /** Name of place */
  name?: string | null;

  /** start year of place */
  since?: number | null;

  /** end year of place */
  until?: number | null;

  /** Room for place specific data, defined in "fields" table */
  data?: unknown | null;

  /** geometry of place */
  geometry?: unknown | null;

  gps_accuracy_m?: number | null;

  /** bbox of the geometry. Set client-side on every change of geometry. Used to filter geometries for viewport client-side */
  bbox?: unknown | null;

  /** Whether place is relevant for reports. Preset: true */
  relevant_for_reports?: boolean | null;

  label?: string | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period?: string;

  created_at?: Date;

  updated_at?: Date;

  updated_by?: string | null;

  /** NULL when validation is off; otherwise to_validate, validated or returned. */
  validation_state?: string | null;

  /** Comment from the most recent validation decision. */
  validation_comment?: string | null;

  /** Email of the user who made the most recent validation decision. */
  validation_by?: string | null;

  /** Time of the most recent validation decision. */
  validation_at?: Date | null;

  validation_discussion?: unknown;
}