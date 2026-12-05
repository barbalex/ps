# The desktop companion

A local PostGIS database on the user's own computer, synced with the signed-in
user's data, served on loopback for a GIS — with views through which the user
edits geometries in QGIS or another GIS, under their own roles. The proposal
is [local-postgis-sync-proposal.md](../local-postgis-sync-proposal.md); this
package is its §12 so far: phase A, the headless agent, as a script against
the development stack, and the first part of phase B, the Electron shell
around it — a tray, a window, and the agent in a process of its own. The
desktop sign-in and the installers are still to come.

## Status

**Phase A, complete, working against the development stack.** QGIS 3.40 reads
and edits through it (see below). The local database is PGlite — decided by
the owner on 2026-12-04, after step 0; a native PostgreSQL is not built
(proposal, §12).

**Phase B, part 1: the Electron shell**, from this checkout against the
development stack (`npm run desktop`, below). A GIS keeps its connection
while the sync is paused and after the window is closed; QGIS's run-through
passes against the agent the shell started. Not seen yet: the tray itself
(needs a host on the desktop), and an installer's Electron, whose Chromium
sandbox starts (below).

Not for users yet: it signs in with e-mail and password of the development
stack's preview user, and it is started by hand.

## Requirements

- Node 26 (the repository's `.nvmrc`)
- The development stack running (`cd backend-dev && docker compose up -d`) and
  Caddy's local certificate where the stack is HTTPS
- QGIS, to work with the database from a GIS
- For the shell: a desktop, and — for the tray — a place to show one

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

## The shell

Phase B of the proposal (§6), its first part: Electron around the agent — the
tray, the window, and the agent in a process of its own. From this checkout:

```bash
npm run build                   # the shell: the main process, the preload and the window → dist/
npm run shell                   # starts it, as an installer would
npm run desktop                 # the same from the sources, rebuilt and reloaded as they change
PS_PASSWORD=…                   # as for the agent; PS_DATA_DIR names another data directory
```

Both take Electron's arguments after a `--`. The agent takes the rest from
the environment as `npm start` does, and runs under the Node that Electron
brings (24.23, which strips TypeScript itself): from its files, as the script
does — nothing of it is bundled, and `npm start` is unchanged.

- **The tray** shows the state in its tooltip and has: Show window, the state,
  Pause syncing or Resume syncing, Restart agent, Quit. Closing the window is
  not quitting — the agent goes on serving a GIS; it ends with Quit, which
  ends the agent first.
- **The window** shows the state and, where there is one, the agent's own
  reason; the sync's progress, errors, the service when it was not reached,
  the last scope reconciliation and whether a GIS client holds the sync back;
  the edits; what a GIS connects with, and the connection string for the
  clipboard; the agent's last lines. It pauses and resumes the sync, restarts
  the agent and opens the data directory.
- **Paused, the database stays served.** The agent reads no shape and sends
  no edit until resumed; the database and the socket stay, so a GIS keeps its
  connection. Resuming subscribes the shapes anew.
- **The agent is started again when it goes away unexpectedly** — after a
  second, then two, four, eight and sixteen; after the fifth time it is left
  alone. One that said why it dies (no password, the data directory held by
  another agent) or could not be started is not tried again: the reason is
  shown, and Restart agent is the way out. A stop is asked for, then SIGTERM
  after 15 s, SIGKILL after 5 more.
- **The agent's output** is kept in memory for the window and in
  `agent.log` under the user data directory (`~/.config/ps-companion/` on
  Linux): 5 MB at most, with one copy of what was.
- **The window has no Node, no file system and no database.** It is sandboxed,
  with context isolation, and reaches the main process through eight calls
  and nothing else — the allowlist is `src/main/bridge.ts`, and
  `src/main/preload.ts` is the only bridge. Each call does one fixed thing;
  none takes anything from the window but a number of log lines. The page's
  policy fetches nothing. The main process holds no database either: the agent
  alone opens it. ESLint and the parity test hold both lines (CLAUDE.md,
  "Desktop companion").
- **The preload is CommonJS, the main process ESM.** A sandboxed window takes
  no ESM preload (Electron's documentation, "Process Model: Preload Scripts"),
  and the sandbox is not given up for it.
- **Chromium's sandbox on Linux.** Electron wants it on, and an installer's
  Electron has it: its helper is made setuid root when the package is
  installed. A checkout's has not been, and where the kernel denies
  unprivileged user namespaces (Ubuntu 24.04 and later) the shell then dies
  at start. For development, start it with the sandbox off — and not on a
  machine you do not trust:

  ```bash
  npm run desktop -- --no-sandbox
  npm run shell -- --no-sandbox
  PS_DESKTOP_NO_SANDBOX=1 npm run test:desktop
  ```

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
npm run verify               # both type-checks + the build + the unit tests
npm test                     # the unit tests only
npm run test:desktop         # the shell's check, on the built app — see below
```

They run on in-memory PGlite with the browser's real schema, with real
socket connections for the gate (`test/gate.test.ts`), and — for the rows
that leave a shape — with the real, patched sync library against a stand-in
for the service (`test/moveOuts.test.ts`): **bump
`@electric-sql/pglite-socket` or `@electric-sql/pglite-sync`, or change
`scripts/patch-pglite-sync.mjs` → they have to pass**, the gate and the hooks
work with the packages' internals.

The shell's parts are tested without Electron: the supervisor over an agent
process of the test's, with the clock in the test's hand (`test/main/`); the
window's cards rendered in Node (`test/renderer/`). The whole suite passes
under the Node that Electron brings, as it has to — the agent runs there:

```bash
ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron node_modules/vitest/vitest.mjs run
```

What ties the companion to the app runs with the repository's tests, without
this package's install: `tests/companionParity.test.ts` (CLAUDE.md, "Desktop
companion").

Two run-throughs against the development stack, by hand:

```bash
PS_PASSWORD=… npm run test:desktop                       # the shell as built, on your desktop
python3 scripts/qgis-check.py --port 55432               # the real QGIS, against a running agent
```

The first is Playwright on the real Electron app. It builds first, then starts
the shell three times over a data directory and a profile of its own: the
state reached and a GIS connected on the port the window shows; pause and
resume; the window closed with the agent still serving; a quit that ends the
agent and frees the lock; a start refused for want of a password, not tried
again on its own; one refused while another agent holds the data directory,
and started anew when asked. It opens the window on the desktop while it runs.

The second moves one place and moves it back; both go through the server.

## Layout

```text
src/agent/     the agent — main.ts is the entry point; protocol.ts and control.ts speak to the shell
src/main/      the Electron main process: the supervisor, the tray, the window, the log, the bridge
src/renderer/  the window (React, plain CSS); texts.ts has every word
src/shared/    generated: the files `npm run sync-sql` mirrors here. Never edited by hand
build/         the icons, from the application's rose (scripts/icons.py)
test/          the unit tests; test/desktop the shell's check
```

The agent imports from `src/shared/` only, never from the web app; a shared
file imports nothing but shared files and types (ESLint enforces both, and so
does the parity test). The main process takes from the agent its protocol and
the certificate of the dev stack only, and no database package; the window
imports React and nothing else, no Node, no Electron, and takes from the main
process the state in words and the bridge (the same two hold it).

## Open

- The tray itself was not seen: whether a desktop has a host for it decides
  how it looks, and whether closing the window quits instead (by design).
- Chromium's sandbox off in a checkout (above): an installer makes the helper
  setuid root — with the hardening, the fourth part of phase B.
- The desktop sign-in (proposal, §8): this signs in with a password.
- A column name that outlives a renamed field (proposal, §5): the column
  follows the field's name.
- A `sent` edit whose row never arrives stays `sent`; the status shows it.
- Fifteen client warnings about a 409 without a shape-handle header came in
  one run, while other clients subscribed to the same shapes; not investigated.
- Reading `src/shared/sql` from disk at run time is fine for a script; an
  installer needs the files packaged with the agent.
