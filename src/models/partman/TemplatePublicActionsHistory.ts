/** Represents the table partman.template_public_actions_history */
export default interface TemplatePublicActionsHistory {
  action_id: string;

  place_id: string | null;

  date: Date | null;

  data: unknown | null;

  geometry: unknown | null;

  gps_accuracy_m: number | null;

  bbox: unknown | null;

  relevant_for_reports: boolean | null;

  label: string | null;

  sys_period: string;

  created_at: Date;

  updated_at: Date;

  updated_by: string | null;

  validation_state: string | null;

  validation_comment: string | null;

  validation_by: string | null;

  validation_at: Date | null;
}

/** Represents the initializer for the table partman.template_public_actions_history */
export interface TemplatePublicActionsHistoryInitializer {
  action_id: string;

  place_id?: string | null;

  date?: Date | null;

  data?: unknown | null;

  geometry?: unknown | null;

  gps_accuracy_m?: number | null;

  bbox?: unknown | null;

  relevant_for_reports?: boolean | null;

  label?: string | null;

  sys_period: string;

  created_at: Date;

  updated_at: Date;

  updated_by?: string | null;

  validation_state?: string | null;

  validation_comment?: string | null;

  validation_by?: string | null;

  validation_at?: Date | null;
}

/** Represents the mutator for the table partman.template_public_actions_history */
export interface TemplatePublicActionsHistoryMutator {
  action_id?: string;

  place_id?: string | null;

  date?: Date | null;

  data?: unknown | null;

  geometry?: unknown | null;

  gps_accuracy_m?: number | null;

  bbox?: unknown | null;

  relevant_for_reports?: boolean | null;

  label?: string | null;

  sys_period?: string;

  created_at?: Date;

  updated_at?: Date;

  updated_by?: string | null;

  validation_state?: string | null;

  validation_comment?: string | null;

  validation_by?: string | null;

  validation_at?: Date | null;
}