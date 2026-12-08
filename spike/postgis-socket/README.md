# Step 0: QGIS against PGlite's socket server

The experiment of [local-postgis-sync-proposal.md](../../proposals/local-postgis-sync-proposal.md),
§12 step 0. A scratch package, not part of the app: it uses the app's root
`node_modules` (PGlite, PostGIS, `pglite-sync` with the repository's patches)
and installs only the socket package next to this file.

**Result of 2026-12-04: QGIS works against it, with a gate for the agent's
transactions and with two limits that come from PGlite's single connection.**
Details under [Results](#results) and [Findings](#findings).

## Run it

The dev stack must be up (`cd backend-dev && docker compose up -d`).

```bash
cd spike/postgis-socket
npm install --legacy-peer-deps   # only the socket package; its peers come from the root
npm start -- --gate --fresh      # a new database: ready in about 13 s
npm start -- --gate              # the existing one: ready in about 1.5 s
```

Connect QGIS with a PostgreSQL connection: host `127.0.0.1`, port `55432`,
database `postgres`, user and password `postgres`. The layer is
`gis.places_points` (multi-point, key `place_id`); `gis.places_polygons` has
the four polygon places.

Without a window, the real QGIS provider:

```bash
python3 qgis-check.py     # load, read, render, edit, sync: all pass with --gate
python3 qgis-stress.py    # four layers read in four threads, again and again
node server-change.mjs    # moves a demo place on the server, back and forth
python3 qgis-block.py     # the two limits
```

Options of `server.mjs`: `--port`, `--fresh` (start with an empty database),
`--no-flush` (keep edits in the outbox instead of sending them), `--wire`
(log the protocol messages the clients send), `--debug` (log the agent's
statements), `--simulate-apply` (touch `out/trigger-apply`: the agent holds a
transaction for 1.5 s and rolls it back), `--gate`.

## What it does

1. Signs in as the dev preview user and takes an `app_user` token, the way the
   browser does.
2. Creates a PGlite database on disk with PostGIS and applies the SQL the
   browser gets on a first run, in `SqlInitializer`'s order.
3. Syncs the browser's 69 shapes, unchanged, through the proxy's
   authorization check, in `startSyncing`'s 7 stages.
4. Adds one typed, editable view per geometry type and the outbox
   (`gis-schema.sql`). Only the geometry may change; an insert, a delete or
   another column is refused.
5. Serves the database on loopback.
6. Sends pending edits through `import_own_geometries` with the user's token
   and drops them once the server's row has arrived through the sync.

## Results

QGIS 3.40.15, GDAL 3.12.2, PGlite 0.6.1 with PostGIS 3.7.0,
`@electric-sql/pglite-socket` 0.3.1. Dev data: 35 projects, 1,609 places
(1,455 of them points), 774 actions, 2,652 checks — the same counts as the
dev database.

| Check                                                         | Result                                                                                    |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| The agent gets the browser's shapes through the proxy's check | Pass. First sync 6.7 s; restart on the existing database 1.5 s to ready, 285 ms to resume |
| `psql` with its default SSL setting                           | Pass                                                                                      |
| QGIS loads the view                                           | Pass: multi-point, EPSG:4326, no provider error; QGIS reports it as editable              |
| QGIS reads all places                                         | 1,455 features in 17 ms; a spatial filter in 2 ms                                         |
| QGIS renders                                                  | Pass, 30 ms for one layer                                                                 |
| QGIS moves a place and saves                                  | Pass, 4–24 ms; the pending edit shows at once                                             |
| Attribute change, delete, insert through the view             | Refused with a readable message                                                           |
| The server's row arrives while QGIS is connected              | Pass, 2.5 s (the agent looks every 2 s)                                                   |
| Four layers read in four threads                              | 960 reads: all complete, with the gate                                                    |
| A sync apply while QGIS reads                                 | Pass with the gate: 0 errors                                                              |
| An edit made while the agent holds a transaction              | Survives with the gate                                                                    |
| A half-read layer and another layer                           | **Fails:** the other layer waits until the first read ends                                |
| A read nested in another read                                 | **Fails:** hangs until the QGIS process exits                                             |

Without the gate, the same stress with 12 server-side changes arriving gave
6 QGIS reads with no rows and 5 failed sync applies; with the gate, 0 and 0 at
the same speed.

## Findings

1. **The socket package allows one connection by default.** It answers a
   second one with a line of text and closes it. QGIS opens several; the
   server sets `maxConnections: 50`.
2. **QGIS reads through a cursor in a read-only transaction**, on a connection
   of its own per read: `BEGIN READ ONLY; DECLARE qgis_n BINARY CURSOR FOR
SELECT …`, `FETCH FORWARD 2000 FROM qgis_n`, `CLOSE qgis_n; COMMIT`.
3. **The agent's statements bypass the socket's queue.** A statement run
   through PGlite's JavaScript API executes on the one connection whatever
   its state — inside a transaction a client has open. That is how a sync
   apply failed with `cannot execute INSERT in a read-only transaction`, how
   its rollback destroyed a QGIS cursor (a read with no rows and no error),
   and how an edit was lost: the client got `UPDATE 1`, the agent's rollback
   removed it.
4. **The gate closes that**, in about 40 lines in `server.mjs`: an agent
   transaction waits until no statement runs and no transaction is open, and
   the statements of other clients wait meanwhile — except those of the
   connection whose transaction is open, so that it can end. It uses the
   package's internals (`queryQueue`, `processing`, `lastHandlerId`), so
   check it on every upgrade of the package.
5. **Two limits remain, and no gate removes them.** PGlite has one
   connection, so only one transaction can be open at a time:
   - while a read is open, every other connection waits. Reads are short when
     a layer is drawn or edited; the attribute table of a large layer holds
     one while it loads;
   - a read nested in another read hangs, as some tools and scripts do.
6. **Signing in from a script needs an `Origin` header the auth server
   trusts**, and `/auth/postgrest-token` reads the session cookie only: a
   bearer session token gets a 401. That is why the proposal plans a desktop
   sign-in of its own.
7. **The database on disk is 185 MB** for this data, 97 MB of it write-ahead
   log. A checkpoint does not shrink it.

## Files

| File                | What it is                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `server.mjs`        | the experiment server: sign-in, schema, sync, the view, the socket server, sending edits, the gate |
| `gis-schema.sql`    | the two typed views, the outbox, the triggers that refuse everything but a geometry edit           |
| `qgis-check.py`     | the headless QGIS check with its own QGIS profile                                                  |
| `qgis-stress.py`    | four layers read concurrently, again and again                                                     |
| `qgis-block.py`     | the two limits                                                                                     |
| `qgis-probe.py`     | what QGIS sends; for use with `--wire`                                                             |
| `server-change.mjs` | server-side changes through the geometry import                                                    |

`data/` (the database) and `out/` (logs, renders, `status.json`) are not
committed. The experiment moves one place of the `demo_project` and moves it
back; both go through the server's geometry import, so its history keeps the
versions.
