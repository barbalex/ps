# Proposal: a local PostGIS database for desktop GIS

Status: **proposal, not implemented**. Written 2026-12-04.

## Recommendation

Build a **PS GIS companion**, not a desktop fork of the entire application:

- A real, local PostgreSQL/PostGIS database that QGIS and other compatible
  tools connect to through their ordinary PostgreSQL connection.
- A small, independently runnable sync agent that downloads the signed-in
  user's permitted data from the existing backend.
- A desktop window for installation, browser-based login, project selection,
  connection details, progress, errors and updates.
- **Read-only source data first**, plus a separate writable workspace for
  the user's analyses. Treat editing PS data from GIS as a second product
  phase, not an automatic consequence of having a local database.
- Keep the same central backend, authorization rules and domain model. No
  server per desktop installation and no fork per client.

For the first technical pilot, connect the agent to an explicitly provided
local PostGIS database. For the managed desktop product, prefer **Podman**,
with an existing Docker installation or IT-managed native PostgreSQL as
alternatives. Prove the sync and GIS experience before building installers.

The main engineering work is **a reliable native-Postgres sync destination
and its lifecycle**, not the desktop window.

## 1. Does WASM rule this out?

**Not categorically.**

The database inside today's PS browser tab is not a PostgreSQL server that
QGIS can connect to. It runs in a web worker and persists to the browser's
IndexedDB. Its definition is
[`PGlite.create('idb://ps', { extensions: ... })`](src/pglite-worker.ts#L24);
the extensions already include PostGIS. The page obtains a worker proxy
through [`createDb`](src/modules/ensurePgliteDb.ts#L23). There is no ordinary
TCP listening socket for a GIS connection in that architecture.

However, PGlite also runs outside a browser. Its official
[`@electric-sql/pglite-socket`](https://pglite.dev/docs/pglite-socket)
package can expose a PGlite instance through the PostgreSQL wire protocol.
The documentation explicitly warns that multiple client connections are
multiplexed over PGlite's single connection, rather than being equivalent
to normal PostgreSQL connections. Not every use case is guaranteed.

Thus:

| Approach                                                     | Assessment                                                                                                                                 |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Connect QGIS directly to today's browser database            | Not through QGIS's normal PostgreSQL provider.                                                                                             |
| Run PGlite + PostGIS + a socket wrapper in a desktop process | Technically possible; worth a bounded experiment if avoiding a database installation is paramount.                                         |
| Run native PostgreSQL + PostGIS                              | Recommended for an externally accessible GIS database: ordinary concurrent sessions, transactions, administration and extension ecosystem. |

This is **not evidence that PGlite fails with QGIS**: that combination was
not tested here. It is a choice to avoid making connection multiplexing,
extension compatibility and GIS-driver assumptions part of the supported
product. Likewise, native PostGIS does not by itself certify every GIS
client: QGIS should be the first tested client; ArcGIS query-layer support
and its database/version/type requirements need separate certification.

Do not expose or share the browser's IndexedDB directory with the agent.
The browser and companion would have independent local caches of the same
server data, each with its own cursor and lifecycle.

## 2. What is already available

There is a cheaper answer for **online viewing of published layers**:
the existing [OGC API - Features service](dev-documentation.md#18-ogc-api--features-serving-vector-layers).
It serves project publications over HTTPS, using project service
credentials. It is not a local SQL database, does not provide arbitrary
joins, and is not an offline change-tracking mirror.

Its permissions are also different: a project publication credential is
not the signed-in user's individual row scope. Do not repurpose it as the
authorization mechanism for a personal desktop mirror.

### Existing implementation and what can be reused

| Piece                  | Exact current mechanism                                                                                                                                                                                                                                                                | Implication                                                                                                                                           |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser database       | [`worker.init`](src/pglite-worker.ts#L19) creates PGlite with `postgis`, `electric`, `live`, `unaccent` and `pg_trgm`.                                                                                                                                                                 | WASM already supports the spatial work used by PS; native connectivity is the new requirement.                                                        |
| Authorized rows        | [`shapeDefinitions`](backend/auth/shapeDefinitions.mjs#L53), with nested project/subproject/place role predicates.                                                                                                                                                                     | Reuse the scope-building rules, not a new approximation of permissions.                                                                               |
| Sync request gate      | [`authorizeShapeRequest({ method, forwardedUri, userId })`](backend/auth/shapeDefinitions.mjs#L776) validates the table, exact `where`, caller parameter and allowed columns. [`/auth/electric/check`](backend/auth/server.mjs#L340) verifies the JWT first.                           | A desktop cannot simply append an arbitrary project filter to a browser shape. A supported desktop shape profile needs a corresponding server change. |
| Token issuance         | [`/auth/postgrest-token`](backend/auth/server.mjs#L368) requires a better-auth session; [`signPostgrestToken`](backend/auth/postgrestToken.mjs#L44) produces an `app_user` JWT with a 3,600-second lifetime.                                                                           | Browser cookies and the current token endpoint are not, by themselves, a desktop background-login solution.                                           |
| Download orchestration | [`startSyncing(userId: string)`](src/modules/startSyncing.ts#L53) builds shapes, refreshes authorization per request and calls PGlite's `electric.syncShapesToTables`.                                                                                                                 | Reuse the Electric TypeScript transport and protocol lessons. The PGlite destination is not a native PostgreSQL adapter.                              |
| Dependency ordering    | [`dependencyLevels(db, tables): Promise<string[][]>`](src/modules/syncStages.ts#L16) orders parent groups; startup waits for local commit, not merely receipt of an up-to-date marker.                                                                                                 | Native startup must also distinguish received, applied and ready. Independent shapes do not imply an atomic cross-table snapshot.                     |
| Replacement snapshot   | [`clearForRefetch(tx, table, schema = 'public')`](src/modules/syncRefetch.ts#L29) prevents FK cascades while replacing a browser table.                                                                                                                                                | Preserve this invariant in the native design, but do not copy its privileged trigger-suppression operation into a general-purpose GIS role.           |
| Partial updates        | [`mapColumnsByTable`](src/modules/mapColumns.ts#L13) preserves the keys actually delivered by a change.                                                                                                                                                                                | An absent field is not SQL NULL. Reuse/test decoding semantics, including JSON, geometry, arrays, ranges and timestamps.                              |
| Write-back             | [`executeOperation(o: QueuedOperation)`](src/modules/executeOperation.ts#L14) sends PostgREST writes. [`observeOperations()`](src/modules/observeOperations.ts#L69) observes the queue and invokes processing, including [rollback on `42501`](src/modules/observeOperations.ts#L282). | Electric is the download path, not automatic bidirectional database replication.                                                                      |
| GIS presentation       | [`ownProperties({ table, baseColumns, fields })`](backend/auth/oapifProperties.mjs#L86) allocates properties and related/list labels; [`geometryOf(source)`](backend/auth/oapifCore.mjs#L305) unwraps suitable geometry collections.                                                   | Reuse naming, label and geometry rules where appropriate, without inheriting publication-based authorization.                                         |

The current sync code is coupled to Jotai, browser workers and PGlite.
Extract a few tested, environment-independent helpers when the companion
needs them. Do not begin by replacing every database call in the web app
with a speculative universal database abstraction.

## 3. Proposed architecture

```text
Existing central PostgreSQL/PostGIS
             |
          Electric
             |
Existing auth backend + new desktop authorization/shape profile
             |
       HTTPS, outbound only
             |
    PS sync agent, per OS user
       |                 |
       |                 +-- desktop controller (local authenticated IPC)
       |
    native local PostgreSQL/PostGIS
       +-- ps_cache: authoritative downloaded rows
       +-- ps_sync: cursors, schema versions, health
       +-- gis: stable, GIS-friendly read-only views
       +-- workspace: the user's own tables and analyses
             |
       PostgreSQL on loopback
             |
       QGIS / SQL / compatible GIS
```

These schema names are proposed, not existing interfaces.

Only the central service produces shared authoritative data. The local
database is an authorized replica/cache, not a second central backend.
Do not install local Electric, PostgREST, better-auth or the full
development Compose stack on every workstation.

### Scope of the first useful version

One application identity per local profile. Let the user choose projects
from those they are authorized to read. The first supported dataset should
include places, checks, actions and their needed configuration, references,
lists and taxonomies. Add observations, quantities and uploaded vectors
through explicit, tested dataset profiles as the pilot requires them.

Do not automatically download all history, file contents, externally
provided WFS/raster data or every browser shape. In particular, omit
authentication/session/account-secret tables from the GIS dataset.
File metadata is not a promise that file contents are available offline;
third-party spatial data has its own licensing and download policy.

Project selection must narrow data **on the server**. Fetching every
authorized project and hiding most locally is not equivalent.

## 4. Native synchronization: the part to get right

Use [`ShapeStream`](https://electric.ax/docs/sync/api/clients/typescript)
from the existing Electric TypeScript client and implement a native
destination with a PostgreSQL driver. There is no requirement to expose
the central database directly or distribute its credentials.

### Minimal local schema

Define a versioned projection of the shared domain schema. Preserve UUIDs,
types, JSONB and native PostGIS geometry. Include primary keys and useful
spatial/query indexes. Reuse canonical schema metadata and selected SQL
expressions rather than keeping an independently invented domain model.

Do **not** execute the complete backend init chain: it contains auth,
seeding, history, permissions and business triggers that are inappropriate
for a download-only cache. Do not generate new labels or downstream rows
with server write triggers while replaying a download.

For the read-only cache, prefer no cross-table cascading foreign keys or
business triggers. Shape streams can temporarily arrive in different
orders. Dependency-aware readiness and integrity checks should expose
that explicitly rather than deleting children or rejecting a valid
download. Locally derived/generated columns need an explicit expression
or supplied value; an omitted sync column must not silently become a
plausible default.

### Durable apply contract

For each supported stream:

1. Identify it by environment, user, selected scope, profile/schema version,
   table and shape-definition fingerprint.
2. Persist its handle and offset **in the same local transaction as the
   changes they acknowledge**. A crash must never advance the cursor past
   rows that did not commit.
3. Apply changes in order and make replay idempotent. Treat insert, partial
   update, delete and snapshot/control messages separately. A field absent
   from an update must keep its current value.
4. Use bounded batches/backpressure, not an unbounded in-memory copy of
   the dataset. Bulk-load initial data into staging, then build indexes and
   analyze it as appropriate.
5. On `must-refetch` or an expired handle, stage a replacement and publish
   it transactionally. Keep the prior readable dataset during a normal
   refresh. Do not clear the live tables first or advance failed offsets.
   Preserve stable table/view identities and dependent workspace objects;
   do not use `DROP ... CASCADE` as a refresh mechanism.
6. Serialize writers per profile with an explicit lock. UI restart must
   not launch a second agent over the same database.
7. Expose received/applied/ready separately. Advance "last synchronized"
   only after commit. Unknown decoding or SQL errors stop the affected
   stream with a visible diagnosis, not a success-shaped fallback.

A useful initial readiness boundary is a dataset generation: all required
tables have applied their initial snapshots and required relationships
pass validation before its GIS views are enabled.

**This is not a promise of globally transaction-consistent live joins.**
Different shapes can catch up at different times. If a client needs
audit-grade, point-in-time cross-table reporting, add an explicitly
coordinated snapshot/export contract; do not infer it from a collection
of up-to-date flags. The pilot must test the installed Electric version's
actual control-message and transaction semantics.

### What the user sees before, during and after

| Event                | Before                                     | During                                                                          | After                                                                                                             |
| -------------------- | ------------------------------------------ | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| First download       | Database exists, GIS dataset is not ready. | Staging rows, visible progress and errors.                                      | GIS connection enabled after committed readiness checks.                                                          |
| Network loss         | Dataset ready, current cursor saved.       | Existing data stays queryable; UI shows offline and last successful apply time. | Reconnect resumes or replaces the snapshot; fresh status follows commit.                                          |
| Schema/shape refresh | Last compatible dataset available.         | Replacement generation/migration prepared without silently blanking layers.     | Compatible views point to the committed result; failure leaves an explicit stale/error state.                     |
| Authorization loss   | Previously downloaded data may exist.      | On detection, deny affected local GIS access and reconcile/purge that scope.    | Only permitted data remains accessible through the managed interface. Offline copies cannot be remotely recalled. |

Authorization loss is deliberately **not** treated like an ordinary refresh
where old readable data can remain indefinitely.

## 5. Make the database pleasant to use from GIS

Connecting to raw tables is useful for SQL users, but not a complete GIS
experience. PS stores many geometries as
[`geometry(GeometryCollection, 4326)`](backend/db/init/04_createTables.sql#L759)
and configurable fields in JSONB.

Provide a generated, versioned `gis` schema:

- Project/place-level views with readable names and original UUID keys.
  Keep database identifiers stable across project/layer label changes.
- Typed point, line and polygon views for mixed-geometry sources. For
  example, derive one `MultiPoint` geometry per place with
  `ST_Multi(ST_CollectionExtract(geometry, 1))`, with an explicit 4326
  geometry type. Keep one source UUID per row in each view; do not invent
  unstable IDs from result ordering.
- Selected configurable fields as typed columns, list codes **and** labels,
  plus parent/subproject labels. Reuse the existing property rules, adding
  a persisted identifier mapping where names must outlive field renames.
- Preserve canonical WGS84 geometry. Let QGIS reproject on display;
  offer a tested transformed view/index for LV95 only when a workload
  requires it. Never relabel coordinates with `ST_SetSRID` instead of
  transforming them.
- Ordinary GiST indexes on stored geometry. Check query plans for the
  derived views; materialize/index selected projections only if necessary.
- Connection instructions with host, persistent port, database, read-only
  username, key column and geometry column. Optionally generate a QGIS
  project with layers and styles, but never embed the cloud token in it.

Illustrative connection: `127.0.0.1:55432`, database `ps_gis`, role
`gis_reader`. Allocate and persist an available port rather than assuming
55432 is free or replacing an existing PostgreSQL installation.

Users can read the permitted source tables and views, join them, export
them, and write analytical results to `workspace`. Their own tables are
**not** uploaded and are **not** disposable cache data. Reset, update and
uninstall workflows must preserve or explicitly back them up.

## 6. Desktop application and background lifecycle

### Framework

**Default recommendation: Electron for the first desktop version.**
The project already uses TypeScript and React; the sync transport and
PostgreSQL driver fit a Node process. Use a small bundled controller UI,
not the whole web application running with filesystem privileges.

Tauri is a credible alternative if installer size and native integration
outweigh minimizing new tooling. React UI can be shared, but the agent
still needs packaging; Tauri's
[sidecar mechanism](https://v2.tauri.app/develop/sidecar/) requires a binary
for each supported platform/architecture. A smaller shell does not remove
the PostGIS/VM footprint or the OS service work.

Keep this framework choice reversible: the headless sync agent and its
small control/status protocol should not depend on Electron or Tauri.
No need for a monorepo-wide restructure before the first prototype.

### Responsibilities

The desktop controller should offer:

1. Detect runtime/virtualization support or connect to an IT-provided local
   database. Explain required disk/memory, approvals and downloads.
2. Sign in using the system browser; list authorized projects and estimated
   download size where available.
3. Start/pause syncing; show per-dataset progress, last applied time,
   offline state, storage use and actionable failures.
4. Copy connection details; open a generated QGIS project if supported.
5. Manage startup, schema/application/runtime updates, diagnostics,
   backups, sign-out and deliberate local-data removal.

For a desktop pilot, a tray application that keeps running after its window
closes is sufficient. For dependable synchronization independent of the
window, install an **opt-in per-user agent** using the platform's lifecycle
facilities: Windows user startup/task, macOS LaunchAgent, Linux systemd
user service or an equivalent supported mechanism.

Closing the UI, pausing sync and stopping the local database are different
actions. QGIS should not lose its connection merely because the window was
closed. A machine cannot sync while asleep; reconnect and token renewal
must work after wake and network changes. Sync while logged out of the OS
is a separate managed-service requirement, not an MVP promise.

Use local IPC with OS-user permissions and a narrow command allowlist.
Do not expose an unauthenticated HTTP control server or arbitrary shell
execution to the renderer. Electron's
[security recommendations](https://www.electronjs.org/docs/latest/tutorial/security)
apply: sandbox/context isolation, no Node integration in the UI, constrained
IPC, signed updates and prompt dependency maintenance.

## 7. PostgreSQL distribution

| Option                             | Strength                                                                                | Cost / limitation                                                                                | Proposed role                                                  |
| ---------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Existing native PostgreSQL/PostGIS | No additional VM; familiar to GIS/IT teams.                                             | Version, extension, credentials and lifecycle are managed externally.                            | First pilot and supported advanced path.                       |
| Podman-managed container           | One controlled database image; open-source runtime.                                     | Windows/macOS require a Linux VM; IT approval and virtualization may be obstacles.               | Preferred managed installation after the pilot.                |
| Existing Docker runtime            | Familiar in organizations already using it.                                             | Docker Desktop licensing and policy; VM overhead on Windows/macOS.                               | Optional supported runtime, not a silent prerequisite.         |
| Bundle native database binaries    | No container VM; potentially smoother end-user setup.                                   | Build, patch, sign and support PostgreSQL/PostGIS/GEOS/PROJ and data files per OS/architecture.  | Later, if container installation is the main adoption barrier. |
| PGlite socket wrapper              | Very small infrastructure requirement; potential reuse of the current sync destination. | Must certify multiplexed connections, GIS drivers, transactions, extensions and workload limits. | Time-boxed alternative, not the initial support commitment.    |

[Podman's documentation](https://docs.podman.io/en/latest/markdown/podman-machine.1.html)
confirms that macOS and Windows require a VM; Linux can run containers
directly. "A local container" is therefore not a negligible installation
on every platform. Windows virtualization/WSL policies, corporate proxies,
offline installation and Apple Silicon images belong in the feasibility
check, not in the last week of packaging.

[Docker Desktop's licensing](https://docs.docker.com/subscription-billing/desktop-license/)
currently requires paid subscriptions for government entities and
professional use in larger organizations. This is particularly relevant
to prospective conservation clients. Do not confuse Docker Engine's
licensing with Docker Desktop's.

The application can guide installation and, with explicit approval, invoke
an approved installer. It should not silently install a privileged runtime,
accept its license on the user's behalf, alter virtualization settings or
take ownership of unrelated containers.

For a managed database:

- Own only clearly named profile resources and a persistent data volume.
- Pin and verify an appropriate multi-architecture image/digest. Validate
  every supported architecture; do not assume an arbitrary PostGIS image
  exists for it.
- Select a tested native PostgreSQL/PostGIS version independently of
  PGlite's internal PostgreSQL version.
- Bind only to loopback, including intentional handling of IPv6; use
  password authentication, not a trust rule or a LAN-wide port.
- Keep the ordinary GIS role read-only over synced data. Give migrations,
  sync apply and user workspace writes separate, minimal privileges.
- Detect disk exhaustion and failed startup explicitly. Never recover by
  deleting a data volume automatically.

Support one managed runtime well before building a general-purpose
Docker/Podman/native management framework.

## 8. Authentication and local-data responsibility

### New desktop login flow

Add a server-supported desktop authorization flow using the existing user
identity. Follow the external-browser pattern in
[RFC 8252](https://datatracker.ietf.org/doc/html/rfc8252): authorization code
with PKCE and state, a registered/validated callback, and no embedded client
secret. Whether to implement it through a suitable better-auth plugin or
a small dedicated flow is a prototype decision; the current session/token
endpoint must not be assumed to provide it already.

Store a revocable, device-specific refresh credential in the OS credential
store. Keep short-lived access tokens in the agent, not the renderer,
database views, logs or QGIS project. Support device revocation, rotation
and reauthentication. If secure credential storage is unavailable, explain
the limitation instead of silently writing plaintext secrets.

For the download-only product, issue a capability limited to the desktop
sync gateway. Do not hand out the database password or a signing secret,
and do not claim a credential is read-only if the normal write API would
accept it. This restriction needs server enforcement, not a disabled UI.

### Server-owned dataset profiles

Introduce a versioned desktop profile in the existing backend. Reuse the
same role predicates and add approved project narrowing, table/column
allowlists and the dependency closure. The gateway constructs the Electric
shape; the desktop supplies identifiers, not SQL.

Keep parity tests against the existing browser scopes and database
policies. Permissions must continue down the hierarchy: a project choice
does not grant every species/place in that project. Public reference data
and the user's own permitted data should be distinguished explicitly.

Profile versioning also permits old desktop clients to fail with
"upgrade required" rather than applying incompatible schema changes.

### The unavoidable offline boundary

A person who receives a local database can copy it. Neither a container
nor a read-only database role prevents the machine's administrator from
extracting downloaded data. Revocation can stop new downloads and prompt
cleanup when the agent reconnects; it cannot erase prior exports, backups
or a machine kept offline.

Offer encrypted-disk guidance and organization-approved device policies.
Do not describe a timed application lock as guaranteed revocation.

On account change, first disconnect/revoke the managed GIS access and
terminate its sessions, then remove the previous identity's mirror and
credentials before enabling the new identity. Never put two users' data
into a shared union cache or expose one profile's workspace through another
profile's GIS login. On sign-out, make data removal and the separate
workspace backup explicit; ordinary file deletion is not a promise of
forensic secure erasure.

## 9. Optional GIS editing: a separate phase

There are three different meanings of "access":

1. **Read, join, analyze and export PS data:** the proposed first version.
2. **Create local analysis tables:** supported in `workspace`, without sync.
3. **Edit shared PS data and send it back:** substantially more work.

[Electric handles read-path sync](https://electric.ax/docs/sync/guides/writes),
not automatic write-back. Arbitrary SQL changes to a replica must not be
allowed to masquerade as accepted server edits.

If shared editing is required, add a restricted editable layer contract:

- Whitelist supported tables, fields and geometry operations. Preserve
  UUIDs and normalize geometry back to the canonical type/SRID.
- Separate authoritative downloaded rows from local drafts/overlays.
  Incoming snapshots must never overwrite or discard pending edits.
- Record every accepted local edit and a durable outbox entry in the same
  transaction. Use a restricted edit schema with triggers or a GIS plugin;
  direct writes to the downloaded base tables stay forbidden.
- Send operations through the authorized backend write path. Reuse domain
  validation and permission rules, but extract the browser queue's useful
  mechanics rather than copying its Jotai-dependent implementation.
- Add server-supported idempotency and an atomic expected-version check.
  A history view is not conflict prevention. The current update path sends
  changed values and `updated_at`, but does not automatically supply the
  desktop's required compare-and-swap contract.
- Capture the base version when a GIS edit begins/reads the row, not only
  when its SQL UPDATE reaches PostgreSQL. Otherwise a stale QGIS form can
  overwrite a newer downloaded value without noticing. Prove how the GIS
  provider carries that version; use a plugin or explicit checkout
  workflow if it cannot.
- Distinguish "saved locally", "accepted by server", "reconciled by sync",
  "rejected" and "conflict". Preserve rejected/conflicting work for
  inspection/export rather than silently losing it.
- Test multi-row GIS transactions, deletes/cascades, schema changes and
  permissions revoked while offline. Start with one form/layer and small
  transactions; unlimited bulk edits are not an MVP promise.

Example: a user moves a place in QGIS while offline. The local geometry and
outbox commit together. On reconnect, the server either accepts the edit
against its original version, or returns a permission/conflict result.
Only the authoritative result arriving through sync completes
reconciliation. No "last writer wins" policy should be introduced by
accident.

## 10. Updates, recovery and operations

Maintain an explicit compatibility contract between desktop/agent version,
server dataset profile and local schema. Use additive migrations where
possible and stable view identifiers so saved QGIS projects keep working.
Treat a field type/removal or a label/geometry contract change as a real
schema migration, not merely a new JSON document.

Separate:

- **Application updates:** signed installers/updates; never restart an
  active database without warning.
- **Schema updates:** migration or shadow-generation rebuild of the cache,
  with visible progress and a tested failure path.
- **PostgreSQL major updates:** deliberate `pg_upgrade`/dump-restore or
  rebuild of disposable cache data. Never point a new major at an old
  data directory and hope it opens.
- **User data recovery:** backup/restore `workspace` and, if editing exists,
  drafts/outbox before any destructive recovery. A redownload does not
  recover local analytical work.

Diagnostics should report versions, dataset sizes, committed cursors,
last successful apply and categorized errors, without tokens, private
row contents or coordinates. Bound logs, retries, database storage and
staging growth. Leave uninstalling the runtime itself to its owner;
remove only resources the companion owns, with data-retention choices.

The central service will have more shape consumers, bandwidth and initial
downloads. Benchmark this and support throttling rather than treating
every additional desktop as free infrastructure.

## 11. Alternatives and why they are not the default

- **Existing OGC service:** best when the actual need is online viewing of
  published layers. Keep offering it.
- **GeoPackage export:** best for a portable snapshot and local GIS
  analysis. Much cheaper than a background mirror, but not continuously
  synchronized SQL data.
- **Scheduled full/differential API export:** potentially a simpler product
  if daily freshness is enough. Requires a correct deletion/snapshot
  contract; an `updated_at` filter alone misses deleted rows.
- **Direct central PostgreSQL access:** avoids local sync, but fails the
  offline/local requirement and introduces network/credential/authorization
  obligations. Do not expose the existing production database to solve a
  desktop UI problem.
- **PostgreSQL logical replication to every laptop:** native transport,
  but not a drop-in substitute for application roles and Electric shapes.
  Publication filters are not the application's per-user authorization;
  credentials, slots/WAL retention for offline subscribers, schema
  management and write-back still need solving.
- **An organization-wide local mirror:** the same headless agent could
  eventually serve one IT-managed PostGIS instance to several GIS users.
  That needs a dedicated service identity and local per-user access
  policy. Do not share an individual's broader mirror as an office server.

## 12. Delivery plan and acceptance gates

### A. Feasibility prototype, without desktop packaging

Implement one headless download-only agent and a narrowly scoped server
profile against an existing native PostGIS instance. Use synthetic/public
fixtures, not private production data.

Prove:

- Initial load and change/delete propagation for the first dataset.
- Durable resume after disconnect, process kill and database restart.
- Geometry/JSON/partial-update correctness.
- A changed shape/schema and a revoked role do not retain unauthorized
  access or destroy unrelated local data.
- QGIS discovery, stable feature IDs, rendering, filters, joins and
  simultaneous connections while the agent applies changes.

Record initial-load time, steady-state latency, CPU/RAM/disk use and GIS
query latency for a representative small project and a large one. Agree
performance budgets against actual pilot hardware; do not promise browser
or native performance from architecture alone.

### B. Read-only desktop pilot

Add secure browser login/device credentials, the thin UI, one managed
runtime, stable GIS views, workspace preservation and update diagnostics.

Acceptance requires a clean-machine install on Windows, macOS and Linux,
including the architectures to be supported. Exercise sleep/wake, blocked
virtualization, missing keychain, corporate proxy, port collision, full
disk, failed migration and account switch. Test the installer with a
non-developer GIS user.

### C. Supported release

Finish signing/notarization, startup integration, signed updates,
backup/restore, documented runtime ownership and support diagnostics.
Only claim an OS/GIS combination after testing it. Certify additional GIS
clients and the second container runtime when demand justifies them.

### D. Write-back, only on explicit demand

Pilot one editable layer with versioned operations, durable outbox and a
conflict/rejection UI. Proceed only after the GIS edit protocol preserves
the version the user actually edited. This phase can exceed the read-only
mirror's complexity.

### Decisions before implementation, not prerequisites for this proposal

1. Is read-only plus a local analytical workspace a useful first release?
2. Is the first deployment personal laptops or an IT-managed office mirror?
3. Which OS architectures and GIS versions must be supported first?
4. Can intended clients install/run Podman, or is native PostgreSQL the
   required initial deployment mode?
5. Which datasets, sizes and offline retention policies are required?

My suggested defaults are **personal profiles, QGIS first, download-only,
one project for the prototype, native PostGIS with a Podman-managed option,
and an Electron controller over a standalone TypeScript agent**.

## Evidence and limits of this investigation

The following observations used the existing default configuration. No
application settings, dependency manifests, live data or server
configuration were changed for this proposal.

### Existing spatial/sync behavior

Command:

```bash
npx vitest run tests/geoQueries.test.ts tests/startSyncing.test.ts tests/syncRefetch.test.ts tests/shapeAuthorization.test.ts
```

Output:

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
and shape-request authorization. They are not a native sync destination
test or a desktop GIS compatibility test.

### Existing native database and GIS endpoint

Commands:

```bash
docker exec ps_db psql -X -U postgres -d ps -Atc "SELECT current_setting('server_version') AS postgres_version, PostGIS_Version() AS postgis_version;"
curl --silent --show-error --output /dev/null --write-out 'OGC anonymous /collections: HTTP %{http_code}\n' http://localhost:3003/ogc/collections
```

Output:

```text
18.7 (Debian 18.7-1.pgdg13+5)|3.7 USE_GEOS=1 USE_PROJ=1 USE_STATS=1
OGC anonymous /collections: HTTP 401
```

The first query observes an existing native PostGIS installation; it does
not install one. The second observes the default anonymous access denial;
it does not test an authenticated GIS session.

No desktop wrapper, PGlite socket server, QGIS session, cross-platform
installer or new background agent was run. Their behavior above is a
proposed design with explicit acceptance gates, not a claimed test result.
Current upstream references are linked at their point of use and were
consulted on 2026-12-04.
