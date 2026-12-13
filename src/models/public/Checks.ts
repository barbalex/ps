import type { PlacesPlaceId } from './Places.ts';

/** Identifier type for public.checks */
export type ChecksCheckId = string & { __brand: 'public.checks' };

/**
 * Represents the table public.checks
 * Checks describe the situation of the subproject in this place.
 */
export default interface Checks {
  check_id: ChecksCheckId;

  place_id: PlacesPlaceId | null;

  date: Date | null;

  /** Room for check specific data, defined in "fields" table */
  data: unknown | null;

  geometry: unknown | null;

  gps_accuracy_m: number | null;

  /** bbox of the geometry. Set client-side on every change of geometry. Used to filter geometries for viewport client-side */
  bbox: unknown | null;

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
 * Represents the initializer for the table public.checks
 * Checks describe the situation of the subproject in this place.
 */
export interface ChecksInitializer {
  /** Default value: uuidv7() */
  check_id?: ChecksCheckId;

  place_id?: PlacesPlaceId | null;

  /** Default value: CURRENT_DATE */
  date?: Date | null;

  /** Room for check specific data, defined in "fields" table */
  data?: unknown | null;

  /** Default value: NULL::geometry */
  geometry?: unknown | null;

  gps_accuracy_m?: number | null;

  /** bbox of the geometry. Set client-side on every change of geometry. Used to filter geometries for viewport client-side */
  bbox?: unknown | null;

  /** Default value: true */
  relevant_for_reports?: boolean | null;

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
 * Represents the mutator for the table public.checks
 * Checks describe the situation of the subproject in this place.
 */
export interface ChecksMutator {
  check_id?: ChecksCheckId;

  place_id?: PlacesPlaceId | null;

  date?: Date | null;

  /** Room for check specific data, defined in "fields" table */
  data?: unknown | null;

  geometry?: unknown | null;

  gps_accuracy_m?: number | null;

  /** bbox of the geometry. Set client-side on every change of geometry. Used to filter geometries for viewport client-side */
  bbox?: unknown | null;

  relevant_for_reports?: boolean | null;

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