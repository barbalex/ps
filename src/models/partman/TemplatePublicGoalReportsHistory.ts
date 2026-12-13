/** Represents the table partman.template_public_goal_reports_history */
export default interface TemplatePublicGoalReportsHistory {
  goal_report_id: string;

  goal_id: string | null;

  year: number | null;

  data: unknown | null;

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

/** Represents the initializer for the table partman.template_public_goal_reports_history */
export interface TemplatePublicGoalReportsHistoryInitializer {
  goal_report_id: string;

  goal_id?: string | null;

  year?: number | null;

  data?: unknown | null;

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

/** Represents the mutator for the table partman.template_public_goal_reports_history */
export interface TemplatePublicGoalReportsHistoryMutator {
  goal_report_id?: string;

  goal_id?: string | null;

  year?: number | null;

  data?: unknown | null;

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