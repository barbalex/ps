import {
  PUBLISHABLE_OWN_TABLES,
  ownPropertiesOf,
  selectedProperties,
  unpublishedProperties,
  uploadProperties,
} from './oapifProperties.mjs'
import type { QueryableDb } from './geoQueries.ts'
import type VectorLayers from '../models/public/VectorLayers.ts'
import type { TableRowFilter } from '../store.ts'

/** what a publication needs to know about its layer */
type Layer = Pick<
  VectorLayers,
  'project_id' | 'type' | 'own_table' | 'own_table_level' | 'properties'
>

/**
 * whether a layer's rows may be served at all. Not the layer of a table
 * view: it draws a selection of a table's rows, and the service serves tables
 */
export const isPublishable = (
  layer: Pick<VectorLayers, 'type' | 'own_table' | 'table_view_id'>,
) =>
  layer.type === 'upload' ||
  (layer.type === 'own' &&
    layer.table_view_id == null &&
    layer.own_table != null &&
    PUBLISHABLE_OWN_TABLES.includes(layer.own_table))

/**
 * Whether a designer can publish the filter currently set on the layer's
 * list: the own layers that are tables with a list view.
 */
export const hasListFilter = (
  layer: Pick<VectorLayers, 'type' | 'own_table'>,
) =>
  layer.type === 'own' &&
  ['places', 'actions', 'checks'].includes(layer.own_table ?? '')

/**
 * The properties a layer's collection can publish, by the service's own
 * rules (oapifProperties.mjs, which the service reads too): an upload's are
 * the keys of its features, an own layer's its table, the project's fields
 * of that table and level, and the labels of what a row refers to.
 */
export const availablePropertiesOf = async (db: QueryableDb, layer: Layer) => {
  if (layer.type === 'upload')
    return uploadProperties((layer.properties as string[] | null) ?? [])
  if (layer.type !== 'own' || !layer.own_table) return []
  return ownPropertiesOf(
    (text: string, params?: unknown[]) => db.query(text, params as never),
    {
      table: layer.own_table,
      level: layer.own_table_level ?? 1,
      projectId: layer.project_id,
    },
  )
}

/** the publication's `filter` column: a table row filter, as the list view keeps it */
export const publicationFilter = (filter: unknown): TableRowFilter[] =>
  Array.isArray(filter) ? (filter as TableRowFilter[]) : []

/** the publication's `properties` column: the names of the properties it serves */
export const publicationProperties = (properties: unknown): string[] | null =>
  Array.isArray(properties) ? (properties as string[]) : null

export { selectedProperties, unpublishedProperties }
