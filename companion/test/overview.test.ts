import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  discardEditsOf,
  editsOf,
  overviewOf,
  projectsOf,
  sizeOf,
} from '../src/agent/overview.ts'
import { MAX_LISTED_EDITS } from '../src/agent/protocol.ts'
import { asSync, createAgentDb, ids, resetFixture, views } from './helpers.ts'

let db: PGlite

// the schema is set up once per file: it takes seconds, the reset does not
beforeAll(async () => {
  db = await createAgentDb()
})

beforeEach(async () => {
  await resetFixture(db)
})

afterAll(async () => {
  await db.close()
})

const inTransaction = <T>(
  read: (tx: Parameters<typeof projectsOf>[0]) => Promise<T>,
) => db.transaction((tx) => read(tx))

/** an edit made as a GIS makes it: through the view — moved a little, in the view's geometry type */
const move = (view: string, key: string, id: string) =>
  db.query(
    view.endsWith('_polygons') ?
      `UPDATE gis.${view} SET geometry = ST_MakeEnvelope(8.5, 47.5, 8.6, 47.6, 4326)::geometry(MultiPolygon, 4326)
       WHERE ${key} = $1`
    : `UPDATE gis.${view} SET geometry = ST_SetSRID(ST_MakePoint(8.6, 47.6), 4326)::geometry(MultiPoint, 4326)
       WHERE ${key} = $1`,
    [id],
  )

/** the id of the outbox's row for a table's row */
const editOf = async (table: string, rowId: string) =>
  (
    await db.query<{ id: string }>(
      `SELECT id::text AS id FROM ps_gis.geometry_edits
       WHERE table_name = $1 AND row_id = $2`,
      [table, rowId],
    )
  ).rows[0]!.id

/** what the outbox says of a row's edit */
const stateOf = async (id: string) =>
  (
    await db.query<{ state: string }>(
      'SELECT state FROM ps_gis.geometry_edits WHERE id::text = $1',
      [id],
    )
  ).rows[0]?.state ?? null

const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

describe('the projects of the local data', () => {
  it('are listed with their subprojects and places — a place of the second level counts for its parent’s project', async () => {
    // the fixture: Test Project with a subproject, three places of the first
    // level (one without a geometry) and a child; Other Project empty. Every
    // project whole: all its subprojects in the GIS (workingSet.ts)
    expect(await inTransaction((tx) => projectsOf(tx))).toEqual([
      {
        id: ids.otherProject,
        name: 'Other Project',
        subprojects: 0,
        places: 0,
        chosen: null,
      },
      {
        id: ids.project,
        name: 'Test Project',
        subprojects: 1,
        places: 4,
        chosen: null,
      },
    ])
  })

  it('are named by their label, else their name, else their id', async () => {
    await asSync(
      db,
      `UPDATE projects SET label = 'The label' WHERE project_id = '${ids.project}';
       UPDATE projects SET name = NULL WHERE project_id = '${ids.otherProject}';`,
    )
    const shown = await inTransaction((tx) => projectsOf(tx))
    expect(shown.map((project) => project.name)).toEqual([
      ids.otherProject,
      'The label',
    ])
  })
})

describe('the edits of the local data', () => {
  it('are listed with the row’s name, the server’s words and the geometry', async () => {
    await move(`${views.placesPoints}`, 'place_id', ids.point)
    await move(`${views.placesPolygons}`, 'place_id', ids.polygon)
    await move(`${views.checksPolygons}`, 'check_id', ids.check)
    const point = await editOf('places', ids.point)
    const polygon = await editOf('places', ids.polygon)
    const check = await editOf('checks', ids.check)
    // the order they were made in, a second apart
    await db.query(
      `UPDATE ps_gis.geometry_edits SET created_at = $2::timestamptz + (n * interval '1 second')
       FROM (VALUES ($1::uuid, 0), ($3::uuid, 1), ($4::uuid, 2)) AS made(id, n)
       WHERE ps_gis.geometry_edits.id = made.id`,
      [point, '2026-12-05T10:00:01Z', polygon, check],
    )
    await db.query(
      `UPDATE ps_gis.geometry_edits
       SET state = 'rejected', message = 'permission denied for table places'
       WHERE id::text = $1`,
      [polygon],
    )
    // an edit whose row left the user's reach meanwhile: nothing to name it by
    await asSync(
      db,
      `DELETE FROM checks WHERE check_id = '${ids.check}';
       UPDATE ps_gis.geometry_edits SET state = 'sent', sent_at = now()
       WHERE id::text = '${check}';`,
    )

    // the newest first
    const shown = await inTransaction((tx) => editsOf(tx))
    expect(
      shown.map(({ table, rowId, label, state, message, sentAt }) => [
        table,
        rowId,
        label,
        state,
        message,
        sentAt === null,
      ]),
    ).toEqual([
      ['checks', ids.check, null, 'sent', null, false],
      [
        'places',
        ids.polygon,
        'A polygon',
        'rejected',
        'permission denied for table places',
        true,
      ],
      ['places', ids.point, 'A point', 'pending', null, true],
    ])
    expect(shown[0]!.createdAt).toBe('2026-12-05T10:00:03.000Z')
    expect(shown[0]!.sentAt).toMatch(iso)
    // the geometry the user drew, as GeoJSON
    expect(JSON.parse(shown[2]!.geojson)).toEqual({
      type: 'MultiPoint',
      coordinates: [[8.6, 47.6]],
    })
    expect(JSON.parse(shown[1]!.geojson).type).toBe('MultiPolygon')
  })

  it('name an action and a check by their label, a project by its name', async () => {
    await move(`${views.actionsPoints}`, 'action_id', ids.action)
    // the fixture's check is a polygon
    await move(`${views.checksPolygons}`, 'check_id', ids.check)
    await db.query(
      `UPDATE gis.projects SET geometry = ST_MakeEnvelope(7, 46, 9, 48, 4326)::geometry(MultiPolygon, 4326)
       WHERE project_id = $1`,
      [ids.project],
    )
    const shown = await inTransaction((tx) => editsOf(tx))
    expect([...shown.map(({ table, label }) => [table, label])].sort()).toEqual(
      [
        ['actions', '2026.05.01'],
        ['checks', '2026.05.02'],
        ['projects', 'Test Project'],
      ],
    )
  })

  it(`are at most ${MAX_LISTED_EDITS}, the newest of them`, async () => {
    await db.exec(`
      INSERT INTO ps_gis.geometry_edits (table_name, row_id, geometry, base_updated_at, created_at)
      SELECT 'places', gen_random_uuid(),
        ST_SetSRID(ST_MakePoint(8, 47), 4326)::geometry(MultiPoint, 4326), now(),
        now() - make_interval(secs => i)
      FROM generate_series(1, ${MAX_LISTED_EDITS + 1}) i;
    `)
    const shown = await inTransaction((tx) => editsOf(tx))
    expect(shown).toHaveLength(MAX_LISTED_EDITS)
    // the oldest is left out, the newest is first
    const oldest = (
      await db.query<{ id: string }>(
        'SELECT id::text AS id FROM ps_gis.geometry_edits ORDER BY created_at LIMIT 1',
      )
    ).rows[0]!.id
    expect(shown.map((edit) => edit.id)).not.toContain(oldest)
    expect(
      shown.every(
        (edit, index) =>
          index === 0 || shown[index - 1]!.createdAt >= edit.createdAt,
      ),
    ).toBe(true)
  })

  it('are discarded by id where they are refused — a pending or a sent one stays', async () => {
    await move(`${views.placesPoints}`, 'place_id', ids.point)
    await move(`${views.placesPolygons}`, 'place_id', ids.polygon)
    await move(`${views.childPoints}`, 'place_id', ids.child)
    await move(`${views.checksPolygons}`, 'check_id', ids.check)
    const [pending, polygon, child, sent] = await Promise.all([
      editOf('places', ids.point),
      editOf('places', ids.polygon),
      editOf('places', ids.child),
      editOf('checks', ids.check),
    ])
    await db.query(
      `UPDATE ps_gis.geometry_edits SET state = 'rejected', message = 'no'
       WHERE id::text = ANY($1::text[])`,
      [[polygon, child]],
    )
    await db.query(
      `UPDATE ps_gis.geometry_edits SET state = 'sent' WHERE id::text = $1`,
      [sent],
    )

    // all four named, and one that is not there
    const gone = await inTransaction((tx) =>
      discardEditsOf(tx, [
        pending,
        polygon,
        child,
        sent,
        '00000000-0000-7000-8000-00000000dead',
      ]),
    )
    expect(gone).toBe(2)
    expect(await stateOf(polygon)).toBeNull()
    expect(await stateOf(child)).toBeNull()
    expect(await stateOf(pending)).toBe('pending')
    expect(await stateOf(sent)).toBe('sent')
  })
})

describe('the size of the data directory', () => {
  it('counts every file in it, once', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ps-companion-size-'))
    try {
      await mkdir(join(dir, 'base', '1'), { recursive: true })
      await writeFile(join(dir, 'PG_VERSION'), '190000\n')
      await writeFile(join(dir, 'base', '1', 'VM'), 'x'.repeat(1000))
      await writeFile(join(dir, 'base', '1', 'fsm'), 'y'.repeat(30))
      await writeFile(join(dir, 'status.json'), 'z'.repeat(12))
      expect(await sizeOf(dir)).toBe(1000 + 30 + 12 + 7)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('is said with the projects and the edits', async () => {
    await move(`${views.placesPoints}`, 'place_id', ids.point)
    const dir = await mkdtemp(join(tmpdir(), 'ps-companion-overview-'))
    try {
      await writeFile(join(dir, 'a'), 'x'.repeat(50))
      const shown = await overviewOf(db, dir)
      expect(shown).toEqual({
        present: true,
        bytes: 50,
        // read from the catalog, by name: every layer with a geometry
        layers: [
          { name: 'projects', key: 'project_id' },
          { name: views.actionsPoints, key: 'action_id' },
          { name: views.checksPolygons, key: 'check_id' },
          { name: views.placesPoints, key: 'place_id' },
          { name: views.placesPolygons, key: 'place_id' },
          { name: views.childPoints, key: 'place_id' },
        ],
        projects: [
          {
            id: ids.otherProject,
            name: 'Other Project',
            subprojects: 0,
            places: 0,
            chosen: null,
          },
          {
            id: ids.project,
            name: 'Test Project',
            subprojects: 1,
            places: 4,
            chosen: null,
          },
        ],
        edits: [
          expect.objectContaining({
            table: 'places',
            rowId: ids.point,
            state: 'pending',
          }),
        ],
      })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
