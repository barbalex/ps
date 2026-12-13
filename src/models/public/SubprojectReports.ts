import type { SubprojectsSubprojectId } from './Subprojects.ts';
import type { SubprojectReportDesignsSubprojectReportDesignId } from './SubprojectReportDesigns.ts';

/** Identifier type for public.subproject_reports */
export type SubprojectReportsSubprojectReportId = string & { __brand: 'public.subproject_reports' };

/**
 * Represents the table public.subproject_reports
 * Reporting on the success of subprojects.
 */
export default interface SubprojectReports {
  subproject_report_id: SubprojectReportsSubprojectReportId;

  subproject_id: SubprojectsSubprojectId | null;

  subproject_report_design_id: SubprojectReportDesignsSubprojectReportDesignId | null;

  /** Year of report. Preset: current year */
  year: number | null;

  /** Room for subproject report specific data, defined in "fields" table */
  data: unknown | null;

  label: string | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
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
 * Represents the initializer for the table public.subproject_reports
 * Reporting on the success of subprojects.
 */
export interface SubprojectReportsInitializer {
  /** Default value: uuidv7() */
  subproject_report_id?: SubprojectReportsSubprojectReportId;

  subproject_id?: SubprojectsSubprojectId | null;

  subproject_report_design_id?: SubprojectReportDesignsSubprojectReportDesignId | null;

  /**
   * Year of report. Preset: current year
   * Default value: date_part('year'::text, (now())::date)
   */
  year?: number | null;

  /** Room for subproject report specific data, defined in "fields" table */
  data?: unknown | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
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
 * Represents the mutator for the table public.subproject_reports
 * Reporting on the success of subprojects.
 */
export interface SubprojectReportsMutator {
  subproject_report_id?: SubprojectReportsSubprojectReportId;

  subproject_id?: SubprojectsSubprojectId | null;

  subproject_report_design_id?: SubprojectReportDesignsSubprojectReportDesignId | null;

  /** Year of report. Preset: current year */
  year?: number | null;

  /** Room for subproject report specific data, defined in "fields" table */
  data?: unknown | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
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