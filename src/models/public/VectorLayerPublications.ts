import type { VectorLayersVectorLayerId } from './VectorLayers.ts';

/** Identifier type for public.vector_layer_publications */
export type VectorLayerPublicationsVectorLayerPublicationId = string & { __brand: 'public.vector_layer_publications' };

/**
 * Represents the table public.vector_layer_publications
 * One row per collection served by the OGC API – Features service. Its id is the collection id, so consumers can address it from the moment the row exists
 */
export default interface VectorLayerPublications {
  vector_layer_publication_id: VectorLayerPublicationsVectorLayerPublicationId;

  vector_layer_id: VectorLayersVectorLayerId;

  label_de: string | null;

  label_en: string | null;

  label_fr: string | null;

  label_it: string | null;

  description: string | null;

  /** Which rows the collection serves: a table row filter in the format of the list views (see table_views.filter), as it was when the designer published. Null or empty = all rows of the project */
  filter: unknown | null;

  /** The names of the published properties, in the order consumers get them. A property the layer gains later is published once it is added here; one that no longer exists is served as null */
  properties: unknown | null;

  label: string | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period: string;

  created_at: Date;

  updated_at: Date;

  updated_by: string | null;

  /** Serve only rows that are not waiting for a validation decision: rows to validate and returned rows are left out, rows outside validation are served */
  validated_only: boolean;
}

/**
 * Represents the initializer for the table public.vector_layer_publications
 * One row per collection served by the OGC API – Features service. Its id is the collection id, so consumers can address it from the moment the row exists
 */
export interface VectorLayerPublicationsInitializer {
  /** Default value: uuidv7() */
  vector_layer_publication_id?: VectorLayerPublicationsVectorLayerPublicationId;

  vector_layer_id: VectorLayersVectorLayerId;

  label_de?: string | null;

  label_en?: string | null;

  label_fr?: string | null;

  label_it?: string | null;

  description?: string | null;

  /** Which rows the collection serves: a table row filter in the format of the list views (see table_views.filter), as it was when the designer published. Null or empty = all rows of the project */
  filter?: unknown | null;

  /** The names of the published properties, in the order consumers get them. A property the layer gains later is published once it is added here; one that no longer exists is served as null */
  properties?: unknown | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period: string;

  /** Default value: now() */
  created_at?: Date;

  /** Default value: now() */
  updated_at?: Date;

  updated_by?: string | null;

  /**
   * Serve only rows that are not waiting for a validation decision: rows to validate and returned rows are left out, rows outside validation are served
   * Default value: false
   */
  validated_only?: boolean;
}

/**
 * Represents the mutator for the table public.vector_layer_publications
 * One row per collection served by the OGC API – Features service. Its id is the collection id, so consumers can address it from the moment the row exists
 */
export interface VectorLayerPublicationsMutator {
  vector_layer_publication_id?: VectorLayerPublicationsVectorLayerPublicationId;

  vector_layer_id?: VectorLayersVectorLayerId;

  label_de?: string | null;

  label_en?: string | null;

  label_fr?: string | null;

  label_it?: string | null;

  description?: string | null;

  /** Which rows the collection serves: a table row filter in the format of the list views (see table_views.filter), as it was when the designer published. Null or empty = all rows of the project */
  filter?: unknown | null;

  /** The names of the published properties, in the order consumers get them. A property the layer gains later is published once it is added here; one that no longer exists is served as null */
  properties?: unknown | null;

  /** System period maintained by temporal_tables for auditing and historic queries. */
  sys_period?: string;

  created_at?: Date;

  updated_at?: Date;

  updated_by?: string | null;

  /** Serve only rows that are not waiting for a validation decision: rows to validate and returned rows are left out, rows outside validation are served */
  validated_only?: boolean;
}