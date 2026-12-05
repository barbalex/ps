import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  countEdits,
  dropArrivedEdits,
  sendPendingEdits,
} from '../src/agent/edits.ts'
import {
  POINT_TEXT,
  asSync,
  createAgentDb,
  ids,
  resetFixture,
  shownIn,
  views,
} from './helpers.ts'

const MOVED = `ST_SetSRID(ST_MakePoint(8.6, 47.6), 4326)::geometry(MultiPoint, 4326)`
const MOVED_TEXT = 'MULTIPOINT((8.6 47.6))'
const MOVED_GEOJSON = { type: 'MultiPoint', coordinates: [[8.6, 47.6]] }
/** the same, for a row that is in a polygon view */
const MOVED_POLYGON = `ST_MakeEnvelope(8, 47, 8.05, 47.05, 4326)::geometry(MultiPolygon, 4326)`
const REFUSED = { code: '42501', message: 'Missing or non-writable object' }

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

/** moves a row through its view: a point, or a polygon in a polygon view */
const edit = (view: string, key: string, id: string) =>
  db.exec(`
    UPDATE gis.${view}
    SET geometry = ${view.endsWith('polygons') ? MOVED_POLYGON : MOVED}
    WHERE ${key} = '${id}'
  `)

/** what import_own_geometries is called with */
type CallBody = {
  p_table: string
  p_rows: Record<string, unknown[]>
  p_mode: string
}

type Call = {
  url: string
  body: CallBody
  authorization: string | undefined
}

/** what the agent was asked, and with what it answers */
const fakeServer = (answer: (call: Call) => Response | Promise<Response>) => {
  const calls: Call[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const call: Call = {
      url: String(input),
      body: JSON.parse(String(init?.body)),
      authorization:
        new Headers(init?.headers).get('Authorization') ?? undefined,
    }
    calls.push(call)
    return answer(call)
  }
  const options = {
    postgrestUrl: 'http://postgrest.test',
    token: async () => 'the-token',
    fetch: fetchImpl,
  }
  return { calls, options }
}

const reply = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const rowsSent = (call: Call) => Object.keys(call.body.p_rows)

const outbox = async () => {
  const { rows } = await db.query<{
    row_id: string
    state: string
    message: string | null
    sent_at: Date | null
  }>(
    `SELECT row_id, state, message, sent_at FROM ps_gis.geometry_edits ORDER BY row_id`,
  )
  return rows
}

/** the server's row arrives through the sync: it changed */
const serverRowArrives = (id: string, geometry = MOVED_TEXT) =>
  asSync(
    db,
    `
    UPDATE public.places
    SET geometry = ST_ForceCollection(ST_GeomFromText('${geometry}', 4326)),
        updated_at = now() + interval '1 second'
    WHERE place_id = '${id}';`,
  )

describe('sending pending edits', () => {
  it('sends them to import_own_geometries, in replace mode, with the user’s token', async () => {
    await edit(`${views.placesPoints}`, 'place_id', ids.point)
    await edit(`${views.actionsPoints}`, 'action_id', ids.action)
    const server = fakeServer(() => reply(200, 1))

    const result = await sendPendingEdits(db, server.options)

    expect(result).toEqual({ sent: 2, rejected: 0, deferred: 0 })
    expect(
      server.calls.map((call) => [call.body.p_table, call.authorization]),
    ).toEqual([
      ['places', 'Bearer the-token'],
      ['actions', 'Bearer the-token'],
    ])
    // the geometries keyed by UUID, as GeoJSON
    expect(server.calls[0]!.body).toEqual({
      p_table: 'places',
      p_rows: { [ids.point]: [MOVED_GEOJSON] },
      p_mode: 'replace',
    })
    expect(server.calls[0]!.url).toBe(
      'http://postgrest.test/rpc/import_own_geometries',
    )
    expect(await outbox()).toEqual([
      {
        row_id: ids.point,
        state: 'sent',
        message: null,
        sent_at: expect.any(Date),
      },
      {
        row_id: ids.action,
        state: 'sent',
        message: null,
        sent_at: expect.any(Date),
      },
    ])
  })

  it('removes a sent edit once the server’s row has arrived', async () => {
    await edit(`${views.placesPoints}`, 'place_id', ids.point)
    await sendPendingEdits(db, fakeServer(() => reply(200, 1)).options)
    // sent, but not arrived yet: the row did not change
    expect(await dropArrivedEdits(db)).toEqual([])
    expect(
      await shownIn(db, `${views.placesPoints}`, 'place_id', ids.point),
    ).toEqual({
      geometry: MOVED_TEXT,
      edit_state: 'sent',
    })

    await serverRowArrives(ids.point)
    expect(await dropArrivedEdits(db)).toEqual([ids.point])
    expect(await outbox()).toEqual([])
    expect(
      await shownIn(db, `${views.placesPoints}`, 'place_id', ids.point),
    ).toEqual({
      geometry: MOVED_TEXT,
      edit_state: null,
    })
  })

  it('removes a sent edit whose row arrived with another geometry: the later write won', async () => {
    await edit(`${views.placesPoints}`, 'place_id', ids.point)
    await sendPendingEdits(db, fakeServer(() => reply(200, 1)).options)
    await serverRowArrives(ids.point, 'MULTIPOINT((9 48))')

    await dropArrivedEdits(db)

    expect(
      await shownIn(db, `${views.placesPoints}`, 'place_id', ids.point),
    ).toEqual({
      geometry: 'MULTIPOINT((9 48))',
      edit_state: null,
    })
  })

  it('rejects an edit the server refuses, with the server’s message', async () => {
    await edit(`${views.placesPoints}`, 'place_id', ids.point)
    const server = fakeServer(() => reply(403, REFUSED))
    const logged: string[] = []

    const result = await sendPendingEdits(db, {
      ...server.options,
      log: (message) => logged.push(message),
    })

    expect(result).toEqual({ sent: 0, rejected: 1, deferred: 0 })
    expect(await outbox()).toEqual([
      {
        row_id: ids.point,
        state: 'rejected',
        message: REFUSED.message,
        sent_at: null,
      },
    ])
    // the view shows the server's row again
    expect(
      await shownIn(db, `${views.placesPoints}`, 'place_id', ids.point),
    ).toEqual({
      geometry: POINT_TEXT,
      edit_state: 'rejected',
    })
    expect(logged).toEqual([
      `edit of places ${ids.point} refused: ${REFUSED.message}`,
    ])
  })

  it('rejects an edit of an invalid geometry', async () => {
    await edit(`${views.placesPoints}`, 'place_id', ids.point)
    const server = fakeServer(() =>
      reply(400, { code: 'P0001', message: 'Invalid WGS84 geometry' }),
    )

    const result = await sendPendingEdits(db, server.options)

    expect(result).toEqual({ sent: 0, rejected: 1, deferred: 0 })
    expect((await outbox())[0]).toMatchObject({
      state: 'rejected',
      message: 'Invalid WGS84 geometry',
    })
  })

  it('leaves the edits pending while the server cannot be reached', async () => {
    await edit(`${views.placesPoints}`, 'place_id', ids.point)
    const server = fakeServer(() => {
      throw new TypeError('fetch failed')
    })

    const result = await sendPendingEdits(db, server.options)

    expect(result).toEqual({ sent: 0, rejected: 0, deferred: 1 })
    expect(await outbox()).toEqual([
      { row_id: ids.point, state: 'pending', message: null, sent_at: null },
    ])
  })

  it('leaves the edits pending and asks for a new token when the server answers 401', async () => {
    await edit(`${views.placesPoints}`, 'place_id', ids.point)
    let unauthorized = 0
    const server = fakeServer(() => reply(401, { message: 'JWT expired' }))

    const result = await sendPendingEdits(db, {
      ...server.options,
      onUnauthorized: () => {
        unauthorized += 1
      },
    })

    expect(result).toEqual({ sent: 0, rejected: 0, deferred: 1 })
    expect(unauthorized).toBe(1)
    expect(await outbox()).toEqual([
      { row_id: ids.point, state: 'pending', message: null, sent_at: null },
    ])
  })

  it('sends a refused group again row by row, so one unwritable object does not hold the others', async () => {
    await edit(`${views.placesPoints}`, 'place_id', ids.point)
    await edit(`${views.placesPolygons}`, 'place_id', ids.polygon)
    await edit(`${views.childPoints}`, 'place_id', ids.child)
    const unwritable = ids.polygon
    // the server refuses every call that carries the unwritable place
    const server = fakeServer((call) =>
      rowsSent(call).includes(unwritable) ?
        reply(403, REFUSED)
      : reply(200, rowsSent(call).length),
    )

    const result = await sendPendingEdits(db, server.options)

    expect(result).toEqual({ sent: 2, rejected: 1, deferred: 0 })
    // the group, then each row
    expect(server.calls.map((call) => rowsSent(call).length)).toEqual([
      3, 1, 1, 1,
    ])
    expect((await outbox()).map((row) => [row.row_id, row.state])).toEqual([
      [ids.point, 'sent'],
      [ids.polygon, 'rejected'],
      [ids.child, 'sent'],
    ])
  })

  it('does not try the rest of a group once the server cannot be reached', async () => {
    await edit(`${views.placesPoints}`, 'place_id', ids.point)
    await edit(`${views.placesPolygons}`, 'place_id', ids.polygon)
    await edit(`${views.childPoints}`, 'place_id', ids.child)
    const server = fakeServer((call) => {
      const rows = rowsSent(call)
      if (rows.length > 1) return reply(403, REFUSED)
      if (rows[0] === ids.point) return reply(200, 1)
      throw new TypeError('fetch failed')
    })

    const result = await sendPendingEdits(db, server.options)

    // the group, one row sent, and the unreachable one ended the round
    expect(server.calls).toHaveLength(3)
    expect(result).toEqual({ sent: 1, rejected: 0, deferred: 2 })
    expect((await outbox()).map((row) => [row.row_id, row.state])).toEqual([
      [ids.point, 'sent'],
      [ids.polygon, 'pending'],
      [ids.child, 'pending'],
    ])
  })

  it('does not settle an edit that was made anew while it was being sent', async () => {
    await edit(`${views.placesPoints}`, 'place_id', ids.point)
    // while the server takes the first edit, the user moves the place again
    const server = fakeServer(async () => {
      await db.exec(`
        UPDATE gis.${views.placesPoints}
        SET geometry = ST_SetSRID(ST_MakePoint(8.9, 47.9), 4326)::geometry(MultiPoint, 4326)
        WHERE place_id = '${ids.point}'
      `)
      return reply(200, 1)
    })

    const result = await sendPendingEdits(db, server.options)

    expect(result).toEqual({ sent: 0, rejected: 0, deferred: 0 })
    // the newer edit is pending, with its own geometry
    const { rows } = await db.query<{ state: string; geometry: string }>(
      `SELECT state, ST_AsText(geometry)::text AS geometry FROM ps_gis.geometry_edits`,
    )
    expect(rows).toEqual([
      { state: 'pending', geometry: 'MULTIPOINT((8.9 47.9))' },
    ])
  })

  it('sends in groups of a bounded size', async () => {
    await asSync(
      db,
      `
      INSERT INTO places (place_id, subproject_id, level, geometry)
      SELECT ('30000000-0000-7000-8000-000000000' || lpad(n::text, 3, '0'))::uuid,
        '${ids.subproject}', 1,
        ST_ForceCollection(ST_SetSRID(ST_GeomFromText('${POINT_TEXT}'), 4326))
      FROM generate_series(10, 26) AS n;`,
    )
    // 17 new places and the point of the fixture, and — in its level's own
    // layer — the child: 19
    await db.exec(`UPDATE gis.${views.placesPoints} SET geometry = ${MOVED}`)
    await db.exec(`UPDATE gis.${views.childPoints} SET geometry = ${MOVED}`)
    const server = fakeServer((call) => reply(200, rowsSent(call).length))

    const result = await sendPendingEdits(db, {
      ...server.options,
      batchSize: 5,
    })

    expect(server.calls.map((call) => rowsSent(call).length)).toEqual([
      5, 5, 5, 4,
    ])
    expect(result).toEqual({ sent: 19, rejected: 0, deferred: 0 })
  })
})

describe('counting edits', () => {
  it('counts by state', async () => {
    expect(await countEdits(db)).toEqual({ pending: 0, sent: 0, rejected: 0 })
    await edit(`${views.placesPoints}`, 'place_id', ids.point)
    await edit(`${views.placesPolygons}`, 'place_id', ids.polygon)
    await db.query(
      `UPDATE ps_gis.geometry_edits SET state = 'rejected' WHERE row_id = $1`,
      [ids.polygon],
    )
    expect(await countEdits(db)).toEqual({ pending: 1, sent: 0, rejected: 1 })
  })
})
