import { afterEach, describe, expect, it } from 'vitest'

import { shapeDefinitions } from '../backend/auth/shapeDefinitions.mjs'
import { createTestDb } from './helpers/createTestDb.ts'

/**
 * pglite enforces the schema's foreign keys when it applies the synced rows.
 * A row that a shape delivers while its parent stays outside the parent's
 * shape therefore stops the whole sync. The where clauses must keep that from
 * happening: every row inside a shape's scope has to find each of its
 * referenced parents inside the parent shape's scope.
 */

type ForeignKey = {
  child: string
  column: string
  parent: string
  parentColumn: string
}

const scopeOf = (table: string) => shapeDefinitions[table]?.where ?? 'TRUE'

/** runs a statement built from scopes; $1 is the user where a scope uses it */
const bindUser = <T>(
  db: Awaited<ReturnType<typeof createTestDb>>['db'],
  statement: string,
  userId: string,
) => db.query<T>(statement, statement.includes('$1') ? [userId] : [])

const foreignKeysBetweenSyncedTables = async (
  db: Awaited<ReturnType<typeof createTestDb>>['db'],
): Promise<ForeignKey[]> => {
  const synced = new Set(Object.keys(shapeDefinitions))
  const res = await db.query<{
    constraint_name: string
    child: string
    column: string
    parent: string
    parent_column: string
  }>(`
    SELECT tc.constraint_name, tc.table_name AS child, kcu.column_name AS column,
           ccu.table_name AS parent, ccu.column_name AS parent_column
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON kcu.constraint_schema = tc.constraint_schema
     AND kcu.constraint_name = tc.constraint_name
    JOIN information_schema.constraint_column_usage ccu
      ON ccu.constraint_schema = tc.constraint_schema
     AND ccu.constraint_name = tc.constraint_name
    WHERE tc.constraint_type = 'FOREIGN KEY'
      AND tc.table_schema = 'public'
  `)
  const columnsPerConstraint = new Map<string, number>()
  for (const row of res.rows) {
    columnsPerConstraint.set(
      row.constraint_name,
      (columnsPerConstraint.get(row.constraint_name) ?? 0) + 1,
    )
  }
  // a reference within one table (places.parent_id) and composite keys need
  // more than this check; there are none today, so make them visible
  expect(
    res.rows.filter(
      (row) => (columnsPerConstraint.get(row.constraint_name) ?? 0) > 1,
    ),
  ).toEqual([])

  return res.rows
    .filter(
      (row): row is ForeignKey & { constraint_name: string } =>
        synced.has(row.child) &&
        synced.has(row.parent) &&
        row.child !== row.parent,
    )
    .map(({ child, column, parent, parent_column }) => ({
      child,
      column,
      parent,
      parentColumn: parent_column,
    }))
}

/**
 * rows a shape delivers whose referenced parent the parent shape withholds.
 * Each scope stands alone in its own CTE: combined with other conditions an
 * "a OR b" scope would swallow them.
 */
const orphans = (
  db: Awaited<ReturnType<typeof createTestDb>>['db'],
  fk: ForeignKey,
  userId: string,
) =>
  bindUser<{ n: number }>(
    db,
    `WITH child AS (
       SELECT "${fk.column}" AS parent_id FROM "${fk.child}"
       WHERE ${scopeOf(fk.child)}
     ),
     parent AS (
       SELECT "${fk.parentColumn}" AS id FROM "${fk.parent}"
       WHERE ${scopeOf(fk.parent)}
     )
     SELECT count(*)::int AS n FROM child
     LEFT JOIN parent ON parent.id = child.parent_id
     WHERE child.parent_id IS NOT NULL AND parent.id IS NULL`,
    userId,
  )

const idsInScope = async (
  db: Awaited<ReturnType<typeof createTestDb>>['db'],
  table: string,
  userId: string,
): Promise<string[]> => {
  const key = shapeDefinitions[table]!.primaryKey[0]!
  const { rows } = await bindUser<{ ids: string[] | null }>(
    db,
    `SELECT array_agg("${key}" ORDER BY "${key}") AS ids FROM "${table}"
     WHERE ${scopeOf(table)}`,
    userId,
  )
  return rows[0]?.ids ?? []
}

/**
 * A WFS service of another project, used by a layer of the fixture project
 * (with its geometries, display and presentation), next to a layer without a
 * service. The designer gets a role on the other project as well.
 */
const foreignServiceIds = {
  project: '10000000-0000-7000-8000-000000000002',
  service: '70000000-0000-7000-8000-000000000001',
  ownLayer: '80000000-0000-7000-8000-000000000001',
  foreignLayer: '80000000-0000-7000-8000-000000000002',
  ownGeom: '90000000-0000-7000-8000-000000000001',
  foreignGeom: '90000000-0000-7000-8000-000000000002',
  ownDisplay: 'a0000000-0000-7000-8000-000000000001',
  foreignDisplay: 'a0000000-0000-7000-8000-000000000002',
  ownPresentation: 'b0000000-0000-7000-8000-000000000001',
  foreignPresentation: 'b0000000-0000-7000-8000-000000000002',
  ownPublication: 'c0000000-0000-7000-8000-000000000001',
  foreignPublication: 'c0000000-0000-7000-8000-000000000002',
}

const seedForeignServiceLayer = async (
  db: Awaited<ReturnType<typeof createTestDb>>['db'],
  ids: Awaited<ReturnType<typeof createTestDb>>['ids'],
) => {
  const other = foreignServiceIds
  await db.exec(`
      INSERT INTO projects (project_id, name) VALUES
        ('${other.project}', 'Other Project');

      INSERT INTO wfs_services (wfs_service_id, project_id, url) VALUES
        ('${other.service}', '${other.project}', 'https://example.com/wfs');

      INSERT INTO vector_layers (vector_layer_id, project_id, name, wfs_service_id) VALUES
        ('${other.ownLayer}', '${ids.project}', 'own_layer', NULL),
        ('${other.foreignLayer}', '${ids.project}', 'foreign_service_layer', '${other.service}');

      INSERT INTO vector_layer_geoms (vector_layer_geom_id, vector_layer_id) VALUES
        ('${other.ownGeom}', '${other.ownLayer}'),
        ('${other.foreignGeom}', '${other.foreignLayer}');

      INSERT INTO vector_layer_displays (vector_layer_display_id, vector_layer_id) VALUES
        ('${other.ownDisplay}', '${other.ownLayer}'),
        ('${other.foreignDisplay}', '${other.foreignLayer}');

      INSERT INTO layer_presentations (layer_presentation_id, project_id, vector_layer_id) VALUES
        ('${other.ownPresentation}', '${ids.project}', '${other.ownLayer}'),
        ('${other.foreignPresentation}', '${ids.project}', '${other.foreignLayer}');

      INSERT INTO vector_layer_publications (vector_layer_publication_id, vector_layer_id) VALUES
        ('${other.ownPublication}', '${other.ownLayer}'),
        ('${other.foreignPublication}', '${other.foreignLayer}');

      -- the designer also sees the other project
      INSERT INTO project_users (project_id, email) VALUES
        ('${other.project}', 'designer@example.com');
      INSERT INTO project_roles (project_id, project_user_id, role)
      SELECT '${other.project}', project_user_id, 'read-all'
      FROM project_users WHERE project_id = '${other.project}';
    `)
  return other
}

describe('sync scopes keep referenced parents in reach', () => {
  let ctx: Awaited<ReturnType<typeof createTestDb>> | null = null

  afterEach(async () => {
    await ctx?.db.close()
    ctx = null
  })

  it('delivers no row whose parent lies outside the synced scopes', async () => {
    ctx = await createTestDb()
    const { db, ids } = ctx
    await seedForeignServiceLayer(db, ids)
    const foreignKeys = await foreignKeysBetweenSyncedTables(db)
    expect(foreignKeys.length).toBeGreaterThan(20)
    for (const userId of [
      ids.reader,
      ids.writer,
      ids.designer,
      ids.outsider,
      ids.stranger,
    ]) {
      for (const foreignKey of foreignKeys) {
        const { rows } = await orphans(db, foreignKey, userId)
        expect(
          rows[0]!.n,
          `${userId}: ${foreignKey.child}.${foreignKey.column} -> ${foreignKey.parent}`,
        ).toBe(0)
      }
    }
  })

  it('withholds a vector layer, and what belongs to it, when its WFS service is out of scope', async () => {
    ctx = await createTestDb()
    const { db, ids } = ctx
    const other = await seedForeignServiceLayer(db, ids)

    // reader: the service's project is not in reach, so neither is the layer
    // nor anything that belongs to it (the project also holds generated
    // layers, hence membership rather than equality)
    for (const [table, withheld] of [
      ['vector_layers', other.foreignLayer],
      ['vector_layer_geoms', other.foreignGeom],
      ['vector_layer_displays', other.foreignDisplay],
      ['vector_layer_publications', other.foreignPublication],
      ['layer_presentations', other.foreignPresentation],
      ['wfs_services', other.service],
    ] as const) {
      const inScope = await idsInScope(db, table, ids.reader)
      expect(inScope, table).not.toContain(withheld)
    }
    expect(await idsInScope(db, 'vector_layers', ids.reader)).toContain(
      other.ownLayer,
    )

    // designer: both projects in reach, both layers and the service
    for (const [table, delivered] of [
      ['vector_layers', other.foreignLayer],
      ['vector_layer_geoms', other.foreignGeom],
      ['vector_layer_displays', other.foreignDisplay],
      ['vector_layer_publications', other.foreignPublication],
      ['layer_presentations', other.foreignPresentation],
      ['wfs_services', other.service],
    ] as const) {
      const inScope = await idsInScope(db, table, ids.designer)
      expect(inScope, table).toContain(delivered)
    }

    // the general rule holds for both with this data in place
    for (const foreignKey of await foreignKeysBetweenSyncedTables(db)) {
      for (const userId of [ids.reader, ids.designer]) {
        const { rows } = await orphans(db, foreignKey, userId)
        expect(
          rows[0]!.n,
          `${userId}: ${foreignKey.child}.${foreignKey.column} -> ${foreignKey.parent}`,
        ).toBe(0)
      }
    }
  })

  it('delivers no generated column: the browser database refuses a row that carries one', async () => {
    ctx = await createTestDb()
    const { db } = ctx
    const { rows } = await db.query<{
      table_name: string
      column_name: string
    }>(
      `SELECT c.relname AS table_name, a.attname AS column_name
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
         AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated <> ''`,
    )
    // the labels of several tables are generated
    expect(rows.length).toBeGreaterThan(5)
    const synced = rows.filter(({ table_name }) => shapeDefinitions[table_name])
    expect(synced.length).toBeGreaterThan(0)
    for (const { table_name, column_name } of synced) {
      // a shape without a column list delivers every column
      expect(shapeDefinitions[table_name]!.columns, table_name).toBeDefined()
      expect(
        shapeDefinitions[table_name]!.columns,
        `${table_name}.${column_name}`,
      ).not.toContain(column_name)
    }
  })

  it('delivers every column but those left out on purpose', async () => {
    ctx = await createTestDb()
    const { db } = ctx
    const { rows } = await db.query<{
      table_name: string
      column_name: string
    }>(
      `SELECT c.relname AS table_name, a.attname AS column_name
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
         AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''`,
    )
    const columnsOf = new Map<string, Set<string>>()
    for (const { table_name, column_name } of rows) {
      const columns = columnsOf.get(table_name) ?? new Set<string>()
      columns.add(column_name)
      columnsOf.set(table_name, columns)
    }
    // What a shape leaves out besides sys_period, the history's bookkeeping
    // (users carries it). The column lists were written by hand, and a column
    // the list does not name never syncs: the browsers keep their default.
    // cluster_markers and the three files switches of place_levels were
    // missing too, and a setting reached no device but the one that made it.
    // A column a synced table gains goes into its list, or here with its
    // reason.
    const leftOutOnPurpose: Record<string, string[]> = {
      // better-auth's own; nothing in the client reads them
      users: ['id', 'two_factor_enabled'],
      // the browser's search column (src/sql/searchText.sql); the server
      // has none
      check_reports: ['search_text'],
      action_reports: ['search_text'],
      // known, not delivered yet: gps_accuracy_m is the accuracy recorded
      // with a geometry, list_id a unit's list. These tables are cascading
      // parents, and the sync's clear on a changed list deletes the children
      // of such a table (dev-documentation.md, "A shape's column list")
      actions: ['gps_accuracy_m', 'search_text'],
      checks: ['gps_accuracy_m', 'search_text'],
      units: ['list_id'],
    }
    const listed = Object.entries(shapeDefinitions).filter(
      ([, shape]) => shape.columns,
    )
    expect(listed.length).toBeGreaterThan(20)
    const leftOut: Record<string, string[]> = {}
    const notInTheTable: Record<string, string[]> = {}
    for (const [table, shape] of listed) {
      const columns = columnsOf.get(table)
      expect(columns, table).toBeDefined()
      const delivered = new Set(shape.columns)
      const forgotten = [...columns!]
        .filter((column) => column !== 'sys_period' && !delivered.has(column))
        .sort()
      if (forgotten.length > 0) leftOut[table] = forgotten
      const stale = shape.columns!.filter((column) => !columns!.has(column))
      if (stale.length > 0) notInTheTable[table] = stale
    }
    expect(leftOut).toEqual(leftOutOnPurpose)
    expect(notInTheTable).toEqual({})
  })
})
