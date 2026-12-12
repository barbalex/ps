/** Represents the table partman.template_public_project_users_history */
export default interface TemplatePublicProjectUsersHistory {
  project_user_id: string;

  project_id: string | null;

  email: string;

  auth_user_id: string | null;

  label: string | null;

  sys_period: string;

  created_at: Date;

  updated_at: Date;

  updated_by: string | null;

  is_validator: boolean;
}

/** Represents the initializer for the table partman.template_public_project_users_history */
export interface TemplatePublicProjectUsersHistoryInitializer {
  project_user_id: string;

  project_id?: string | null;

  email: string;

  auth_user_id?: string | null;

  label?: string | null;

  sys_period: string;

  created_at: Date;

  updated_at: Date;

  updated_by?: string | null;

  /** Default value: false */
  is_validator?: boolean;
}

/** Represents the mutator for the table partman.template_public_project_users_history */
export interface TemplatePublicProjectUsersHistoryMutator {
  project_user_id?: string;

  project_id?: string | null;

  email?: string;

  auth_user_id?: string | null;

  label?: string | null;

  sys_period?: string;

  created_at?: Date;

  updated_at?: Date;

  updated_by?: string | null;

  is_validator?: boolean;
}