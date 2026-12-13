/**
 * Represents the table public.places_history
 * System-versioned history of places. Managed by temporal_tables and partitioned yearly by updated_at.
 */
export default interface PlacesHistory {
  place_id: string;

  subproject_id: string | null;

  parent_id: string | null;

  level: number | null;

  name: string | null;

  since: number | null;

  until: number | null;

  data: unknown | null;

  geometry: unknown | null;

  gps_accuracy_m: number | null;

  bbox: unknown | null;

  relevant_for_reports: boolean | null;

  label: string | null;

  /** System period written by temporal_tables. lower(sys_period) is when the row version became current, upper(sys_period) when it stopped being current. */
  sys_period: string;

  created_at: Date;

  updated_at: Date;

  updated_by: string | null;

  validation_state: string | null;

  validation_comment: string | null;

  validation_by: string | null;

  validation_at: Date | null;

  validation_discussion: unknown;
}

/**
 * Represents the initializer for the table public.places_history
 * System-versioned history of places. Managed by temporal_tables and partitioned yearly by updated_at.
 */
export interface PlacesHistoryInitializer {
  /** Default value: uuidv7() */
  place_id?: string;

  subproject_id?: string | null;

  parent_id?: string | null;

  /** Default value: 1 */
  level?: number | null;

  name?: string | null;

  since?: number | null;

  until?: number | null;

  data?: unknown | null;

  /** Default value: NULL::geometry */
  geometry?: unknown | null;

  gps_accuracy_m?: number | null;

  bbox?: unknown | null;

  /** Default value: true */
  relevant_for_reports?: boolean | null;

  label?: string | null;

  /** System period written by temporal_tables. lower(sys_period) is when the row version became current, upper(sys_period) when it stopped being current. */
  sys_period: string;

  /** Default value: now() */
  created_at?: Date;

  /** Default value: now() */
  updated_at?: Date;

  updated_by?: string | null;

  validation_state?: string | null;

  validation_comment?: string | null;

  validation_by?: string | null;

  validation_at?: Date | null;

  /** Default value: '[]'::jsonb */
  validation_discussion?: unknown;
}

/**
 * Represents the mutator for the table public.places_history
 * System-versioned history of places. Managed by temporal_tables and partitioned yearly by updated_at.
 */
export interface PlacesHistoryMutator {
  place_id?: string;

  subproject_id?: string | null;

  parent_id?: string | null;

  level?: number | null;

  name?: string | null;

  since?: number | null;

  until?: number | null;

  data?: unknown | null;

  geometry?: unknown | null;

  gps_accuracy_m?: number | null;

  bbox?: unknown | null;

  relevant_for_reports?: boolean | null;

  label?: string | null;

  /** System period written by temporal_tables. lower(sys_period) is when the row version became current, upper(sys_period) when it stopped being current. */
  sys_period?: string;

  created_at?: Date;

  updated_at?: Date;

  updated_by?: string | null;

  validation_state?: string | null;

  validation_comment?: string | null;

  validation_by?: string | null;

  validation_at?: Date | null;

  validation_discussion?: unknown;
}