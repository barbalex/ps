/**
 * Represents the table public.wms_services_history
 * System-versioned history of wms_services. Managed by temporal_tables and partitioned yearly by updated_at.
 */
export default interface WmsServicesHistory {
  wms_service_id: string;

  project_id: string;

  url: string | null;

  image_formats: unknown | null;

  image_format: string | null;

  version: string | null;

  info_formats: unknown | null;

  info_format: string | null;

  default_crs: string | null;

  label: string | null;

  /** System period written by temporal_tables. lower(sys_period) is when the row version became current, upper(sys_period) when it stopped being current. */
  sys_period: string;

  created_at: Date;

  updated_at: Date;

  updated_by: string | null;

  offline_allowed: boolean | null;

  offline_max_days: number | null;

  offline_max_zoom: number | null;

  offline_max_tiles: number | null;
}

/**
 * Represents the initializer for the table public.wms_services_history
 * System-versioned history of wms_services. Managed by temporal_tables and partitioned yearly by updated_at.
 */
export interface WmsServicesHistoryInitializer {
  /** Default value: uuidv7() */
  wms_service_id?: string;

  project_id: string;

  url?: string | null;

  image_formats?: unknown | null;

  image_format?: string | null;

  version?: string | null;

  info_formats?: unknown | null;

  info_format?: string | null;

  default_crs?: string | null;

  label?: string | null;

  /** System period written by temporal_tables. lower(sys_period) is when the row version became current, upper(sys_period) when it stopped being current. */
  sys_period: string;

  /** Default value: now() */
  created_at?: Date;

  /** Default value: now() */
  updated_at?: Date;

  updated_by?: string | null;

  /** Default value: false */
  offline_allowed?: boolean | null;

  offline_max_days?: number | null;

  offline_max_zoom?: number | null;

  offline_max_tiles?: number | null;
}

/**
 * Represents the mutator for the table public.wms_services_history
 * System-versioned history of wms_services. Managed by temporal_tables and partitioned yearly by updated_at.
 */
export interface WmsServicesHistoryMutator {
  wms_service_id?: string;

  project_id?: string;

  url?: string | null;

  image_formats?: unknown | null;

  image_format?: string | null;

  version?: string | null;

  info_formats?: unknown | null;

  info_format?: string | null;

  default_crs?: string | null;

  label?: string | null;

  /** System period written by temporal_tables. lower(sys_period) is when the row version became current, upper(sys_period) when it stopped being current. */
  sys_period?: string;

  created_at?: Date;

  updated_at?: Date;

  updated_by?: string | null;

  offline_allowed?: boolean | null;

  offline_max_days?: number | null;

  offline_max_zoom?: number | null;

  offline_max_tiles?: number | null;
}