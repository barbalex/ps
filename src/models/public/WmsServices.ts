import type { ProjectsProjectId } from './Projects.ts';

/** Identifier type for public.wms_services */
export type WmsServicesWmsServiceId = string & { __brand: 'public.wms_services' };

/** Represents the table public.wms_services */
export default interface WmsServices {
  wms_service_id: WmsServicesWmsServiceId;

  project_id: ProjectsProjectId;

  url: string | null;

  image_formats: unknown | null;

  image_format: string | null;

  version: string | null;

  info_formats: unknown | null;

  info_format: string | null;

  default_crs: string | null;

  label: string | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period: string;

  created_at: Date;

  updated_at: Date;

  updated_by: string | null;

  offline_allowed: boolean | null;

  offline_max_days: number | null;

  offline_max_zoom: number | null;

  offline_max_tiles: number | null;
}

/** Represents the initializer for the table public.wms_services */
export interface WmsServicesInitializer {
  /** Default value: uuidv7() */
  wms_service_id?: WmsServicesWmsServiceId;

  project_id: ProjectsProjectId;

  url?: string | null;

  image_formats?: unknown | null;

  image_format?: string | null;

  version?: string | null;

  info_formats?: unknown | null;

  info_format?: string | null;

  default_crs?: string | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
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

/** Represents the mutator for the table public.wms_services */
export interface WmsServicesMutator {
  wms_service_id?: WmsServicesWmsServiceId;

  project_id?: ProjectsProjectId;

  url?: string | null;

  image_formats?: unknown | null;

  image_format?: string | null;

  version?: string | null;

  info_formats?: unknown | null;

  info_format?: string | null;

  default_crs?: string | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period?: string;

  created_at?: Date;

  updated_at?: Date;

  updated_by?: string | null;

  offline_allowed?: boolean | null;

  offline_max_days?: number | null;

  offline_max_zoom?: number | null;

  offline_max_tiles?: number | null;
}