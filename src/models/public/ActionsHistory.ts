/**
 * Represents the table public.actions_history
 * System-versioned history of actions. Managed by temporal_tables and partitioned yearly by updated_at.
 */
export default interface ActionsHistory {
  action_id: string;

  place_id: string | null;

  date: Date | null;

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
 * Represents the initializer for the table public.actions_history
 * System-versioned history of actions. Managed by temporal_tables and partitioned yearly by updated_at.
 */
export interface ActionsHistoryInitializer {
  /** Default value: uuidv7() */
  action_id?: string;

  place_id?: string | null;

  /** Default value: CURRENT_DATE */
  date?: Date | null;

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
 * Represents the mutator for the table public.actions_history
 * System-versioned history of actions. Managed by temporal_tables and partitioned yearly by updated_at.
 */
export interface ActionsHistoryMutator {
  action_id?: string;

  place_id?: string | null;

  date?: Date | null;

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