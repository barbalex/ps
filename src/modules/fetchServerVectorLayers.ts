// What the server has, as the server's row-level security lets this user
// read it. ensureOwnVectorLayers takes it as a parameter, so tests can stand
// in their own server without this module's auth client.
import { postgrestClientAtom, store } from '../store.ts'
import { requirePostgrestToken } from './fetchPostgrestToken.ts'

export type ServerVectorLayer = {
  vector_layer_id: string
  project_id: string
  name: string | null
  type: string | null
  own_table: string | null
  own_table_level: number | null
  // the table view a layer of a view draws (null for the others)
  table_view_id?: string | null
  // read along with the layer. Absent when a caller reads layers without
  // them: what is not known is not judged
  vector_layer_displays?: { vector_layer_display_id: string }[] | null
}

/**
 * Every vector layer of the user's projects, read from the server — not
 * from the local copy, which can lag behind it. null when the server could
 * not be asked: the caller then creates nothing rather than guess.
 */
export const fetchServerVectorLayers = async (): Promise<
  ServerVectorLayer[] | null
> => {
  const postgrestClient = store.get(postgrestClientAtom)
  if (!postgrestClient) return null
  try {
    // without a token PostgREST reads as web_anon and answers nothing —
    // which would pass for "the server has no layers"
    const token = await requirePostgrestToken()
    // the displays come along: a layer the server holds without any gets
    // its default one (ensureOwnVectorLayers). They are readable wherever
    // the user has a role in the layer's project
    const builder = postgrestClient
      .from('vector_layers')
      .select(
        'vector_layer_id,project_id,name,type,own_table,own_table_level,table_view_id,vector_layer_displays(vector_layer_display_id)',
      )
    builder.setHeader('Authorization', `Bearer ${token}`)
    const { data, error } = await builder
    if (error) {
      console.warn(
        'ensureOwnVectorLayers: the server’s layers could not be read:',
        error.message,
      )
      return null
    }
    return (data ?? []) as ServerVectorLayer[]
  } catch (error) {
    console.warn(
      'ensureOwnVectorLayers: the server’s layers could not be read:',
      error,
    )
    return null
  }
}
