# Proposal: a local PostGIS database for desktop GIS

Status: **proposal, not implemented**. Written 2026-12-04 and revised the
same day after review ([history](#history)).

## Requirements

1. **Edit geometries in the user's own GIS.** Moving, redrawing and replacing
   the geometry of places, actions, checks and the project area in QGIS is the
   purpose of this work. It belongs to the first useful version.
2. **Use PS's own users, roles and permission rules.** The desktop acts as the
   signed-in user. Every row it downloads and every edit it sends is checked
   by the rules the web app is checked by: the sync shapes for reading, the
   database's permission functions for writing. No project service credential
   and no separate database account. This rules out editing through the
   [OGC API – Features service](../dev-documentation.md#18-ogc-api--features-serving-vector-layers):
   it authenticates a project's service credential and knows nothing of the
   signed-in user's roles.
3. **The installation provides the database.** One installer; no administrator
   rights, no virtual machine, no container runtime and no PostgreSQL the user
   has to provide.
4. **Windows, macOS and Linux**, on the architectures the release was tested
   on.
5. **A local, synced copy** that SQL can query and that works offline. Edits
   made offline are sent later; a restart never loses them.
6. **A desktop window** for sign-in, project selection, sync status and the
   connection details, with syncing that continues after the window is closed.

| Requirement                               | Where it is met |
| ----------------------------------------- | --------------- |
| 1. Editing                                | §9              |
| 2. PS users and roles                     | §2, §8          |
| 3. The installation provides the database | §7              |
| 4. Windows, macOS, Linux                  | §6, §12         |
| 5. Local synced copy                      | §3, §4          |
| 6. Desktop window                         | §6              |

## Recommendation

Build a **PS GIS companion**, not a desktop fork of the web app:

- A local PostgreSQL/PostGIS database that QGIS and other tools reach through
  their ordinary PostgreSQL connection. **It ships inside the companion**; the
  user installs nothing else.
- A small TypeScript sync agent that also runs without a window. It downloads
  what the signed-in user's browser downloads — the same shapes through the
  same check — and sends geometry edits back through the server's existing
  geometry import.
- **Geometry editing in the first useful version.** The user edits typed views
  in QGIS. Each edit is recorded locally first, then sent to
  `import_own_geometries`, which checks it with the same role rules as an edit
  in the web app.
- An **Electron** desktop window for sign-in, project selection, connection
  details, progress, errors and updates.
- The same central backend, users, roles and domain model. No server per
  desktop installation and no fork per client.

**The local database is PGlite — decided by the owner on 2026-12-04, after
step 0 (§12).** The browser's PGlite database with PostGIS runs in a Node
process and is exposed through
[`@electric-sql/pglite-socket`](https://pglite.dev/docs/pglite-socket): QGIS
loads, reads, renders and edits through it once the agent's transactions are
gated. The local database needs no installation at all, and the agent keeps
the sync destination, the schema and the repair mechanisms the browser already
runs. Two limits of its single connection remain (§4); the pilot shows whether
they matter to users.

The first version of this proposal kept native PostgreSQL/PostGIS, bundled by
the installer, as the fallback for the case QGIS does not work with PGlite. It
is not built; its design stays in §4 and §7 for the day a workload outgrows
PGlite. Podman, Docker and a PostgreSQL provided by IT stay supported as the
advanced path, not the default.

**The server needs one addition for all of this:** the desktop sign-in (§8).
Sync and edits use what exists.

## 1. Does WASM rule this out?

**No.**

The database inside today's PS browser tab is not a PostgreSQL server that
QGIS can connect to: it runs in a web worker and persists to IndexedDB
([`PGlite.create('idb://ps', …)`](../src/pglite-worker.ts#L24)), with no listening
socket. But PGlite runs outside a browser too, and its official
`@electric-sql/pglite-socket` package exposes an instance through the
PostgreSQL wire protocol.

| Approach                                                          | Assessment                                                                                                                     |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Connect QGIS to today's browser database                          | Not possible: the database lives in a web worker with no socket.                                                               |
| PGlite + PostGIS + the socket server, in the agent's Node process | **Chosen.** Nothing to install; the agent keeps the browser's database. Step 0: QGIS works, with a gate and two limits (§12).  |
| Native PostgreSQL + PostGIS, bundled by the installer             | **Not built.** Ordinary concurrent sessions. Costs: a database packaged for every OS and a sync destination written for it.    |

What a user is allowed to see already runs in PGlite — in their browser.
Capacity and the PostGIS functions are therefore not the open question.
External connections are. The socket server's documentation says multiple
client connections are multiplexed over PGlite's single connection and that
not all use cases are guaranteed to work. QGIS opens several. Nobody had
reported connecting QGIS to it; step 0 in §12 has, and found where that
multiplexing bites.

Even with native PostGIS, QGIS is the first tested client. ArcGIS Pro's query
layers and their database, version and type requirements need their own
certification.

Do not expose or share the browser's IndexedDB directory with the agent. The
browser and the companion keep independent local copies of the same server
data, each with its own cursor and lifecycle.

## 2. What already exists

Nearly everything the companion needs is in the repository, because the
browser already is a synced PostgreSQL/PostGIS replica of the user's data.

### Download

- **Authorized rows.**
  [`shapeDefinitions`](../backend/auth/shapeDefinitions.mjs#L53), with nested
  project, subproject and place role predicates. The agent uses these shapes
  unchanged; it does not approximate permissions.
- **The sync request gate.**
  [`/auth/electric/check`](../backend/auth/server.mjs#L339) verifies the JWT and
  passes the request to
  [`authorizeShapeRequest({ method, forwardedUri, userId })`](../backend/auth/shapeDefinitions.mjs#L776),
  which requires the table, the exact `where`, the caller parameter and the
  allowed columns to match a definition with the caller's own user id. Nothing
  in it is specific to a browser: an agent holding the user's token gets the
  same shapes. Narrowing the download to selected projects would need new
  server-side shapes — a later optimisation (§8), not a prerequisite.
- **Download orchestration.**
  [`startSyncing(userId: string)`](../src/modules/startSyncing.ts#L53) builds the
  shapes, refreshes the authorization per request and calls
  [`electric.syncShapesToTables`](../src/modules/startSyncing.ts#L248).
  Dependent shapes wait for the parent stage's local commit, in the order of
  [`dependencyLevels(db, tables)`](../src/modules/syncStages.ts#L16).
- **The destination.** [`@electric-sql/pglite-sync`](../package.json#L57) applies
  shapes to PGlite. The repository patches it after every install
  ([`scripts/patch-pglite-sync.mjs`](../scripts/patch-pglite-sync.mjs)):
  serialized batch applies, the initial commit only once every shape's
  snapshot marker has arrived, no offset persisted after a failed apply, and
  an explicit column list for bulk inserts.
- **Log replay.** Electric keeps a shape's whole log, so a new client replays
  rows that were deleted since. Three client-only mechanisms in `src/sql/`
  keep that from failing the apply:
  [`syncIgnoreDuplicateInsertTriggers.sql`](../src/sql/syncIgnoreDuplicateInsertTriggers.sql),
  [`syncReplaceStaleUniqueRows.sql`](../src/sql/syncReplaceStaleUniqueRows.sql)
  and [`syncParkOrphanedRows.sql`](../src/sql/syncParkOrphanedRows.sql).
- **A changed shape.** The service answers it with `must-refetch`, and
  pglite-sync replaces the table in one transaction. The clear is
  [`clearForRefetch(tx, table, schema = 'public')`](../src/modules/syncRefetch.ts#L29),
  which does not cascade to other tables
  ([hook](../src/modules/startSyncing.ts#L101)).
- **Schema and partial updates.**
  [`SqlInitializer`](../src/components/SqlInitializer.tsx) sets the browser
  database up from the mirrored SQL, and
  [`mapColumnsByTable`](../src/modules/mapColumns.ts#L13) keeps the keys a change
  actually delivered — an absent field is not SQL NULL.

### Write

- **Geometries.**
  [`import_own_geometries(p_table, p_rows, p_mode)`](../backend/db/init/23_importOwnGeometries.sql#L2)
  is the server's write path for the geometry of existing projects, places,
  actions and checks: geometries keyed by UUID, `append` or `replace`, the
  objects locked in UUID order, write permission checked on each
  (`user_can_design_project`, `user_can_write_subproject`,
  `user_can_write_place`), the geometry validated as WGS 84, one transaction
  per call. It is granted to `app_user` only. The web app calls it through
  [`importOwnGeometries`](../src/modules/importOwnGeometries.ts#L12)
  ([`GeometryImport`](../src/components/shared/GeometryImport.tsx)).
  **This is the write path for GIS edits.**
- **Everything else.**
  [`apply_operations`](../backend/db/init/14_applyOperations.sql#L137) is the
  single write path for the web app's queued operations: one transaction per
  batch, one savepoint per operation and a status per operation (`applied`,
  `duplicate`, `no-row`, `permission`, `rejected`, `error`).
  [`executeOperation`](../src/modules/executeOperation.ts#L14) is the
  per-operation fallback. The first version needs neither; they are the model
  if more than geometries becomes editable (§9).
- **Conflict model.** Both paths filter an update by row id and set
  `updated_at` from the client
  ([`executeOperation`](../src/modules/executeOperation.ts#L98)): the later
  write wins and every version is in the history tables. The companion starts
  with the same model (§9).

### GIS presentation

- [`ownProperties({ table, baseColumns, fields })`](../backend/auth/oapifProperties.mjs#L86)
  allocates property and label names, and
  [`geometryOf(source)`](../backend/auth/oapifCore.mjs#L305) unwraps homogeneous
  geometry collections — for the OGC service. Reuse the naming, label and
  geometry rules for the `gis` views, without the publication-based
  authorization.
- [`exportOwnGeometries`](../src/modules/exportOwnGeometries.ts#L86) writes
  GeoPackage, GeoJSON, CSV and KML with the UUID column. With the import
  above, the manual round trip — export, edit in QGIS, import — works today
  and satisfies requirement 2 (§11).

The sync code is coupled to Jotai, browser workers and PGlite. Extract a few
tested, environment-independent helpers when the agent needs them: shape
construction, stage order, the schema setup. Do not replace the web app's
database calls with a universal database abstraction first.

## 3. Proposed architecture

```text
Existing central PostgreSQL/PostGIS
             |
          Electric
             |
Existing auth backend (shapes unchanged) + desktop sign-in
             |
       HTTPS, outbound only
             |
PS sync agent — TypeScript, Node, one per OS user
       |                 |
       |                 +-- Electron window (local authenticated IPC)
       |
local PostgreSQL/PostGIS — PGlite, inside the agent
       +-- public:    the synced rows, as the browser keeps them
       +-- gis:       typed views with the fields as columns; the editable
       |              ones record edits, and field_columns says which is which
       +-- ps_gis:    the outbox of geometry edits, the views they read, the guard
       +-- workspace: the user's own tables and analyses
             |
  PostgreSQL wire protocol on loopback
             |
QGIS / SQL / compatible GIS
```

`workspace` is a proposed name. `gis` and `ps_gis` exist since phase A;
[companion/README.md](../companion/README.md) has what they hold.

Only the central service produces shared authoritative data; the local
database is an authorized replica, not a second backend. Do not install local
Electric, PostgREST, better-auth or the development Compose stack on a
workstation.

### Scope of the first useful version

One signed-in user per local profile. The agent syncs the shapes the user's
browser syncs, and the user edits the geometries the geometry import supports:
places first, then actions, checks and the project area through the same path.
Observations and uploaded layers are read-only for now.

The `gis` schema exposes none of the authentication, session or
account-secret tables. File metadata is not a promise that file contents are
offline; third-party spatial data has its own licensing and download policy.

## 4. Synchronization

### With PGlite as the destination

The agent sets its local database up the way the browser does — the mirrored
SQL through the shared schema setup, then `pglite-sync` with the repository's
patches, the stage order and the three log-replay mechanisms — and points it
at the same shapes. The durable-apply problems are solved there and covered by
the existing tests (`tests/startSyncing.test.ts`, `tests/syncRefetch.test.ts`,
`e2e/offline-sync.spec.ts`, `e2e/sync-shape-change.spec.ts`).

Step 0 established the following (§12):

- **One connection, shared: the agent needs a gate.** QGIS reads through a
  cursor in a read-only transaction, on a connection of its own per read. A
  statement the agent runs through PGlite's JavaScript API does not go through
  the socket server's queue: it runs inside whatever transaction is open. A
  sync apply then fails with `cannot execute INSERT in a read-only
transaction`, its rollback destroys QGIS's cursor (a read with no rows and
  no error), and an edit a client made in between is lost. So every write of
  the agent goes through a gate: its transaction waits until no statement is
  running and no transaction is open, and the statements of other clients wait
  meanwhile — except those of the connection whose transaction is open, so
  that it can end. The gate is `companion/src/agent/gate.ts` since phase A
  (§12); it uses the socket package's internals, so every upgrade of the
  package has to pass `companion/test/gate.test.ts`, which runs real
  connections.
- **One transaction at a time: two limits stay.** While a read is open, every
  other connection waits — for milliseconds when a layer is drawn or edited,
  for as long as the attribute table of a large layer loads. A read nested in
  another read hangs, as some tools and scripts do. Say so in the user docs,
  and decide with the pilot whether they matter.
- **Connections.** The socket package allows one connection by default and
  answers a second with a line of text; QGIS opens several. Set the limit.
- **No roles to grant.** PGlite has one user, and the socket server binds no
  login to a role. So a trigger on every table a shape delivers refuses a
  direct write from anything but the sync (`ps_gis.refuse_direct_write`,
  phase A), and QGIS gets the `gis` views.
- **No TLS on the socket.** Irrelevant on loopback; a `psql` with its default
  setting connects.
- **The store on disk** is the agent's to protect: 185 MB for the dev data, of
  it 97 MB write-ahead log. A reset of it is a new download for synced rows,
  but pending edits are user data: export them first (§10).

**A row that leaves the user's reach goes with the sync** — since 2026-12-05,
in the browser and in the agent, in one code
([`src/modules/syncMoveOuts.ts`](../src/modules/syncMoveOuts.ts), mirrored into
the companion). Electric reports a row that leaves one of the app's shapes —
deleted on the server, moved out of reach, a role revoked — as a `move-out`
event without a key; every one of the 69 shapes selects through subqueries,
67 through one and `users` and `accounts` through two or three branches; and
pglite-sync applied no message without a key. Until then such a row stayed
for good, in the browser too, and the web app and the agent asked the server
for the ids its shapes cover (`sync_scope()`) and deleted the local projects,
subprojects and places outside them. The service tells all there is to know,
and that is what the sync keeps now: every change of a row carries the row's
tags — one per condition of the shape's where and the group through which
the row satisfies it — and the event names the tag that went. The tags are
kept in `ps_sync.shape_tags`, written in the transaction that applies the row
they came with. A row left without a tag is deleted in the library's next
commit, after what the library held back, with the referential triggers
suspended: the server did not delete it, and rows still in reach may refer to
it. A row that lost one role and keeps another stays. Two hooks hand the
patch of the library the batch on arrival and the commit's transaction
([`scripts/patch-pglite-sync.mjs`](../scripts/patch-pglite-sync.mjs)). Measured
against the dev stack on the final code: a rename arrives at once, a place
deleted on the server is gone in 202 ms, one moved out of reach in 102 ms,
and a revoked role takes the place, its subproject, its project and the role
rows in 102 ms. A local database from before the tags is read anew, once —
its rows have tags it can never learn —; nothing on the server changes. The
reconciliations
([`src/components/SyncScopeReconciler.tsx`](../src/components/SyncScopeReconciler.tsx),
`companion/src/agent/scope.ts`) stay as the safety net, five seconds after
the sync has settled and then every ten minutes, and hand what they prune to
the sync, which forgets it with its tags.

### Native destination: the durable apply contract (not built)

The owner chose PGlite after step 0 (§12), so this is not built. It stays for
the day a workload outgrows it. A native destination has none of the browser's
machinery. For each supported stream it must:

1. Identify the stream by environment, user, scope, profile and schema
   version, table and shape-definition fingerprint.
2. Persist handle and offset in the same local transaction as the changes
   they acknowledge. A crash must never advance the cursor past rows that did
   not commit.
3. Apply changes in order and make replay idempotent. Treat insert, partial
   update, delete and snapshot or control messages separately. A field absent
   from an update must keep its current value.
4. Use bounded batches and backpressure, not an unbounded in-memory copy of
   the dataset. Bulk-load initial data into staging, then build indexes and
   analyze.
5. On `must-refetch` or an expired handle, stage a replacement and publish it
   transactionally. Keep the prior dataset readable during a normal refresh.
   Do not clear the live tables first or advance failed offsets. Preserve
   stable table and view identities and dependent workspace objects; do not
   use `DROP … CASCADE` as a refresh mechanism.
6. Serialize writers per profile with an explicit lock. A UI restart must not
   launch a second agent over the same database.
7. Expose received, applied and ready separately. Advance "last synchronized"
   only after commit. An unknown decoding or SQL error stops the affected
   stream with a visible diagnosis, not a success-shaped fallback.

Recreate what the browser gets from `src/sql/`: tolerate the insert of a row
that already exists, replace a stale row that holds a unique key another row
holds now, and do not reject a child whose parent has not arrived yet. Omitting
foreign keys covers only the last of the three.

Define a versioned projection of the shared domain schema. Preserve UUIDs,
types, JSONB and native PostGIS geometry; include primary keys and useful
spatial and query indexes; reuse the canonical schema metadata and selected
SQL expressions. Do **not** execute the complete backend init chain: it
contains auth, seeding, history, permissions and business triggers that have
no place in a download cache, and server write triggers must not generate
labels or downstream rows while a download is replayed. Prefer no cross-table
cascading foreign keys or business triggers: streams arrive in different
orders, and readiness and integrity belong in explicit checks rather than in
deleting children or rejecting a valid download. Locally derived or generated
columns need an explicit expression or supplied value; an omitted sync column
must not silently become a plausible default.

A useful initial readiness boundary is a dataset generation: all required
tables have applied their initial snapshots and the required relationships
pass validation before the `gis` views are enabled.

**Neither destination promises globally transaction-consistent live joins.**
Different shapes catch up at different times. Audit-grade, point-in-time
cross-table reporting needs an explicitly coordinated snapshot or export
contract. With the native destination, test the installed Electric version's
actual control-message and transaction semantics.

### What the user sees

| Event                   | Before                                  | During                                                                                     | After                                                                                                    |
| ----------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| First download          | Database exists, GIS dataset not ready. | Staging rows, visible progress and errors.                                                 | GIS views enabled after committed readiness checks.                                                      |
| Network loss            | Dataset ready, cursor saved.            | Data stays queryable; the UI shows offline and the last successful apply.                  | Reconnect resumes or replaces the snapshot; the status follows the commit.                               |
| Geometry edit           | Layer loaded from a typed view.         | QGIS shows the edit at once; the row is marked pending.                                    | Sent through `import_own_geometries`: accepted, refused with a reason, or still pending offline (§9).    |
| Schema or shape refresh | Last compatible dataset available.      | Replacement prepared without blanking layers.                                              | Views point at the committed result; a failure leaves an explicit stale or error state.                  |
| Authorization loss      | Previously downloaded data may exist.   | On detection, the affected local GIS access is denied and that scope reconciled or purged. | Only permitted data remains accessible through the managed interface. Offline copies cannot be recalled. |

Authorization loss is deliberately **not** treated like an ordinary refresh
where old readable data can remain indefinitely.

## 5. Make the database pleasant to use from GIS

Connecting to raw tables is useful for SQL users, but not a complete GIS
experience. PS stores every geometry column as
[`geometry(GeometryCollection, 4326)`](../backend/db/init/04_createTables.sql#L759)
and its configurable fields in JSONB.

Provide a generated, versioned `gis` schema:

- Typed point, line and polygon views with readable names and the original
  UUIDs. _Changed in phase B, part 3 (2026-12-05), by the owner's decision:_
  the names are for recognition, not for stability. A view is named for what
  it holds, and renamed when the app renames it — below.
- One view per **project, subproject, place level and geometry type**, so
  that a GIS user recognises their data at once — where one view per table
  and shape mixed every project and level, and one per project and level, as
  until 2026-12-07, mixed every subproject's: in apflora a subproject is a
  species. _Changed in phase B, part 3 (2026-12-05) to a project's level, and
  on 2026-12-07 to a subproject's, by the owner's decision._ For example, a
  species' places at a level, where they are polygons, derive
  `ST_Multi(ST_CollectionExtract(geometry, 3))` with an explicit 4326 type.
  One source UUID per row in each view; no ids invented from result
  ordering. The name is the project's, then the subproject's, then the
  level's as that project configured it, then the shape:
  `apflora_migrated_pulsatilla_vulgaris_sub_populations_points`, and for
  actions and checks the level's singular. The parts are cut to what a
  view's own ending leaves of 63 characters — beside `_points` a species'
  name whole, beside `_checks_polygons` cut: no view is cut further than its
  ending forces. A view exists only where rows are: made when the first row
  of that project, subproject, level and shape arrives, and kept while the
  level is configured and the subproject is there, or carried by any row —
  a subproject the sync takes away takes its layers with it. The rule for
  names lives once, in the database (`ps_gis.layer`,
  `companion/src/agent/sql/gis-schema.sql`): the level's name in English
  first, then German, French, Italian; lower case ASCII; `_2` where two
  layers read alike. A project, a subproject or a level renamed in the app
  renames its views in the sync's next round — a GIS project saved with the
  old name shows that layer as missing until it is added anew. That price
  was the owner's to choose, and was chosen. With a layer per subproject
  there are many views, and the round that brings them in line asks first
  whether anything changed (§12, part 4, 7 December 2026).
- The configurable fields as typed columns, with the parent and subproject
  labels (phase A). One column per field of places, actions and checks that is
  not obsolete: `f_` and the field's name, typed by the field's type —
  `integer`, `numeric`, `boolean`, `date`, `text` — and made from the field
  definitions the sync delivered, so they follow the app
  (`companion/src/agent/fieldViews.ts`). A field gained is a column appended,
  so a saved GIS project keeps working; a field gone, or one that changed its
  type, rebuilds the view. Where fields of one name differ in type — another
  project, another place level — the column is text. PS makes a list value's
  label from its value, so there is no second column for the label, and a
  multi-select is its values joined with commas. `gis.field_columns` says
  which column of which view is which field. Not built: a column name that
  outlives a renamed field.
- Canonical WGS 84 geometry; QGIS reprojects for display. Offer a transformed,
  indexed LV95 view only when a workload needs it. Never relabel coordinates
  with `ST_SetSRID` instead of transforming them.
- GiST indexes on the stored geometry. Check the query plans of the views;
  materialize and index a projection only when necessary.
- Connection details with host, persistent port, database, key column and
  geometry column, plus the read-only user where there is one (§7).
  Optionally generate a QGIS project with layers and styles; never embed the
  sign-in token in it.

Illustrative connection: `127.0.0.1:55432`. Allocate and persist an available
port rather than assuming 55432 is free or replacing an existing PostgreSQL
installation.

The editable views are described in §9.

Users can read the permitted tables and views, join them, export them, and
write analytical results to `workspace`. Their own tables are **not**
uploaded and are **not** disposable cache. Reset, update and uninstall
workflows preserve them or back them up explicitly.

## 6. Desktop application and background lifecycle

### Framework: Electron

- **The agent is TypeScript**, because the sync code is. With PGlite as the
  local database it must run in a Node process anyway. Electron provides that
  process itself: one runtime and language, a mature packaging toolchain
  (`electron-builder`), signed updates (`electron-updater`) and a tray.
- **Tauri would ship two runtimes.** It needs the agent as a Node sidecar
  binary for every platform and architecture
  ([sidecar](https://v2.tauri.app/develop/sidecar/)), and adds a Rust
  toolchain. Its real advantage would be an agent rewritten in Rust, which
  would redo the sync logic in another language.
- **This is not the web app.** [dev-documentation.md](../dev-documentation.md)
  names Tauri for wrapping the web app as a desktop app. The companion is a
  separate, small window; that advice does not apply to it.
- **The agent stays runnable without the window** — the same package in a
  headless mode — so it can run as a background service.

Use a small bundled window, not the web application with filesystem
privileges.

### Process layout

The agent runs in its own Node process: a child of the Electron app while the
window exists, and the platform's service mechanism otherwise. It alone opens
the local database and listens on loopback. The window is a client of the
agent's small local protocol and holds no database access.

As built in phase B, part 1: the agent is a child of the Electron main
process, started with a channel, and the window is not its client directly —
it reaches the main process, which speaks the protocol to the agent. Four
commands exist: `status`, `pause`, `resume` and `stop`. Pausing is not
stopping: the database and the socket stay, so a GIS keeps its connection
(§12, "State of phase B").

As built in phase B, part 2: the agent also asks — for the session, and for a
token — and the main process answers from the device credential it holds. The
agent keeps the hour's access token and nothing else (§8).

As built in phase B, part 3: six commands exist — `status`, `pause`, `resume`,
`stop`, `overview` and `discardEdits` — and the main process starts the agent
once more, with a flag, where the window is to show or remove what a data
directory holds and no agent serves it. The window reaches the main process
through thirteen calls, and keeps one thing of its own between its starts —
whether the way from QGIS stands open — in the storage a window has (§12,
"State of phase B, part 3").

### Responsibilities

The window offers:

1. Sign in through the system browser; see the projects being synced and an
   estimated download size where available.
2. Start and pause syncing; per-dataset progress, last applied time, offline
   state, storage use, pending and refused edits, and actionable failures.
3. Connection details; open a generated QGIS project if supported.
4. Startup, updates, diagnostics, backups, sign-out and deliberate removal of
   local data.

For the pilot, a tray application that keeps running after its window closes
is enough. For dependable synchronization independent of the window, install
an **opt-in per-user agent** with the platform's lifecycle facilities:
Windows user startup or task, macOS LaunchAgent, Linux systemd user service or
an equivalent.

Closing the window, pausing sync and stopping the local database are different
actions. QGIS must not lose its connection because the window was closed. A
machine cannot sync while asleep; reconnect and token renewal must work after
wake and network changes. Sync while logged out of the OS is a separate
managed-service requirement, not a first-release promise.

Use local IPC with OS-user permissions and a narrow command allowlist. Do not
expose an unauthenticated HTTP control server or arbitrary shell execution to
the renderer. Electron's
[security recommendations](https://www.electronjs.org/docs/latest/tutorial/security)
apply: sandbox and context isolation, no Node integration in the window,
constrained IPC, signed updates and prompt dependency maintenance.

## 7. How the database is provided

| Option                                                | Strengths                                                                                                | Costs                                                                                                                                      | Role                                                                    |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| PGlite inside the agent                               | Nothing to install: no VM, no administrator rights. The browser's database, schema and sync destination. | An open read blocks the other connections, a nested read hangs (§4). The socket package is young (0.3.1), and the gate uses its internals. | **Chosen** by the owner (2026-12-04), with the gate.                    |
| Native PostgreSQL + PostGIS, bundled by the installer | A real server: concurrent sessions, roles, ordinary administration.                                      | Building or sourcing, signing and updating PostgreSQL, PostGIS, GEOS and PROJ per OS and architecture; a sync destination written for it.  | Not built. The way when a workload outgrows PGlite.                     |
| Existing Podman or Docker                             | Familiar where it already exists.                                                                        | A Linux VM on Windows and macOS; virtualization is often locked on managed laptops; Docker Desktop's licence in larger organizations.      | Optional, for those who have it.                                        |
| PostgreSQL provided by IT                             | No second database for the organization.                                                                 | Version, extensions, credentials and lifecycle are IT's.                                                                                   | Advanced path, and the way to one instance for several GIS users (§11). |

The container option was the first version of this proposal's preference. It
fails requirement 3: [Podman's documentation](https://docs.podman.io/en/latest/markdown/podman-machine.1.html)
confirms that macOS and Windows need a VM; only Linux runs containers
directly. Windows virtualization and WSL policies, corporate proxies, offline
installation and Apple Silicon images all become installation problems on the
two systems most users have. [Docker Desktop's licensing](https://docs.docker.com/subscription-billing/desktop-license/)
requires paid subscriptions for government entities and professional use in
larger organizations, which is relevant to prospective conservation clients.

Bundled native binaries are not built, and they would be the project's to
own: PostGIS is GPL-licensed and PS is ISC-licensed, so check what bundling
means before shipping binaries.

For the advanced paths the application can guide installation and, with
explicit approval, invoke an approved installer. It must not silently install
a privileged runtime, accept a licence on the user's behalf, alter
virtualization settings or take ownership of unrelated containers.

For a native database the companion would manage — none is, with PGlite:

- Own only clearly named profile resources and a persistent data volume.
- Pin and verify a multi-architecture image or binary set; validate every
  supported architecture.
- Select a tested PostgreSQL/PostGIS version independently of PGlite's
  internal PostgreSQL version.
- Bind only to loopback, IPv6 included, with password authentication where
  the server supports it — never a trust rule or a LAN-wide port.
- Keep the GIS login read-only over synced data where roles exist. Give
  schema changes, sync apply and workspace writes their own minimal
  privileges.
- Detect disk exhaustion and failed startup explicitly. Never recover by
  deleting a data volume automatically.

Support one way of providing the database well before building a
Docker/Podman/native management framework.

## 8. Authentication, authorization and local-data responsibility

### Reading uses the user's shapes

The agent requests the browser's shapes with the user's `app_user` token
through `/auth/electric/check`. The server constructs nothing from the
desktop, and the rows are the browser's rows by construction. Until the
shapes change, there is nothing to keep in parity.

### Editing uses the user's write rules

The agent sends geometry edits to `import_own_geometries` with the same token.
The function takes the user from that token: it checks the write permission of
every object and refuses a missing or non-writable one with `42501`. Its
updates pass through the table's own triggers, the history trigger included.
No project service credential is involved, and no database password leaves
the server.

### Desktop sign-in

The one server addition. Add a desktop authorization flow on the existing user
identity, following the external-browser pattern of
[RFC 8252](https://datatracker.ietf.org/doc/html/rfc8252): authorization code
with PKCE and state, a registered or validated loopback callback, and no
embedded client secret. Whether to build it on a suitable better-auth plugin
or as a small dedicated flow is a prototype decision; the current
session-and-token endpoint
([`/auth/postgrest-token`](../backend/auth/server.mjs#L368),
[`signPostgrestToken`](../backend/auth/postgrestToken.mjs#L44), 3,600 seconds)
must not be assumed to provide it. Step 0 confirmed it: a script's sign-in
needs an `Origin` header the auth server trusts, and the endpoint reads the
session cookie only — a bearer session token gets a 401.

Because the agent writes, its refresh credential is as powerful as a signed-in
browser session. Store a revocable, device-specific one in the OS credential
store and keep the short-lived access token in the agent — not in the window,
the database, the logs or a QGIS project. Support device revocation, rotation
and reauthentication. Where secure credential storage is unavailable, say so
instead of writing plaintext secrets.

As built in phase B, part 2: a small dedicated flow on the auth server
(`backend/auth/desktopSignIn.mjs`) — better-auth has no authorization server
to build on — and the Electron main process is what stands before the
operating system's key, as only it can be: it keeps the device credential,
and the agent asks it for the session and for tokens. Three things were
decided with the owner on the way. Where the desktop has no secure store, the
companion is signed in for the session only, and says so. Signing out keeps
the local database: its removal is a separate action, which comes with part
3. And an account change on a data directory is refused rather than unwound —
the agent says whose data it holds and wipes nothing — until that removal
exists.

As built in part 3: that removal is the window's — asked about in the card,
refused while edits wait unless it is told to discard them, keeping the
sign-in, and working signed out. An account change is refused rather than
unwound all the same: the window names whose data the directory holds and
offers to remove it.

### Later: narrow the download on the server

Selecting projects to download less needs a versioned desktop profile in the
backend: the same role predicates plus approved project narrowing, table and
column allowlists, and the dependency closure. The server constructs the
shape; the desktop supplies identifiers, never SQL. A profile version also
lets an old desktop fail with "upgrade required" instead of applying
incompatible schema changes. Add parity tests against the browser scopes and
database policies when this step starts.

**Not built (2026-12-08).** Asked for, and put aside by the owner's answer:
the download is fast enough; what a topos manager needs is an easy way to
work with fewer of apflora's 600 species. That is the working set, in the
companion alone (§12, "State of phase C") — nothing on the server changes.
Found while reading up, for if the download is to be narrowed after all:

- The server's check of a shape (`/auth/electric/check`) compares a
  request's `where` with its shape definitions, word for word. It knows a
  token's user and no device: a narrowing per companion needs a selection
  kept on the server, and a device's claim in the token — today's token is
  the browser's.
- The 69 shape definitions are built in the backend from the scopes, with
  the dependency closure; narrowed ones would be built the same way, from
  the same 69. Stage 1 of the seven is seven global tables, and would not
  shorten at all.
- The companion takes its definitions from the repository's mirror
  (`companion/src/shared/`), not from the server. It would have to ask the
  server for them, and an old companion would have to fail with "upgrade
  required" rather than apply a narrower schema over wider data.
- On production: SQL by hand, authorized on its own, and a deploy of the
  backend.

What it would buy is to be measured first — the time and the volume of a
companion's first sync.

### The unavoidable offline boundary

A person who receives a local database can copy it. Neither a read-only role
nor triggers stop the machine's administrator from extracting downloaded data.
Revocation can stop new downloads and prompt cleanup when the agent
reconnects; it cannot erase prior exports, backups or a machine kept offline.

Offer encrypted-disk guidance and organization-approved device policies. Do
not describe a timed application lock as guaranteed revocation.

### Account change and sign-out

On an account change, disconnect the managed GIS access and terminate its
sessions first, then remove the previous identity's mirror, pending edits and
credentials before enabling the new identity. Never keep two users' data in
one cache or expose one profile's workspace through another profile's GIS
login. On sign-out, make data removal and the separate backup of `workspace`
and pending edits explicit; ordinary file deletion is not forensic secure
erasure.

## 9. Editing geometries from GIS

Requirement 1. The first contract is deliberately small: **geometries only**,
on the tables `import_own_geometries` supports. Attribute edits, inserts and
deletes are refused with a readable message that says where they are made, in
promote-species.app (phase A); they are a later step.

### The editable views

One typed view per project, subproject, place level and geometry type (§5),
for example `gis.apflora_migrated_pulsatilla_vulgaris_populations_polygons`:

- The row's UUID as key, the typed geometry, `updated_at`, the labels a GIS
  user needs (project, subproject, parent place), the fields as typed columns
  (§5) and an `edit_state` column: `pending`, `sent`, or `rejected`.
- The geometry is the pending edit's where there is one, otherwise the synced
  row's: `COALESCE(edit.geometry, ST_Multi(ST_CollectionExtract(p.geometry, 3)))`.
- `edit_state` is `pending` while an edit waits.

### The triggers

QGIS can edit a view that has `INSTEAD OF` triggers and a key column — step 0
and phase A tested it with QGIS 3.40. The triggers are the guard, because a
view cannot tell QGIS that only one column is editable:

- `INSTEAD OF UPDATE` refuses any change to a column other than the geometry,
  and says where it belongs: "From a GIS only the geometry is edited: change
  other attributes in promote-species.app. Changed here: `f_nr`." Otherwise it
  writes the edit to `ps_gis.geometry_edits` (table, row id, geometry, the
  synced row's `updated_at` as base version, time, state).
- `INSTEAD OF INSERT` and `INSTEAD OF DELETE` refuse, with the table's name:
  "Places are not created from a GIS: create them in promote-species.app." and
  "Places are not deleted from a GIS: delete them in promote-species.app."

QGIS shows the edit at once; no server is involved yet.

**Direct writes.** PGlite has no roles (§4), so nothing keeps a GIS from naming
a synced table in `public`. A trigger on every table a shape delivers refuses
an insert, update or delete there: "`places` is a synced copy that only the
sync writes. Edit geometries through the gis views; change anything else in
promote-species.app." The sync announces itself with
`SET LOCAL electric.syncing = true`, and passes; so does the scope
reconciliation of §4.

### Sending

The agent sends pending edits to `import_own_geometries` with `p_mode :=
'replace'` and the geometries keyed by UUID. One call is one transaction, and
one unwritable object fails the whole call, so it sends in groups and retries
a failed group row by row to isolate the refusal.

### Outcomes

- **Sent.** The server's row arrives through the sync, the view shows the
  authoritative geometry, and the edit row is removed.
- **Refused** — `42501` for a missing or non-writable object, an error for an
  invalid geometry. The view shows the authoritative geometry again; the edit
  row stays as `rejected` with the server's message, for inspection and
  export.
- **Unreachable or token expired.** The edit stays `pending` and is retried.

A pending edit always wins in the view over the synced row, so a server change
to the same row never overwrites local work. The user sees that the row
changed on the server.

### Conflicts

The first version has the web app's model: the later write wins, and both
versions are in the history tables. It does not detect that someone else
changed the geometry between the user loading the layer and saving. That is
consistent with the app today, and it is the honest limit of the first
release.

The improvement is a compare-and-swap in `import_own_geometries`: refuse when
the row's `updated_at` differs from the base version recorded with the edit.
Two things to settle first:

- QGIS sends only the key with an `UPDATE`, so the base version can be
  captured when the edit is saved, not when the row was loaded. The check
  compares against the last synced version, which closes most of the gap; a
  plugin or an explicit checkout would close the rest.
- The web app has no such check either; add it for both or document the
  difference.

Start with places, one layer and small numbers of edits. Unlimited bulk edits
are not a first-release promise. Show `pending`, `sent` and `refused` clearly
in the UI, and keep refused work for export rather than dropping it.

Example: a user moves a place in QGIS while offline. The edit row is written
at once. On reconnect, the server accepts it against the user's roles or
refuses it with `42501`. The authoritative row arriving through the sync
completes the edit.

## 10. Updates, recovery and operations

Maintain an explicit compatibility contract between companion version, server
shape definitions and local schema. Use additive migrations and stable view
identifiers so saved QGIS projects keep working. Treat a field's type or
removal, and a label or geometry contract change, as a real schema migration.

Separate:

- **Application updates:** signed installers and updates from the releases
  (§14); never restart an active database without warning.
- **Schema updates:** migration or shadow-generation rebuild of the cache,
  with visible progress and a tested failure path.
- **PostgreSQL major updates** (native fallback only; with PGlite the
  PostgreSQL version is PGlite's and arrives with an application update):
  a deliberate `pg_upgrade` or dump-restore, or a rebuild of the disposable
  cache. Never point a new major at an old data directory and hope it opens.
- **User data recovery:** back up `workspace` and pending or refused edits
  before any destructive recovery. A new download does not recover local
  analytical work.

Diagnostics report versions, dataset sizes, committed cursors, last
successful apply and categorized errors — without tokens, private row contents
or coordinates. Bound logs, retries, database storage and staging growth.
Leave uninstalling a runtime to its owner; remove only what the companion
owns, with data-retention choices.

The central service gets more shape consumers, bandwidth and initial
downloads. Benchmark it and support throttling rather than treating every
desktop as free infrastructure.

## 11. Alternatives and why they are not the default

- **Editing through the OGC API – Features service.** Rejected by
  requirement 2: it authenticates a project's service credential, not the
  signed-in user, and its row filter is a publication's, not the user's
  scope. Keep offering it for online viewing of published layers.
- **The manual round trip, available today.** Export geometries to
  GeoPackage, edit in QGIS, import them back through the geometry import. It
  satisfies requirement 2 and needs no new software, but it is a snapshot per
  export with no live sync and no SQL. Worth pointing users to meanwhile; the
  companion removes its manual steps.
- **GeoPackage in general.** Best for a portable snapshot and local GIS
  analysis; much cheaper than a mirror, but not synchronized.
- **Scheduled full or differential API export.** Potentially simpler if daily
  freshness is enough. It needs a correct deletion and snapshot contract; an
  `updated_at` filter alone misses deleted rows.
- **Direct central PostgreSQL access.** Avoids local sync but fails
  requirement 2 with its own database accounts, and the local requirement.
  Do not expose the production database to solve a desktop UI problem.
- **Logical replication to every laptop.** Native transport, but not a
  substitute for application roles and Electric shapes: publication filters
  are not per-user authorization, and credentials, WAL retention for offline
  subscribers, schema management and write-back remain open.
- **An organization-wide instance.** The same agent could later feed one
  IT-managed PostGIS instance for several GIS users, each with their own PS
  login. That needs a service identity and a local per-user access policy;
  do not share one person's mirror as an office server.

## 12. Delivery plan, estimates and acceptance gates

The sizes are rough, for one developer working with AI agents, in the style
of the [OGC proposal](ogc-api-features-proposal.md). Step 0 corrects them.
They are not commitments.

### Step 0: QGIS against PGlite's socket server (1–2 days)

A scratch package of its own, so the app's manifests stay untouched until the
decision. A Node script creates a PGlite database on disk with PostGIS, starts
`PGLiteSocketServer` on loopback, loads a few of the dev preview user's shapes
through `pglite-sync` (copied by hand from `shapeDefinitions`, with a token
obtained the way the browser obtains one), and creates one typed view with an
`INSTEAD OF` trigger writing to a local table. Then, in QGIS (installed on
the development machine):

- The view is listed as a typed layer with its UUID as key; it renders, and
  the attribute table and identify work.
- Several connections at once — a project with several layers — give correct
  results and no protocol errors; check QGIS's message log.
- Editing: toggle, move and reshape features, save; the local table has the
  rows and QGIS shows them.
- While QGIS is connected, an edit made in the web app arrives through the
  sync without interleaving, and the view shows it after a refresh.
- Kill and restart the script: offsets and data agree, and QGIS reconnects.
- Recorded: connect time, render time for a few thousand features, and the
  time from a web-app edit to the local row.

**Decision:** if all of the above pass and the latency is acceptable on pilot
hardware, PGlite is the local database. A structural failure — QGIS cannot
use the connection, sessions disturb each other's transactions, synced tables
cannot be protected, or it is too slow — means the native fallback of §4 and
§7.

### Result of step 0 (2026-12-04)

Run in [`spike/postgis-socket/`](../spike/postgis-socket/README.md), with QGIS
3.40's real provider driven without a window, against the dev stack as the dev
preview user. The README has every check and number.

Passed:

- The agent gets the browser's 69 shapes through the proxy's check with the
  user's token: 6.7 s for the first sync of the dev data, 1.5 s to ready on an
  existing database.
- QGIS loads the typed view as a multi-point layer in EPSG:4326, reads all
  1,455 places in 17 ms, renders in 30 ms, and reports the view as editable.
- QGIS moves a place and saves in under 25 ms. Attribute changes, deletes and
  inserts through the view are refused with a readable message.
- The edit goes through `import_own_geometries` with the user's token, and the
  server's row arrives while QGIS is connected: 2.5 s, because the agent looks
  every two seconds.

Failed, and what it took:

- **The agent's statements ran inside QGIS's transactions** (§4). In one
  stress run with 12 server-side changes arriving, 6 QGIS reads came back
  without rows and 5 sync applies failed; an edit a client made while the
  agent held a transaction was lost. **The gate closes this:** the same run
  had 0 and 0, at the same speed, and the edit survived.
- **The socket package allows one connection by default** and cuts a second
  one off. The spike raises the limit; the agent must too.

Still failing, and no gate removes them — PGlite has one connection, so one
transaction at a time:

- while a read is open, every other connection waits: for milliseconds when a
  layer is drawn or edited, for as long as the attribute table of a large
  layer loads;
- a read nested in another read hangs, as some tools and scripts do.

**Decided by the owner, the same day: PGlite with the gate and the two
limits.** The rule above calls "sessions disturb each other's transactions" a
structural failure. That occurred, the gate removes its harmful form, and the
two limits remain — which the rule did not foresee, so the decision was the
owner's. The choice was between this, the native destination (§4, §7: no
limits; about 8–15 days more, and a database to build, sign and update for
every system), and a time-boxed attempt at the socket's queue (merging the
clients' read-only transactions; not built, not tested; a fork of the
package's queue). The native destination is not built; whether the two limits
matter is what the pilot shows.

### A. Headless agent with editing, on the dev stack (8–10 days, PGlite)

| Part                                                                                             | Days |
| ------------------------------------------------------------------------------------------------ | ---- |
| Shape construction and stage order extracted from the web app                                    | 1.5  |
| Local database set up like the browser's: schema, `pglite-sync` with the patches, log-replay SQL | 1    |
| `gis` views: typed geometries, typed columns, labels, indexes                                    | 2    |
| Editable views, outbox, sending through `import_own_geometries`, outcomes                        | 2.5  |
| Agent lifecycle: single-instance lock, start and stop, resume, wipe on sign-out                  | 1    |
| Tests: Node PGlite units, a QGIS run-through, kill and restart                                   | 2    |

The code lives as §13 describes from the start: `companion/`, with the shared
files mirrored into it. The agent runs as a script against the dev stack, with
a token obtained by hand; synthetic or public fixtures, not private production
data. Prove initial load, change and delete propagation, durable resume after
disconnect, process kill and restart, geometry and partial-update correctness,
and the editing outcomes of §9.

The native destination, not built, would add about 8–15 days: 4–6 for the
destination of §4 and 4–9 to bundle and update the database for every OS.

**State of phase A (2026-12-05).** Built in `companion/` and working against
the dev stack, on PGlite — the decided destination.

- **The package of §13.** Own `package.json` and lockfile with the root's
  exact versions and override; its `postinstall` patches its own
  `node_modules` (the patch script takes the directory to patch).
  `companion/src/shared/` is mirrored by `npm run sync-sql` — the shape
  definitions, the whole of `src/sql/` and five sync modules —,
  `tests/companionParity.test.ts` runs in `npm run verify`, an ESLint rule
  holds the boundary, CI has a job for the package, and CLAUDE.md has the
  rule ("Desktop companion").
- **The web app's part:** the shape construction moved out of
  `startSyncing.ts` into `src/modules/syncShapes.ts`, tested, and the web app
  builds its shapes with it unchanged.
- **The agent** (`companion/src/agent/`): the browser's first run on disk;
  the browser's stages through the shared modules, subscribed anew with a
  growing pause when a stage did not apply in five minutes (offline at
  start); the gate; ten typed editable views — points, lines and polygons for
  places, actions and checks, and the project area — over one outbox, with
  one trigger function as the guard; every synced table read-only for a GIS;
  sending in groups of 50, a refused group again row by row; a
  single-instance lock; resume from the data on disk; a wipe on sign-out
  that asks about the edits not accepted yet.
- **The configurable fields as typed columns** (`fieldViews.ts`). The nine
  views for places, actions and checks are made from the field definitions
  the sync delivered, and made anew when these change — on every round of the
  agent, as §5 describes. With the dev data they carry 282 columns, 43 on a
  place. A column is read without a function call per field and row: the
  function that picks the value is inlined into the view's query. It was not
  at first — declared immutable while it uses a stable one — and reading the
  1455 places took 700 ms then, against 67 ms inlined.
- **Every synced table is read-only for a GIS.** A trigger on each of the 69
  tables a shape delivers refuses an insert, update or delete from anything
  but the sync, which announces itself with `electric.syncing` (§9, "Direct
  writes").
- **The refusals name the app.** A change to an attribute, an insert or a
  delete through a view says that it is made in promote-species.app (§9).
- **A row that leaves the user's reach leaves through the sync**
  (`syncMoveOuts.ts`, one code for the web app and the agent; §4). The plan
  above asks for delete propagation. The sync gave none: with `places`, a
  row deleted on the server arrived as a `move-out` event without a key and
  nothing else, and the row stayed — seen while the agent ran: its view kept
  a place that was deleted on the server. The service tells all there is to
  know, though: every change carries the row's tags, and the event names the
  one that went. The hooks keep them, and the library's patched commit takes
  the row out, after what the library held back. Measured against the dev
  stack with the final code: a place deleted on the server gone in 202 ms,
  its tags with it; one moved out of reach in 102 ms; a revoked role takes
  the place, its subproject, its project and the role rows in 102 ms; the
  agent started again on the same database, a departure after it in 102 ms;
  a new database holds nothing of a row deleted before its download, whose
  insert the shape's log still replays; two minutes over all 69 shapes with
  no sync error and every shape holding exactly as many tag entries as rows.
  The web app runs the same code: `e2e/offline-sync.spec.ts` has the case —
  a population deleted on the server and one whose role is revoked leave the
  browser's database without a reload —, and it passes against the dev stack.
  The reconciliations (`scope.ts`, `src/modules/reconcileSyncScope.ts`) stay
  as the safety net, five seconds after the sync has settled and then every
  ten minutes, and not while an edit waits for the server; they hand what
  they prune to the sync. A local database from before the tags is read anew,
  once — in the browser and in the agent, on dev and on production alike.
- **The gate is the spike's, with two fixes.** Each has a test that fails
  without it. (1) A statement of the connection that has just ended its
  transaction could still run inside the agent's next one: traced, it was
  answered as done within a millisecond and gone with the agent's rollback.
  (2) A statement held for a connection that went away ran afterwards and
  left a transaction open, behind which every client waited. The wait has no
  timeout: giving up after 30 s fails a sync apply, and the patched sync
  stops applying a stream whose apply has failed. A status shows the wait.
- **Tests: 68 in the package** — the first run, the views, their triggers and
  their typed columns on the real schema, every outcome of §9 against a fake
  server, the gate with real connections, the lock, the stage order, the
  scope reconciliation, and the rows that leave a shape: twelve against the
  real, patched library with a stand-in for the service (a departure behind
  a stream that stays behind, a row shown back before the commit, a shape
  read anew, the database closed and opened again). In the repository,
  eighteen on the hooks without the library, and a parity test that holds
  the installed library to the hooks the module hands it. Fifteen kinds of drift were each seen failing by name
  in the parity test: a drifted version, a first-run file missing, a shared
  file importing a package value or the web app, the agent importing the web
  app, a view joining an account table or another table outside the five it
  reads, the field query joining an account table or reading a column a shape
  withholds, the agent sending for a table the import does not accept or
  under another key, a synced table left writable, the agent reading a key
  the server's scope does not answer, asking for it at another address, the
  grant of it withdrawn on the server. The parity test reads what a view
  reads from the database's own record of it (`pg_depend`), not from the SQL
  text: the database keeps a definition in its own words, and the first
  version of the test passed on text it could not parse.
- **A run against the dev stack, with QGIS 3.40.15, on the final code:** from
  empty to every stage applied in 12.2 s, listening after 5.6 s; started again
  on the same data, listening after 1.3 s and every stage applied after 1.5
  s; QGIS's run-through passes in full, three times — 1455 places with their
  43 field columns read in 67 ms, four layers at once in 1.05 s without an
  empty read, a move saved in 26 ms and shown as pending at once, an
  attribute change and a delete refused, the server's row back in 2.9 s; each
  refusal, read through the socket, carries its message; a place created and
  changed on the server shows in the view after 183 ms and 442 ms, and one
  deleted on the server stayed until the reconciliation ten minutes later —
  that was before the sync took these rows itself (above); the first
  reconciliation after a start removed what earlier deletes had left — on a
  fresh download too, four places whose inserts the shape's log still held —
  and the local set then equalled the server's scope, id for id;
  SIGTERM ends the process in 110 ms; `--sign-out` removes the data
  directory; no sync error and no failed agent transaction in the logs; no
  client warning either, except fifteen about a 409 without a shape-handle
  header in the one run during which other clients subscribed to the same
  shapes — where they come from is not investigated. Earlier the same day,
  and unchanged since: an invalid geometry comes back `rejected` with the
  server's message; a second agent is refused; a hard kill is resumed from;
  the web app's `e2e/offline-sync.spec.ts` passes with the shape construction
  in its own module.

Not then: the sign-in was the dev stack's password sign-in — the desktop
sign-in came with phase B's second part (below).

### B. Electron pilot (12–15 days)

| Part                                                                       | Days |
| -------------------------------------------------------------------------- | ---- |
| Electron shell, tray, agent process, local protocol                        | 2    |
| Desktop sign-in (loopback, PKCE), device credential, token renewal         | 3    |
| Window: projects, status, connection details, pending and refused edits    | 2.5  |
| Installers for Windows, macOS and Linux; signing and notarization; updates | 4    |
| Hardening on clean machines                                                | 3    |

Hardening covers sleep and wake, blocked virtualization where a runtime is
optional, missing credential store, corporate proxy, port collision, full
disk, failed migration and account switch. Acceptance needs a clean-machine
install on every supported system and architecture, and the installer tested
by a non-developer GIS user. In total with steps 0 and A, roughly 21–27
working days to the pilot.

**State of phase B, part 1 (2026-12-05).** Built in `companion/src/main/`
and `companion/src/renderer/`, and working from the checkout against the dev
stack: the Electron shell, the tray, the agent in a process of its own, and
the local protocol. Not for users yet — it signs in as phase A does, and
there is no installer.

- **Three programs, one runtime.** The Electron main process holds no
  database: it starts the agent as a child with a channel, under Electron's
  own binary as Node (`ELECTRON_RUN_AS_NODE`). Electron 45.6.1 brings Node
  24.23, which strips types by default, so the agent runs from its files as
  the script does — nothing of it is bundled, and the script is unchanged.
  The whole suite of the package passes under that Node as under Node 26: 165
  tests. Only the main process, the preload and the window are bundled.
- **The local protocol** (`src/agent/protocol.ts`, `control.ts`): four
  commands over the channel — `status`, `pause`, `resume` and `stop` — each
  answered under its id; the status is pushed whenever it changed, and a
  `fatal` event precedes the death of a failed start, so the parent knows why
  and does not start the agent again. Nothing in a message is evaluated.
  Measured against the dev stack through the channel: a pause answered in
  10 ms, a resume with every stage applied again in under a second.
- **Pausing keeps the database served.** Paused, the agent unsubscribes the
  shapes and sends no edit; the database and the socket stay, so a GIS keeps
  its connection. Resuming subscribes anew — the library releases its
  per-table lock in `unsubscribe()`, read in its source. That is the
  distinction §6 asks for, between pausing and stopping.
- **The supervisor** (`src/main/supervisor.ts`). An agent that goes away
  unexpectedly is started again after 1, 2, 4, 8 and 16 s, then left alone;
  one that said why it dies, or could not be spawned, is not. A stop is asked
  for, then SIGTERM after 15 s, SIGKILL after 5 more. Its tests found two
  faults before anything ran outside them: a spawn failure counted as a death
  and was retried, and a stop while a restart was due let the timer start the
  agent anyway.
- **The window is sandboxed**, with context isolation and without Node. It
  reaches the main process through eight calls and nothing else
  (`preload.ts`; the allowlist is `bridge.ts`), each doing one fixed thing
  and none taking anything from the window but a number of log lines. The
  page's policy fetches nothing (`connect-src 'none'`); in development the
  reload server is allowed, and nothing else. One thing was learned: a
  sandboxed window takes no ESM preload (Electron's documentation), so the
  preload is built as CommonJS while the main process is ESM — the sandbox
  was not given up for the convenience.
- **What it shows.** The tray: show the window, the state, pause or resume,
  restart the agent, quit. The window (React, plain CSS, every word in one
  file): the state, and the agent's reason as a line of its own where there
  is one; the sync's progress, errors and the service when it was not
  reached; the last scope reconciliation; the edits; what a GIS connects
  with; the agent's last lines, following the newest. It pauses and resumes,
  restarts the agent and opens the data directory. Closing the window is not
  quitting.
- **The shell's check** (`npm run test:desktop`): Playwright on the built app
  against the dev stack, three runs over a data directory and a profile of
  their own, 38 s in all. From empty to "Up to date" and a GIS connected on
  the port the window shows; paused, with the GIS's connection still working;
  resumed; the window closed with the agent serving, and shown again; a quit
  that ends the agent and frees the lock. A start refused for want of a
  password, not tried again on its own, and once more when asked. One refused
  while another agent holds the data directory — the test itself does — and
  started anew once it lets go. The development mode (`npm run desktop`) was
  run by hand: served by the reload server under its policy, with no
  violation and no console error, and ended by an interrupt with the agent's
  lock released. A shell killed with SIGTERM: the agent ended and released
  the lock within half a second, on its channel closing.
- **QGIS's run-through passes in full against the agent the shell started**,
  over the default data directory: four layers at once in 1.1 s, a move saved
  in 23 ms and pending at once, the server's row back in 3.4 s, the place
  restored in 3.9 s; the agent still up to date afterwards, no edit left.
- **Boundaries, held twice.** ESLint: `src/main` imports nothing from outside
  `companion/src`, no database or sync package, and from the agent
  `protocol.ts` and `caddy.ts` only; `src/renderer` no Node, no Electron,
  React and nothing else, and from the main process values only from
  `state.ts` and `bridge.ts`. The parity test holds the same on the text,
  and that the bridge and its answers cover the allowlist whole. Each ESLint
  rule was seen failing on a file written to break it.
- **Found by the owner's eye (2026-12-07), on a Mac: the tray's rose stood
  nearly three times the menu bar's height.** The tray hands the system its
  64-pixel image; Linux's and Windows' trays scale that themselves, a Mac's
  menu bar draws it at its own size, in points. Since, a Mac is given the
  image at 16 points — a round item's weight next to the system's own —,
  with 32 pixels for a Retina display (`src/main/tray.ts`, `trayImage`):
  made under Electron on this machine and looked at in the pictures it
  gives, and a test holds the sizing. By the owner's eye with the next
  release still to see.
- **Not yet, and for part 4.** Chromium's sandbox. On the machine this was
  built on (Ubuntu 26.04, which denies unprivileged user namespaces) a
  checkout's Electron dies at start — `SIGTRAP` — because its sandbox helper
  is not setuid root; every run here was made with `--no-sandbox`, which is
  for development only. An installer's postinst makes the helper setuid root.
  The tray itself was not seen: it needs a host on the desktop, and its icon,
  tooltip and menu are the owner's to look at. Seen since, on the owner's
  desktop (KDE Plasma).

**State of phase B, part 2 (2026-12-05).** The desktop sign-in, built and
working from the checkout against the dev stack — on the auth server
(`backend/auth/desktopSignIn.mjs`), in the app (the settings card), and in
the companion (`src/main/vault.ts`, `src/main/identity.ts`). Not for users
yet: no installer.

- **The server's flow** is an authorization code with PKCE (S256) and state
  over loopback, with no client secret: `GET` and `POST
  /auth/desktop/authorize` (the consent page, and its answer), `POST
  /auth/desktop/token` (the code for the first token, the credential for
  every next one), `POST /auth/desktop/revoke`, and for the app's settings
  `GET /auth/desktop/devices` and `POST /auth/desktop/devices/:id/revoke`.
  The access token is the one the browser's requests carry
  (`signPostgrestToken`, an hour): nothing changes for PostgREST, Electric or
  the shapes. The flow is Express-free in `desktopSignInCore.mjs`, as the OGC
  service's is, so the tests run it against PGlite: 35 tests
  (`tests/desktopSignIn.test.ts`).
- **The device credential** is 32 random bytes, of which the server keeps a
  hash (`auth_desktop_devices`). Every refresh hands a new one, and the one
  before stays good for ten minutes: a companion that dies between issuing
  and storing asks again with it. Ninety days without a use end it; a
  password change ends the account's companions, by a trigger; the user ends
  it from the companion or from the app's settings. A code lives sixty
  seconds, hashed too.
- **The consent page** is a page of the auth server's own, as its error pages
  are: no script, a policy of `default-src 'none'`, Cancel first in the
  page's order, German, English, French or Italian by the browser's
  languages. The computer is named as it says it is, and the page says so.
  Its form carries the page's own secret, the code, which a page of another
  site cannot know; on top of that the answer is refused unless the browser
  says it comes from the page — by `Sec-Fetch-Site`, which every browser
  since 2023 sends and no page can bend, or, where a browser sends none, by
  the origin it names.
- **Found with a real browser, after the tests on requests had passed.** The
  consent page sent `Referrer-Policy: no-referrer` — and under it a browser
  names no origin for a form's POST, it says `null`, which the guard took for
  a foreign page: no browser could have answered it. The pages send the
  browser's own default instead. Then the answer came, a redirect to the
  companion — and Chromium blocked it, holding the form to `form-action
  'self'` on the way back too. The policy now names the one loopback this
  sign-in asked for, beside itself. Both are tests now.
- **A hole, found by hand.** A table applied by hand — as production's was,
  on 5 December 2026 — keeps the grant the API role gets on every new table,
  and a row written through PostgREST would be a credential its writer knows,
  for any account. The auth server withdraws the grant at its start, and the
  trigger function's public execute with it; the recipe for production
  withdraws both in the transaction that makes the table
  (dev-documentation.md, "The desktop companions' sign-in").
- **The app hands over.** Sent to the auth server by a companion that is not
  signed in, it takes the browser back to the consent page after the
  sign-in, and to no other address (`src/modules/whereNext.ts`). The settings
  list the account's companions — the name, the last use — and end one
  behind a confirmation (`e2e/desktopCompanions.spec.ts`). With a provider,
  the page put this app's origin in front of that address until 7 December
  2026 — found by the owner's hand on a Mac (below).
- **The main process is the vault.** Electron's `safeStorage` is an
  encryption, not a keychain: the credential lies in `credential.bin` under
  the user data, encrypted with the operating system's key, the user's alone
  to read. On this desktop Electron picks KWallet 6. On a Linux without a
  secret service the key would be the same on every computer: nothing is
  kept, the companion is signed in for the session only, and the window says
  so. The window gained two calls for it, Sign in and Sign out: ten now.
- **The agent keeps the hour's token and nothing else.** It asks the main
  process for the session and for tokens over the channel (`session`,
  `token`; thirty seconds for an answer), and gives up with `fatal` when the
  answer is that nobody is signed in. The supervisor's phase is then
  `signedOut`, and Sign in is the way on.
- **The data directory belongs to an account** (`owner.json`, written on the
  agent's first start): a companion signed in as someone else refuses it,
  says whose data it is, and wipes nothing.
- **The shell's check** (`npm run test:desktop`) plays the browser with
  requests: six runs over directories of their own, 1.2 minutes. Signed out
  at first, and no agent; signed in from the window, the agent up and a GIS
  connected; signed out, the agent ended and the companion gone from the
  account's list; the sign-in kept for the computer, back after a quit, gone
  once it was ended on the server; the session's only, nothing written; the
  data of another account refused; the directory held by another agent; a
  signed-out shell that ends on the signal a logout sends. The package's
  suite grew from 165 to 232 tests, and passes under Electron's Node too.
- **Seen once as a person makes it.** The shell as `npm run shell` starts it,
  a real Chromium where the default browser opens: the app's sign-in page,
  the German consent page, allowed, back on the companion's own address; the
  agent up; the credential in the desktop's KWallet (`v11`, the user's alone
  to read); back after a quit without a browser; signed out from the window,
  ended on the server, the database kept. Twenty-two checks. QGIS's
  run-through passes against that agent: four layers at once in 1.2 s, a
  move saved in 23 ms, the server's row back in 3.1 s.
- **Found by the owner's hand (2026-12-07), on a Mac and on Windows, from
  installed companions.** Signed out of the app in that browser, Google's
  button sent the auth server `callbackURL` with the app's origin in front
  of the consent page's address — `https://promote-species.apphttps://auth…`
  —, which it refuses: `Invalid callbackURL`. With a password the address
  passed as it was, and the shell's check plays the browser's part below the
  app's page: neither saw it. Since, both providers' buttons take the same
  decision as the page does after a sign-in (`addressOfNext`,
  `src/modules/whereNext.ts`): seen failing and passing in a real Chromium
  on the dev stack, and by request against the dev auth server. Deployed
  with the web app the same day, as 0.1.200, and seen there in a real
  Chromium as far as the providers' pages.
- **Found by the owner's hand (2026-12-07), right after: signed in on a
  Mac and on Windows — and no agent.** The Mac's log: `ENOENT … mkdir`,
  `'/Users/…/Library/Application%20Support/ps-companion/data'`. The agent
  handed PGlite its data directory as a `file://` address, and PGlite 0.6.1
  cuts the seven characters off and takes what remains for the path,
  decoding nothing: the space in "Application Support" stayed `%20`, and no
  directory of that name has a parent. On Linux the path is under
  `~/.local/share` — without a space on the owner's machine —, nor had any
  directory a check made, so nobody met it before an installed companion
  on a Mac; on Windows PGlite would take `/C:/…`, which Node resolves to
  `\C:\…` — a directory nobody made —, and the log the owner sent from
  there ends with the sign-in. Since, the path is given as it is
  (`src/agent/database.ts`). Two checks would have met it: the package's
  suite opens the agent's database in a directory with a space and finds
  it again, and every directory the shell's check makes holds one — each
  seen failing with the address form put back. With the fix, the shell's
  check passes, all ten runs; its pin of the companion's version, stale
  since the release, reads the package's since. Released as
  `companion-v0.1.1` the same day (part 4).
- **A third fault, from the same run: the shell did not end on SIGTERM** —
  the signal a logout sends — while no agent ran. The quit the system asks
  for is cancelled to end the agent first, and asked for again; with nothing
  to end that happens at once, from inside the cancelled one, and Electron
  then took the answer of the one cancelled: the window closed, the app
  stayed. The second quit now waits for the first to return. A desktop that
  quits from its own menu goes the same way. It is the check's sixth run.
- **Found on the way: Playwright gives Electron no key store.** Its loader
  starts Electron with `--password-store=basic`, so that no test touches the
  desktop's — and it is the last switch on the line, so it wins. Electron
  chooses the store when it is first asked: the check takes that switch away
  again (`PS_PASSWORD_STORE`), and the desktop's own store stands. Without
  that, every run had been the session's only.
- **On production since 5 December 2026.** The table, its trigger and its
  privileges applied by hand, in one transaction, before the auth image that
  reads them was deployed; the backend deployed; the app released as 0.1.199.
  Answered there as designed, without an account (dev-documentation.md,
  chapter 23). Found there after the first deploy: behind Caddy two of its
  baseline headers arrived twice on the sign-in's pages, which send their own.
  Caddy defers the two since, and the backend was deployed a second time.
- **Not yet.** Firefox and Safari on the consent page; the whole way by the
  owner's hand on macOS and on Windows, since the web app's deploy. Sleep
  and wake, a proxy, and a store Electron does not find: the hardening's,
  part 5.

**State of phase B, part 3 (2026-12-05; its languages on 2026-12-06).** The
window, built and working from the checkout against the dev stack: it says
what the companion is for and the way from QGIS, lists the edits one by one,
and shows and removes the local data — in German, English, French and
Italian, the desktop's language. Not for users yet: no installer.

- **It says what it is for, and how to connect.** Two sentences above the
  actions, signed in or out. Under the connection values, across the window,
  the way from QGIS: five steps, open at first and then as it was left — and
  the layers of this database, each with its key, under the rule they are
  named by (below). Before the words were written, a
  headless QGIS answered for every view of `gis` what it takes by itself
  (`scripts/qgis-browser-check.py`, the model of QGIS's Browser panel): the
  key is the first column, the geometry type and WGS 84 are read from the
  view, and each layer loads with the connection's SSL mode at its default.
  Without a key, or with a wrong one, the layer is invalid. QGIS's dialogs
  themselves were not driven: the steps are the owner's to walk.
- **Two more commands**, `overview` and `discardEdits { ids }`
  (`src/agent/overview.ts`; ids are uuids, at most 200). The overview is read
  through the gate like every statement of the agent, with a limit of three
  seconds: a GIS client that keeps a transaction open must not hold a pause
  or a stop behind it — where the limit passes, the window keeps what it had.
  A discard waits for the round in flight, and deletes only what is refused
  and named. The window reaches the main process through thirteen calls.
- **The edits, one by one.** The newest first: what was changed — the place,
  the action, the check, the project area — and the row's name (its id where
  the row left the scope), waiting since when or sent at when, and the
  server's words for a refused one. A pending or refused geometry can be
  copied as GeoJSON; a refused edit is discarded when asked, twice.
- **Local data, and its removal — what §8 promised.** The main process names
  the data directory (`PS_DATA_DIR`, else the package's `data/`) and hands it
  to the agent on every start; where no agent serves, it starts the agent
  once more with `--inspect-data` or `--remove-data` (`src/agent/localData.ts`,
  `src/main/dataRemoval.ts`), which prints one line and ends. The card shows
  the size of the directory, the projects, subprojects and places, says whose
  data it is where that is not the signed-in user's, and removes it when
  asked: the edits the server has not accepted are named before they are
  lost, the sign-in stays, and where someone is signed in the agent comes up
  anew over the empty directory. Signed out it works all the same — so it is
  the way through a directory that holds another account's data.
- **The shell's check** (`npm run test:desktop`): eight runs over directories
  of their own, 2.4 minutes. The six of before — the one of another account's
  data now ends by removing it from the window and coming up to date — and
  two new: a refused edit made through a GIS connection, listed with the
  server's words, copied and discarded only when asked; a removal with an
  edit waiting, asked about, then made, the agent up anew over the empty
  directory. The first run gained what the card says signed out with data
  there, and that the way from QGIS, closed once, stays closed over a reload.
  The whole suite passes on the final code, after four runs that each found
  something: the syntax below, a card that did not say whose data it was, a
  class the stylesheet and the check were looking for, and a check that
  reloaded the window before it had stored what was closed.
- **QGIS's run-through passes against an agent of the final code**, started
  as a script over a directory of its own: four layers at once in 1.2 s, a
  move saved in 38 ms, the server's row back in 2.9 s, the place restored in
  3.9 s.
- **Found by the shell's check, after every unit test had passed.** A
  parameter property in `src/agent/localData.ts` is not erasable TypeScript,
  and the agent runs unbundled under Electron's Node — 24.23, which strips
  types and transforms nothing else. On Node 26, where the suite runs, it had
  passed 284 tests; the agent the shell started died at parse time, five
  times over, and the window said "Failed". Since, the entry runs under
  Electron's binary in the unit suite (`test/agentUnderElectron.test.ts`, a
  quarter of a second), and ESLint refuses a parameter property and an enum
  in `src/agent/` by the line. Neither the suite on Node 26 nor the suite
  under Electron's Node sees such syntax: Vitest transforms what it loads.
  The package's suite grew from 232 to 286 tests.
- **ArcGIS Pro: not tried, and a gate written** (C, below). What is known is
  from Esri's documentation, and one fact matters most: this database reports
  PostgreSQL 19.0 with PostGIS 3.7, and ArcGIS Pro 3.6 supports PostgreSQL up
  to 18.4 (D, below). The window says that ArcGIS Pro has not been tested —
  in the owner's words: assumed to work, and whoever owns it is asked to tell
  whether it does or how it fails — and links the tester's guide, by
  language. That is the one link out of the window: the main process hands
  the desktop's browser that address and no other (`src/main/outside.ts`).
- **Seen by the owner, by hand** ("it worked beautifully"), and three
  changes followed. The top text is the owner's, three paragraphs. The
  connection window of QGIS is listed field by field under its step —
  Service empty, SSL mode at `prefer`, Session role empty, the Basic tab of
  Authentication with both Store boxes ticked — read off QGIS 3.40's own
  window, which opens on the Configurations tab. And the line on ArcGIS Pro
  above.
- **The layers, one per project and place level — the owner's fourth point of
  the day, after trying the window.** _(Since 7 December 2026 one per project,
  subproject and place level — part 4.)_ Before, one view per table and shape
  mixed every project and every level, and nothing in a GIS reminded a user
  of their own data. Since, a layer is named as the app names what it holds:
  the project, then the level as that project configured it — English first,
  the plural for places and the singular for actions and checks —, then the
  shape: `apflora_populations_points`, `apflora_sub_populations_points`,
  `apflora_population_actions_points` (§5, where the rule is written). A
  layer exists only where rows are. The rule lives once, in the database
  (`ps_gis.layer`); `fieldViews.ts` makes the views and adds nothing but `_2`
  where two read alike; `ps_gis.gis_layers` writes down which view holds what
  and the name it has, so a level's layers keep their name where the app no
  longer configures the level and rows still carry it. The nine views of
  before are dropped once — tried: a database the committed companion had
  made, started over by the new agent, is brought in line in the round before
  it listens. The overview carries the layers that exist, and
  the window lists them, each with its key. Measured on the preview user's
  35 projects: 15 layers, all of places — ten projects have rows with a
  geometry —, no name longer than 42 characters, none numbered; one round's
  scan of the geometries, for the shapes and the layers, is 10 ms over the
  socket. QGIS's browser check and run-through pass against the layers, which
  both read from the catalog now. Found by the tests on the way: a cut
  exactly at a word's end left two underscores; and the project's part was
  cut to 40 characters before the cut at a word's end could act.
- **Found by the shell's check, on a later run: two runs over the data
  directory met in it.** While no agent runs, every look the window takes is
  a run of the agent (`--inspect-data`), and a run counted as done once it
  reported — but it holds the directory until it ends, and takes over a
  second to get as far as its report. A removal clicked on what the window
  still showed from before started its own run while the look asked for at
  the sign-out was booting; the second PGlite found the database held —
  "PGlite failed to initialize properly" — and nothing was removed. One run
  in nine did it. Since, the runs are one at a time, each started once the
  one before has ended (`src/main/dataRemoval.ts`), and three tests hold it.
  The package's suite stands at 305 tests, here and under Electron's Node.
- **The window's languages: all four — German, English, French and Italian,
  the owner's decision of 5 December ("lets have all four").** What the
  proposal listed first as not yet for this part. The desktop's language
  decides — Electron's `app.getLocale()`, by its first part; Swiss German
  reads German, and every other language reads English —, said once per
  process before anything else is (`src/main/state.ts`), and `PS_LANGUAGE`
  overrides it for a try and for the tests. No setting in the window, so the
  bridge keeps its thirteen calls. One language per process, and nothing else
  decides one: the window starts in what its own browser says
  (`navigator.language`), so that no desktop is shown English first, and
  follows the main process with the first view (`app.language`).
  The English stays where it was, as the source (`src/renderer/texts.ts`);
  `texts.de.ts`, `texts.fr.ts` and `texts.it.ts` are typed against it in
  full, so a word missing or mistyped does not compile, and the window's
  `texts` is a binding that follows the language, read as each card renders —
  no card was changed. The badge and its reasons, the tray's menu and
  tooltip, and every notice the main process writes itself are
  four-language tables, picked by `inLanguage`. The words are the app's own
  where it has them — looked up by message id in `src/i18n/`: Ort, Kontrolle,
  Massnahme; lieu, contrôle; luogo, controllo — and it says du, tu, tu, as
  the app does. The steps for QGIS name QGIS's own labels, read off its
  translations (3.40) — even where QGIS left one untranslated, as it shows
  it: "Session ROLE". The five pages the browser is shown after the sign-in
  speak the browser's language (`Accept-Language`), as the consent page
  before them does. The name stays "PS GIS companion". Not translated, shown
  as they come: the agent's output and its own messages, the server's
  refusals, PostgreSQL's and the sync service's. Found by the tests on the
  way: an Italian phrase that put two words between a preposition and its
  article ("di la riga"). The package's suite grew from 305 to 367 tests,
  here and under Electron's Node; the shell's check from eight runs to ten
  in 2.8 minutes — every run in English whatever the desktop speaks, and a
  German one, signed out and signed in, and a French one. The German, French
  and Italian words, the owner's three paragraphs included, were written for
  this step and are the owner's to read.
- **The task manager said "electron" — the owner saw it, and asked.** A
  checkout's Electron asks for its binary's name as the window's class and
  Wayland app id, and a window manager titles a window by the desktop entry
  of that name. Since, the main process names the entry `ps-gis-companion`
  (`app.setDesktopName`, `src/main/index.ts`) — measured in the owner's
  session, from the Wayland protocol's own `set_app_id`, and on X11 from
  `WM_CLASS`. An installer's entry is made by the packaging tool under that
  name (part 4), and a checkout puts a copy where the desktop looks, once
  (`npm run desktop:entry`, from `build/ps-gis-companion.desktop`). Not
  `app.setName`, which
  would have moved the user data — the kept sign-in and the log — to a
  directory of the new name.
- **Not yet.** "Last applied at"; the QGIS steps walked in QGIS's window; a
  removal by a person's hand, a GIS connected while it happens. The desktop's
  language was read by `app.getLocale()` on Linux only.

**State of phase B, part 4 (2026-12-06; its first pre-release on
2026-12-07).** The installers, built — and, for Linux, run. `npm run dist`
makes a deb — and an rpm, where `rpmbuild` is —
from `companion/build/electron-builder.yml`;
`.github/workflows/companion-installers.yml` makes those, a dmg for Apple
Silicon and an installer for Windows on x64, and attaches them, with
`SHA256SUMS` and the update metadata, to a pre-release when a tag
`companion-v<version>` is pushed. The owner's decisions: deb and rpm — the
install script of both makes Chromium's sandbox work, which a plain archive
cannot on Ubuntu 24.04 and later —; unsigned until the signing accounts
exist; Apple Silicon and Windows on x64, the machines the owner can test;
and updates that say so and open the download. Not for users: none is
signed. Installed by the owner on 7 December 2026, on all three systems
(below).

- **One product.** "PS GIS companion", its executable, its desktop entry and
  its window's class `ps-gis-companion` — the name the task manager was
  given (part 3). The installers are named the same in every release, with
  no version in the name: `ps-gis-companion-linux-amd64.deb`,
  `ps-gis-companion-linux-x86_64.rpm`, `ps-gis-companion-mac-arm64.dmg`,
  `ps-gis-companion-win-x64.exe` — so that §14's
  `releases/latest/download/<file>` can be written once.
- **The agent ships as its files.** Nothing is packed into an asar: the Node
  the agent runs under reads none, and the design of phase B stays as it is.
  Beside the shell's build lie `src/agent`, `src/shared` and their packages.
  `companion/test/packaging.test.ts` holds it, and every other decision of
  the configuration and of the workflow, on the text — each pin was seen
  failing on its decision undone.
- **An installed companion differs from a checkout in three things, and in
  nothing else** (`companion/src/main/installation.ts`, `update.ts`). It
  speaks to the app itself — the web application's four addresses, which the
  parity test holds to the web application's own text. It keeps its database
  where the system keeps a user's data: `~/.local/share/ps-companion/data`,
  `~/Library/Application Support/ps-companion/data`,
  `%LOCALAPPDATA%\ps-companion\data` — on Windows the local one, not the
  roaming profile's, for a database can grow to gigabytes. And it asks the
  repository's releases, at start and then every five minutes, whether a newer
  companion exists. Every address, and the directory, is overridden by its
  variable wherever the companion runs — which is how the shell's check runs
  a packaged app against the development stack.
- **A newer companion is said, not installed.** One line in the window's
  footer, with the version and the link to the installer of the system — on
  Linux to the release's page, where deb and rpm both are; the desktop's
  browser opens it. No new call on the bridge and no new package in the main
  process: the state rides in the view, and the link goes through the
  window's one guarded way out (`outside.ts`, which knows two addresses
  since). Installing an update from the app is left to the supported release
  (C), with the signing it needs on macOS.
- **Seen.** The deb built here and unpacked without installing it; its app
  ran the shell's check — all ten runs, against the development stack that
  the four handed addresses name — and started once as its launcher starts
  it: it knows that it is installed, names `…/ps-companion/data` for its
  database, and opens the sign-in on `auth.promote-species.app`. The release
  check asked the real service. The package's suite grew from 371 to 411
  tests, and the repository's parity test holds two pins more.
- **The first pre-release (2026-12-07).** The workflow ran — by hand first,
  on the three systems, then for the tag `companion-v0.1.0` —, and
  `github.com/barbalex/ps/releases/tag/companion-v0.1.0` holds the four
  installers, `SHA256SUMS` and the update metadata; every checksum agrees
  with its file. Read here, none of it installed: the workflow's deb
  carries the files of the one built here, but for the version in its
  `package.json` and the changelog; the rpm — `ps-companion` 0.1.0-1,
  538 files, every one agreeing with the digest in its header, its install
  script the deb's, its desktop entry valid — is in rpm's own package
  format, which rpm 4.12 (2014) and later read; the dmg holds one volume
  with the app, `app.promote-species.companion`, 0.1.0, its four helpers
  under the same identifier, all fifteen of its binaries arm64, for macOS 13
  and later; the exe is an installer of NSIS 3 that unpacks the app's
  archive — `PS GIS companion.exe` and the agent's files beside the shell's
  build —, and its uninstaller names 0.1.0. The main process's release
  check — its module, run by a script here — finds nothing newer for 0.1.0,
  and for an older companion the release's page on Linux, the dmg on Apple
  Silicon and the exe on Windows on x64. Found on the way: the Windows
  build's text files carry CRLF, for the repository's `* text=auto` checks
  them out with the system's ending; the Linux and the macOS builds carry
  LF.
- **The same bytes on every system (2026-12-07).** One line in
  `.gitattributes`, `* text=auto eol=lf`, checks the repository out with LF
  on every system: Windows takes CRLF by default, and its build of the
  pre-release carried it. All of the repository, not the companion's files
  alone — the SQL mirrored into the companion is held to the app's byte for
  byte, and a line for `companion/src` alone would make that check compare
  LF with CRLF on Windows. `companion/test/packaging.test.ts` holds the
  line. Seen here in a checkout made the way Windows makes one: before, its
  3,276 text files differ from this checkout's, and the agent's entry is the
  Windows installer's, byte for byte; since, none does — and in the
  workflow's first run since, the Windows build carries the Linux build's
  456 app files, byte for byte. The pre-release's Windows installer keeps
  its CRLF.
- **Installed by hand (2026-12-07, the owner) — on all three systems.**
  Linux: the deb built here, 0.0.1, with the package manager — "works
  fine"; read off the machine, the script's work is there (the link, the
  entry, the AppArmor profile), and the helper without setuid, for user
  namespaces work on that kernel; updated to the published 0.1.0 the same
  day. macOS: the dmg, after the quarantine was lifted by a command — no
  visual way was found on the Mac. Windows: the exe. On macOS and on
  Windows the sign-in with Google came to the app's sign-in page and no
  further — the web app's doing, fixed and deployed as 0.1.200 the same day
  (part 2). Since the deploy, by the owner's hand on both: signed in with
  Google, and no agent — the data directory handed over with its space
  written `%20` (part 2). Fixed the same day, and released as
  `companion-v0.1.1` (below).
- **The second pre-release (2026-12-07): `companion-v0.1.1`**, for the
  agent's data directory (part 2). Read here, none of it installed: the
  dmg and the exe hold the agent's `database.ts` as this checkout's, byte
  for byte — the path as it is —, and each app says 0.1.1; the Windows
  app's 456 files are the Linux deb's, byte for byte — the first release
  since the line in `.gitattributes` —, with no CRLF in a text file of the
  app's own; seven of one package, `@microsoft/fetch-event-source`, carry
  it, as the package ships them on every system alike (found reading
  0.1.2: until then this said that no text file did); the rpm's 538 files
  agree with their digests; every
  checksum in `SHA256SUMS` agrees with its file. The main process's
  release check, its module run by a script here, finds nothing newer for
  0.1.1, and for a 0.1.0 companion the dmg on Apple Silicon and the exe on
  Windows on x64, each address answering.
- **A layer per project, subproject and place level (2026-12-07), by the
  owner's word after trying the companion on Windows.** "The layers offered
  are not per subproject but per project: `apflora_migrated_populations` is
  offered. I'd expect such a layer for every subproject — species, in
  apflora's case — I have access to." Since, a layer is a subproject's: its
  name the project's, then the subproject's, then the level's, then the
  shape — `apflora_migrated_pulsatilla_vulgaris_sub_populations_points`. A
  layer is kept while its level is configured and its subproject is there,
  or a row carries it: a subproject the sync takes away takes its layers
  with it. The layers of the companions before — a project's level over all
  its subprojects — are dropped in the first round and made anew as a
  subproject's. The rule lives once, in the database, in three functions
  since (`ps_gis.layer_parts`, `layer_named`, `layer`): the parts of a name
  made once for a layer, the name made for each view's room.
- **The room a view's name has (the same day).** PostgreSQL takes 63
  characters. A first rule kept 44 for the three parts of every view, for
  the longest ending, `_checks_polygons`; on apf2's 600 species that left
  eleven for the species beside the second level's name, and 158 species
  read alike, told apart by a number. Since, each view takes what its own
  ending leaves: 53 beside `_points`, 44 beside `_checks_polygons` — 24
  characters for the species at the first level of `apflora_migrated`, 20
  at the second. Of the 600 species, 588 have a name of their own at the
  first level and 576 at the second; the rest differ by a number. apf2's
  actions and checks carry no geometry, so apflora's layers are places'
  points, where the most room is.
- **Many views (the same day) — found by measuring, before a release.** A
  layer per subproject makes many: `apflora_migrated`, with apf2's 586
  species that have data, has 1,177 views for its places. With as many, in
  a database of a script's, a round of `fieldViews.ts` — which the agent
  runs every two seconds, inside the gate — took 1.7 seconds whatever had
  changed, and the window's list of the layers 15 seconds. Since:
  - A round asks first whether anything the views depend on changed — a
    word per table: its rows, and the transaction that last wrote one; the
    rule's functions' text too — and stops where the last round wrote both
    words down as they are (`ps_gis.field_views_state`). A quiet round: 3
    to 12 ms, with 32,000 places.
  - The layers are named for all at once, through joins; the registry is
    named anew only where the names changed; the views' columns are read a
    row a view from the system catalogs, not a row a column from
    `information_schema`. A round after a row arrived: 0.3 seconds; the
    first, which makes 1,177 views: 2.3 seconds.
  - The window's list reads the system catalogs: 17 ms.
- **Found on the way.** (1) A number of two digits beginning with a 1 —
  `_10` to `_19` — was not taken for a number: from the tenth of layers
  that read alike, every round dropped the view and made it anew. With one
  layer per project it could not show; apf2 has a genus with eleven species
  that read alike. (2) A first cut of the shortcut dropped a layer whose
  last row left while its level was still configured: "the app still names
  the layer" and "the name it gives" are two things, and are asked apart
  since. (3) QGIS's browser check gave up on a schema with a thousand
  layers: a count unchanged for half a second said "filled", and QGIS shows
  nothing for seconds while it asks. It waits for the item to be filled
  since, looks at a sample of very many layers, and lets the model go
  before QGIS exits — left to QGIS, QGIS crashed on exit. The real QGIS
  3.40 lists all 1,178 views in 11 seconds, and every layer looked at
  loads. The run-through and the browser check pass too against an agent
  of the development stack's preview user, started by hand on a directory
  and a port of its own: a species' layer is read, a place of it moved
  through the view and back, and 22 layers, each looked at and loading.
- **Not yet.** The layers by the owner's hand: every species of
  `apflora_migrated` on the owner's account is more than a thousand in a
  GIS's browser's list, which has no way to look for one — whether that
  needs a search, the owner's use will say. The window's list of the layers
  scrolls over as many.
- **The third pre-release (2026-12-07): `companion-v0.1.2`**, for the
  layers per project, subproject and place level (above) and the tray's
  image on a Mac (part 3). Read here, none of it installed: the deb holds
  every file under `src/` — 44 — and its whole build as this checkout's,
  byte for byte, and its app says 0.1.2; the schema shipped has the rule's
  three functions and the state table, and the three-argument function of
  before only in the line that drops it; the dmg holds the agent's three
  files, the main process's build and the window's script, byte for byte;
  the Windows app's 456 files are the Linux deb's, byte for byte; the
  rpm's 538 files agree with their digests, and its install script is the
  deb's; every checksum in `SHA256SUMS` and every sha512 in the three
  update files is its file's; the main process's release check finds
  nothing newer for 0.1.2, and for a 0.1.1 companion the release's page
  on Linux, the dmg on Apple Silicon and the exe on Windows on x64, each
  address answering.
- **0.1.2 did not start on a database that 0.1.1 had made (2026-12-07, the
  same evening) — by the owner's hand, on Linux.** The window said `cannot
  change name of view column "level" to "subproject_id"`, and the agent was
  not started. The three views the layers read — `ps_gis.places_current`,
  `actions_current`, `checks_current` — had gained the row's subproject for
  the layers per subproject, in the middle of two of them. The schema file
  is applied over the database as it is on every start, and `CREATE OR
  REPLACE VIEW` adds a column at the end only. Every check before the
  release ran on an empty data directory, and the one test of an earlier
  companion wrote its rows onto the new views: no check had applied the file
  over what the release before left. The database was as 0.1.1 left it, for
  the file's statements hold in one transaction. Since:
  - The column goes last in the three, and the three are made through
    `ps_gis.replace_view`: replaced, and only where the columns would
    change made anew, with the layers that read them — a round makes those
    again under their names, and drops what is written down with `IF
    EXISTS`, for the start may have taken the view. A database of 0.1.0 or
    0.1.1 is replaced in place and keeps its layers; one that 0.1.2 made on
    empty data has the column before the level's in two of the views, and
    those two are made anew.
  - Seen failing first, in `companion/test/gis.test.ts`: a database as
    0.1.1 left it — its views, a layer per project and level, the registry
    without a subproject, no state, the three-argument `ps_gis.layer` — did
    not open, with the owner's message; with the schema alone, a database
    as 0.1.2 left one on empty data failed in its first round, dropping a
    view the start had taken. Both pass since, and a database of the
    companion's own keeps every view's oid over a start. The condition the
    function catches is `invalid_table_definition` — probed, for it is not
    the one that looked the part.
  - The owner's database itself, a copy of it under `/tmp` and counts
    printed only: the schema in 129 ms, nothing taken; the first round
    141 ms, eleven layers made and the seven of 0.1.1 dropped; the rounds
    after 3 ms. That directory holds five subprojects and 1,543 places.
  - At that scale with the real code of each release before, each in a
    worktree at its tag: a database 0.1.1 made with 586 species — the schema
    20 ms in memory and 67 ms on a disk, the first round 2.4 and 2.5 seconds
    for 1,177 layers, the rounds after 3 to 8 ms; one that 0.1.2 made on
    empty data — the two layers of actions and checks made again in 0.8
    seconds, the other 1,175 untouched.
  - Whole, with real agents: the agent of 0.1.1 signed in as the preview
    user on the development stack and synced a directory of a script's, and
    was stopped; the agent of the checkout opened the same directory — the
    layers of 0.1.1 dropped, a subproject's made, listening 2.3 seconds
    after the start —, and QGIS's browser check passed over its 22 layers.
    The shell's check passed over the build with the fix, ten of ten — after
    eight of ten had timed out at "Syncing — 0 of 7 stages" for want of the
    development stack's sync proxy, which nothing starts for that check.
    Since, the check asks the stack before anything starts — the auth
    server, PostgREST and the proxy — and does not start where an address
    does not answer, naming it: seen with the proxy down, naming only it,
    in a second.
  - For the releases after: a test holds the shape of each release before
    (CLAUDE.md, Desktop companion), and before a release the database the
    release before made is opened by hand, with the agents of both.
- **The fourth pre-release (2026-12-07): `companion-v0.1.3`**, for the start
  over an earlier companion's database and for the shell's check asking the
  stack first (both above). Read here, none of it installed: the deb holds
  every file under `src/` — 44 — and its whole build as this checkout's,
  byte for byte, and its app says 0.1.3, with the three views made through
  `ps_gis.replace_view` in the schema shipped and the drop `IF EXISTS` in
  the generator; the Windows app's 456 files are the deb's, byte for byte;
  the dmg holds the agent's files and the build, byte for byte, and says
  0.1.3; the rpm is `ps-companion` 0.1.3-1, its 538 files agreeing with
  their digests, six of the agent's as this checkout's, its install scripts
  the deb's; every checksum in `SHA256SUMS` and every sha512 in the three
  update files is its file's; the main process's release check finds nothing
  newer for 0.1.3, and for a 0.1.2 and a 0.1.1 companion the release's page
  on Linux, the dmg on Apple Silicon and the exe on Windows on x64, each
  address answering with the published file's size. The agent as shipped —
  the deb's files, under the Electron it ships with — opened a directory
  that the agent of 0.1.1 had synced on the development stack: `schema:
  exists`, the layers of 0.1.1 dropped and a subproject's made, listening
  2.1 seconds after the start. The shell's check on the extracted app:
  ten of ten.
- **Not yet.** The agent up by the owner's hand on Windows, since the fix
  — `companion-v0.1.1` carries it; on macOS it came up with
  `companion-v0.1.3`, by the owner's hand, and the tray's image was "good
  now" to the same eye; the layers per subproject with every species by the
  owner's hand; the rpm, installed by nobody; signing and notarization;
  "update needed" when the server refuses a shape, for the server sends no
  marker for it yet; and the line about a newer companion in the window by
  anyone's eye — it was there to see on the owner's Linux for a while, with
  0.0.1 installed and 0.1.0 published.

### C. Supported release (5–8 days)

Startup integration of the opt-in agent, server-side narrowing of the
download (§8), backup and restore of `workspace` and pending edits, support
diagnostics, the docs page and the home page tile (§14). Claim an OS and GIS
combination only after testing it.

Who can test what, as of December 2026: the owner works on Linux, macOS and
Windows, and has no ArcGIS Pro — ArcGIS Pro is tested only through someone
who has it. `companion/testing/arcgis-pro_en.md` (and `_de.md`) is the gate
for claiming ArcGIS Pro: ten steps for a person who knows ArcGIS Pro and
nothing of this project, what to write down at each, and what to send back.
It needs the Windows installer — made since part 4, by the repository's
workflow — and a test account.

**State of phase C, the companion's side (2026-12-08; its first pre-release,
`companion-v0.1.4`, the same day).** Four of the five parts, built in
`companion/` and run on Linux against the development stack. The fifth, the
narrowing of the download (§8), is not built: by the owner's answer that day
the download is fast enough, and what a topos manager needs is fewer of a
project's subprojects in the GIS — built the same day, after the release, as
the working set, and shipped with the page and the tile as
`companion-v0.1.5`, the first regular release (the last bullet but one;
History).

- **"Update needed" when the server refuses a shape.** A 403 from
  `/auth/electric/check` means one thing: the companion asks for a table in
  a form the server's shape definitions do not allow — a companion out of
  step with the server. Since, one refusal ends the attempt for good —
  every stream unsubscribed, the retry timer cleared, nothing subscribed
  again; before, the refused stage was tried anew every five minutes. The
  status says `sync.refused: { table }`; the window's badge says **Update
  needed** in red, and the line under it names the table and ends with the
  way to the newest release. Run by hand against a stand-in of a script's
  here, which answered 403 to one table: one line in the agent's log, one
  ask of that table, none again in six minutes and a half.
- **Diagnostics for support** (§10). "Copy diagnostics" in the window puts
  a report on the clipboard, in English whatever the window speaks:
  versions, platform, installed or a checkout, the state, the sign-in,
  whether the companion starts with the computer, the sync — its stages,
  the cursors, the last apply, the errors by kind with the last one's
  words, the refusal —, the rows of every table, the edits' counts, the
  connections, the data's size, and the last hundred lines of the log. No
  token, no geometry and no row is in it: counts and positions only, and
  what looks like a token or a position anywhere — in an error's words, in
  the log's end — is masked.
- **The waiting edits, kept in a file and brought back** (§10). There is
  no `workspace` in what the companion syncs: the local work is the outbox,
  and these are its pending and refused edits. "Keep them in a file" writes
  them where the desktop is asked to — table, row, state, the server's
  words, when it was made, the `updated_at` of the row it was made over,
  the geometry as GeoJSON —, written in one step. "Bring edits back from a
  file…" reads such a file strictly, for PostGIS takes broken GeoJSON
  without a word: a one-point line is taken, letters for coordinates become
  `POINT(0 0)`. The reader itself refuses what is no geometry and counts
  it; what it takes waits again as pending with its base — a refused edit
  too, for the server decides anew. Where removing the local data would
  lose edits, the ask offers the file first.
- **Start with the computer** (§6). Off by default, and offered to an
  installed companion alone. Linux: an XDG autostart entry,
  `~/.config/autostart/ps-gis-companion.desktop`, with
  `Exec="<the running executable>" --hidden`, which honours what a desktop
  writes into it to turn an entry off. macOS and Windows: the login item,
  through Electron. A start by the system — `--hidden` on the command line,
  on macOS `wasOpenedAtLogin` — leaves the window closed where there is a
  tray and a sign-in is kept; where nobody is signed in, the window opens.
  By hand on the unpacked deb, over directories of a script's: started as
  the entry starts it and signed out, the window is there; the switch
  writes an entry that `desktop-file-validate` accepts, and turned off, it
  is gone.
- **The docs page and the tile** (§14): `docs/docsMd/desktop-gis_{de,en,fr,
  it}.md`, one sentence on the page about publishing, and a card after
  "Zeitmaschine" on the home page. Built, and seen in a browser; on the
  branch `feat/desktop-gis-page`, not merged until the first regular
  release — their links go to `releases/latest/download/<file>`, which
  led nowhere while every release was a pre-release. Its sentence on what
  is downloaded names the working set since (below), in the four languages.
  Merged with `companion-v0.1.5`, the first regular release, and deployed
  with the web app's 0.1.201: the tile is on the home page.
- **Found by the runs.** The window ignored the sentence a choice returned
  — "… kept in …" was never shown —, and the switch's checkbox waited for
  the main process's answer, which undid a click's check for a moment. Both
  are fixed, with a test. The shell's check has fourteen runs since, and
  its allowlist of the window's calls seventeen. And one of a script's, not
  of the agent's: an agent started by hand against the development stack
  starts itself again as a child, and scripts that ended the process they
  had started left three agents on their port — seen in the list of
  processes at the end, ended by hand; the scripts end the child since.
- **The working set** — the fifth part as the owner's answer re-aimed it,
  built the same day after the release, and shipped as `companion-v0.1.5`.
  Asked what hurts
  in the download, the owner said: it is fast enough; topos managers need an
  easy way to work with fewer of apflora's 600 species. So nothing is
  narrowed (§8): every row is downloaded as before, and which of a
  project's subprojects the GIS offers is chosen in the window — under a
  search one by one, or as names pasted one a line. A project is whole —
  every subproject offered — until it is reduced, and where every
  subproject is ticked, applying makes it whole rather than choosing them
  all, so that a species new in the app is offered too. The choice lives in
  the database, in `ps_gis.reduced_projects` and
  `ps_gis.chosen_subprojects`, read through `ps_gis.in_working_set` in the
  word a round compares first: a round never depends on who wrote it, and a
  GIS client writing the two tables is followed all the same — seen by
  hand, the agent's next round dropping the views a second after the write,
  and making them again two seconds after the tables were cleared. The
  write and the round are one transaction, answered once the layers are as
  chosen. Nothing is deleted: the rows of a subproject chosen away stay
  synced, and edits in them are sent. The real QGIS read and edited on the
  reduced set, every check passing, and its browser listed 17 layers of
  `gis` where it lists 21 with the project whole. Measured in a database of
  a script's with 586 subprojects, two levels and 2,344 places: every
  subproject in the GIS is 1,178 layers, which the real QGIS's browser
  lists about 12 seconds after the connection; 20 chosen leave 44, there
  within a second of the connection's schemas. The choice takes 0.8
  seconds, the project whole again 2.2, and a round where nothing changed
  6 ms either way; the picker's list of the 586 names, 9 to 15 ms. A
  database `companion-v0.1.4` made — 22 views, 20 layers — is asked about
  by the one run with every project whole, and adds no schema; opened by
  this agent, it has the two tables and no layer moved, a choice on it is
  followed, and QGIS passes on it. The shell's check has fifteen runs since,
  and the allowlist of the window's calls nineteen. Found by the runs: a
  round that only dropped views never rebuilt the column list — a fault
  that was there before —; and a race in the window's picker, which kept
  the draft of the time before under a fresh list. Noted on the way: the
  real QGIS's check reads the layer with the most rows and expects rows
  about the middle of its extent, which a layer of the development stack's
  test data has not — the data's shape, not a fault.
- **Not claimed.** The switch and the start by the system on macOS and on
  Windows are the owner's to see; on macOS the login item may silently not
  take while the app is unsigned, as Electron's documentation says. An
  uninstall leaves the Linux entry and the Windows login item, for the
  installers have no hook for it. The page's fourth step departs from
  §14's outline: no choosing of projects for the download — the working set
  chooses subprojects for the GIS alone.

### D. Later, on demand

Compare-and-swap for GIS and web app (§9), attribute edits, inserts and
deletes, observations and uploaded layers as editable, other GIS clients.

For other GIS clients, one fact to start from: the companion's database
reports PostgreSQL 19.0 with PostGIS 3.7 (PGlite 0.6.1), and ArcGIS Pro 3.6
supports PostgreSQL up to 18.4 with PostGIS 3.6.4 (Esri's documentation,
December 2026); the views are keyed by a UUID. Whether ArcGIS Pro connects
all the same is the first thing its test finds out. Where it insists on a
version it supports, ArcGIS Pro needs the native destination (§4) rather
than PGlite.

### Decided and still open

Decided: editing in the first useful version; PS's own users and roles for
every access; the database ships with the companion, and it is PGlite inside
the agent (the owner, 2026-12-04, after step 0); Electron; QGIS as the first
client; personal profiles; the code lives in this repository under
`companion/`; the releases are the one download.

Still open: whether PGlite's two limits matter to the pilot's users; which
datasets and offline retention policies are needed; whether organizations
want one shared instance. Decided for the pilot's release (the owner,
2026-12-06): Linux on x64 as deb and rpm, macOS on Apple Silicon, and
Windows on x64 — the machines the owner can test; other architectures
follow on demand. Decided for signing (the owner, 2026-12-15): macOS signed
and notarized as the person who develops the companion; Windows signed by
the SignPath Foundation, under its name, after the owner's approval of
every signing. Still open: whether the app's own files inside the Windows
installer are signed too — one more approval per release.

## 13. Where the code lives and how it stays current

**In this repository, in a top-level `companion/` folder with its own
`package.json` and lockfile.** Not a separate repository, and not an npm
workspace.

```text
companion/
  package.json, package-lock.json, tsconfig.json
  src/agent/      the headless agent: shapes, sync, gis views, outbox, socket server
  src/main/       the Electron main process: tray, window, starts the agent
  src/renderer/   the window
  src/shared/     generated copies from backend/ and src/, never edited by hand
  test/           unit tests on PGlite
  build/          icons, signing and notarization configuration
```

- **Not a separate repository.** The agent lives off details that change
  often in the main app: shapes and column lists, the SQL the browser database
  runs, the `pglite-sync` patch, the geometry import. A separate repository
  would need a published package and a version bump for each of them, and a
  break would show only when the companion's own CI runs. Here it shows in the
  same commit.
- **Not a workspace.** Every `npm ci` would download the Electron toolchain —
  web developers, Netlify's build, the CI verify job — and the root install
  has overrides and postinstall patches that workspaces would entangle. With
  its own package file the root stays as it is. Neither Netlify nor
  `deploy-backend.sh` (it syncs `backend/` only) sees the folder.

### Staying current

**1. Nothing is copied by hand: the existing mirror.**
[`scripts/sync-sql.mjs`](../scripts/sync-sql.mjs) already copies
`shapeDefinitions.mjs` from `backend/auth/` into the dev backend and the
browser, from one `[source, [targets]]` list. `npm run sync-sql:check` — run by
the pre-commit hook, `npm run verify` and CI — rejects a commit whose copy is
stale. It gets `companion/src/shared/` as a further target for the same files:
the shape definitions, the SQL the browser database runs, and the sync modules
the agent uses. A source then cannot change without the companion's copy
following.

One rule makes that safe: **a shared file imports nothing but shared files and
types.** `syncStages.ts`, `mapColumns.ts` and `syncRefetch.ts` comply today.
The shape construction inside `startSyncing.ts` did not — it imported the
Jotai store — so it is its own module since phase A, `src/modules/syncShapes.ts`,
and the web app builds its shapes with it. Two ESLint rules hold the boundary,
on the import path as written: ESLint's resolver does not reach across the
companion's package boundary, so a rule that resolves first reported nothing
when the agent imported the web app's store. A shared file imports no parent at
all; the agent imports nothing from outside `companion/src`. The parity test
holds the type half — a package import of a shared file is `import type` — and
the agent's imports independently. The companion imports from `src/shared/`
only, never from `../../src/`, so the web app's store cannot reach the agent
through a transitive import.

**2. Tests that fail by name, in the main `npm run verify`.**
`tests/shapeScopeIntegrity.test.ts` and `tests/rolePoliciesParity.test.ts`
already do this for the browser's sync. `tests/companionParity.test.ts` does
it for the companion, without the companion's install:

- every table a `gis` view reads is delivered by a shape, and is one of five
  named tables: no account, session or user table;
- every column a view reads of a table with a column list is in that list, or
  generated by the local schema (`actions.label`);
- the editable views cover exactly the tables `import_own_geometries` accepts,
  each under the key the import knows, and each refuses inserts and deletes;
- the companion's first-run list is the browser's, statement by statement, as
  read from `SqlInitializer.tsx`;
- `companion/package.json` pins the same versions of the PGlite and Electric
  packages as the root `package.json` (the repository saves exact versions),
  and its `postinstall` runs the same
  [`scripts/patch-pglite-sync.mjs`](../scripts/patch-pglite-sync.mjs), which
  takes the directory to patch since phase A;
- what is mirrored is what the sync script names, and nothing else;
- the shell's boundaries since phase B: the main process holds no database
  and takes from the agent its protocol and the dev stack's certificate only;
  the window has no Node and no Electron, imports React and nothing else, and
  takes from the main process the state in words and the bridge; its page
  fetches nothing; the bridge and its answers are the allowlist, whole.

The extracted shape construction has unit tests on the real definitions
(`tests/syncShapes.test.ts`) in the same run. CLAUDE.md has the rule in the
style of its others: change a shape's column list, a sync SQL file, one of
the shared modules or `import_own_geometries`, and you run `npm run sync-sql`
and that test.

**3. A released companion fails closed against a newer server.** Released
companions lag behind: the web ships near-daily, installers do not. The server
already insists on the exact `where` and allows only columns of the current
definition ([`authorizeShapeRequest`](../backend/auth/shapeDefinitions.mjs#L776)).
An old companion keeps working through additive changes — a new column is
simply not requested — and receives a 403 when a `where` changes or a column
it requests is removed. It shows that as "update needed" instead of retrying,
and updates itself from the releases (§14). Server changes the companion needs
— the desktop sign-in, later the version check — deploy first, the companion
after.

### CI

The parity test runs in the existing `verify` job. A second job installs the
companion and runs its type-checks, the build of its shell and its unit
tests — without Electron's binary (`ELECTRON_SKIP_BINARY_DOWNLOAD`), which
nothing there launches. It runs always, not only on changes under
`companion/`: its `postinstall` runs the repository's patch, and the files
mirrored into the folder come from everywhere in the app. The shell's own
check stays local, as e2e does: it needs the dev stack and a desktop. The
installers are signed where their workflow's secrets are, on a tag and on a
trial alike (below).

The installers have a workflow of their own since part 4
(`.github/workflows/companion-installers.yml`): a manual run builds on the
three systems and offers the installers as the run's artifacts — a trial,
published nowhere —, and a pushed tag `companion-v<version>` makes a
release with them, `SHA256SUMS` and the update metadata. Since 15 December
2026 it signs where its secrets are: on macOS with a Developer ID
certificate and notarization, on Windows through the SignPath Foundation —
handed the finished installer after the build, after the owner's approval
on signpath.io, which the Windows job waits for. Until the secrets exist
the installers are unsigned, and the release's notes say so. It ran on 7
December
2026 — by hand, then for the tag `companion-v0.1.0`, the first release, a
pre-release as the five first were. From `companion-v0.1.5` on the releases
are regular, by the owner's decision of 8 December 2026: the first of them
carries the working set (§12, "State of phase C").

## 14. Finding the download, and the tile on the home page

### One address for the current download: the repository's releases

The installers are published on
[`github.com/barbalex/ps/releases`](https://github.com/barbalex/ps/releases) —
where the docs already send readers for the code and the issues. Nothing in an
installer is secret: the repository is public, and the companion carries no
server credential. A release, cut from a tag, holds:

- the installers, named the same in every release, for Windows, macOS and
  Linux on the architectures that were tested;
- the update metadata `electron-updater` reads;
- the SHA-256 checksums.

GitHub keeps two stable addresses for them
([documentation](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases)):
`…/releases/latest` leads to the newest regular release, and
`…/releases/latest/download/<file>` to one of its files. Pre-releases for the
pilot do not count as latest — the five first releases were —; from
`companion-v0.1.5` on the companion's releases are regular (the owner, 8
December 2026), so both addresses lead to them. **The docs and the tile
name no version and no
tag.** They use these addresses, so a new release is current without a web
deploy.

Most users look for a download once. The companion updates itself from the
same releases (§10), shows its version, and says "update needed" when the
server refuses its shapes (§13). As built in part 4: it says that an update
is ready and opens the download — on every system, signed or not —; the
metadata `electron-updater` reads is in each release for when updates are
installed from the app.

### The way in: a docs page, reached from a tile on the home page

**The docs page** `desktop-gis`: `docs/docsMd/desktop-gis_{de,en,fr,it}.md`,
registered in [`docs/metadata.ts`](../docs/metadata.ts) like `ogc-api-features` —
"Das eigene GIS nutzen" / "Use your own GIS" / "Utiliser votre propre SIG" /
"Usare il proprio GIS". It is written like the other user docs, in steps:

1. What it does: a local PostGIS copy of your data, kept synchronized; edit
   geometries in QGIS with your roles and permissions.
2. **Download:** one link per system, straight to the installer through
   `releases/latest/download/<file>`, saying which file belongs to Windows, to
   macOS on Apple Silicon or on Intel, and to Linux; and the releases page for
   everything else, the checksums included.
3. Installing: no administrator rights, no container; what the system may ask
   on the first start.
4. Signing in, choosing projects, waiting for the first download.
5. Connecting QGIS: the connection details from the companion's window.
6. What is editable and what the limits are: geometries only; the later write
   wins (§9); an offline copy cannot be recalled (§8).
7. When it does not work: "update needed", a port in use, a missing role for
   the edit.

The page for publishing layers (`ogc-api-features`) gets one sentence pointing
here for anyone who wants a local database or editing.

**The tile:** one more card in `cardContainer` of the home page
([`src/components/index.tsx`](../src/components/index.tsx)), after
"Zeitmaschine". The same form as its neighbours — a title, a sentence or two,
an inline link — so it does not read as an advertisement. Proposed text.
German is the default message; the translations go to `src/i18n/en.json`,
`fr.json` and `it.json`:

> **Eigenes GIS**
> Bearbeite die Geometrien deiner Orte, Kontrollen und Massnahmen direkt in
> QGIS oder einem anderen GIS, mit deinen Rollen und Rechten. Die Daten liegen
> dazu als PostGIS-Datenbank auf deinem Computer, laufend synchronisiert.
> **Anleitung und Download**

In English:

> **Use your own GIS**
> Edit the geometries of your places, checks and actions directly in QGIS or
> another GIS, with your roles and permissions. Your data sits on your computer
> as a PostGIS database, kept synchronized. **Guide and download**

"Anleitung und Download" links to `/docs/desktop-gis`, in a tab of its own
like the links of the other cards.

**The tile appears with the first regular release (phase C), not before.** A
card without a download advertises nothing, and pilot users get the link to
the pre-release from us. It did: `companion-v0.1.5` is the first regular
release (8 December 2026), and the tile is on the home page since the web
app's 0.1.201. Later, the card can offer the download itself: detect
the system and link straight to its installer.

## Evidence and limits of this investigation

### From the first investigation, 2026-12-04

The existing spatial and sync behavior, with the default configuration and no
setting, manifest, live data or server configuration changed:

```bash
npx vitest run tests/geoQueries.test.ts tests/startSyncing.test.ts tests/syncRefetch.test.ts tests/shapeAuthorization.test.ts
```

```text
npm warn using --force Recommended protections disabled.

 RUN  v5.1.2 /home/alex/Documents/GitHub/ps

 Test Files  4 passed (4)
      Tests  37 passed (37)
   Start at  01:45:48
   Duration  20.71s (tests 100%)
```

These are the repository's existing tests, including real in-memory
PGlite/PostGIS queries and snapshot replacement, plus mocked orchestration
and shape-request authorization. They are not a desktop GIS compatibility
test.

The existing native database and GIS endpoint:

```bash
docker exec ps_db psql -X -U postgres -d ps -Atc "SELECT current_setting('server_version') AS postgres_version, PostGIS_Version() AS postgis_version;"
curl --silent --show-error --output /dev/null --write-out 'OGC anonymous /collections: HTTP %{http_code}\n' http://localhost:3003/ogc/collections
```

```text
18.7 (Debian 18.7-1.pgdg13+5)|3.7 USE_GEOS=1 USE_PROJ=1 USE_STATS=1
OGC anonymous /collections: HTTP 401
```

The first query observes an existing native PostGIS installation; it does not
install one. The second observes the default anonymous access denial; it does
not test an authenticated GIS session.

### Checked for the revision, 2026-12-04

Read in the repository. No test, socket server, QGIS or agent was run:

- [`/auth/electric/check`](../backend/auth/server.mjs#L339) verifies the JWT and
  matches the shape definitions with the caller's user id. Nothing in it is
  specific to a browser.
- Both write paths filter an update by row id, with no version check:
  [`executeOperation`](../src/modules/executeOperation.ts#L98) and
  [`apply_operations`](../backend/db/init/14_applyOperations.sql#L137).
- [`import_own_geometries`](../backend/db/init/23_importOwnGeometries.sql#L2)
  checks the write permission per object and is granted to `app_user`. History
  is written by a trigger on the table itself
  ([`versioning_places_trigger`](../backend/db/init/05_createHistoryTables.sql#L2407)),
  so an update through the function is historized.
- The geometry import and export exist in the web app:
  [`GeometryImport`](../src/components/shared/GeometryImport.tsx),
  [`importOwnGeometries`](../src/modules/importOwnGeometries.ts#L12),
  [`exportOwnGeometries`](../src/modules/exportOwnGeometries.ts#L86), with
  `tests/importOwnGeometries.test.ts`.
- [`authorizeShapeRequest`](../backend/auth/shapeDefinitions.mjs#L776) requires
  the exact `where`; the requested columns must all be in the definition's.
- [`scripts/sync-sql.mjs`](../scripts/sync-sql.mjs) copies from one
  `[source, [targets]]` list, and `--check` exits with 1 on a stale target.
  The pre-commit hook, `npm run verify` and the CI workflow run it.
- [`syncStages.ts`](../src/modules/syncStages.ts),
  [`mapColumns.ts`](../src/modules/mapColumns.ts) and
  [`syncRefetch.ts`](../src/modules/syncRefetch.ts) import types only;
  [`startSyncing.ts`](../src/modules/startSyncing.ts#L7) also imports the store.
- The home page is [`Home`](../src/components/index.tsx#L9): a container of
  cards, each a title, a text and often a link to a docs page. Docs pages are
  `docs/docsMd/<id>_<language>.md`, registered in
  [`docs/metadata.ts`](../docs/metadata.ts).

Looked up:

- The npm registry on 2026-12-04: `@electric-sql/pglite-socket` is at 0.3.1,
  published 2026-11-27, Apache-2.0. `@electric-sql/pglite-sync` is at 0.7.1,
  the repository's version, published the same day.
- The [socket server's documentation](https://pglite.dev/docs/pglite-socket):
  connections are multiplexed over PGlite's single connection and SSL is not
  supported.
- That QGIS edits a view with `INSTEAD OF` triggers and a key column was
  reported by users
  ([GIS StackExchange](https://gis.stackexchange.com/questions/303216/edit-a-view-of-a-postgis-table-in-qgis),
  [PG-Forum.de](https://www.pg-forum.de/t/editable-views-with-postgis-and-qgis/571));
  step 0 has tested it (§12). Nobody had reported QGIS against PGlite's socket
  server before.
- [GitHub's documentation](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases):
  `/releases/latest/download/<file>` downloads a file of the latest release,
  so a file's name must stay the same from release to release.

### Run for step 0, 2026-12-04

In [`spike/postgis-socket/`](../spike/postgis-socket/README.md), against the dev
stack as the dev preview user; QGIS 3.40.15's provider without a window;
PGlite 0.6.1, PostGIS 3.7.0, `@electric-sql/pglite-socket` 0.3.1. The README
lists the checks and their numbers; §12 has the result.

Not run: the QGIS window itself, other GIS than QGIS, any installer. The
headless agent of phase A is built and was run against the development stack
(§12, "State of phase A"); so are the Electron shell of phase B's first part,
the desktop sign-in of its second and the window of its third, from a
checkout and with Chromium's sandbox off (§12, "State of phase B") — the tray
seen by the owner since, the sign-in seen in a real Chromium driven by a
script, the window's QGIS steps checked against QGIS's code and not yet
walked in its dialogs. ArcGIS Pro was not run: Esri's documentation was read,
and a tester's guide is written for whoever has it (§12, C). Everything else
from phase B on is a proposed design with acceptance gates, not a claimed
result. The estimates are judgments.

## History

- **2026-12-15: signing built into the installers' workflow** — no
  installer signed yet. The owner's decisions of the day: on macOS signed
  and notarized as the person who develops the companion, the Apple
  Developer Program joined as an individual; on Windows signed by the
  SignPath Foundation, which signs open-source projects for free under its
  name, and only after the owner's approval on signpath.io. electron-builder
  does macOS's — the identity from `CSC_LINK`, the notarization from an App
  Store Connect key — and the job reads it back on the runner; SignPath's
  does Windows's, handed the finished installer after the build (the files
  it installs stay as the tool made them), so a release waits for the
  approval and is made only after both. Where the secrets are not, a build
  is unsigned as before and the release's notes say so. The workflow's first
  trial run, without secrets, built Linux and Windows and failed on macOS —
  a missing secret is empty in a job's `env`, and electron-builder takes an
  empty `CSC_LINK` for a set one —; fixed the same day, and the second built
  all three. The Foundation asks
  for a code signing policy on the project's home page: a docs page in four
  languages, linked from the card _Open Source_ and from the companion's
  page. The accounts and the secrets are the owner's to make, and a signed
  build was run by nobody yet (companion/README.md, "Installers").
- **2026-12-08, the afternoon: the first regular release, `companion-v0.1.5`,
  and the page and the tile in.** By the owner's word that the companion is
  regular: the installers' workflow publishes without `--prerelease`, and
  GitHub marks the release "Latest" — `releases/latest/download/<file>`
  answers for all four installers to a visitor who is not signed in. It
  carries the working set and the workflow's change (the merges 1655b6656
  and 129338996). Read here, none of it installed: the deb, the exe and the
  dmg hold this checkout's files byte for byte, the rpm's 541 files agree
  with their digests, every checksum and update file is its file's; the
  update check finds 0.1.5 for a 0.1.4 companion on every system; the
  shipped agent opened a directory 0.1.4 had synced, and the shell's check
  passed on the extracted app — fourteen at once, the fifteenth on a second
  run after a fault of the test's own was fixed: it had connected to the
  port of the agent before the removal, and beside the owner's running
  companion every start takes a port of its own. The docs page — saying
  since how a project's subprojects are chosen — and the home page's tile
  were merged (b20918b91) and deployed with the web app's 0.1.201. Signing is
  the next step, by the owner's word.
- **2026-12-08, later: the working set** (§12, "State of phase C") — the
  fifth part of phase C as the owner's answer re-aimed it: the download is
  fast enough, and topos managers need fewer of apflora's 600 species in
  the GIS. Not released yet; nothing narrowed on the server (§8, "Not
  built"). Chosen in the window, kept in the companion's database, and
  followed by the round whoever wrote it: with 20 of 586 species chosen, 44
  layers where 1,178 were. The shell's check has fifteen runs since. Found
  by the runs: the column list was not rebuilt by a round that only dropped
  views, and the window's picker kept an old draft under a fresh list.
- **2026-12-08, the same day: the fifth pre-release, `companion-v0.1.4`**,
  for the companion's side of phase C. Read here, none of it installed: the
  deb holds every file an installer ships under `src/` — the agent's 20 and
  the 26 shared — and its whole build as this checkout's, byte for byte;
  the exe holds the same app as the deb, 458 files; the dmg holds the same
  51 files, its app 0.1.4, all fifteen binaries arm64; the rpm's 540 files
  agree with their digests; every checksum and every sha512 and size in the
  update files is its file's; the update check finds 0.1.4 for a 0.1.3
  companion on every system, and each address answers. The agent as shipped
  opened a directory that the agent of 0.1.3 had synced — `schema: exists`,
  listening 1.9 seconds after the start —, and the shell's check passed on
  the extracted app, fourteen of fourteen. The docs page and the tile wait
  on their branch for the first regular release. By nobody's hand
  installed yet.
- **2026-12-08, phase C, the companion's side: four of the five parts,
  built and run on Linux** (§12, "State of phase C"). "Update needed" where
  the server refuses a shape; diagnostics for support; the waiting edits
  kept in a file and brought back; the companion starting with the
  computer — and the docs page with the tile on the home page, built and
  waiting for the first regular release. The narrowing of the download is
  left for a plan of its own. Run: the package's suite, 500 tests, under
  Electron's Node too; the shell's check, fourteen runs — from the
  checkout, where the one that needs an installed companion is skipped, and
  all fourteen on a deb of this code; by hand, the refusal against a
  stand-in of a script's — one line in the log, one ask, nothing again in
  six minutes and a half —, the real QGIS, and the packaged companion
  started as its entry starts it. The check found two faults in the window,
  both fixed with a test. The switch and the start by the system were seen
  on macOS and on Windows by nobody.
- **2026-12-07, the same night: the fourth pre-release, `companion-v0.1.3`**,
  for the start over an earlier companion's database and for the shell's
  check asking the stack before it starts. Read here, none of it installed:
  the deb, the dmg and the exe hold the agent's files and the build as this
  checkout's, byte for byte; the rpm's files agree with their digests; the
  checksums and the update files' digests are the files'; a 0.1.1 and a
  0.1.2 companion find 0.1.3 on every system. The agent as shipped opened a
  directory that the agent of 0.1.1 had synced — `schema: exists`, the
  layers of a subproject made, listening 2.1 seconds after the start —, and
  the shell's check passed on the extracted app, ten of ten. By the owner's
  hand the same night: installed on Linux over the data of before and on
  the Mac — "works fine on Linux and Mac"; the tray's image on the Mac
  "good now".
- **2026-12-07, the same evening: 0.1.2 did not start on a database that
  0.1.1 had made.** By the owner's hand, on Linux: `cannot change name of
  view column "level" to "subproject_id"`. The three views the layers read
  had gained a column in the middle of two of them, and `CREATE OR REPLACE
  VIEW` adds a column at the end only; every check before the release had
  run on an empty data directory. Since, the column goes last and the three
  are made through `ps_gis.replace_view`, which makes a view anew only where
  its columns would change; a test opens a database as 0.1.1 left it and
  one as 0.1.2 left one on empty data, and the owner's own database, a copy,
  and those the real code of both releases made at 586 species were opened
  by the fix (part B). The database was as 0.1.1 left it.
- **2026-12-07, the third pre-release: `companion-v0.1.2`**, for the
  layers per project, subproject and place level and the tray's image on a
  Mac. Read here, none of it installed: the deb, the dmg and the exe hold
  the agent's files and the build as this checkout's, byte for byte; the
  rpm's files agree with their digests; the checksums and the update
  files' digests are the files'; a 0.1.1 companion finds 0.1.2 on every
  system. Found on the way: seven text files of one package carry CRLF —
  as the package ships them, on every system alike; the record of the
  second pre-release said that no text file did, and is corrected.
- **2026-12-07, the layers per project, subproject and place level.** By
  the owner's word from Windows: `apflora_migrated_populations` was
  offered, one layer for every species. Since, a layer is a subproject's,
  named as the app names it — the project, the subproject, the level, the
  shape —, each part cut to what the view's own ending leaves of 63
  characters; it goes with its subproject. Measured at the owner's scale,
  586 species: a quiet round of the generator takes 3 to 12 ms, where it
  took 1.7 seconds, for the round asks first whether anything changed; the
  window's list 17 ms, where 15 seconds. Found on the way: numbers from
  `_10` on were not known as numbers, and views were remade every round.
- **2026-12-07, the tray's image on a Mac.** Seen by the owner nearly three
  times the menu bar's height: the tray's 64 pixels, which a Mac's menu bar
  draws at their own size, where Linux's and Windows' trays scale them.
  Since, a Mac is given 16 points, with 32 pixels for a Retina display.
- **2026-12-07, the agent's data directory on a Mac.** Signed in by the
  owner's hand on macOS and on Windows since the deploy, the agent did not
  start: its data directory was handed to PGlite as a `file://` address,
  whose `%20` PGlite takes for the path, and the Mac's "Application Support"
  has a space. Since, the path is given as it is; the package's suite opens
  the database in a directory with a space, and the shell's check makes
  every directory of its own with one — both seen failing with the
  address form put back, and passing since. Released as
  `companion-v0.1.1` the same day; what it does on a Mac and on Windows
  by the owner's hand is still to see.
- **2026-12-07, installed by hand — and the way back from a provider.** The
  owner installed the deb on Linux ("works fine"), the dmg on macOS — where
  Gatekeeper offered no visual way, and the quarantine was lifted by a
  command —, and the exe on Windows. With Google, the app's sign-in page
  put its own origin in front of the auth server's address, and the auth
  server refused the callback. Since, the providers' buttons take the
  hand-over's decision, as the page does after a password sign-in; the web
  app was deployed as 0.1.200.
- **2026-12-07, the same bytes on every system.** The Windows build of the
  first pre-release carried CRLF in its text files, for Windows checks a
  `text=auto` file out with its own ending. Since, one line in
  `.gitattributes` — `* text=auto eol=lf` — checks the whole repository out
  with LF, and a test holds it.
- **2026-12-07, the first pre-release.** The installers' workflow ran — by
  hand first, on the three systems, then for the tag `companion-v0.1.0` —,
  and `companion-v0.1.0` is the first pre-release: four unsigned installers,
  `SHA256SUMS` and the update metadata. Read here, none installed: the
  workflow's deb carries the same files as the one built here, on which the
  shell's check ran; the rpm's every file agrees with its digest; the dmg
  holds the app, all of it arm64; the exe holds the same app's files. The
  main process's release check, against the repository's real releases,
  finds nothing newer for 0.1.0, and the right installer for an older
  companion. Found on the way: the Windows build's text files carry CRLF,
  for the repository checks them out with the system's ending.
- **2026-12-06, phase B, part 4: the installers.** One product — "PS GIS
  companion", `ps-gis-companion` on the desktop —, made by
  `electron-builder` from `companion/build/electron-builder.yml`: a deb and
  an rpm for Linux, a dmg for Apple Silicon and an installer for Windows on
  x64, named the same in every release. The agent ships as its files beside
  the shell's build, with nothing in an asar. An installed companion speaks
  to the app itself, keeps its database in the system's place for a user's
  data, and says when a newer release exists. A release comes from a tag,
  by the repository's workflow; unsigned until the accounts exist. Found on
  the way: a lazy regular expression in a test that took minutes to fail
  where it had to fail at once.
- **2026-12-06, phase B, part 3: the window's languages.** German, English,
  French and Italian — all four, decided by the owner —, the desktop's
  language and no setting: said once per process in `state.ts`; the window
  starts in what its browser says and follows the main process. The English
  is the source, the other three are typed against it in full; the words are
  the app's own, the steps for QGIS name QGIS's own labels, and the pages the
  browser is shown after the sign-in follow the browser.
- **2026-12-05, phase B, part 3: the layers per project and place level.** A
  GIS user did not recognise their data in one view per table and shape, which
  mixed every project and level. Since, one layer per project and level,
  named as the app names them — `apflora_populations_points`,
  `apflora_population_actions_points` —, made where rows are and kept while
  the level is; the rule lives once in the database, and `ps_gis.gis_layers`
  says which view holds what. A rename in the app renames the layers: names a
  user recognises were chosen over the stable identifiers §5 first asked for.
  The overview carries the layers, and the window lists them. For the preview
  user: 15 layers for 35 projects. Found by the shell's check on a later run, and
  older than the layers: two of the agent's one-off runs over the data
  directory could meet in it, and the removal failed — they are one at a
  time since.
- **2026-12-05, phase B, part 3: the window.** It says what the companion is
  for, and the way from QGIS under the connection values — each layer's key
  named, since a view has none and QGIS takes it by itself. The edits are
  listed one by one, with the server's words for a refused one, its geometry
  to copy, and a refused edit to discard, asked about. A card of the local
  data shows its size and the projects and removes it, asked about — the
  removal §8 promised, keeping the sign-in and working signed out; the main
  process names the data directory, hands it to the agent on every start, and
  starts the agent once more where none serves. The window reaches the main
  process through thirteen calls. Found by the shell's check after every unit
  test had passed: a parameter property in the agent is refused by the Node
  Electron brings — 24.23 strips types and transforms nothing else — and the
  agent died at its start; the entry now runs under Electron's binary in the
  unit suite, and ESLint refuses the syntax by the line. ArcGIS Pro remains
  untried: its maker supports a PostgreSQL older than this database reports
  to be, and a tester's guide in two languages is the gate (§12, C).
- **2026-12-05, phase B, part 2: the desktop sign-in.** The user signs in in
  the browser; the companion holds a device credential of its own, encrypted
  with the operating system's key by the Electron main process, and the agent
  asks it for the hour's token (§8). The server's one addition is a small
  flow — an authorization code with PKCE over loopback, a credential that
  changes with every refresh and is ended from the companion, from the app's
  settings, by a password change or by ninety days of silence — and the
  app's settings list the companions (§12, "State of phase B"). Three faults
  were found by running the real shell with a real Chromium, after the tests
  on requests had passed: the consent page's own no-referrer policy made
  every browser name no origin for its answer; its `form-action` stopped the
  way back to the companion; and a signed-out shell did not end on the
  signal a logout sends. Decided with the owner on the way: no secure place
  means the session only, said in the window; signing out keeps the local
  database. On production the same day: the table applied by hand before the
  image that reads it, the backend deployed, the app released as 0.1.199 —
  and found there, behind Caddy, two baseline headers twice on the sign-in's
  pages; Caddy defers them since.
- **2026-12-05, phase B begins: the shell around the agent.** Electron's
  main process starts the agent in a process of its own, under Electron's
  Node, and speaks a local protocol to it — four commands, answers under
  their id, the status pushed, a `fatal` before a failed start (§6). Pausing
  keeps the database served: a GIS keeps its connection while the sync is
  paused, and after the window is closed. The window is sandboxed and reaches
  the main process through eight calls; its policy fetches nothing. The
  agent's suite passes under the Node that Electron brings, so it runs there
  unbundled. Found on the way: a sandboxed window takes no ESM preload, and a
  checkout's Electron cannot start its Chromium sandbox on a Linux that
  denies unprivileged user namespaces — both written down for the hardening
  (§12).
- **2026-12-05, the sync takes the rows that leave.** The web app and the
  agent share `syncMoveOuts.ts`: the tags of every row are kept, a `move-out`
  leaves its row without one, and the library's patched commit takes the row
  out (§4). A row deleted on the server, moved out of the user's reach or
  losing a role goes in a tenth of a second, where it stayed for good. The
  scope reconciliation of the day before stays as the safety net.
  `e2e/offline-sync.spec.ts` has the case.
- **2026-12-04, the direction decided, phase A completed.** The owner chose
  PGlite with the gate; the native destination is not built (§12). The agent
  got what phase A still lacked: the configurable fields as typed columns in
  the views (§5), every synced table read-only for a GIS, refusal messages
  that name promote-species.app (§9), and the web app's scope reconciliation.
  That last one came out of proving "delete propagation", which the sync does
  not give: a row deleted on the server arrives as a `move-out` event without
  a key (§4). Reading the typed views was 700 ms for the 1455 places until
  the function that picks a field's value was written to be inlined: 67 ms.
  The parity test reads the views from the database's own record of them
  (`pg_depend`) instead of from the SQL text, and covers the field query and
  the guard.
- **2026-12-04, phase A's foundation.** `companion/` exists and its agent
  works against the dev stack, with QGIS's run-through passing in full (§12,
  "State of phase A"). The shape construction is `syncShapes.ts`, shared by
  the web app and the companion; the mirror delivers into `companion/src/shared/`;
  the parity test, the ESLint boundary, the CI job and the CLAUDE.md rule are
  in place. Two holes of the spike's gate were found by reading the socket
  package's queue and closed, each with a test. The direction after step 0
  was the owner's to take — and was taken the same day (above).
- **2026-12-04, step 0.** Run in `spike/postgis-socket/`: the agent gets the
  browser's shapes with the user's token; QGIS loads, reads, renders and edits
  through PGlite's socket server once the agent's transactions are gated.
  Without the gate, sync applies fail and an edit can be lost. Two limits of
  the single connection remain; the choice between PGlite and the native
  fallback went to the owner (§12).
- **2026-12-04, revised.** After review: editing geometries is part of the
  first useful version, with a small contract around
  `import_own_geometries` (§9). PS's own users and roles are an explicit
  requirement for every access (requirement 2), which rules out editing
  through the OGC service. The database ships with the companion — PGlite
  behind its socket server first, tested with QGIS in step 0, native
  PostgreSQL bundled as the fallback — instead of a user-provided database or
  a container runtime. Electron is the framework. The first version syncs the
  browser's shapes unchanged, so it needs no server-side shape profile. The
  write path, the log-replay mechanisms and effort estimates were added. Later
  the same day: the companion's code lives in this repository, under
  `companion/`, kept current by the existing mirror and parity tests (§13);
  the releases on GitHub are the one address for the current download,
  reached from a docs page and a tile on the home page (§14).
- **2026-12-04, first version.** Read-only mirror first, editing as a later
  phase; a user-provided PostgreSQL for the pilot and Podman for the managed
  installation; Electron recommended, Tauri as the alternative.
