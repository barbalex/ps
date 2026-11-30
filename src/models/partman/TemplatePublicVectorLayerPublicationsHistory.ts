/** Represents the table partman.template_public_vector_layer_publications_history */
export default interface TemplatePublicVectorLayerPublicationsHistory {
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

  sys_period: string;

  created_at: Date;

  updated_at: Date;

  updated_by: string | null;
}

/** Represents the initializer for the table partman.template_public_vector_layer_publications_history */
export interface TemplatePublicVectorLayerPublicationsHistoryInitializer {
  vector_layer_publication_id: string;

  vector_layer_id: string;

  label_de?: string | null;

  label_en?: string | null;

  label_fr?: string | null;

  label_it?: string | null;

  description?: string | null;

  filter?: unknown | null;

  properties?: unknown | null;

  label?: string | null;

  sys_period: string;

  created_at: Date;

  updated_at: Date;

  updated_by?: string | null;
}

/** Represents the mutator for the table partman.template_public_vector_layer_publications_history */
export interface TemplatePublicVectorLayerPublicationsHistoryMutator {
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

  sys_period?: string;

  created_at?: Date;

  updated_at?: Date;

  updated_by?: string | null;
}