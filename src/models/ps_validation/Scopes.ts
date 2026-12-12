import type { ProjectsProjectId as public_ProjectsProjectId } from '../public/Projects.ts';
import type { TableViewsTableViewId as public_TableViewsTableViewId } from '../public/TableViews.ts';

/** Represents the view ps_validation.scopes */
export default interface Scopes {
  project_id: public_ProjectsProjectId | null;

  level: number | null;

  table_name: string | null;

  view_id: public_TableViewsTableViewId;

  filter: unknown | null;
}