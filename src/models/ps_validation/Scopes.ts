import type { ProjectsProjectId as public_ProjectsProjectId } from '../public/Projects.ts';

/** Represents the view ps_validation.scopes */
export default interface Scopes {
  project_id: public_ProjectsProjectId;

  level: number;

  table_name: unknown;

  view_id: string;

  filter: unknown;
}