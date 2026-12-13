/**
 * Represents the table public.vector_layer_publications_history
 * System-versioned history of vector_layer_publications: who published, changed and unpublished which rows and properties. Managed by temporal_tables and partitioned yearly by updated_at.
 */
export default interface VectorLayerPublicationsHistory {
  vector_layer_publication_id: string;

  vector_layer_id: string;

  label_de: string | null;

  label_en: string | null;

  label_fr: string | null;

  label_it: string | null;

  description: string | null;

  filter: unknown | null;

  properties: unknown | null;

  label: string | null;

  /** System period written by temporal_tables. lower(sys_period) is when the row version became current, upper(sys_period) when it stopped being current. */
  sys_period: string;

  created_at: Date;

  updated_at: Date;

  updated_by: string | null;

  validated_only: boolean;
}

/**
 * Represents the initializer for the table public.vector_layer_publications_history
 * System-versioned history of vector_layer_publications: who published, changed and unpublished which rows and properties. Managed by temporal_tables and partitioned yearly by updated_at.
 */
export interface VectorLayerPublicationsHistoryInitializer {
  /** Default value: uuidv7() */
  vector_layer_publication_id?: string;

  vector_layer_id: string;

  label_de?: string | null;

  label_en?: string | null;

  label_fr?: string | null;

  label_it?: string | null;

  description?: string | null;

  filter?: unknown | null;

  properties?: unknown | null;

  label?: string | null;

  /** System period written by temporal_tables. lower(sys_period) is when the row version became current, upper(sys_period) when it stopped being current. */
  sys_period: string;

  /** Default value: now() */
  created_at?: Date;

  /** Default value: now() */
  updated_at?: Date;

  updated_by?: string | null;

  /** Default value: false */
  validated_only?: boolean;
}

/**
 * Represents the mutator for the table public.vector_layer_publications_history
 * System-versioned history of vector_layer_publications: who published, changed and unpublished which rows and properties. Managed by temporal_tables and partitioned yearly by updated_at.
 */
export interface VectorLayerPublicationsHistoryMutator {
  vector_layer_publication_id?: string;

  vector_layer_id?: string;

  label_de?: string | null;

  label_en?: string | null;

  label_fr?: string | null;

  label_it?: string | null;

  description?: string | null;

  filter?: unknown | null;

  properties?: unknown | null;

  label?: string | null;

  /** System period written by temporal_tables. lower(sys_period) is when the row version became current, upper(sys_period) when it stopped being current. */
  sys_period?: string;

  created_at?: Date;

  updated_at?: Date;

  updated_by?: string | null;

  validated_only?: boolean;
}