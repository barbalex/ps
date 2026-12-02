// The browser's own table of the WFS features of offline maps
// (offline-maps-wms-wfs-proposal.md, D7): one row per feature of an area and
// a WFS layer, in EPSG:4326. Client-only — never in a shape, never in a role
// policy: sign-out and the emergency rebuild wipe PGlite with it. The rows
// go in only through the download job (wfsDownload.ts), in one transaction
// per box, the way tiles go in only through the engine.

import type { Feature, Geometry } from 'geojson'

import { wfsFeatureBytes, wfsFeatureId } from './wfs.ts'

export const OFFLINE_WFS_FEATURES_TABLE = '_ps_offline_wfs_features'

export const offlineWfsTableSql = `
  CREATE TABLE IF NOT EXISTS _ps_offline_wfs_features (
    offline_map_id uuid NOT NULL,
    vector_layer_id uuid NOT NULL,
    feature_id text NOT NULL,
    properties jsonb,
    geometry geometry(Geometry, 4326),
    -- roughly what the feature weighs, for the area's size
    bytes integer NOT NULL DEFAULT 0,
    fetched_at timestamptz NOT NULL,
    PRIMARY KEY (offline_map_id, vector_layer_id, feature_id)
  );
  CREATE INDEX IF NOT EXISTS _ps_offline_wfs_features_layer_idx
    ON _ps_offline_wfs_features (offline_map_id, vector_layer_id);
  CREATE INDEX IF NOT EXISTS _ps_offline_wfs_features_geom_idx
    ON _ps_offline_wfs_features USING gist (geometry);`

// what the functions here need of the database: the browser's PGlite, or a
// test's
export type OfflineDbClient = {
  exec(sql: string): Promise<unknown>
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: T[] }>
}

export type OfflineDb = OfflineDbClient & {
  transaction<T>(work: (tx: OfflineDbClient) => Promise<T>): Promise<T>
}

export const ensureOfflineWfsTable = (db: Pick<OfflineDb, 'exec'>) =>
  db.exec(offlineWfsTableSql)

// an area's WFS layer: what every query below names
export type OfflineWfsLayerKey = {
  offline_map_id: string
  vector_layer_id: string
}

// how many features of a box were stored per statement
const CHUNK = 500

// stores features of one box — in WGS84 — in one transaction. A feature the
// area already holds is renewed. Its id is the service's own or a hash of
// its content (wfsFeatureId), so a feature that did not change is the same
// row. Resolves with what was written: features and bytes
export const storeOfflineWfsFeatures = async (
  db: Pick<OfflineDb, 'transaction'>,
  { offline_map_id, vector_layer_id }: OfflineWfsLayerKey,
  features: Feature[],
  fetchedAt: number,
): Promise<{ written: number; bytes: number }> => {
  const rows = features.map((feature) => ({
    id: wfsFeatureId(feature),
    properties: JSON.stringify(feature.properties ?? null),
    geometry: JSON.stringify(feature.geometry),
    bytes: wfsFeatureBytes(feature),
  }))
  await db.transaction(async (tx) => {
    for (let i = 0; i < rows.length; i += CHUNK) {
      const chunk = rows.slice(i, i + CHUNK)
      await tx.query(
        `INSERT INTO _ps_offline_wfs_features
           (offline_map_id, vector_layer_id, feature_id, properties, geometry, bytes, fetched_at)
         SELECT $1, $2, f, p::jsonb, ST_SetSRID(ST_GeomFromGeoJSON(g), 4326), b, $3
         FROM unnest($4::text[], $5::jsonb[], $6::json[], $7::int[]) AS t(f, p, g, b)
         ON CONFLICT (offline_map_id, vector_layer_id, feature_id) DO UPDATE SET
           properties = EXCLUDED.properties, geometry = EXCLUDED.geometry,
           bytes = EXCLUDED.bytes, fetched_at = EXCLUDED.fetched_at`,
        [
          offline_map_id,
          vector_layer_id,
          new Date(fetchedAt).toISOString(),
          chunk.map((row) => row.id),
          chunk.map((row) => row.properties),
          chunk.map((row) => row.geometry),
          chunk.map((row) => row.bytes),
        ],
      )
    }
  })
  return {
    written: rows.length,
    bytes: rows.reduce((sum, row) => sum + row.bytes, 0),
  }
}

// what an area holds of its WFS layers
export const offlineWfsTotals = async (
  db: Pick<OfflineDb, 'query'>,
  {
    offline_map_id,
    vector_layer_id,
  }: Partial<OfflineWfsLayerKey> & {
    offline_map_id: string
  },
): Promise<{ features: number; bytes: number }> => {
  const result = await db.query<{ features: number; bytes: number }>(
    `SELECT count(*)::int AS features, coalesce(sum(bytes), 0)::int AS bytes
     FROM _ps_offline_wfs_features
     WHERE offline_map_id = $1
       ${vector_layer_id ? 'AND vector_layer_id = $2' : ''}`,
    vector_layer_id ? [offline_map_id, vector_layer_id] : [offline_map_id],
  )
  const row = result.rows[0]
  return row ?? { features: 0, bytes: 0 }
}

// deletes what an area holds — of one WFS layer where one is named, and only
// what was fetched before `fetchedBefore` where that is given (a refresh
// that is through throws away what the service no longer has). Resolves with
// what the area holds afterwards of the layer
export const deleteOfflineWfsFeatures = async (
  db: Pick<OfflineDb, 'query'>,
  {
    offline_map_id,
    vector_layer_id,
    fetchedBefore,
  }: Partial<OfflineWfsLayerKey> & {
    offline_map_id: string
    fetchedBefore?: number
  },
): Promise<{ features: number; bytes: number }> => {
  await db.query(
    `DELETE FROM _ps_offline_wfs_features
     WHERE offline_map_id = $1
       ${vector_layer_id ? 'AND vector_layer_id = $2' : ''}
       ${fetchedBefore !== undefined ? `AND fetched_at < $${vector_layer_id ? 3 : 2}` : ''}`,
    [
      offline_map_id,
      ...(vector_layer_id ? [vector_layer_id] : []),
      ...(fetchedBefore !== undefined ?
        [new Date(fetchedBefore).toISOString()]
      : []),
    ],
  )
  return offlineWfsTotals(db, {
    offline_map_id,
    ...(vector_layer_id ? { vector_layer_id } : {}),
  })
}

// the features of downloaded areas in a viewport: the query the map's WFS
// layer runs when the connection is not online, like the uploaded layers'
// (uploadFeatures.ts). Unordered beyond a stable order, and not limited: the
// download was
export const offlineWfsFeaturesSql = `
  SELECT feature_id AS id, ST_AsGeoJSON(geometry)::json AS geometry, properties
  FROM _ps_offline_wfs_features
  WHERE vector_layer_id = $1 AND offline_map_id = ANY($2::uuid[])
    AND $3::float8 IS NOT NULL
    AND geometry && ST_MakeEnvelope($3, $4, $5, $6, 4326)
  ORDER BY feature_id`

export type OfflineWfsRow = {
  id: string
  geometry: Geometry
  properties: Feature['properties'] | null
}

export const offlineWfsFeature = ({
  id,
  geometry,
  properties,
}: OfflineWfsRow): Feature => ({
  type: 'Feature',
  id,
  geometry,
  properties: properties ?? {},
})
