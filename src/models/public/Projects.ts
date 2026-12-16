import type { AccountsAccountId } from './Accounts.ts';
import type { default as ProjectTypesEnum } from './ProjectTypesEnum.ts';
import type { UnitsUnitId } from './Units.ts';

/** Identifier type for public.projects */
export type ProjectsProjectId = string & { __brand: 'public.projects' };

/**
 * Represents the table public.projects
 * Goal: manage projects
 */
export default interface Projects {
  project_id: ProjectsProjectId;

  /** redundant account_id enhances data safety */
  account_id: AccountsAccountId | null;

  name: string | null;

  label: string | null;

  /** "species" or "biotope", preset: "species" */
  type: ProjectTypesEnum | null;

  /** Preset: "Art" */
  subproject_name_singular: string | null;

  /** Preset: "Arten" */
  subproject_name_plural: string | null;

  subproject_name_singular_en: string | null;

  subproject_name_plural_en: string | null;

  subproject_name_singular_fr: string | null;

  subproject_name_plural_fr: string | null;

  subproject_name_singular_it: string | null;

  subproject_name_plural_it: string | null;

  subproject_order_by: string | null;

  /** Used to label places in lists. Contains an array of names of fields included in the data field (first priority) or table itself. TODO: One or multiple comma separated virtual fields will be added in sqlite and postgresql. */
  places_label_by: string | null;

  /** Used to order places in lists. Contains an array of names of fields included in the data field (first priority) or table itself. TODO: One or multiple comma separated virtual fields will be added and indexed in sqlite and postgresql. */
  places_order_by: string | null;

  goals_label_by: string | null;

  goal_reports_label_by: string | null;

  goal_reports_order_by: string | null;

  /** Default unit for action values. */
  actions_default_unit_id: UnitsUnitId | null;

  /** Default unit for check values. Can be overwritten in checks */
  checks_default_unit_id: UnitsUnitId | null;

  /** Default unit for check taxa values. Can be overwritten in check_taxa */
  check_taxa_default_unit_id: UnitsUnitId | null;

  /** Default unit for action taxa values. Can be overwritten in action_taxa */
  action_taxa_default_unit_id: UnitsUnitId | null;

  /** Default unit for place check report quantities. Can be overwritten in check_reports */
  check_reports_default_unit_id: UnitsUnitId | null;

  /** Default unit for place action report quantities. Can be overwritten in action_reports */
  action_reports_default_unit_id: UnitsUnitId | null;

  /** One of: "use first", "use second", "use all". Preset: "use first" */
  values_on_multiple_levels: string | null;

  /** One of: "use all", "use last". Preset: "use all" */
  multiple_action_quantities_on_same_level: string | null;

  /** One of: "use all", "use last". Preset: "use last" */
  multiple_check_quantities_on_same_level: string | null;

  /** Whether wms-services and wms-layers are shown. Preset: false. */
  wms_layers: boolean | null;

  /** Whether vector-layers and wfs-services are shown. Preset: false. */
  vector_layers: boolean | null;

  /** Whether project-reports are shown. Preset: true. */
  project_reports: boolean | null;

  /** Whether subproject-reports are shown. Preset: true. */
  subproject_reports: boolean | null;

  /** Render subproject reports inside the subproject form? Preset: true */
  subproject_reports_in_subproject: boolean | null;

  /** Render goal reports inside the goal form? Preset: true */
  goal_reports_in_goal: boolean | null;

  /** Whether goals (subproject) are shown. Preset: true. */
  goals: boolean | null;

  /** Whether occurrences (observation imports, to assess, not to assign) are shown. Preset: true. */
  occurrences: boolean | null;

  /** Whether subproject taxa are shown. Preset: true. */
  taxa: boolean | null;

  /** Whether charts (subproject) are shown. Preset: true. */
  charts: boolean | null;

  /** Whether history comparison is enabled for places. Preset: true. */
  enable_histories: boolean | null;

  /** Room for project specific data, defined in "fields" table */
  data: unknown | null;

  /** Gate for offline files: when true, files marked offline (files.offline) or covered by a place_levels offline flag are fetched into the device's service-worker cache for offline use. Preset: false. */
  files_offline: boolean | null;

  /** Whether files are used in table projects. Preset: true */
  files_active_projects: boolean | null;

  /** Render files inside the project form? Preset: true */
  project_files_in_project: boolean | null;

  /** Render project users inside the project form? Preset: true */
  project_users_in_project: boolean | null;

  /** Render project reports inside the project form? Preset: true */
  project_reports_in_project: boolean | null;

  /** Render units inside the project form? Preset: true */
  units_in_project: boolean | null;

  /** Render fields inside the project form? Preset: true */
  fields_in_project: boolean | null;

  /** Render list values inside the list form? Preset: true */
  list_values_in_list: boolean | null;

  /** Render vector layer displays inside the vector layer form? Preset: true */
  vlds_in_vector_layer: boolean | null;

  /** Whether files are used in table subprojects. Preset: true */
  files_active_subprojects: boolean | null;

  /** Render subproject taxa inside the subproject form? Preset: true */
  subproject_taxa_in_subproject: boolean | null;

  /** Render subproject users inside the subproject form? Preset: true */
  subproject_roles_in_subproject: boolean | null;

  /** Render files inside the subproject form? Preset: true */
  subproject_files_in_subproject: boolean | null;

  /** Coordinate Reference System for presentation of map. Preset: "EPSG:4326" */
  map_presentation_crs: string | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period: string;

  created_at: Date;

  updated_at: Date;

  updated_by: string | null;

  geometry: unknown | null;

  places_label_recipe: unknown | null;

  validate_observations: boolean;

  validate_goals: boolean;

  validate_goal_reports: boolean;

  validate_subproject_reports: boolean;

  checks_order_by: string | null;

  actions_order_by: string | null;

  goals_order_by: string | null;

  check_reports_order_by: string | null;

  action_reports_order_by: string | null;

  subproject_reports_order_by: string | null;

  project_reports_order_by: string | null;

  observations_order_by: string | null;
}

/**
 * Represents the initializer for the table public.projects
 * Goal: manage projects
 */
export interface ProjectsInitializer {
  /** Default value: uuidv7() */
  project_id?: ProjectsProjectId;

  /** redundant account_id enhances data safety */
  account_id?: AccountsAccountId | null;

  name?: string | null;

  label?: string | null;

  /**
   * "species" or "biotope", preset: "species"
   * Default value: 'species'::project_types_enum
   */
  type?: ProjectTypesEnum | null;

  /** Preset: "Art" */
  subproject_name_singular?: string | null;

  /** Preset: "Arten" */
  subproject_name_plural?: string | null;

  subproject_name_singular_en?: string | null;

  subproject_name_plural_en?: string | null;

  subproject_name_singular_fr?: string | null;

  subproject_name_plural_fr?: string | null;

  subproject_name_singular_it?: string | null;

  subproject_name_plural_it?: string | null;

  subproject_order_by?: string | null;

  /** Used to label places in lists. Contains an array of names of fields included in the data field (first priority) or table itself. TODO: One or multiple comma separated virtual fields will be added in sqlite and postgresql. */
  places_label_by?: string | null;

  /** Used to order places in lists. Contains an array of names of fields included in the data field (first priority) or table itself. TODO: One or multiple comma separated virtual fields will be added and indexed in sqlite and postgresql. */
  places_order_by?: string | null;

  goals_label_by?: string | null;

  goal_reports_label_by?: string | null;

  goal_reports_order_by?: string | null;

  /** Default unit for action values. */
  actions_default_unit_id?: UnitsUnitId | null;

  /** Default unit for check values. Can be overwritten in checks */
  checks_default_unit_id?: UnitsUnitId | null;

  /** Default unit for check taxa values. Can be overwritten in check_taxa */
  check_taxa_default_unit_id?: UnitsUnitId | null;

  /** Default unit for action taxa values. Can be overwritten in action_taxa */
  action_taxa_default_unit_id?: UnitsUnitId | null;

  /** Default unit for place check report quantities. Can be overwritten in check_reports */
  check_reports_default_unit_id?: UnitsUnitId | null;

  /** Default unit for place action report quantities. Can be overwritten in action_reports */
  action_reports_default_unit_id?: UnitsUnitId | null;

  /** One of: "use first", "use second", "use all". Preset: "use first" */
  values_on_multiple_levels?: string | null;

  /** One of: "use all", "use last". Preset: "use all" */
  multiple_action_quantities_on_same_level?: string | null;

  /** One of: "use all", "use last". Preset: "use last" */
  multiple_check_quantities_on_same_level?: string | null;

  /**
   * Whether wms-services and wms-layers are shown. Preset: false.
   * Default value: true
   */
  wms_layers?: boolean | null;

  /**
   * Whether vector-layers and wfs-services are shown. Preset: false.
   * Default value: true
   */
  vector_layers?: boolean | null;

  /**
   * Whether project-reports are shown. Preset: true.
   * Default value: true
   */
  project_reports?: boolean | null;

  /**
   * Whether subproject-reports are shown. Preset: true.
   * Default value: true
   */
  subproject_reports?: boolean | null;

  /**
   * Render subproject reports inside the subproject form? Preset: true
   * Default value: true
   */
  subproject_reports_in_subproject?: boolean | null;

  /**
   * Render goal reports inside the goal form? Preset: true
   * Default value: true
   */
  goal_reports_in_goal?: boolean | null;

  /**
   * Whether goals (subproject) are shown. Preset: true.
   * Default value: true
   */
  goals?: boolean | null;

  /**
   * Whether occurrences (observation imports, to assess, not to assign) are shown. Preset: true.
   * Default value: true
   */
  occurrences?: boolean | null;

  /**
   * Whether subproject taxa are shown. Preset: true.
   * Default value: true
   */
  taxa?: boolean | null;

  /**
   * Whether charts (subproject) are shown. Preset: true.
   * Default value: true
   */
  charts?: boolean | null;

  /**
   * Whether history comparison is enabled for places. Preset: true.
   * Default value: true
   */
  enable_histories?: boolean | null;

  /** Room for project specific data, defined in "fields" table */
  data?: unknown | null;

  /**
   * Gate for offline files: when true, files marked offline (files.offline) or covered by a place_levels offline flag are fetched into the device's service-worker cache for offline use. Preset: false.
   * Default value: false
   */
  files_offline?: boolean | null;

  /**
   * Whether files are used in table projects. Preset: true
   * Default value: true
   */
  files_active_projects?: boolean | null;

  /**
   * Render files inside the project form? Preset: true
   * Default value: true
   */
  project_files_in_project?: boolean | null;

  /**
   * Render project users inside the project form? Preset: true
   * Default value: true
   */
  project_users_in_project?: boolean | null;

  /**
   * Render project reports inside the project form? Preset: true
   * Default value: true
   */
  project_reports_in_project?: boolean | null;

  /**
   * Render units inside the project form? Preset: true
   * Default value: true
   */
  units_in_project?: boolean | null;

  /**
   * Render fields inside the project form? Preset: true
   * Default value: true
   */
  fields_in_project?: boolean | null;

  /**
   * Render list values inside the list form? Preset: true
   * Default value: true
   */
  list_values_in_list?: boolean | null;

  /**
   * Render vector layer displays inside the vector layer form? Preset: true
   * Default value: true
   */
  vlds_in_vector_layer?: boolean | null;

  /**
   * Whether files are used in table subprojects. Preset: true
   * Default value: true
   */
  files_active_subprojects?: boolean | null;

  /**
   * Render subproject taxa inside the subproject form? Preset: true
   * Default value: true
   */
  subproject_taxa_in_subproject?: boolean | null;

  /**
   * Render subproject users inside the subproject form? Preset: true
   * Default value: true
   */
  subproject_roles_in_subproject?: boolean | null;

  /**
   * Render files inside the subproject form? Preset: true
   * Default value: true
   */
  subproject_files_in_subproject?: boolean | null;

  /** Coordinate Reference System for presentation of map. Preset: "EPSG:4326" */
  map_presentation_crs?: string | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period: string;

  /** Default value: now() */
  created_at?: Date;

  /** Default value: now() */
  updated_at?: Date;

  updated_by?: string | null;

  geometry?: unknown | null;

  places_label_recipe?: unknown | null;

  /** Default value: false */
  validate_observations?: boolean;

  /** Default value: false */
  validate_goals?: boolean;

  /** Default value: false */
  validate_goal_reports?: boolean;

  /** Default value: false */
  validate_subproject_reports?: boolean;

  checks_order_by?: string | null;

  actions_order_by?: string | null;

  goals_order_by?: string | null;

  check_reports_order_by?: string | null;

  action_reports_order_by?: string | null;

  subproject_reports_order_by?: string | null;

  project_reports_order_by?: string | null;

  observations_order_by?: string | null;
}

/**
 * Represents the mutator for the table public.projects
 * Goal: manage projects
 */
export interface ProjectsMutator {
  project_id?: ProjectsProjectId;

  /** redundant account_id enhances data safety */
  account_id?: AccountsAccountId | null;

  name?: string | null;

  label?: string | null;

  /** "species" or "biotope", preset: "species" */
  type?: ProjectTypesEnum | null;

  /** Preset: "Art" */
  subproject_name_singular?: string | null;

  /** Preset: "Arten" */
  subproject_name_plural?: string | null;

  subproject_name_singular_en?: string | null;

  subproject_name_plural_en?: string | null;

  subproject_name_singular_fr?: string | null;

  subproject_name_plural_fr?: string | null;

  subproject_name_singular_it?: string | null;

  subproject_name_plural_it?: string | null;

  subproject_order_by?: string | null;

  /** Used to label places in lists. Contains an array of names of fields included in the data field (first priority) or table itself. TODO: One or multiple comma separated virtual fields will be added in sqlite and postgresql. */
  places_label_by?: string | null;

  /** Used to order places in lists. Contains an array of names of fields included in the data field (first priority) or table itself. TODO: One or multiple comma separated virtual fields will be added and indexed in sqlite and postgresql. */
  places_order_by?: string | null;

  goals_label_by?: string | null;

  goal_reports_label_by?: string | null;

  goal_reports_order_by?: string | null;

  /** Default unit for action values. */
  actions_default_unit_id?: UnitsUnitId | null;

  /** Default unit for check values. Can be overwritten in checks */
  checks_default_unit_id?: UnitsUnitId | null;

  /** Default unit for check taxa values. Can be overwritten in check_taxa */
  check_taxa_default_unit_id?: UnitsUnitId | null;

  /** Default unit for action taxa values. Can be overwritten in action_taxa */
  action_taxa_default_unit_id?: UnitsUnitId | null;

  /** Default unit for place check report quantities. Can be overwritten in check_reports */
  check_reports_default_unit_id?: UnitsUnitId | null;

  /** Default unit for place action report quantities. Can be overwritten in action_reports */
  action_reports_default_unit_id?: UnitsUnitId | null;

  /** One of: "use first", "use second", "use all". Preset: "use first" */
  values_on_multiple_levels?: string | null;

  /** One of: "use all", "use last". Preset: "use all" */
  multiple_action_quantities_on_same_level?: string | null;

  /** One of: "use all", "use last". Preset: "use last" */
  multiple_check_quantities_on_same_level?: string | null;

  /** Whether wms-services and wms-layers are shown. Preset: false. */
  wms_layers?: boolean | null;

  /** Whether vector-layers and wfs-services are shown. Preset: false. */
  vector_layers?: boolean | null;

  /** Whether project-reports are shown. Preset: true. */
  project_reports?: boolean | null;

  /** Whether subproject-reports are shown. Preset: true. */
  subproject_reports?: boolean | null;

  /** Render subproject reports inside the subproject form? Preset: true */
  subproject_reports_in_subproject?: boolean | null;

  /** Render goal reports inside the goal form? Preset: true */
  goal_reports_in_goal?: boolean | null;

  /** Whether goals (subproject) are shown. Preset: true. */
  goals?: boolean | null;

  /** Whether occurrences (observation imports, to assess, not to assign) are shown. Preset: true. */
  occurrences?: boolean | null;

  /** Whether subproject taxa are shown. Preset: true. */
  taxa?: boolean | null;

  /** Whether charts (subproject) are shown. Preset: true. */
  charts?: boolean | null;

  /** Whether history comparison is enabled for places. Preset: true. */
  enable_histories?: boolean | null;

  /** Room for project specific data, defined in "fields" table */
  data?: unknown | null;

  /** Gate for offline files: when true, files marked offline (files.offline) or covered by a place_levels offline flag are fetched into the device's service-worker cache for offline use. Preset: false. */
  files_offline?: boolean | null;

  /** Whether files are used in table projects. Preset: true */
  files_active_projects?: boolean | null;

  /** Render files inside the project form? Preset: true */
  project_files_in_project?: boolean | null;

  /** Render project users inside the project form? Preset: true */
  project_users_in_project?: boolean | null;

  /** Render project reports inside the project form? Preset: true */
  project_reports_in_project?: boolean | null;

  /** Render units inside the project form? Preset: true */
  units_in_project?: boolean | null;

  /** Render fields inside the project form? Preset: true */
  fields_in_project?: boolean | null;

  /** Render list values inside the list form? Preset: true */
  list_values_in_list?: boolean | null;

  /** Render vector layer displays inside the vector layer form? Preset: true */
  vlds_in_vector_layer?: boolean | null;

  /** Whether files are used in table subprojects. Preset: true */
  files_active_subprojects?: boolean | null;

  /** Render subproject taxa inside the subproject form? Preset: true */
  subproject_taxa_in_subproject?: boolean | null;

  /** Render subproject users inside the subproject form? Preset: true */
  subproject_roles_in_subproject?: boolean | null;

  /** Render files inside the subproject form? Preset: true */
  subproject_files_in_subproject?: boolean | null;

  /** Coordinate Reference System for presentation of map. Preset: "EPSG:4326" */
  map_presentation_crs?: string | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period?: string;

  created_at?: Date;

  updated_at?: Date;

  updated_by?: string | null;

  geometry?: unknown | null;

  places_label_recipe?: unknown | null;

  validate_observations?: boolean;

  validate_goals?: boolean;

  validate_goal_reports?: boolean;

  validate_subproject_reports?: boolean;

  checks_order_by?: string | null;

  actions_order_by?: string | null;

  goals_order_by?: string | null;

  check_reports_order_by?: string | null;

  action_reports_order_by?: string | null;

  subproject_reports_order_by?: string | null;

  project_reports_order_by?: string | null;

  observations_order_by?: string | null;
}