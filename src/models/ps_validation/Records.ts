import type { SubprojectReportsSubprojectReportId as public_SubprojectReportsSubprojectReportId } from '../public/SubprojectReports.ts';
import type { SubprojectsSubprojectId as public_SubprojectsSubprojectId } from '../public/Subprojects.ts';

/** Represents the view ps_validation.records */
export default interface Records {
  table_name: string;

  row_id: public_SubprojectReportsSubprojectReportId;

  place_id: string;

  subproject_id: public_SubprojectsSubprojectId | null;

  validation_state: string | null;
}