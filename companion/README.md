# The desktop companion's agent

A local PostGIS database on the user's own computer, synced with the signed-in
user's data, served on loopback for a GIS — with views through which the user
edits geometries in QGIS or another GIS, under their own roles. The proposal
is [local-postgis-sync-proposal.md](../local-postgis-sync-proposal.md); this
package is phase A of its §12: the headless agent, as a script against the
development stack. The Electron window, the desktop sign-in and the installers
are phases B and C.

## Status

**Phase A, complete, working against the development stack.** QGIS 3.40 reads
and edits through it (see below). The local database is PGlite — decided by
the owner on 2026-12-04, after step 0; a native PostgreSQL is not built
(proposal, §12). Not for users yet: it signs in with e-mail and password of
the development stack's preview user, and it is started by hand.

## Requirements

- Node 26 (the repository's `.nvmrc`)
- The development stack running (`cd backend-dev && docker compose up -d`) and
  Caddy's local certificate where the stack is HTTPS
- QGIS, to work with the database from a GIS

## Run

```bash
cd companion
npm install                 # its own install: the same PGlite and Electric
                            # versions as the root, the repository's sync patch
PS_PASSWORD=<the preview user's password> npm start -- --fresh
```

`npm start` runs `src/agent/main.ts`. `PS_PASSWORD` is required (the password of
`PS_EMAIL`, `test@test.ch` by default — CLAUDE.md, "Dev login"). Options:

| Option            | What it does                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `--fresh`         | removes the local database first: a new download. Refused while edits wait, unless `--discard-edits` |
| `--sign-out`      | removes the local database: synced rows, the workspace, and the edits not accepted yet               |
| `--discard-edits` | with one of the two above: drop pending and refused edits too                                        |
| `--status`        | prints the status file and exits                                                                     |
| `--data-dir DIR`  | where the database lives — `companion/data` by default (not committed)                               |
| `--port N`        | the port for GIS clients — 55432 by default, remembered; a free one if that is taken                 |
| `--tables a,b,c`  | sync only these shapes, for a quick run                                                              |
| `--no-send`       | do not send edits: to watch them wait while "offline"                                                |
| `--debug`         | the socket server's and PGlite's debug output                                                        |

The addresses default to the development stack; `PS_ELECTRIC_URL`,
`PS_POSTGREST_URL`, `PS_AUTH_URL` and `PS_APP_ORIGIN` change them.

Only one agent serves a data directory (`agent.lock` in it, with the pid). The
database is served on `127.0.0.1` only. Stop the agent with Ctrl-C or SIGTERM.

## Connect a GIS

A PostgreSQL connection — host `127.0.0.1`, port `55432`, database `postgres`,
user and password `postgres`. `psql` connects with its default settings.

The `gis` schema holds one typed view per geometry type, in WGS 84, each row
under its UUID:

| View                                        | Key          | Edits                       |
| ------------------------------------------- | ------------ | --------------------------- |
| `gis.places_points`, `_lines`, `_polygons`  | `place_id`   | the place's geometry        |
| `gis.actions_points`, `_lines`, `_polygons` | `action_id`  | the action's geometry       |
| `gis.checks_points`, `_lines`, `_polygons`  | `check_id`   | the check's geometry        |
| `gis.projects`                              | `project_id` | the project area (polygons) |

A view has no declared primary key, so name the key column when adding the
layer (in QGIS: the connection dialog's "Primary key", or the layer's data
source).

The views for places, actions and checks also have one typed column per
configurable field of the app — `f_` and the field's name, e.g. `f_bemerkung`
— made from the field definitions the sync delivered, and following them when
they change: a field gained is a column appended, so a saved QGIS project
keeps working. `SELECT * FROM gis.field_columns` says which column of which
view is which field. A multi-select is its values joined with commas.

The `public` schema holds the synced tables as the browser keeps them. They
are read-only: a write there is refused, since the sync overwrites it. Edit
geometries through the `gis` views; change anything else in
promote-species.app.

- **Editing:** only the geometry. A change to another column, an insert or a
  delete is refused with a message that says where it is made, in
  promote-species.app. QGIS shows an edit at once; `edit_state`
  is `pending` until the agent sent it, `sent` until the server's row arrived,
  `rejected` when the server refused it — then the view shows the server's
  geometry again, and `ps_gis.geometry_edits.message` says why. A refused edit
  stays for inspection; `DELETE FROM ps_gis.geometry_edits` discards it.
- **A pending edit wins** over the synced row: a change made on the server
  meanwhile does not overwrite local work. The later write wins, as in the web
  app (proposal, §9).
- **One connection underneath.** While a GIS keeps a read open, every other
  client waits — for milliseconds when a layer is drawn, for as long as a
  large attribute table loads. A read nested in another read hangs, as some
  tools and scripts do (proposal, §4).
- **A row that leaves the user's reach goes with the sync.** Deleted on the
  server, moved out of reach, a role revoked — a place deleted in the web
  app, for instance: the service reports it as a `move-out` event, and the
  sync keeps what it needs to act on it, the tags of every row
  (`ps_sync.shape_tags`, `src/shared/syncMoveOuts.ts`, proposal, §4). A row
  left without a tag goes in the sync's next commit, in a tenth of a second
  on the dev stack. A database from before the tags is read anew, once, on
  its first start with this version. A safety net stays on top: projects,
  subprojects and places outside the server's scope are removed by a
  reconciliation, five seconds after the sync has settled and then every ten
  minutes.

## What it does

1. Sets a PGlite database on disk up the way the browser's first run does
   (`src/agent/database.ts`, the mirrored SQL of `src/shared/sql`).
2. Subscribes the user's shapes in the browser's FK-safe stages, with the same
   patched sync library, and takes the rows that leave them
   (`src/agent/sync.ts`, `src/shared/syncShapes.ts`, `src/shared/syncMoveOuts.ts`).
3. Adds the fixed part of the `gis` schema and `ps_gis` — the outbox
   `ps_gis.geometry_edits`, the trigger function, the read-only guard on every
   synced table (`src/agent/sql/gis-schema.sql`, `src/agent/gis.ts`) — anew on
   every start.
4. Makes the typed views for places, actions and checks from the field
   definitions the sync delivered, and brings them in line on every round
   (`src/agent/fieldViews.ts`).
5. Serves the database through `@electric-sql/pglite-socket`.
6. Every two seconds, sends pending edits to `import_own_geometries` — groups
   of 50, a refused group again row by row — and removes the sent ones whose
   row arrived (`src/agent/edits.ts`).
7. As a safety net, reconciles the scope with the server's `sync_scope` — five
   seconds after the sync has settled, then every ten minutes — and removes
   the projects, subprojects and places outside it (`src/agent/scope.ts`).

**The gate** (`src/agent/gate.ts`) is what makes 2 and 5 go together. PGlite has
one connection, and a statement the agent runs through the JavaScript API does
not go through the socket server's queue: it would run inside whatever
transaction a GIS client has open. Step 0 saw a sync apply fail inside QGIS's
read-only transaction, its rollback destroy QGIS's cursor, and a QGIS edit get
lost with it. So every statement of the agent runs inside a gated transaction:
it waits until no client statement is running and no client transaction is
open, the statements of other clients wait meanwhile — except those of the
connection whose transaction is open — and nothing of a client passes while
the agent's transaction runs. The wait has no timeout: a client that keeps a
transaction open pauses the agent for exactly that long (`gate.waitingSince` in
the status file), where giving up would fail a sync apply.

The status file is `status.json` in the data directory: sync, gate, the last
scope reconciliation, edits and connections.

## Tests

```bash
npm run verify               # type-check + the unit tests
npm test                     # the unit tests only
```

They run on in-memory PGlite with the browser's real schema, with real
socket connections for the gate (`test/gate.test.ts`), and — for the rows
that leave a shape — with the real, patched sync library against a stand-in
for the service (`test/moveOuts.test.ts`): **bump
`@electric-sql/pglite-socket` or `@electric-sql/pglite-sync`, or change
`scripts/patch-pglite-sync.mjs` → they have to pass**, the gate and the hooks
work with the packages' internals.

What ties the agent to the app runs with the repository's tests, without this
package's install: `tests/companionParity.test.ts` (CLAUDE.md, "Desktop
companion").

A run-through with the real QGIS, against a running agent:

```bash
python3 scripts/qgis-check.py --port 55432
```

It moves one place and moves it back; both go through the server.

## Layout

```text
src/agent/   the agent — main.ts is the entry point
src/shared/  generated: the files `npm run sync-sql` mirrors here. Never edited by hand
test/        the unit tests
```

The agent imports from `src/shared/` only, never from the web app; a shared
file imports nothing but shared files and types (ESLint enforces both, and so
does the parity test).

## Open

- The desktop sign-in (proposal, §8): this signs in with a password.
- A column name that outlives a renamed field (proposal, §5): the column
  follows the field's name.
- A `sent` edit whose row never arrives stays `sent`; the status shows it.
- Fifteen client warnings about a 409 without a shape-handle header came in
  one run, while other clients subscribed to the same shapes; not investigated.
- Reading `src/shared/sql` from disk at run time is fine for a script; an
  installer needs the files packaged with the agent.
