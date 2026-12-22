import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import {
  COLLECTION_BY_ID_SQL,
  COLLECTIONS_OF_PROJECT_SQL,
  createOapifService,
} from '../backend/auth/oapifCore.mjs'
import {
  applyFunctionClosure,
  asAppUser,
  asSuperuser,
  getPolicyFixture,
} from './helpers/rolePoliciesFixture.ts'

/**
 * What 99_closePublicFunctions.sql leaves on a database: the anonymous role
 * executes nothing, the OGC reader its own functions, and the API role what
 * its writes evaluate — and no function that runs as an owner beyond the
 * grants the init files make.
 */

const f = await getPolicyFixture()
const { db, ids, own } = f

type Failure = { code?: string; message: string }

/** a statement under a role: what went wrong, or null when it went through */
const attempt = async (
  role: 'app_user' | 'web_anon' | 'oapif_reader',
  sql: string,
  params: unknown[] = [],
  userId: string | null = null,
): Promise<Failure | null> => {
  await asSuperuser(db)
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
    userId ? JSON.stringify({ role: 'app_user', user_id: userId }) : '',
  ])
  await db.exec(`SET ROLE ${role}`)
  try {
    await db.query(sql, params as never)
    return null
  } catch (error) {
    return error as Failure
  } finally {
    await db.exec('RESET ROLE')
  }
}

/** the functions outside the system schemas a role may execute */
const executableBy = async (role: string) =>
  (
    await db.query<{ routine: string }>(
      `SELECT n.nspname || '.' || p.proname AS routine
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema'
         AND has_function_privilege($1, p.oid, 'EXECUTE')
       ORDER BY 1`,
      [role],
    )
  ).rows.map((row) => row.routine)

describe('closed functions', () => {
  it('the writes of the API role evaluate what they need', async () => {
    // the labels of the role rows a subproject inherits are made by a
    // trigger that runs as the writer, as is a place's label on a rename
    // and the default of a list value
    expect(
      await attempt(
        'app_user',
        `INSERT INTO subprojects (subproject_id, project_id, name) VALUES ($1, $2, 'New')`,
        [randomUUID(), own.project],
        ids.designer,
      ),
    ).toBeNull()
    expect(
      await attempt(
        'app_user',
        `UPDATE places SET name = 'Renamed' WHERE place_id = $1`,
        [own.place],
        ids.writer,
      ),
    ).toBeNull()
    expect(
      await attempt(
        'app_user',
        `INSERT INTO list_values (list_value_id, list_id, value_text) VALUES ($1, $2, 'A')`,
        [randomUUID(), f.rowId('lists', 'own', 'project')],
        ids.writer,
      ),
    ).toBeNull()
  })

  it('nothing outside the system schemas answers the anonymous role', async () => {
    // the question deploy-backend.sh asks before a deploy
    expect(await executableBy('web_anon')).toEqual([])
  })

  it('a function that runs as an owner reaches the API role only through a grant of its own', async () => {
    const handed = await db.query<{ proname: string }>(
      `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema'
         AND p.prosecdef AND p.prokind = 'f'
         AND p.prorettype <> 'trigger'::regtype
         AND has_function_privilege('app_user', p.oid, 'EXECUTE')
         AND NOT EXISTS (
           SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('FUNCTION', p.proowner))) a
           WHERE a.grantee = 'app_user'::regrole AND a.privilege_type = 'EXECUTE')
       ORDER BY 1`,
    )
    expect(handed.rows).toEqual([])
    // the directory helper and the design oracle are the API role's never:
    // 31_rolePolicies.sql grants it jwt_project_user_ids() instead
    expect(await executableBy('app_user')).not.toContain(
      'public.user_project_user_ids',
    )
    expect(await executableBy('app_user')).not.toContain(
      'public.user_can_design_project',
    )
  })

  it('the API role holds nothing of PostGIS but the comparison the browser makes', async () => {
    // the one exception is granted by createTestDb.ts, for a trigger of the
    // browser's own database; the server's API role gets no function of PostGIS
    const postgis = await db.query<{ proname: string }>(
      `SELECT p.proname FROM pg_depend d
       JOIN pg_proc p ON p.oid = d.objid
       JOIN pg_extension e ON e.oid = d.refobjid
       WHERE d.deptype = 'e' AND e.extname = 'postgis'
         AND has_function_privilege('app_user', p.oid, 'EXECUTE')
       ORDER BY 1`,
    )
    expect(postgis.rows.map((row) => row.proname)).toEqual(['geometry_eq'])
  })

  it('the anonymous role writes its error report, and executes nothing', async () => {
    await asSuperuser(db)
    await db.exec(
      readFileSync(
        new URL('../backend/db/init/19_errorReport.sql', import.meta.url),
        'utf8',
      ),
    )
    await applyFunctionClosure(db)
    expect(
      await attempt(
        'web_anon',
        `INSERT INTO error_report (kind, message) VALUES ('manual', 'closed')`,
      ),
    ).toBeNull()
    for (const sql of [
      `SELECT user_can_design_project(NULL, NULL)`,
      `SELECT roles_label(NULL, NULL)`,
      `SELECT st_makepoint(1, 1)`,
    ]) {
      expect(await attempt('web_anon', sql), sql).toMatchObject({
        code: '42501',
      })
    }
  })

  it('a function made after the file starts open, until the file runs again', async () => {
    // the premise of the file's place at the end of the init files: on
    // PostgreSQL 18 a function without an ACL of its own answers PUBLIC, and
    // no default privilege changes that (18_hardenFunctionPrivileges.sql
    // relied on one, and closed nothing)
    await asSuperuser(db)
    await db.exec(
      `CREATE FUNCTION public.ps_made_later() RETURNS integer LANGUAGE sql AS 'SELECT 1'`,
    )
    const mayExecute = async () =>
      (
        await db.query<{ may: boolean }>(
          `SELECT has_function_privilege('web_anon', 'public.ps_made_later()', 'EXECUTE') AS may`,
        )
      ).rows[0].may
    expect(await mayExecute()).toBe(true)
    await applyFunctionClosure(db)
    expect(await mayExecute()).toBe(false)
  })

  it('the deploy script names the file in its refusal', () => {
    const script = readFileSync(
      new URL('../deploy-backend.sh', import.meta.url),
      'utf8',
    )
    expect(script).toMatch(
      /apply backend\/db\/init\/99_closePublicFunctions\.sql/,
    )
  })
})

describe('an operation applied by the API role', () => {
  it('goes through, with the functions the batch calls', async () => {
    await asSuperuser(db)
    await db.exec(
      readFileSync(
        new URL('../backend/db/init/14_applyOperations.sql', import.meta.url),
        'utf8',
      ),
    )
    await applyFunctionClosure(db)
    await asAppUser(db, ids.writer)
    const applied = await db.query<{ status: string }>(
      `SELECT status FROM apply_operations($1::jsonb)`,
      [
        JSON.stringify([
          {
            table: 'places',
            operation: 'update',
            rowIdName: 'place_id',
            rowId: own.place,
            draft: { name: 'By operation' },
          },
        ]),
      ],
    )
    expect(applied.rows.map((row) => row.status)).toEqual(['applied'])
    await asSuperuser(db)
  })
})

describe('the OGC reader', () => {
  const collection = '75000000-0000-7000-8000-000000000001'
  const layer = '75000000-0000-7000-8000-000000000002'

  it('serves a page and a collection document with its own functions', async () => {
    await asSuperuser(db)
    await db.exec(`SET electric.syncing TO 'true'`)
    await db.query(
      `UPDATE places SET geometry = ST_ForceCollection(ST_SetSRID(ST_MakePoint(7, 46), 4326))
       WHERE place_id = $1`,
      [own.place],
    )
    await db.exec(`
      INSERT INTO vector_layers (vector_layer_id, project_id, type, own_table, own_table_level, properties)
        VALUES ('${layer}', '${own.project}', 'own', 'places', 1, NULL);
      INSERT INTO vector_layer_publications (vector_layer_publication_id, vector_layer_id, label_de, label_en)
        VALUES ('${collection}', '${layer}', 'Orte', 'Places');
      SET electric.syncing TO DEFAULT;
    `)

    // the service's connection of the reader, as on the server: every query
    // of a page runs as oapif_reader, with the row-level security and the
    // function privileges of that role
    const service = createOapifService({
      baseUrl: 'https://features.example.test/',
      limitDefault: 10,
      withReader: async (run) => {
        await db.exec('BEGIN')
        await db.exec('SET LOCAL ROLE oapif_reader')
        try {
          return await run({
            query: (text: string, params?: unknown[]) =>
              db.query(text, params as never),
            withBudget: (_milliseconds, inner) => inner(),
          })
        } finally {
          await db.exec('ROLLBACK')
        }
      },
      withConfig: async (run) =>
        run((text: string, params?: unknown[]) =>
          db.query(text, params as never),
        ),
      collectionsOfProject: async (projectId) =>
        (await db.query(COLLECTIONS_OF_PROJECT_SQL, [projectId])).rows,
      collectionById: async (id) =>
        (await db.query(COLLECTION_BY_ID_SQL, [id])).rows[0] ?? null,
      lookupCredential: async (username, secret) =>
        username === 'reader' && secret === 'secret' ?
          { projectId: own.project }
        : null,
      log: () => undefined,
    })
    const get = async (path: string) => {
      const response = await service({
        method: 'GET',
        path: path.split('?')[0]!,
        searchParams: new URLSearchParams(path.split('?')[1] ?? ''),
        headers: { authorization: `Basic ${btoa('reader:secret')}` },
      })
      return { status: response.status, body: await response.json() }
    }

    // a page: the bbox filter's operator, the geometry, its GeoJSON
    const page = await get(`/collections/${collection}/items?bbox=6,45,10,50`)
    expect(page.status).toBe(200)
    expect(page.body.numberReturned).toBe(1)
    expect(page.body.features[0]).toMatchObject({
      id: own.place,
      geometry: { type: 'Point', coordinates: [7, 46] },
    })
    // a box the place is not in
    const elsewhere = await get(
      `/collections/${collection}/items?bbox=8,45,10,50`,
    )
    expect(elsewhere.status).toBe(200)
    expect(elsewhere.body.numberReturned).toBe(0)
    // the collection document: the box of the collection
    const described = await get(`/collections/${collection}`)
    expect(described.status).toBe(200)
    expect(described.body.extent.spatial.bbox).toEqual([[7, 46, 7, 46]])

    // and nothing more is the reader's
    expect(await executableBy('oapif_reader')).toHaveLength(13)
    for (const sql of [
      `SELECT st_area(st_makepoint(0, 0)::geography)`,
      `SELECT count(*) FROM vector_layers`,
    ]) {
      expect(await attempt('oapif_reader', sql), sql).toMatchObject({
        code: '42501',
      })
    }
  })
})
