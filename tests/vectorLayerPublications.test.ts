import { afterAll, beforeAll, expect, it } from 'vitest'

import { createTestDb, type TestFixture } from './helpers/createTestDb.ts'

// Server-side rules of vector_layer_publications: who may publish, what may
// be published, and what the OGC API – Features service's own role can read.

let db: TestFixture['db']
let ids: TestFixture['ids']

const layer = {
  upload: '71000000-0000-7000-8000-000000000001',
  places: '71000000-0000-7000-8000-000000000002',
  actions: '71000000-0000-7000-8000-000000000003',
  checks: '71000000-0000-7000-8000-000000000004',
  area: '71000000-0000-7000-8000-000000000005',
  observations: '71000000-0000-7000-8000-000000000006',
  wfs: '71000000-0000-7000-8000-000000000007',
}
const publication = {
  upload: '72000000-0000-7000-8000-000000000001',
  places: '72000000-0000-7000-8000-000000000002',
  actions: '72000000-0000-7000-8000-000000000003',
  checks: '72000000-0000-7000-8000-000000000004',
  area: '72000000-0000-7000-8000-000000000005',
  unnamed: '72000000-0000-7000-8000-000000000006',
  refused: '72000000-0000-7000-8000-0000000000ff',
}

const claim = (userId: string) =>
  db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify({ role: 'app_user', user_id: userId }),
  ])
const publish = (id: string, layerId: string) =>
  db.query(
    `INSERT INTO vector_layer_publications (vector_layer_publication_id, vector_layer_id, label_de)
     VALUES ($1, $2, 'Kontrollen')`,
    [id, layerId],
  )

beforeAll(async () => {
  ;({ db, ids } = await createTestDb([
    '12_writePermissionTriggers.sql',
    '20_importVectorFeatures.sql',
    '26_vectorLayerPublications.sql',
    '27_oapif.sql',
  ]))
  // Equivalent to 00_roles.sql's default table grants on a real backend.
  await db.exec(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user; SET ROLE app_user;`,
  )
  await claim(ids.writer)
  await db.query(
    `INSERT INTO vector_layers (vector_layer_id, project_id, type, own_table, own_table_level) VALUES
      ($1, $8, 'upload', NULL, NULL),
      ($2, $8, 'own', 'places', 1),
      ($3, $8, 'own', 'actions', 1),
      ($4, $8, 'own', 'checks', 2),
      ($5, $8, 'own', 'current_project_area', NULL),
      ($6, $8, 'own', 'observations_to_assess', NULL),
      ($7, $8, 'wfs', NULL, NULL)`,
    [
      layer.upload,
      layer.places,
      layer.actions,
      layer.checks,
      layer.area,
      layer.observations,
      layer.wfs,
      ids.project,
    ],
  )
})
afterAll(() => db?.close())

it('lets a designer publish upload layers and own layers of places, actions, checks and the project area', async () => {
  await claim(ids.designer)
  for (const [id, layerId] of [
    [publication.upload, layer.upload],
    [publication.places, layer.places],
    [publication.actions, layer.actions],
    [publication.checks, layer.checks],
    [publication.area, layer.area],
  ]) {
    await expect(publish(id!, layerId!)).resolves.toMatchObject({ rowCount: 1 })
  }
  // the label falls back to the id, so a collection is always addressable
  await expect(
    db.query(
      `INSERT INTO vector_layer_publications (vector_layer_publication_id, vector_layer_id)
       VALUES ($1, $2)`,
      [publication.unnamed, layer.upload],
    ),
  ).resolves.toMatchObject({ rowCount: 1 })
  const { rows } = await db.query(
    `SELECT label, label_de FROM vector_layer_publications
     WHERE vector_layer_publication_id = $1`,
    [publication.unnamed],
  )
  expect(rows).toEqual([{ label: publication.unnamed, label_de: null }])
})

it('refuses observation layers and wfs layers, even for a designer: imported data is not ours to hand out', async () => {
  await claim(ids.designer)
  for (const layerId of [layer.observations, layer.wfs]) {
    await expect(publish(publication.refused, layerId)).rejects.toMatchObject({
      code: '23514',
      message: expect.stringMatching(
        /Only upload layers and own layers of places, actions, checks and the project area/,
      ),
    })
  }
  // a publication of a layer that does not exist is refused too
  await expect(
    publish(publication.refused, '71000000-0000-7000-8000-00000000dead'),
  ).rejects.toMatchObject({ code: '42501' })
})

it('keeps publishing to designers and owners: nobody else creates or changes a publication', async () => {
  // writers and readers are project members: they see the publications and the trigger refuses them
  for (const user of [ids.writer, ids.reader]) {
    await claim(user)
    await expect(
      publish(publication.refused, layer.upload),
      `${user}: insert`,
    ).rejects.toMatchObject({ code: '42501' })
    await expect(
      db.query(
        `UPDATE vector_layer_publications SET label_de = 'changed' WHERE vector_layer_publication_id = $1`,
        [publication.upload],
      ),
      `${user}: update`,
    ).rejects.toMatchObject({ code: '42501' })
    await expect(
      db.query(
        `DELETE FROM vector_layer_publications WHERE vector_layer_publication_id = $1`,
        [publication.upload],
      ),
      `${user}: delete`,
    ).rejects.toMatchObject({ code: '42501' })
  }
  // a role on a subproject or a place alone is no project membership: the
  // read policy hides every publication, so there is nothing to change
  for (const user of [ids.outsider, ids.stranger]) {
    await claim(user)
    await expect(
      publish(publication.refused, layer.upload),
      `${user}: insert`,
    ).rejects.toMatchObject({ code: '42501' })
    await expect(
      db.query(`UPDATE vector_layer_publications SET label_de = 'changed'`),
      `${user}: update`,
    ).resolves.toMatchObject({ rowCount: 0 })
    await expect(
      db.query(`DELETE FROM vector_layer_publications`),
      `${user}: delete`,
    ).resolves.toMatchObject({ rowCount: 0 })
  }
  // nothing of it took: read as a project member, who sees every publication
  await claim(ids.reader)
  const { rows } = await db.query(
    `SELECT label_de FROM vector_layer_publications`,
  )
  expect(rows.map((row) => row.label_de).sort()).toEqual([
    'Kontrollen',
    'Kontrollen',
    'Kontrollen',
    'Kontrollen',
    'Kontrollen',
    null,
  ])
})

it('keeps the kind of a published layer: type, table, level and project stay until it is unpublished', async () => {
  await claim(ids.designer)
  const refuse =
    /Unpublish the layer before changing its type, table, level or project/
  await expect(
    db.query(
      `UPDATE vector_layers SET type = 'wfs' WHERE vector_layer_id = $1`,
      [layer.upload],
    ),
  ).rejects.toMatchObject({
    code: '23514',
    message: expect.stringMatching(refuse),
  })
  await expect(
    db.query(
      `UPDATE vector_layers SET own_table_level = 2 WHERE vector_layer_id = $1`,
      [layer.places],
    ),
  ).rejects.toMatchObject({ code: '23514' })
  // everything else about the layer stays editable
  await expect(
    db.query(
      `UPDATE vector_layers SET label_de = 'Layer' WHERE vector_layer_id = $1`,
      [layer.upload],
    ),
  ).resolves.toMatchObject({ rowCount: 1 })

  // both publications of the upload layer go — the labelled and the unlabelled one
  await expect(
    db.query(
      `DELETE FROM vector_layer_publications WHERE vector_layer_id = $1`,
      [layer.upload],
    ),
  ).resolves.toMatchObject({ rowCount: 2 })
  await expect(
    db.query(
      `UPDATE vector_layers SET type = 'wfs' WHERE vector_layer_id = $1`,
      [layer.upload],
    ),
  ).resolves.toMatchObject({ rowCount: 1 })
})

it('shows the publications to the members of the project and to nobody else', async () => {
  await claim(ids.reader)
  await expect(
    db.query(`SELECT count(*)::int AS count FROM vector_layer_publications`),
  ).resolves.toMatchObject({ rows: [{ count: 4 }] })
  // a role on a subproject or a place alone does not make a project member
  for (const user of [ids.outsider, ids.stranger]) {
    await claim(user)
    await expect(
      db.query(`SELECT count(*)::int AS count FROM vector_layer_publications`),
      user,
    ).resolves.toMatchObject({ rows: [{ count: 0 }] })
  }
})

it('keeps the service to its own role: read-only, on the tables collections are built from', async () => {
  const {
    rows: [role],
  } = await db.query(
    `SELECT rolcanlogin, rolsuper, rolcreaterole FROM pg_roles WHERE rolname = 'oapif_reader'`,
  )
  expect(role).toEqual({
    rolcanlogin: true,
    rolsuper: false,
    rolcreaterole: false,
  })
  const { rows: settings } = await db.query(
    `SELECT unnest(setconfig) AS setting FROM pg_db_role_setting
     JOIN pg_roles ON pg_roles.oid = pg_db_role_setting.setrole
     WHERE rolname = 'oapif_reader' ORDER BY setting`,
  )
  expect(settings.map((row) => row.setting)).toEqual([
    'default_transaction_read_only=on',
    'lock_timeout=5s',
    'statement_timeout=30s',
  ])

  const privilege = async (relation: string, column?: string) =>
    (
      await db.query(
        `SELECT ${
          column ?
            `has_column_privilege('oapif_reader', $1, $2, 'SELECT')`
          : `has_table_privilege('oapif_reader', $1, 'SELECT')`
        } AS allowed`,
        column ? [relation, column] : [relation],
      )
    ).rows[0].allowed as boolean
  // what collections are built from
  for (const table of [
    'places',
    'actions',
    'checks',
    'subprojects',
    'list_values',
    'vector_layer_geoms',
  ]) {
    expect(await privilege(`public.${table}`), table).toBe(true)
  }
  // the project area, column by column: the project's configuration is not the consumers' business
  expect(await privilege('public.projects', 'geometry')).toBe(true)
  expect(await privilege('public.projects', 'name')).toBe(true)
  expect(await privilege('public.projects', 'account_id')).toBe(false)
  // the configuration of the publications and the users' data
  for (const table of [
    'vector_layers',
    'vector_layer_publications',
    'users',
    'project_users',
  ]) {
    expect(await privilege(`public.${table}`), table).toBe(false)
  }
})

it('keeps the service credentials out of the reach of the app', async () => {
  const { rows } = await db.query(
    `SELECT has_table_privilege('app_user', c.oid, 'SELECT') AS app_user_may_read
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'oapif' AND c.relname = 'project_credentials'`,
  )
  // the default grants of 00_roles.sql apply to schema public only
  expect(rows).toEqual([{ app_user_may_read: false }])
})
it('shows the service the uploaded features: RLS does not hide them', async () => {
  // an uploaded feature, written as the owner of the database
  await db.exec(`RESET ROLE`)
  // the fixture writes run like a sync's, past the write-permission triggers
  await db.exec(`
    SET electric.syncing TO 'true';
    INSERT INTO vector_layer_geoms (vector_layer_geom_id, vector_layer_id, geometry)
    VALUES ('73000000-0000-7000-8000-000000000001', '${layer.upload}',
            ST_ForceCollection(ST_SetSRID(ST_MakePoint(7, 46), 4326)));
    INSERT INTO subprojects (subproject_id, project_id, name)
    VALUES ('20000000-0000-7000-8000-000000000009', '${ids.project}', 'Part');
    SET electric.syncing TO DEFAULT;
  `)
  // a table with row-level security yields a role no policy names no row at
  // all: the service's role reads every table collections are built from
  const tables = [
    'places',
    'actions',
    'checks',
    'subprojects',
    'vector_layer_geoms',
  ]
  for (const table of tables) {
    const owner = await db.query(`SELECT count(*)::int AS n FROM ${table}`)
    await db.exec('BEGIN')
    await db.exec('SET LOCAL ROLE oapif_reader')
    const reader = await db.query(`SELECT count(*)::int AS n FROM ${table}`)
    await db.exec('ROLLBACK')
    // ROLLBACK ends the transaction's role: the session's role is back
    expect(reader.rows[0].n, table).toBe(owner.rows[0].n)
  }
  await db.exec(`RESET ROLE`)
  await db.exec(`SET ROLE app_user`)
})
