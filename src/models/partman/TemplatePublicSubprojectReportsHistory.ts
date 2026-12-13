/** Represents the table partman.template_public_subproject_reports_history */
export default interface TemplatePublicSubprojectReportsHistory {
  subproject_report_id: string;

  subproject_id: string | null;

  subproject_report_design_id: string | null;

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

  validation_discussion: unknown;
}

/** Represents the initializer for the table partman.template_public_subproject_reports_history */
export interface TemplatePublicSubprojectReportsHistoryInitializer {
  subproject_report_id: string;

  subproject_id?: string | null;

  subproject_report_design_id?: string | null;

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

  /** Default value: '[]'::jsonb */
  validation_discussion?: unknown;
}

/** Represents the mutator for the table partman.template_public_subproject_reports_history */
export interface TemplatePublicSubprojectReportsHistoryMutator {
  subproject_report_id?: string;

  subproject_id?: string | null;

  subproject_report_design_id?: string | null;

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

  validation_discussion?: unknown;
}