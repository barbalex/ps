import type { PlacesPlaceId } from './Places.ts';

/** Identifier type for public.action_reports */
export type ActionReportsPlaceActionReportId = string & { __brand: 'public.action_reports' };

/**
 * Represents the table public.action_reports
 * Reporting on actions taken in this place.
 */
export default interface ActionReports {
  place_action_report_id: ActionReportsPlaceActionReportId;

  place_id: PlacesPlaceId | null;

  /** Year of report. Preset: current year */
  year: number | null;

  /** Room for place action report specific data, defined in "fields" table */
  data: unknown | null;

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
 * Represents the initializer for the table public.action_reports
 * Reporting on actions taken in this place.
 */
export interface ActionReportsInitializer {
  /** Default value: uuidv7() */
  place_action_report_id?: ActionReportsPlaceActionReportId;

  place_id?: PlacesPlaceId | null;

  /**
   * Year of report. Preset: current year
   * Default value: date_part('year'::text, (now())::date)
   */
  year?: number | null;

  /** Room for place action report specific data, defined in "fields" table */
  data?: unknown | null;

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
 * Represents the mutator for the table public.action_reports
 * Reporting on actions taken in this place.
 */
export interface ActionReportsMutator {
  place_action_report_id?: ActionReportsPlaceActionReportId;

  place_id?: PlacesPlaceId | null;

  /** Year of report. Preset: current year */
  year?: number | null;

  /** Room for place action report specific data, defined in "fields" table */
  data?: unknown | null;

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