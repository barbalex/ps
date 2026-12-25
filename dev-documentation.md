# 0. Developer Documentation

This file serves the developer(s) and coding AI. It's goals are:

1. ensure consistent coding
2. facilitate introducing new devs / AI's

# 1. Styling

## Current situation

Primarily css modules are used.
Dynamic styling is usually implemented via inline styles.

For some general styles a global .css file is used.

## Good alternative?

Use css directly, without modules, as mentioned here: https://medium.com/@rapPayne/stop-writing-react-local-styles-use-the-component-classname-pattern-9a820c6447de

1. create a .css file with the same name as the (single) component file
2. give the base class the same name as the component (important: prevent name conflicts?)
3. give the base div of the component the base class
4. use css nesting to style all the component's elements in the component's .css file
5. add dynamic styling by dynamically changing classes (there may be cases where inline does not work?)

Is this better than using css modules? Migrating would be a chore, so let's not do it now.

One upside is: inside css modules nesting is not possible for classes.

# 2. SQL Source Of Truth And Sync

## Why This Exists

This project uses SQL files in multiple locations:

- `backend/db/init/`
- `backend-dev/db/init/`
- `src/sql/`
- `backend/db/` and `backend-dev/db/` for shared generator/test SQL assets

To avoid manual drift, `backend/db/init/` is the single source of truth.

## Source Of Truth

Edit SQL files only in:

- `backend/db/init/`
- `backend/db/` for these shared files:
  - `generate_apflora_seed_sql.mjs`
  - `generate_qcs_sql.mjs`
  - `test_history_tables.sql`
  - `test_history_tables_smoke.sql`
  - `test_history_tables_full_coverage.sql`

Do not manually edit mirrored copies in `backend-dev/db/init/` or `src/sql/`.
Do not manually edit mirrored copies in `backend-dev/db/` for the shared files listed above.

## Write Path: Update Aggregation (one operation per row and form session)

Field edits save locally into PGlite immediately (tree/breadcrumb labels are
live queries on PGlite and stay live), but they no longer queue one operation
per field change — each server update is also one row version in the
`*_history` tables, and per-field writes churned the history and made
sessions of offline conflicts noisy to compare. `addOperationAtom` routes
single-row, draft-based `update` operations through
`src/modules/operationAggregation.ts`, which merges them per row (latest
draft per field, pre-session value per field as the revert target) and
enqueues ONE merged operation when the editing session ends:

- ~5s after the last change on the row
- when the focus leaves the form the edited field belongs to (portals of
  form controls — Fluent dropdowns, dialogs — count as inside)
- on navigation (`router.history` subscription in `src/router.tsx`)
- on tab-hide and page close (visibilitychange/pagehide)

The buffer persists in localStorage (`ps-aggregated-updates`) holding the
edit values; a boot heal enqueues leftover edits before the ElectricSQL sync
pulls server state — because the flush sends buffered values (it never
re-reads the row), a sync applying a stale server version mid-session cannot
destroy them. Everything else (inserts, deletes, filter-based updates,
upserts) passes straight to the queue and flushes the buffer first, keeping
write order. The write permission check stays per field edit in
`addOperationAtom`; the merged flush does not re-check. On server rejection
the merged `prev` reverts the whole session.

Tests: `tests/operationAggregation.test.ts`.

## Write Path: Batched apply_operations RPC

Local edits remain optimistic pglite writes queued as operations
(`operationsQueueAtom`). The flush changed: instead of one PostgREST CRUD
request per operation (`executeOperation.ts`), `observeOperations.ts` sends
batches of up to 50 operations (oldest first) through one PL/pgSQL function,
`apply_operations` (`backend/db/init/14_applyOperations.sql`) — the
pgxsinkit-style single write path.

- One transaction per batch, one subtransaction per operation: a failing
  operation reports a status (`applied`, `duplicate`, `no-row`, `permission`,
  `rejected`, `error`) and does not roll back the others; the client maps
  statuses onto the same handling the per-operation path had (revert,
  notifications, drop, keep-for-retry).
- Permissions are still enforced by the 12_writePermissionTriggers BEFORE
  triggers — they fire for the function's direct DML (`pg_trigger_depth()`
  is 0). Child tables without enforce triggers remain a known, pre-existing
  gap (parity with per-row writes).
- Injection safety: fixed table allowlist (mirrors checkWritePermission's
  table set), operation-kind check, and per-column validation against the
  catalog; identifiers via `format(%I)`, values only as bind parameters.
- `updated_by` is derived server-side from the JWT user's email; `users`
  (no `updated_by` column) is handled by the same column-exists filter.
- Rollback switch: `localStorage['ps-apply-operations'] = 'off'` restores
  the per-operation PostgREST path (`executeOperation.ts`). Remove both
  once the RPC path is validated in production.

Deployment note: PostgREST caches the exposed schema — after applying
`14_applyOperations.sql` to an existing database, run
`NOTIFY pgrst, 'reload schema';` (fresh init databases are unaffected).

Tests: `tests/applyOperations.test.ts` (real schema + permission triggers,
statuses, isolation, injection guard); e2e `offline-sync.spec.ts` runs the
whole path through the real stack.

## Write Path: Queued Operations Across an App Update

The queue (`operationsQueueAtom`, localStorage) and the edit buffer outlive
an app update — the update replaces the page without a look at the queue. An
operation queued by the previous version names the schema of that version,
while `SqlInitializer` brings the local database to the new one. Sent as
written:

| Queued before the update | `apply_operations` answers | Without the rebuild |
|---|---|---|
| a renamed table | `rejected` — unknown table | dropped with a toast; the local row never reaches the server |
| a renamed column in the draft | the column is dropped silently, `applied` | the edit is lost, and the result says success |
| no draft column left, a filter column gone | `error` 22023 / 42703 | sent again every 10 s, forever |
| a column the update made required is missing | `error` 23502 | the same |

So, once per session and before the queue's first send, `observeOperations`
brings the queue to the local schema (`src/modules/rebuildQueuedOperations.ts`):

- Names go through the renames the schema has lived through
  (`src/modules/schemaRenames.ts` — the same list reads old dumps), and only
  where the catalog agrees: the old name is gone, the new one is there.
- The table, the row's key, the columns a filter compares and the keys of the
  draft are checked against `information_schema.columns`. A key that is not a
  column goes; a generated one goes without being counted (the server leaves
  those out by design); a browser-only one stays (`toPayload` strips it).
- An operation left with nothing to apply is removed: an unknown table, a key
  or filter column that is gone, a draft without a column.
- `prev` is renamed too, so that a revert addresses real columns.
- The values stay as the user made them. An operation is not made anew from
  the local row: that would send fields nobody touched.

The result is written back by id, over the queue as it is by then. One
notification says what was removed, and what went up without a field.
Nothing is reverted: a removed operation leaves its local change, as a
`rejected` one does.

**Reported once instead of retried forever.** An `error` whose SQLSTATE
waiting does not change — class 22 (data), 23 (integrity), 42 (undefined
column, table or function) — removes its operation from the third refusal on,
with one notification per batch. Not after the first: a row can fail while
the insert of its parent in the same batch failed for a reason that passes.
Other errors keep being retried, with the one toast they had. A request the
server refuses as a whole (a fault outside the per-operation savepoints)
keeps its batch — always the oldest fifty, so nothing behind it moves — and
is said once from the third refusal on.

This runs in the observer and not in `SqlInitializer`: a toast raised during
initialization runs out of its time before the toaster mounts, and the
observer is the one place where the queue leaves the browser. The observer
mounts only after the schema statements (`AuthAndDb.tsx`), so nothing is sent
before the local database is current. The desktop companion needs none of it:
its outbox holds geometries by table name.

Tests: `tests/rebuildQueuedOperations.test.ts` (a database on the old names,
the heal, the rebuild, then the real `apply_operations`) and
`tests/observeOperations.test.ts` (the status handling, the threshold, the
write-back); e2e `queued-operations-after-update.spec.ts` seeds a queue of the
previous version and watches it arrive.

## Sync Commands

### Sync files

```bash
npm run sync-sql
```

This does:

1. Mirrors all files from `backend/db/init/` to `backend-dev/db/init/`.
2. Mirrors selected shared files from `backend/db/` to `backend-dev/db/`:
   - `generate_apflora_seed_sql.mjs`
   - `generate_qcs_sql.mjs`
   - `test_history_tables.sql`
   - `test_history_tables_smoke.sql`
   - `test_history_tables_full_coverage.sql`
3. Copies selected files into `src/sql/`:
   - `01_immutableDate.sql` -> `immutableDate.sql`
   - `04_createTables.sql` -> `createTables.sql`
   - `07_triggers.sql` -> `triggers.sql`
   - `08_syncIgnoreDuplicateInsertTriggers.sql` -> `syncIgnoreDuplicateInsertTriggers.sql`

### Check for drift

```bash
npm run sync-sql:check
```

Gotcha: init files that `SET ROLE` (e.g. the partman blocks in
`05_createHistoryTables.sql`) must `RESET ROLE` before granting or doing
anything as the bootstrap superuser — the docker entrypoint runs the whole
file in one session. A failing statement aborts the file (ON_ERROR_STOP),
the container restarts (`restart: always`) and the entrypoint then SKIPS the
whole init ("database directory appears to contain a database"), leaving a
half-initialized database. Symptom seen once: better-auth logins looping on
the login page because the init never reached the `sync_users_id_columns`
triggers.

- Exit code `0`: everything is in sync.
- Exit code `1`: one or more mirrored files are out of sync.

### A shape's column list

`backend/auth/shapeDefinitions.mjs` names, per shape, the rows a user gets
(`where`) and — for a table with bookkeeping or browser-only columns — the
columns (`columns`). A listed column reaches the browsers. One the list does
not name never does: every browser keeps its own default, whatever was set
on the server.

The lists were written by hand, and by 2026-12-02 seven columns were missing
from them. `layer_presentations.cluster_markers` (added on 26 November, never
listed): a designer's "don't cluster" reached no device but their own.
`place_levels.place_files`, `action_files` and `action_files_in_action`,
`units.list_id`, and `gps_accuracy_m` of `checks` and `actions`: left out
since the lists exist (31 October), next to listed siblings such as
`check_files` and `place_files_in_place`. All seven are delivered since.

- A column a synced table gains goes into its shape's list in the same
  change, then `npm run sync-sql`.
- What stays out is on purpose: `sys_period`, the history's bookkeeping
  (`users` carries it); `search_text` on actions, checks and their reports,
  the browser's own column (`src/sql/searchText.sql`, the server has none);
  `users.id` and `users.two_factor_enabled`, better-auth's own.
- `tests/shapeScopeIntegrity.test.ts` ("delivers every column but those left
  out on purpose") holds the schema against the lists: a column that is
  neither delivered nor on the test's short list fails it, by name.
- Rollout: the auth server bakes the shapes and lets a request's columns
  through only as a subset of its own list. Deploy the backend first
  (`npm run deploy-backend`; the dev stack: `cd backend-dev && docker compose
  up -d --build auth`), the frontend after. A browser with the old list keeps
  working throughout.
- **A changed list re-reads the table.** The service answers a changed shape
  with `must-refetch`, and pglite-sync clears the table and applies the new
  snapshot in one transaction. Its clear is a plain `DELETE`, and the browser
  database's keys are deferred: at the commit they act on every row that was
  deleted, whether or not the snapshot put it back. Until 2026-12-02 that
  took the children of a cascading key along and blanked the references of a
  set-null key, in every browser that met the changed shape, and nothing
  brought them back — only their own shapes deliver them. Measured on the
  dev stack: a re-read of `checks`, `actions` and `units` emptied 4'726
  `check_taxa`, 2 `check_quantities` and 2 `chart_subjects`. So on 1 December,
  when the lists of `wms_services` and `wfs_services` gained the offline
  columns, browsers that had synced before lost their `wms_layers` and
  `vector_layers` when they next loaded the app — locally; the server kept
  them, and signing out and in rebuilds the browser database.
- Since then `clearForRefetch` (`src/modules/syncRefetch.ts`) does the clear
  for every shape, with the referential triggers suspended for that one
  statement: the table's rows go, the snapshot puts them back, and what
  refers to them stays. The app's own triggers do nothing while a sync
  applies, so none is missed. A child of a row the server has deleted
  meanwhile stays until its own shape catches up — that deletion is in the
  child's own log, or that log is gone too and its table is read anew as
  well.
- `tests/syncRefetch.test.ts` pins the schema's keys (deferred; cascading or
  set-null where children hang) and the clear.
  `e2e/sync-shape-change.spec.ts` drives the real path with a browser of its
  own: it syncs with a narrower list for `checks`, loads the real one, and
  the column arrives while the check's files stay.

### A shape's `where`

The auth check lets a request through only with the `where` its definition
names, character for character, and the caller as its one parameter.
Narrowing a `where` therefore refuses every browser and companion still
asking for the old clause, and a companion answers a 403 with "Update
needed" and stops for good. So the old clause goes into the definition's
`legacyWheres` for a transition: the check accepts it, with the same caller
parameter, besides `where`. Clients ask for `where` only.

- Rollout: backend first — the auth server with both clauses, and
  `31_rolePolicies.sql` applied where the policies follow the shape — then
  the frontend. A browser reads the table anew on its next load
  (`must-refetch`, as for a changed column list); an old browser or companion
  keeps its old shape.
- Remove the old clause once no client asks for it: after a companion release
  that carries the new `where`, and once the owner considers the companions
  in the field updated. Companions older than that then end at "Update
  needed".
- `tests/shapeAuthorization.test.ts` holds which shapes accept which old
  clause.
- In transition since 14 December 2026: `qc_assignments`,
  `export_assignments` and `project_export_assignments` (chapter 19, "Rules
  for changes").

### A row that leaves a shape

A row deleted on the server, moved out of the user's reach, or losing a role
leaves every shape whose `where` no longer holds it. Electric 1.8.1 reports
that — for every one of the 69 shapes, all of which select through
subqueries — as an event, `{"event":"move-out","patterns":[{"value":"<tag>",
"pos":0}]}`, without a key and without an lsn. pglite-sync applies no
message without a key, so until 2026-12-05 such a row stayed for good, in the
agent as in the browser, and a new client got it too while the shape's log
kept its insert. The apps asked the server for the scope (`sync_scope()`) and
deleted the rest.

What the service sends is enough to act on, and `src/modules/syncMoveOuts.ts`
— shared with the companion — does:

- Every change of a row carries `headers.tags` and `removed_tags`: what the
  change gave the row and took from it. A tag names a condition of the
  shape's `where` and the group through which the row satisfies it. Where the
  `where` has several branches (`users`, `accounts`), a tag has one part per
  branch with `/` between them, and `active_conditions` says which branches
  hold the row: it is in the shape while one of its tags has every branch it
  takes part in active.
- `move-out` takes a branch from every row whose tag names the value at that
  position; `move-in` gives it back, followed by an insert with
  `is_move_in: true` and no lsn.
- The hooks keep the tags in `ps_sync.shape_tags`, written in the transaction
  that applies the row they came with, and delete a row left without a tag in
  the library's next commit: after every change of its shape that came before
  it, and with the referential triggers suspended, as `clearForRefetch`
  suspends them — the server did not delete the row, and rows still in reach
  may refer to it.
- `scripts/patch-pglite-sync.mjs` gives the library the two hooks,
  `onMessages` and `onApplied`. `tests/companionParity.test.ts` holds the
  installed library to them, and to the lines the module reads the same way
  the library does.
- Measured on the dev stack with the final code: such a row is gone in
  100–200 ms. A local database from before the tags is read anew, once: its
  rows have tags it can never learn.
- The scope reconciliations (`src/modules/reconcileSyncScope.ts`, the agent's
  `scope.ts`) stay as the safety net and hand what they prune to the sync, so
  no entry outlives its row.

After a change to the patch or the library: `rm -rf node_modules/.vite` and
restart the dev server — it pre-bundles the library and keeps the copy it
loaded in memory. Seen on 2026-12-04: the dev server also served a stale
transform of `startSyncing.ts` after an edit, so a page ran the new module
without the hooks being handed to the library.

## What A Reload Costs (measured 2026-12-02)

Dev build, headless Chromium, on a fast machine: production loads sooner
(bundled), a phone later. Measured with a small account and with the dev
preview account (34 MB on its first sync), by one-off probe scripts.

- **A reload with synced data fetches nothing again.** All 69 shapes resume
  from their persisted offsets: 5 KB of answers. Of the ~3.8 s until the
  project list shows, the page load takes 1.5 s, opening the local database
  plus the init stamp and the session 1.1 s more, the sync's seven stages
  1 s, and the first render the rest.
- **The stages' hand-over was the fixed cost.** Seven FK-safe levels
  ([syncStages.ts](src/modules/syncStages.ts)) start one after the other,
  and the next one used to start only on a 500 ms poll: 3–4 s per boot for
  stages that resume without applying anything. Polled every 20 ms since:
  the reload shows the project at 3.8 s instead of 6.8 s, a first sync is
  2 s sooner.
- **Startup catalog work (2026-12-03).** The dependency lookup now reads
  `pg_constraint` directly, rather than joining the information-schema
  views: on the dev preview database the query took 3–5 ms instead of
  150–180 ms, with the same FK edges. The live-notification gate also skips
  functions already carrying its current body instead of rewriting them on
  every boot and 30-second pass. In the same local headless Chromium setup,
  five warm reloads showed the project list in 3.1–3.8 s (four at 3.1–3.3 s),
  versus about 3.8 s before. The first boot after this change may still need
  to update the existing functions. Neither change bypasses the stages or
  their post-commit checks.
- **A slow reload is a re-fetch.** When Electric no longer holds a shape —
  its cache expired, it was restarted, a role change dropped it (section
  22) — the resume gets `409` and the shape is delivered whole again: as
  long as a first sync, 10 s for the 34 MB account. The console's
  `Initial sync done (N stages, Xs)` says how long the stages took.

## Pre-Commit Hook

A git pre-commit hook is configured to run:

```bash
npm run sync-sql:check
```

If files are out of sync, the commit is blocked.

### One-time setup after clone

```bash
npm install
npm run hooks:install
```

`hooks:install` sets:

- `git config core.hooksPath .githooks`

## Typical Workflow

1. Edit SQL in `backend/db/init/`.
2. If editing Apflora taxonomy CSVs in `seed-data/apflora/`, regenerate the seed file:

```bash
node backend/db/generate_apflora_seed_sql.mjs
```

This rewrites:

- `backend/db/init/11a_seedApfloraTaxonomies.sql`

3. Run `npm run sync-sql`.
4. Commit changes.

If commit fails on SQL sync check:

1. Run `npm run sync-sql`.
2. Re-stage updated files.
3. Commit again.

## Generated Seed Files

- `backend/db/init/09_seedQcs.sql`
  Regenerate with: `node backend/db/generate_qcs_sql.mjs`
- `backend/db/init/13_seedExports.sql`
  Regenerate with: `npm run exports:generate`

Both upsert by `name_de` and never overwrite an existing row's `sql`, which
users may have edited: a corrected query reaches an existing database only
through a fix file of its own (as `37_fixSeededUserQueries.sql`).
`tests/seededQueries.test.ts` runs every seeded query against the schema.
- `backend/db/init/11a_seedApfloraTaxonomies.sql`
  Regenerate with: `node backend/db/generate_apflora_seed_sql.mjs`
- `backend/db/init/11b_seedApfloraExampleData.sql`
  Regenerate with: `npm run apflora:generate`

## Apflora Example Data Import

Goal: real apflora.ch example data in the dev backend, to explore editing,
presentation and analysis and to find missing features compared to apf2.

Imported per repeatable command (source: local pg_dump of the apf2 backend-dev
database, default `../apf2/backend-dev/db/apflora.backup`, override with
`APF2_DUMP`):

- project `apflora`, owned by the demo account (as with the demo project)
- subprojects: Abies alba, Aldrovanda vesiculosa, Pulsatilla vulgaris
- place levels: 1 = Populationen (apf2: `pop`), 2 = Teil-Populationen (apf2: `tpop`)
- checks on level 2 (apf2: `tpopkontr`, without Freiwilligen-Kontrollen;
  Ausgangszustand included), with counts as `check_taxa` (apf2: `tpopkontrzaehl`)
- actions on level 2 (apf2: `tpopmassn`; apf2's inline count columns like
  `anz_pflanzen` are kept as plain fields, not mapped to `action_taxa`)
- observations (apf2: `beob`): one `observation_imports` row per art and
  quelle (apf2 has no import entity — the quelle column is the import's
  name, e.g. "Info Flora 2017"), apf2's `tpop_id`/`nicht_zuordnen`
  become `place_id`/`not_to_assign`, apf2's `datum`/`autor`/`quelle` columns
  are added into the `data` jsonb (the labels reference them), and the
  geometry comes from apf2's `geom_point` — the sources' data carries no
  extractable coordinates (Info Flora 2017 delivers 1-km-grid precision
  only), so `geometry_method` stays NULL. Labels mirror apf2's `beob_label`:
  `YYYY.MM.DD: Autor (Quelle)`. beob are scoped to an art by apf2's own
  rule — the ap's `apart` rows: the ae_taxonomies ids the ap associates
  itself with (usually the same taxid in several taxonomies; 60 of 600 aps
  also list a second, closely related taxid, whose beob apf2 shows too).
  Absenzen (confirmed absences, apf2 `beob.absenz` — for Abies alba 320 of
  the 469 EvAB rows) set the `absence` column (see section 10); the
  nav-data hooks append a red translated badge (`AbsenzBadge`) to their
  labels in tree, lists and breadcrumbs — apf2 marks them with a distinct
  icon
- historizations (apf2: `ap_history`, `pop_history`, `tpop_history` — one
  snapshot per `(year, row)`, usually for the years in which a report was
  written) as `subprojects_history`/`places_history` versions (see below)
- yearly place reports (apf2: `popber`/`tpopber` → `check_reports`,
  `tpopmassnber`/`popmassnber` → `action_reports`) — the source of the
  report's B and C tables

Pipeline (run from the repo root):

```bash
APF2_SCOPE='single:Abies alba Mill.' APF2_OUT="$PWD/seed-data/apflora/apf2-abies.json" \
  npm run apflora:extract # apf2 dump -> seed-data/apflora/apf2-abies.json: Abies alba alone
npm run apflora:generate  # -> backend/db/init/11b_seedApfloraExampleData.sql
npm run sync-sql          # -> backend-dev/db/init/, which the dev image is built from
cd backend-dev && docker compose down -v && docker compose up -d --build
```

The extracted JSON and the generated SQL file are **local-only** (gitignored):
they contain unpublished apf2 data, and the apf2 repo/dump is expected to exist
whenever the import is (re)run. The dump is in archive format 1.16: the
`pg_restore` on PATH must be PostgreSQL 17 or newer. All generated ids are
deterministic (md5-derived, uuidv7-shaped), making the seed idempotent
(`ON CONFLICT DO NOTHING`); row-count asserts at the end of the file fail init
loudly if anything is missing. A clone without these files does not skip the
project: `11c_seedApfloraCharts.sql` references a unit that only `11b` seeds,
so the init stops at `11c`, and the container restarts on the half-built
database and reports healthy (CLAUDE.md, "A from-scratch build needs the local
`11b` seed").

The file must run after `11a_seedApfloraTaxonomies.sql` (it links into the
seeded DB-TAXREF (2017) taxa) and before `12_writePermissionTriggers.sql`
(which rejects non-JWT writes). Note: the docker entrypoint sorts init files
with `en_US.utf8` collation, where underscores are ignored in comparisons —
that is why the files are numbered `11a`/`11b` rather than sharing an `11_`
prefix.

## Known Gaps Found While Importing (ps vs apf2)

Potential missing features, surfaced by mapping apf2 data into ps:

1. **Subset counts double-count**: apf2 einheiten like "davon blühende
   Pflanzen" are subsets of "Pflanzen total". ps units are flat — summing
   `check_taxa` per check mixes totals with subsets.
3. **No person directory**: apf2 links `adresse` records (Bearbeiter,
   EK-Kontrolleur). ps fields are free text — no consistency or autocomplete.
4. **No control planning**: apf2 `ekfrequenz` (interval in years + start year +
   abweichend) drives "fällige Kontrollen". ps has no equivalent; only the
   start year/flag were imported as fields.
5. **`field_sorts` has no level column**, but `fields` for `places` exist per
   level — one sort order per table is shared across levels.
6. **apf2 keeps `jahr` and `datum` separately**; ps checks/actions only have
   `date` (rows with only a year were seeded with January 1st of that year).
7. **Massnahmen counts are inline in apf2** (`anz_pflanzen`, `anz_triebe`,
   `zieleinheit_*` as columns) while ps offers `action_quantities`/`action_taxa`
   — the import keeps them as plain fields because the unit semantics
   ("Pflanzen total" vs. planted plants) don't map 1:1.

## Reports For Past Years (Historization)

Reports are per year (`subproject_reports.year`). Rows that carry their own
date — checks, actions, goals — are simply filtered by the report year. Rows
without a date — subprojects and places (status, apber_relevant, start_year)
— may have changed since, so their state for a past report year is read from
historization.

### How the state of a year is calculated

- Historizations are dated **Dec 31, 12:00 UTC of the year they describe**
  (`sys_period` lower bound). Each version runs until the next
  historization of the same row; the last one ends at Jan 1 of the seed's
  generating year, where the live rows' trigger-maintained `sys_period`
  takes over.
- A report for year Y reads, per row, **the last version whose `sys_period`
  contains the end of Y** (`Dec 31 12:00 UTC`) — i.e. the last
  historization before the end of the report year. Rows without a valid
  version (not yet existing, or deleted back then) drop out of that year.
- Consequently only years with historizations exist as report years —
  **plus the current one**, which the live rows cover.
- Nothing is synthesized: the import only maps the historizations apf2
  actually contains.

### Where it is implemented

- Import: `extract_apflora_example.mjs` pulls `ap/pop/tpop_history` into
  `apf2-example.json` (key `histories` per row); `generate_apflora_example_sql.mjs`
  maps them to `places_history`/`subprojects_history` rows, creating the
  yearly partitions it needs (the history tables are partitioned by
  `updated_at`) and setting `REPLICA IDENTITY FULL` on all partitions — the
  seed's idempotent `DELETE`s require it under the Electric publication,
  because history tables have no primary key.
- Runtime: history tables are server-only (not synced to clients). Reports
  query them **directly via PostgREST** — `src/components/shared/reportVersions.ts`
  fetches live + history versions of the art's subprojects/places
  (online only) and caches them with react-query (`staleTime: Infinity` —
  history is immutable, so repeatedly opened reports are served from the
  cache). `asOfYear()` picks the valid version per row.
- Consumers: the data-driven report tables (`reportComponents.tsx`) are
  1:1 ports of apf2's `jber_abc` SQL (`apf2/sql/apflora/functions/jber_abc.sql`),
  so the printed numbers equal apf2's AP-Bericht: A (Grundmengen) counts
  pop/tpop statuses from the as-of rows (tpops under non-potential pops,
  `bekannt_seit` vs the AP start year decides vor/nach AP, places without
  `bekannt_seit` never count); B (Bestandesentwicklung) counts the yearly
  `check_reports`; C (Zwischenbilanz) counts actions plus the latest
  `action_reports` beurteilung per place. The place-based chart series
  (`buildData`) compute from the as-of rows; dated series (checks/actions)
  stay on the local, year-filtered data. Like apf2's chart functions
  (`tpop_kontrolliert_for_jber`, `pop_nach_status_for_jber`,
  `ap_ausw_pop_menge`), report charts only show the historized years up to
  the report year — plus the current year when it is the report year. The
  place series follow `tpop_kontrolliert_for_jber` exactly: per year the
  historization snapshot without potential places (status 300) and without
  `bekannt_seit`, tpops only under a qualifying pop and if report-relevant,
  and erloschen tpops (status 101/202) only in the first year of that
  status. The kontrolliert series counts `check_reports` (apf2: `tpopber`),

  The _Populationen nach Status_ chart builds apf2's six A-table series
  (ursprünglich / angesiedelt vor/nach Beginn AP / erloschen vor/nach /
  Ansaatversuch, with apf2's colors) per historization year, using the
  start year of the subproject's version of that year —
  `pop_nach_status_for_jber` ported 1:1. A `ProgrammInfo` building block
  shows Start Programm (the subproject's start year), Erste Massnahme and
  Erste Kontrolle (the earliest action and check years), like apf2's report
  header. The _Triebe total_ chart ports
  `ap_ausw_pop_menge`: per historization year, every qualifying tpop carries
  its latest zaehlung of the zielrelevant unit up to that year (lookback),
  plus the year's anpflanzung planting when it had no zaehlung; series per
  population, ursprünglich ones translucent green, angesiedelt orange.
  not checks. While offline or before the
  versions arrive, the current local state is used as fallback.

- Demo: the 2020 Aldrovanda report (seeded in `11d_seedApfloraReport.sql`)
  is calculated from the 2020 historizations; compare with the 2025 report
  to see the difference.

## Files Involved

- Sync script: `scripts/sync-sql.mjs`
- Hook installer: `scripts/install-git-hooks.mjs`
- Hook file: `.githooks/pre-commit`
- NPM scripts: `package.json`

# 3. Login

## Email and Password

### Register

### Log in

### Change password

### Change e-mail

The e-mail is the login identity, so it changes on the auth server only, in two verified steps — the e-mail code plugin's own change (`emailOtpOptions.changeEmail` in `backend/auth/auth.mjs`, the same in `backend-dev/auth/auth.mjs`):

1. `POST /auth/email-otp/send-verification-otp` `{ email: <current>, type: 'email-verification' }` sends a code to the current address. With `verifyCurrentEmail` the next step insists on it: a stolen session alone cannot move the account.
2. `POST /auth/email-otp/request-email-change` `{ newEmail, otp }` checks that code and sends the new address its own. An address that has an account of its own is answered like any other but gets no code, so nobody learns the address is taken.
3. `POST /auth/email-otp/change-email` `{ newEmail, otp }` checks the second code and writes the address, verified.

The dialog is `ChangeEmailDialog` (one of `UserDialogs`, opened by the e-mail row of the settings page); `src/modules/changeEmail.ts` holds the validation and the error mapping. A code is six digits, lives five minutes and takes three tries; the plugin limits each of the endpoints to three calls a minute.

better-auth's link-based `/change-email` stays off: it needs `emailVerification.sendVerificationEmail`, which the code plugin replaces (`overrideDefaultEmailVerification`).

The database keeps the two in step:

- `enforce_users_email_auth_only_trigger` (`12_writePermissionTriggers.sql`): a request of the app — one with a session's claims — cannot change `users.email`; `apply_operations` reports it as `permission`. The auth server and the seeds connect without claims. An address nobody verified must not become a login identity.
- `users_email_update_trigger` (`07_triggers.sql`) moves the directory with a changed address: a `project_users` row the user claimed (it carries `auth_user_id`) gets the new address, as do the labels of its role rows. A row of the same project that already carries the new address is left alone — `(project_id, email)` is unique, and that row is the invite of whoever owns the address. Rows nobody claimed keep theirs: they belong to the address, not to a person. The billing contact of the user's accounts (`accounts.email`) follows too while it still is the old address — the seed writes it, nothing in the app edits it — and a contact set apart stays. Without that the tripwire of `deploy-backend.sh` for `apflora_migrated` (a directory row's address against the account's) would refuse every backend deploy as soon as the owner changes their address.

**Deploying to an existing database:** re-apply `07_triggers.sql` and `12_writePermissionTriggers.sql` (both idempotent; a backup first, as before any apply), then deploy the auth server, then the frontend. Pipe each file into `psql --single-transaction -v ON_ERROR_STOP=1` over SSH (`docker exec -i ps_db psql … < file`), with `lock_timeout` set through `PGOPTIONS`: `psql` ignores its input when given `-c`, and then reports success having done nothing. Rehearse on a copy first — the backup restored into another database of the dev cluster, the two files applied, the schema dumped before and after — that is how the billing contact was found.

**Tests:** `tests/authEmailChange.test.ts` runs the plugin's options in a process, with the codes read from the line the server logs when Mailgun is not configured; `tests/userEmailChange.test.ts` runs the two triggers on the real schema; `tests/changeEmail.test.ts` the validation and the error mapping; `e2e/settings-email-change.spec.ts` the dialog through the real stack, with the codes read from `auth_verifications` (the plugin stores them in plain text).

### Forgot Password

## OAuth, Social sign-on (SSO)

A provider is enabled by its credentials in the auth server's environment. Without them the server starts without it, does not list it at `GET /auth/sso-providers`, and the login page shows no button for it.

| Provider             | Environment                                      | Button                   |
| -------------------- | ------------------------------------------------ | ------------------------ |
| Google               | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`       | "Mit Google anmelden"    |
| Microsoft (Entra ID) | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | "Mit Microsoft anmelden" |

A sign-in that fails comes back to the login page with `?error=<code>`, which the page turns into a message (`getOAuthErrorKind` in `src/modules/signInError.ts`).

"Anmeldemethoden" on the settings page (`/data/settings`, see "Settings page" below) lists the ways into the account and lets users link or unlink Google and Microsoft themselves (`account.accountLinking.allowDifferentEmails`: the provider's address may differ from the account's — for this explicit, authenticated flow only; linking at sign-in still needs matching addresses). A provider account that already has an account of its own is refused by the library (`account_already_linked_to_different_user`); uniting two accounts would be a merge. A provider whose sign-in presents an e-mail that already belongs to a verified account links the two (the library's rule); an account whose e-mail was never verified is left alone and the user is told to sign in as before.

### Microsoft (Entra ID)

**App registration** — one, by the owner (Entra admin center → App registrations → New registration):

1. Supported account types: "Accounts in any organizational directory and personal Microsoft accounts". That matches the default `MICROSOFT_TENANT_ID=common`.
2. Redirect URI, type Web: `https://auth.promote-species.app/auth/callback/microsoft`. For the dev stack add `http://localhost:3003/auth/callback/microsoft`.
3. Certificates & secrets → New client secret. Its **value** is `MICROSOFT_CLIENT_SECRET`; the application (client) ID is `MICROSOFT_CLIENT_ID`.
4. API permissions: the sign-in asks for `openid profile email` only. Remove the preselected `User.Read` if the consent screen should show nothing else.
5. Organisations whose tenants do not let users consent need an administrator to allow the app once: `https://login.microsoftonline.com/<tenant-id>/adminconsent?client_id=<MICROSOFT_CLIENT_ID>`.

**Server environment** — `backend/.env` on the production VM or `backend-dev/.env` locally, then restart the auth service:

```
MICROSOFT_CLIENT_ID=
MICROSOFT_CLIENT_SECRET=
# optional: which accounts may sign in — common (default), organizations or consumers
MICROSOFT_TENANT_ID=
```

**Which e-mail is trusted** (`backend/auth/microsoftIdentity.mjs`): the library's stock rule takes the e-mail claim of the token, which for work accounts repeats an attribute the organisation's administrators may set to any address — a way to take over existing accounts, since accounts are linked on that address. The sign-in therefore trusts:

- personal Microsoft accounts: the e-mail Microsoft confirmed when the account was created;
- work and school accounts: the sign-in name, when it is an e-mail at the organisation's own domain (a domain can only be added to a tenant by proving it is owned).

Anything else is refused with the message about the missing confirmed e-mail: names at `tenant.onmicrosoft.com`, guest names (`#EXT#`) and accounts without an e-mail as sign-in name. These users sign in with password, Google or a passkey. Profile photos are not imported.

## Add password after registering with OAuth

# 4. App Admin Access

App-admin access is configured via frontend env variable:

- `VITE_APP_ADMIN_EMAILS`

Format:

- Comma-separated email list
- Example: `VITE_APP_ADMIN_EMAILS=alex@gabriel-software.ch,alex.barbalex@gmail.com`

Behavior:

- Emails are trimmed and compared case-insensitively.
- If the variable is empty or missing, nobody is treated as app admin.
- Do not hardcode admin emails in routes/components. Use `src/modules/appAdmins.ts`.

# 5. Authentication Flow

## Registration

Users register with email, password, and an auto-derived display name (the local part of the email address). The `name` field is required by the backend and is set automatically — the frontend derives it from the email before calling `signUp.email()`.

After successful registration the user is taken to the sign-in form and shown a success message advising them to check their email.

## Email Verification Grace Period

New users can log in immediately after registration without verifying their email. They have **1 hour** from account creation to complete verification before they are automatically signed out.

### How it works

1. **Grace window** — defined in `src/modules/emailVerificationGrace.ts`:
   - `EMAIL_VERIFICATION_GRACE_MS = 60 * 60 * 1000` (1 hour)
   - `getVerificationDeadlineMs(user)` — returns `user.createdAt + 1 hr` or `null` if already verified or missing
   - `isVerificationGraceExpired(user, nowMs?)` — returns `true` when deadline has passed

2. **Route guard** — `src/routes/data/route.tsx` `beforeLoad` checks `isVerificationGraceExpired`. If expired, it redirects to `/auth?verificationExpired=true`, which shows an error message on the auth page.

3. **In-app banner** — `src/components/EmailVerificationBanner.tsx`, mounted in `src/components/LayoutProtected/index.tsx`:
   - Visible whenever the session user has `emailVerified: false` and is still within the grace window.
   - Shows a live countdown (`HH:MM:SS`) to forced logout.
   - **Resend** button — POSTs `{email, type: 'email-verification'}` to `/auth/email-otp/send-verification-otp`.
   - **OTP input + Verify** button — POSTs `{email, otp}` to `/auth/email-otp/verify-email`; reloads the page on success.
   - When the countdown reaches zero, `signOut()` is called automatically and the user is redirected to `/auth?verificationExpired=true`.

### Relevant files

| File                                                | Purpose                                                                       |
| --------------------------------------------------- | ----------------------------------------------------------------------------- |
| `src/modules/emailVerificationGrace.ts`             | Grace window helpers & expiry check                                           |
| `src/components/EmailVerificationBanner.tsx`        | Countdown banner with resend + OTP verify                                     |
| `src/components/EmailVerificationBanner.module.css` | Banner styles                                                                 |
| `src/routes/data/route.tsx`                         | Route guard that enforces expiry                                              |
| `src/routes/_layout.auth.tsx`                       | Adds `verificationExpired` search param to auth route                         |
| `src/components/Auth.tsx`                           | Shows grace-expired error and post-signup success message                     |
| `backend-dev/auth/auth.mjs`                         | `requireEmailVerification` controlled by `REQUIRE_EMAIL_VERIFICATION` env var |

### Dev environment note

In `backend-dev`, email verification is **disabled by default** (`REQUIRE_EMAIL_VERIFICATION` env var defaults to `false`). This means new users can log in without any OTP step.

To test the full OTP flow locally when Mailgun is not configured, check the auth container logs — the OTP is printed there:

```bash
docker compose logs auth --tail 50
```

To enable verification in dev, set `REQUIRE_EMAIL_VERIFICATION=true` in the dev environment and restart the auth container.

## Settings page

Everything about the signed-in user is on `/data/settings` (`src/formsAndLists/settings/index.tsx`). The header's avatar button (`src/components/LayoutProtected/Header/User/UserButton.tsx`) opens the page. Pressed again on the page, it goes back to where the page was opened from; opened directly (bookmark, new tab) it goes to the start page.

| Section                | Content                                                                                   | Stored in                                             |
| ---------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Anmeldung & Sicherheit | e-mail address (changed in a dialog of its own), sign-in methods, password, 2FA, passkeys | auth server; the e-mail is the `users` row            |
| App-Einstellungen      | form layout, language, appearance, navigation                                             | `users` row, or this browser only (`atomWithStorage`) |
| Deine Daten            | export, delete account                                                                    | —                                                     |
| Abmelden               | sign out                                                                                  | —                                                     |

The sign-in entries and "Abmelden" open the dialogs the header owns (`UserDialogs` next to the button, through `userDialogAtom` in `userDialog.ts`). The passkey prompt opens the passkey dialog the same way.

The user record (`src/formsAndLists/user/index.tsx`) is a record like any other. Its e-mail is read-only on every row, and the row has no generic delete button: "Konto löschen" on the settings page is the way to delete it, as it clears the local data too.

The e-mail is a sign-in row too, with "ändern": it opens `ChangeEmailDialog` (see "Change e-mail" above), which changes the address in two verified steps on the auth server — a code to the current address, then one to the new one. Nothing in the app writes `users.email`, and the database refuses it to a request of the app (`enforce_users_email_auth_only_trigger`). The row shows the session's address, so it is right at once; the user's row in the browser's database follows with the sync.

## Removing a User

A user can delete their own account on the settings page (`src/formsAndLists/settings/index.tsx`) in the **Deine Daten** section.

### What happens

1. The button is red. A confirmation dialog (`src/formsAndLists/settings/DeleteAccountDialog.tsx`) warns the user that deletion is **permanent and irreversible**, hints that they can export their data first, and asks for the account's e-mail address: "Konto dauerhaft löschen" stays disabled until it is typed.
2. On confirmation, a `DELETE FROM users WHERE user_id = $1` is sent directly to the PostgREST API (`constants.getPostgrestUri()`). Referential integrity (cascade deletes) removes all related data server-side.
3. After a successful delete, `clearLocalSyncedData()` is called to wipe local PGlite state, IndexedDB databases, browser caches and persisted localStorage.
4. The browser is redirected to `/`.

### Relevant files

| File                                                | Purpose                                         |
| --------------------------------------------------- | ----------------------------------------------- |
| `src/formsAndLists/settings/index.tsx`              | "Delete account" button in the data section     |
| `src/formsAndLists/settings/DeleteAccountDialog.tsx` | Confirmation dialog; executes the delete + wipe |
| `src/modules/clearLocalSyncedData.ts`               | Clears all local sync state and caches          |

The red outline and text of the two delete buttons come from `src/formsAndLists/settings/dangerButton.module.css`.

# 6 User Roles

The user-facing documentation of this model lives in `docs/docsMd/user-roles_{de,en,fr,it}.md` — it is the source of truth for the roles model. Keep it correct and translated in all four languages.

## Rules

1.  User owns own user row, related accounts, projects and other data
2.  Roles are (from high to low): owner, designer, writer, reader
3.  Projects, subprojects and places have `..._users` tables to set a user's role
4.  A users role always includes all the lower roles. They are not separately set, only a single role is set
5.  (Only) Owners can set designer roles
6.  (Only) Owners and designers can set writer and reader roles
7.  Only triggers set owner roles, users can't
8.  When a role is set, it's effect extends down all relations (n-sides) - even if (which should not happen) it has not been set in a `..._users` table in between.
9.  Setting lower rights at a lower level is not expected. Example: When a user has reader role on project, all its data can be synced without checking lower levels
10. Higher rights can be given at lower levels, their effect extending down as well. Example: A reader who shall be writer on a subproject needs the reader role on its project to sync in parent data
11. Setting lower roles at higher levels after having set higher ones lower down will nuke higher roles at lower levels. That's a problem we will have to live with? Will have to inform users if this happens in projects/subprojects
12. Owners are recognized by the 'owner' role given (the trigger that sets the owner roles uses above definition of what a user owns)
13. Only the owner of an account (`accounts.user_id`) can create projects in that account. Enforced in `enforce_projects_write` (backend) and `checkWritePermission` (client)
14. Only owners and designers of a project can create subprojects in it (writers may edit existing ones). Enforced in `enforce_subprojects_write` (backend) and `checkWritePermission` (client)
15. Only project designers and owners can change or clear `projects.geometry`, the optional WGS84 MultiPolygon project area. This is a column-specific restriction in `enforce_projects_write`, not a change to permissions on other project fields.

## Implementation

1.  Read above rules to understand why and how to implement
2.  We do not need sql to migrate existing implementations. After this rebuild we will rebuild the (experimental) production server from scratch
3.  account_id is currently part of many tables. In most cases it is redundant and should be removed. Keep it in: accounts and projects. Ensure there is no code left referencing it
4.  Roles: Change `user_roles_enum` to be `('reader', 'writer', 'designer', 'owner')`. Add them in this order to make this the official, sortable and comparable order (https://www.postgresql.org/docs/current/datatype-enum.html#DATATYPE-ENUM-ORDERING)
5.  Ensure code using user_roles_enum is updated, i.e. /home/alex/Documents/GitHub/ps/src/modules/constants.ts.userRoleOptions, /home/alex/Documents/GitHub/ps/backend/db/init/10_seedGeneralTestData.sql (manager role no more needed as trigger will set owner), comments in createTables sql files, /home/alex/Documents/GitHub/ps/src/components/Tree/Project/Editing.tsx.userMayDesign, /home/alex/Documents/GitHub/ps/src/formsAndLists/project/DesigningButton.tsx.userMayDesign. Ensure the previous roles are no more used anywhere and replaced in a meaningful way
6.  Ensure a user can have only a single role in a `..._users` table (combination of parent table id and user_id must be unique)
7.  Build on update, on insert and on delete of `..._users` tables triggers to upsert or remove roles in lower (n-side) `..._users` tables
8.  On insert triggers in projects set this users role to 'owner'
9.  On insert triggers in subprojects and places tables fetch and set this users roles from the parent (next up in the hierarchy) `..._users` table
10. Ensure triggers dont cascade recursively: use `pg_trigger_depth()` (https://www.postgresql.org/docs/9.2/functions-info.html) to only run on `WHEN (pg_trigger_depth() < 1)`. See: https://stackoverflow.com/a/14262289/712005 and https://dba.stackexchange.com/a/163152/51861. Beware: this will not work in casee where the spreading trigger _should_ react to a different trigger. Which _is_ what we want: only run when a user (with the needed rights) changes rights. The trigger thus has to update ALL lower level `..._users` tables
11. Ensure these triggers do not run on sync (using `current_setting('electric.syncing', true)` as for instance in observation_imports_label_creation_trigger)
12. Add subqueries (https://electric-sql.com/docs/guides/shapes#subqueries-experimental) to shape params in /home/alex/Documents/GitHub/ps/src/modules/startSyncing.ts to ensure only allowed rows are synced in (user has reader or higher role in the relevant parent table which is projects, subprojects or places set in the respective xxx_users table). Keep an eye on whether these subqueries are reasonable or if we need to create user-hidden xxx_users tables fed by triggers
13. Alter app side write operations to respect roles and surface when writer or higher role is missing
14. Alter postgrest API requests to send an authorization header that is checked on the server. Return meaningful messages if authorization fails. App-side roll back operation. Done: JWT Bearer token sent on all PostgREST writes; JWT errors invalidate the token cache and notify the user; permission-denied (42501) errors revert the optimistic change in PGlite, remove the queued operation, and show a notification. See `src/modules/fetchPostgrestToken.ts`, `executeOperation.ts`, `observeOperations.ts`.
15. Alter postgrest API to ensure user may run this write operation according to the rules above. If not return a meaningful message which is surfaced in the ui and rolls back the operation that caused it Done: `backend/db/init/12_writePermissionTriggers.sql` adds BEFORE triggers (`WHEN pg_trigger_depth() < 1`) on all project/subproject/place-scoped tables. Each trigger reads the JWT `user_id` via `get_jwt_user_id()`, checks the role hierarchy via `user_can_write_project` / `user_can_write_subproject` / `user_can_write_place`, and raises a `42501` exception with a descriptive message + hint if access is denied. `*_users` tables require designer+ via `user_can_manage_*_roles` helpers. ElectricSQL sync is skipped via `is_electric_sync()`. The app-side `42501` handler in `observeOperations.ts` surfaces the hint text and reverts + removes the operation.
16. Alter electric-sql endpoint to accept only authorized requests: https://electric-sql.com/docs/guides/auth#proxy-auth
    - Added `GET /auth/electric/check` to both auth servers: stateless HS256 JWT verify using `PGRST_JWT_SECRET`, no DB lookup
    - Dev `Caddyfile`: `forward_auth @notOptions localhost:3003 { uri /auth/electric/check }` on the `localhost:3001` Electric proxy
    - Prod `backend/caddy/Caddyfile`: same `forward_auth` on both `sync.xn--arten-frdern-bjb.app` and `sync.promote-species.app`
    - `startSyncing.ts`: fetches the PostgREST JWT via `fetchPostgrestToken()` at startup and passes it as `Authorization: Bearer` header to every shape subscription via the `Object.fromEntries` shape map

17. Critical for speed: Updates on role changes high up in the hierarchy: should happen batched
18. Critical for speed: Sync subqueries
19. Critical for speed: Write checks, especially when data is imported. Batch imports!
20. Most critical for speed: Ensure that changing a role does not lead to re-syncing already synced rows other than `..._users` or for users not involved. This rules out the array-column per role approach!
21. Reads through PostgREST were not covered by 12–16: the write-permission triggers gate writes, the Electric shapes gate sync, so any signed-in user could read every table through the API. Done: `backend/db/init/31_rolePolicies.sql` adds row-level security for `app_user` — see section 19.

You can now log in at the dev backend as test@test.ch / test-test-2026 and see all the seeded data (email verification is disabled in dev; accounts older than the 1-hour grace period need `email_verified = true` in the db)

## Target Model For The User-Roles Rebuild (agreed 2026-08-22)

The current model conflates two concepts in the global `users` table: login identity and project collaborators. The rebuild separates them. See also `docs/docsMd/user-roles_{de,en,fr,it}.md` — the user-facing doc must be rewritten after the rebuild.

### Principles

1. Login identity is global. A person logs in once; login emails are globally unique. The `users` table serves auth only (email, email_verified, name) and is never exposed in project UIs or synced to other users' devices beyond their own row.
2. Collaborator identity is project-scoped. Each project keeps its own directory of people (`project_users`), keyed by email. Emails may overlap across projects; within a project an email identifies exactly one collaborator.
3. People and roles are separate. `project_users` lists people; `*_roles` tables assign roles at three symmetric scopes (project, subproject, place level 1/2).
4. Accounts own projects and finance the app. Only the account owner may create projects in it (rules 13, enforced in `enforce_projects_write` and `checkWritePermission`).
5. Owner roles are set only by triggers (rule 7).
6. The role enum stays: `('read-specific', 'read-all', 'write-specific', 'write-all', 'design', 'own')`. One role per user per scope, explicit via UNIQUE constraint.

### Schema

```sql
-- auth only (better-auth user table); NOT referenced by project data anymore
users (user_id, email UNIQUE, email_verified, name, ...)

-- billing unit; owns projects. email = billing contact
-- (may default to the owner's auth email)
accounts (account_id, user_id -> users, email, type, ...)

-- per-project directory of collaborators
project_users (
  project_user_id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects,
  email text NOT NULL,            -- trimmed, lowercased on write
  auth_user_id uuid DEFAULT NULL REFERENCES users,  -- stamped on claim (see below)
  UNIQUE (project_id, email)
)

-- role assignments: same shape at every scope
project_roles    (project_role_id    PRIMARY KEY, project_id,    project_user_id, role, UNIQUE (project_user_id, project_id))
subproject_roles (subproject_role_id PRIMARY KEY, subproject_id, project_user_id, role, UNIQUE (project_user_id, subproject_id))
place_roles      (place_role_id      PRIMARY KEY, place_id,      project_user_id, role, UNIQUE (project_user_id, place_id))

-- all three role tables:
--   project_user_id REFERENCES project_users ON DELETE CASCADE
--   role user_roles_enum NOT NULL
```

Uuid primary keys everywhere — the optimistic-write/operation-queue/revert machinery keys on row ids; email is a join key, never a primary key.

No `name` column: collaborators are identified and displayed by email (labels are email-based today too); display names for logged-in users come from the auth `users` table. If ever needed, a nullable `name` can be added later (non-breaking).

### Triggers

All guarded with `WHEN (pg_trigger_depth() < 1)` and skipped when `electric.syncing` (as today):

1. `projects` insert owner trigger: insert a `project_users` row with the account owner's auth email (claim it immediately: set `auth_user_id`) plus a `project_roles` row with role `own`.
2. Email normalization on `project_users` writes: `trim(lower(email))`, so every email comparison (login match, sync shapes) is exact.
3. Role cascade (replaces items 7/9): setting a general role copies it into the lower `*_roles` tables; setting a `-specific` role removes lower rows; inserting a subproject/place copies roles from the parent scope. Symmetric because all role tables share the same shape.
4. Label triggers: denormalize `email (role)` labels onto the `*_roles` rows from the directory, so list views don't join. Editing a person's email in the directory refreshes labels everywhere (replaces `users_*_label_trigger`).

`07b_placeRoleInheritance.sql` handles the two place levels. A general population role grants the same role on its subpopulations; a newly created subpopulation inherits from its population, not directly from the subproject. Changing the population role to specific or removing it clears that member's child assignments. For an existing server, apply this file in one transaction before updating the frontend. It installs the triggers without changing existing grants. Review any missing historical assignments with the project owner before repairing them; do not replay all population grants, since doing so would overwrite deliberate child roles. **Applied to production on 11 December 2026**, after a dump (`/root/ps-backup-20261211-2125-before-place-inheritance-and-map-templates.dump`) and a rehearsal on a restored copy in a scratch database of the server's own cluster (the data never left the server): a catalog snapshot of the triggers, functions and columns before and after showed exactly the intended changes, and production's end state was identical to the rehearsal's. No historical grants were repaired.

### Access resolution (login -> roles)

1. On login (or app start), match the authenticated email against `project_users.email` (normalized) — for an invitation, an entry nobody has claimed. An entry that carries `auth_user_id` belongs to that user alone, whatever address it carries: the address may be an old one, and a later owner of it must not inherit the entry's roles. A changed login address moves the entries the user claimed (`users_email_update_trigger`, 07_triggers.sql).
2. Sync shapes use the same resolution, e.g.:
   - `project_users`: `WHERE project_id IN (SELECT ... matched for this auth user)` — the auth user's visible projects
   - `*_roles` / project data: via `project_user_id IN (SELECT project_user_id FROM project_users WHERE auth_user_id = $1 OR (auth_user_id IS NULL AND email IN (SELECT email FROM users WHERE user_id = $1)))` — claimed by the user, or an invitation to their address
3. Server-side permission triggers (`12_writePermissionTriggers.sql`) and the client-side `checkWritePermission.ts` resolve `email -> project_user_id -> role` and check the role at the target scope or an ancestor. `projects` INSERT stays account-owner-only. One rule everywhere: `user_project_user_ids` (11e_writeAccessHelpers.sql, read by the row policies too), the shapes (shapeDefinitions.mjs) and the browser's queries. tests/directoryEntryAccess.test.ts and e2e/directory-entry-access.spec.ts hold it.

**Deploying to an existing database:** re-apply `11e_writeAccessHelpers.sql` (`CREATE OR REPLACE` only, idempotent; a backup first, as before any apply) — the row policies follow it through `jwt_project_user_ids` — then deploy the auth server, which holds the shapes, then the frontend: an older frontend asks for the old shapes and is refused until it has reloaded.

The map uses the server's `user_can_write_subproject` and `user_can_write_place` predicates locally to choose writable parents, including offline. Their source is `backend/db/init/11e_writeAccessHelpers.sql`, mirrored to PGlite by `npm run sync-sql`. Live queries calling these functions should include the `roleDependencies` CTE from `src/modules/writeAccess.ts` to react to role changes.

### App-side consequences

- User pickers inside a project list only that project's `project_users` (directory). "Add user" creates a directory row with just the email — no global `users` row is created for collaborators.
- The three role forms (project/subproject/place) edit `*_roles` rows; operations queue/revert targets their PKs.
- The `users` route/list shrinks to account/auth concerns (own user, own accounts).
- Role options: all six roles remain visible (Owner renders for owner rows); only triggers can set `own`.
- The seeded exports and quality controls still named the old tables until 14 December 2026 (an export failed with `relation "place_users" does not exist`). They now count `subproject_roles` and `place_roles`; "Projekt-Benutzer ohne Anmeldung" lists the directory entries nobody has claimed (`auth_user_id IS NULL`), "Projekt-Benutzer ohne Rolle" those without a `project_roles` row, and the subproject and place user checks are gone. The seeds never overwrite a stored query, so an existing database needs `37_fixSeededUserQueries.sql` once ("Deploying to an existing database"). `tests/seededQueries.test.ts` runs every seeded query against the schema.

### Concept mapping (old -> new)

| current                          | rebuild                                                      |
| -------------------------------- | ------------------------------------------------------------ |
| `users` (global, exposed)        | `users` = auth only; `project_users` = per-project directory |
| `project_users` (user_id + role) | `project_users` (directory) + `project_roles`                |
| `subproject_users`               | `subproject_roles`                                           |
| `place_users`                    | `place_roles`                                                |
| `place_users.label` (from users) | label triggers off `project_users`                           |
| AddUserButton inserts into users | AddUserButton inserts into project_users                     |
| login = users.user_id            | login -> claim (`project_users.auth_user_id`)                |

### Open decisions

1. Claim-on-login: decided on 2.12.2026 — the e-mail matters for an entry nobody has claimed only, a claimed entry is its user's alone (see "Access resolution"). A changed login address moves the claimed entries, so there is no re-claim flow.
2. `accounts.email`: explicit billing-contact column (may differ from the owner's login email) vs derived. Recommended: explicit, defaulting to the owner's email.
3. Pending-invite state: do directory rows need a state column (invited/active) before the person first logs in?

# 7 Documentation

## Goals

- we want the user to find documentation on the /docs route
- we will also link to docs from many pages inside the app
- a docs url should be: /docs/{doc title slugified to lowercase, spaces to -}
- this route needs no login nor database thus it will always load very fast
- for navigation we have a symbol-button in the app header (home: left of enter, data: left of online). It opens the docs: in a tab of their own from the app, in the same tab on the public pages (see "The Way Back")
- metadata for docs is stored in an array of objects in a metadata.ts file with these keys: 1. id: {doc title slugified to lowercase, spaces to -} 2. label (= title) 3. order 4. isTechnical
- the menu list is on the left (similar to the nav tree in /data). It can be filtered by: all, contentual, technical (these three are mutually exclusive - only one can be choosen, default is all), text (label)
- docs are rendered on the right
- under 1000px view width ony the menu list is rendered (/docs) or the doc (/docs/doc-id)
- give the 1000px some wiggle to prevent the ui from jumping back and forth near this width value
- Doc sources live in two subfolders of `docs/`:
  - `docs/docsMd/` — docs written in Markdown (converted to HTML by the build script)
  - `docs/docsHtml/` — docs written directly in HTML (copied as-is by the build script)
- A build script (`scripts/build-docs.mjs`, run via `npm run docs:build`) combines both source folders into `docs/docs/` — **do not edit files in `docs/docs/` manually**
- The app imports the pre-built `.html` fragments — no runtime Markdown parsing, docs render instantly
- Shared assets (metadata, CSS) live directly in `docs/`
- there exists standard css to style docs similarly and simplify their creation. Things prestyled could be: ol, ul, p, h1, h2, h3. We can add to this later when we use it
- docs will not be added in the ui but by devs in dev mode. Thus they need not editing functionality
- links in docs: another document opens in the same tab, everything else in a new one (see "The Way Back")
- docs need to exist in de, en, fr and it. They will be written in either de or en. the writer creates the four files, adds the language to the file name. The metadata contains the label in four versions, fallback is label_de (later could be added to the docs:build script?)

## The Way Back

The docs are reached from many places, and the way back has to work from each of them. It is decided in one module, `src/modules/docsReturn.ts`; "Zurück" is a button in the docs' header (`components/Layout/Header`).

**From the app** — the header's book icon and every "Dokumentation öffnen" (`openDocs`) — the docs open in a tab of their own. The app stays as it is: a form keeps its state, and nothing is built again on the way back. "Zurück" brings the tab that opened the docs to the front (`window.opener.focus()`) and closes the docs tab. That needs the opener, so `openDocs` opens without `noopener`/`noreferrer`: the docs are this app's own page, the link between the two tabs is harmless.

That is what used to cost the wait. The docs live in the public layout, outside the `/data` route tree, so a docs visit in the app's tab unmounted the whole app shell (`AuthAndDb` → `LayoutProtected`), and the way back mounted it again: every live query of the tree, the list and the map ran once more. Measured on 2026-12-04 (headless Chromium, dev data): the shell was back in 50–140 ms, its data after 0.5–1.5 s of the data pane's spinner — the browser's back button, the title link → Enter and the book icon all alike. In a tab that never had the app (the docs opened by "Dokumentation öffnen", then home → Enter) it is the app's boot instead: PGlite, the schema check and the sync's seven stages, 2.6–4.3 s there.

**In the same tab** (the public pages: home, sign-in) the router remembers the page a navigation into the docs comes from, before the docs mount (`onBeforeRouteMount`, `src/router.tsx`). "Zurück" navigates there, search and hash included, so view state survives.

**Without the opener** — the app's tab was closed in the meantime, or the docs came from a link with `target="_blank"`, which browsers open without an opener — "Zurück" opens the remembered page in the docs tab instead: the app's boot, as after a reload.

**Opened directly** (a bookmark, a shared link) there is no page to go back to: no "Zurück", and the book icon leads to the docs list.

The return target sits in `sessionStorage` (`docsReturn`): per tab, so tabs do not overwrite each other; kept over a reload; cleared on sign-out. A tab opened by `window.open` starts with a copy of its opener's, which is how a docs tab learns the page it was opened from.

Links between documents open in the same tab (`formsAndLists/doc`): the build gives every link `target="_blank"`, and each one would open a tab more — without the way back that tab knows. A click that asks for a tab of its own (middle button, ctrl, cmd, shift) and every other link is the browser's.

`e2e/docs.spec.ts` covers these ways: the public ones, and from the app the tab of their own with the way back to the untouched app.

## Implementation

---

### Step 2 — Build script and standard docs CSS

Create `scripts/build-docs.mjs`:

- Clears `docs/docs/`.
- Reads every `docs/docsMd/*.md` file, converts each to an HTML fragment using `marked` with a custom renderer that adds `target="_blank"` to every `<a>` tag, writes to `docs/docs/{id}.html`.
- Copies every `docs/docsHtml/*.html` file into `docs/docs/`, post-processing each to add `target="_blank"` to every `<a>` tag that doesn't already have a `target` attribute.

Convention: when writing HTML docs in `docs/docsHtml/`, always add `target="_blank"` to links manually so the source is readable without running the script.

Add to `package.json` scripts:

```json
"docs:build": "node scripts/build-docs.mjs"
```

Create `docs/docs.css` with pre-styled base elements:

```css
.doc h1 { … }
.doc h2 { … }
.doc p  { … }
.doc ol, .doc ul { … }
/* etc. */
```

Use a `.doc` wrapper class so styles are scoped and don't bleed into the app shell.

Verify: running `npm run docs:build` with empty `docs/docsMd/` and `docs/docsHtml/` directories exits without errors and `docs/docs/` is empty.

---

### Step 10 — Additional docs

For each new doc:

1. Write the source in `docs/docsMd/{id}_de.md` (Markdown) or `docs/docsHtml/{id}_de.html` (HTML)
2. Add `docs/docsHtml/{id}_en.html`, `docs/docsHtml/{id}_fr.html` and `docs/docsHtml/{id}_it.html`
3. Add an entry to `docs/metadata.ts`
4. Run `npm run docs:build`
5. Commit the source file, the generated `docs/docs/{id}.html`, and the updated `docs/metadata.ts`

## Things to document

# 8 Table Views On Tables

## What it is

A project can define named views on a table, separating it by **rows**
and/or by **columns**. Each view gets its own node in the navigation tree,
its own breadcrumbs, its own list form and edit form — parallel to the
"real" table, which it usually replaces.

- **Rows**: an optional static filter (`filter`) selects the rows of the
  view — same format and semantics as the user's table row filters.
- **Columns**: an optional field group (`field_group_id`) selects the
  columns — the edit form then renders only the group's fields, in the
  usual form order. The list labels are unaffected (they follow the view's
  label recipe, or the legacy `label_by`). Fields of groups used by a view are **reserved**: they
  only render in the views whose group contains them, not in the plain
  form of the table (nor in groupless views). Design mode ignores the
  reservation — designers always see all fields.

Examples (apflora):

- the checks of a Teil-Population are presented as **Feld-Kontrollen**
  (`data.typ IS DISTINCT FROM 'Freiwilligen-Kontrolle'`) and
  **Freiwilligen-Kontrollen** (`data.typ = 'Freiwilligen-Kontrolle'`)
  instead of one combined "Kontrollen" node
- planned: **EK Biotop** — a view on checks combining a row filter with
  the "Biotop" field group (only the biotope columns of the form)

Implemented runtimes:

- `checks` — full runtime (see below): view nodes under places, view
  lists, view check forms with sub-entities, place-level enablement
- `actions` — full runtime like checks: route subtree
  `.../places/<placeId>/table-views/<tableViewId>/actions/**` (both
  levels), nav hooks `useTableActionsNavData`/`useTableActionNavData`,
  `createAction` presets the view's filter values, the action form shows
  only the view's field group, row labels follow its recipe or legacy `label_by`. Enabled per
  place level via the same `place_levels.table_views` map (the switches
  in the place level form list the views of checks, actions and places)
- `subprojects` — single-row runtime: every view on `subprojects` renders
  as a leaf node under the subproject in the nav tree (always, no
  enablement map — apflora's "Idealbiotop" is simply there), its url
  `.../subprojects/<subprojectId>/table-views/<tableViewId>` opens the
  view's form on the subproject row: the Jsonb renderer with the view's
  field group (`SubprojectTableView`). No row filter/label_by — the view
  form hides them for single-row tables
  (`singleRowTableViewTables` in `src/modules/tableViewTables.ts`)
- `places` — single-row runtime per place: views on `places` render as
  leaf nodes under each place (url
  `.../places/<placeId>/table-views/<tableViewId>`, level 2 mirrors),
  opening the view's field group form on the place row
  (`PlaceTableView`). Which levels show them comes from the same
  `place_levels.table_views` map — a view enabled on level 2 appears
  under every level-2 place. The field group should contain fields of
  the matching place level (fields are per level)

Not implemented: `projects` (removed from the tables list again).

## Data model

- **`table_views`** (project-scoped config table, like `fields` or `units`;
  renamed from `filtered_views` 2026-11):
  - `table_name`: the table this view is defined on (`checks`)
  - `name_singular_de` … `name_plural_it`: labels per language (like
    `place_levels`); missing languages fall back to German
  - `filter`: **optional** static row filter in the **same format as the
    user's table row filters** (`TableRowFilter[]`): an array of
    OR-conditions, each an object of AND column conditions. Keys prefixed
    `data.` target the jsonb `data` column. Use `{"$eq": value}` for exact
    matches and `{"$ne": value}` for negated matches (rows with a null
    value included, SQL `IS DISTINCT FROM`) — plain string values compile
    to `ILIKE '%value%'` and would e.g. match both `Kontrolle` and
    `Freiwilligen-Kontrolle`. Examples:
    `[{"data.typ": {"$eq": "Freiwilligen-Kontrolle"}}]`,
    `[{"data.typ": {"$ne": "Freiwilligen-Kontrolle"}}]` (the apflora
    Feld-Kontrollen view: everything except Freiwilligen-Kontrollen,
    including Ausgangszustand and rows without typ). Null/empty = all rows
  - `field_group_id`: **optional** field group — the view's edit form
    shows only these columns (null = all columns). Deleting the group
    sets this to null (`ON DELETE SET NULL`)
  - `label_recipe`: optional field-and-separator recipe for check/action view
    labels. The editor displays the equivalent legacy recipe when it is null.
  - `label_by`: legacy names of data fields appended to the year when labeling the
    view's rows, in apf2 manner (`createComputedLabels.sql`):
    `lpad(year, 4)`, then ": " and the value of each field, e.g.
    "2019: Kontrolle". Fallbacks like apf2: "(kein Jahr)" and "(kein
    <Fieldname>)". Empty/null = year only (apflora Freiwilligen-Kontrollen).
  - `sort`: order in the navigation
  - has a history table (`table_views_history`) and the standard
    project-scoped write permission (`enforce_project_write`)
- **`field_groups`** (project-scoped config table, new 2026-11): named
  groups of fields of a table, reusable in any number of views (and later
  for in-form sections/tabs):
  - `table_name`: the table the grouped fields belong to (`checks`)
  - `name`: e.g. "Biotop"
  - `sorted_field_ids`: `field_id`s (of the project's `fields` rows), in
    form order, stored as **jsonb** — temporal_tables cannot version
    array-typed columns (it fails with a nonsensical "is of type uuid[]
    but ... is of type uuid[]" error, see
    https://dba.stackexchange.com/questions/163340/); no foreign key, ids
    of deleted fields are ignored when rendering. NB: `field_sorts`
    keeps its `uuid[]` because it carries no versioning trigger
  - has a history table (`field_groups_history`) and the standard
    project-scoped write permission
- **`place_levels.table_views`** (jsonb, renamed from
  `place_levels.filtered_views`): map of `table_view_id -> boolean`, per
  place level. This is how views are enabled/disabled per level — just
  like `place_levels.checks`, `actions`, … (missing key = disabled).

## URL namespace

View checks live under their own path segment, keeping the literal
`checks` segment so all `checks`-based lookups keep working (map layers
parse `urlPath.indexOf('checks')`, DrawControl checks the second-to-last
segment, the shared Filter infers its table name from the path):

```
.../places/<placeId>/table-views/<tableViewId>/checks              (list)
.../places/<placeId>/table-views/<tableViewId>/checks/filter       (filter page)
.../places/<placeId>/table-views/<tableViewId>/checks/<checkId>/…  (edit form + sub entities)
```

Level 2 mirrors this under `.../places/<placeId>/places/<placeId2>/table-views/...`.
The route subtrees are copies of the `checks` subtrees (the codebase
duplicates level 1/2 by hand as well). The config lives under
`/data/projects/<projectId>/table-views/` — the list of tables views can be
built on (`src/modules/tableViewTables.ts`: checks, actions, places,
subprojects), per table `/table-views/<tableName>/` the table's
views (drag rows to sort them — persisted as `sort`; the Sortierwert field
in the view form remains as manual fallback), and
`/table-views/<tableName>/<tableViewId>/` the view form (the table is shown
there, chosen by where the view was created). Field groups mirror this:
`/field-groups/` lists the same tables, `/field-groups/<tableName>/` the
table's groups (created there, with the fields multiselect), and
`/field-groups/<tableName>/<fieldGroupId>/` the group form. The view
form's Feldergruppe dropdown links there (especially when the table has
no group yet).

## Where things live

| Concern                                    | Location                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tables + history + permissions + allowlist | `backend/db/init/04, 05, 12, 14_*.sql` (source of truth, then `npm run sync-sql`)                                                                                                                                                                                                                               |
| Sync shape                                 | `backend/auth/shapeDefinitions.mjs` → `src/modules/shapeDefinitions.mjs` (`table_views`, `field_groups`, and the `table_views` column on `place_levels`)                                                                                                                                                        |
| Client write permission                    | `src/modules/checkWritePermission.ts` (`table_views: projectDirect()`, `field_groups: projectDirect()`)                                                                                                                                                                                                         |
| Nav data hooks                             | `src/modules/useTableViewsNavData.ts`, `useTableViewNavData.ts`, `useFieldGroupsNavData.ts`, `useFieldGroupNavData.ts`, `useTableChecksNavData.ts`, `useTableCheckNavData.ts`                                                                                                                                   |
| Sub-entity nav hooks                       | `useCheckQuantitiesNavData`, `useCheckTaxaNavData`, `useCheckQuantityNavData`, `useCheckTaxonNavData`, `useFilesNavData`, `useFileNavData` accept an optional `tableViewId` and insert the path segment                                                                                                         |
| Tree nodes                                 | tree configs in `src/components/Tree/virtual/treeConfigs.tsx` (design mode node + one node per enabled view under a place)                                                                                                                                                                                      |
| View config UI                             | `src/formsAndLists/tableViewsTables.tsx` (tables list) + `tableViews.tsx` (per-table views list with drag-to-sort) + `tableView/` (entity, also reachable from Project Configuration via `Configuration/TableViewsSection.tsx`)                                                                                 |
| Field group config UI                      | `src/formsAndLists/fieldGroupsTables.tsx` (tables list) + `fieldGroups.tsx` (per-table) + `fieldGroup/` (entity, also reachable via `Configuration/FieldGroupsSection.tsx`)                                                                                                                                     |
| Place level UI                             | `src/formsAndLists/placeLevel/Form.tsx` renders a switch per view; `placeLevel/index.tsx` maps `table_view_<id>` switches onto the `table_views` jsonb                                                                                                                                                          |
| View checks list + filter                  | `src/formsAndLists/tableChecks.tsx`, `tableCheck/Filter.tsx`                                                                                                                                                                                                                                                    |
| Subproject view runtime                    | `src/modules/useSubprojectNavData.ts` (leaf navs `table-views/<id>`), `useSubprojectTableViewNavData.ts`, `subproject/TableView.tsx`, breadcrumbs `SubprojectTableViewFetcher.tsx`                                                                                                                              |
| Action views runtime                       | `src/formsAndLists/tableActions.tsx`, `tableAction/Filter.tsx`, `src/modules/useTableActionsNavData.ts`, `useTableActionNavData.ts`; the plain action components (`action/Header.tsx`, `action/WithAll.tsx`, `actionQuantities.tsx`, `actionTaxa.tsx`, sub-entity hooks, HistoryCompares) are tableViewId-aware |
| Place view runtime                         | `src/formsAndLists/place/TableView.tsx`, `src/modules/usePlaceTableViewNavData.ts`, breadcrumbs `PlaceTableViewFetcher.tsx`; leaf navs come from `usePlaceNavData.ts`                                                                                                                                           |
| Check form                                 | the normal check form components; `check/Header.tsx` and `check/WithAll.tsx` insert the path segment and use the view's singular name as title; `check/WithAll.tsx` resolves the view's field group and passes its field ids down as `fieldIds`                                                                 |
| Column restriction                         | `src/components/shared/Jsonb/index.tsx` accepts `fieldIds`; restricted views render only those fields and hide AddField + the undefined-field warnings                                                                                                                                                          |
| Filter atoms                               | one per view, created dynamically: `getTableViewFilterAtom(tableViewId)` in `src/store.ts`; the shared `Filter` component accepts `filterAtomOverride`. Storage keys changed with the rename (`tableView-<id>-filterAtom`) — saved view filters reset once                                                      |
| Breadcrumbs                                | fetcher components `TableView(s)Fetcher.tsx`, `TableCheck(s)Fetcher.tsx`, `FieldGroup(s)Fetcher.tsx` + cases in `FetcherRouter.tsx`                                                                                                                                                                             |
| Routes                                     | `src/routes/.../table-views/$tableViewId_/checks/**` (both levels), `.../table-views/**` (config) and `.../field-groups/**` (config)                                                                                                                                                                            |
| Row creation                               | `createTableView`, `createFieldGroup`, `createCheck` + `getDataFromTableView` in `src/modules/createRows.ts`                                                                                                                                                                                                    |
| Tests                                      | `tests/tableViews.test.ts` (real schema, filter semantics, row creation), `tests/fieldGroups.test.ts` (optional filter, field group resolution, column restriction, rename healing)                                                                                                                             |

## Creating rows through a view

`createCheck({ projectId, placeId, tableViewId })` (in
`src/modules/createRows.ts`) reads the view's filter and presets the
filtered values on the new row: `data.*` keys go into the jsonb `data`
column, other keys onto the row itself. Values of the first OR-condition
are used (a view combining multiple OR-conditions cannot preset one
matching value). The view's values win over field presets. A view without
a filter presets nothing.

## The order of the rows

`compileRowOrder` (`src/modules/rowOrder.ts`) compiles a list's order once
from what a designer chose — fields with a direction, `column:<name>` for a
column of the table and `data:<field>` for a designed field
(`RowOrderEditor`): the chosen terms, then the label, then the id. The nav
data (tree and list), the previous and next arrows of the form headers
(`useSiblingRows`) and the validation queue (`validationScopeQueueQuery`)
all read it, so none of them can drift apart.

- **Places**: the level's `place_levels.order_by`, else the project's
  `projects.places_order_by`; without both, by label.
- **A view of checks or actions**: the view's `table_views.order_by`; without
  one, the project's order for its table.
- **The dated collections** — checks, actions and their reports, goals, goal
  reports, subproject and project reports, observations — are ordered on the
  project: `projects.<table>_order_by`, designed in the section
  _Reihenfolge_ of the project configuration, one editor per collection the
  project has.

Where a dated collection is not designed, **the newest row is on top**:
`date` or `year DESC NULLS LAST`, then label and id, so a row without a date
is last. Until 16 December 2026 every dated collection sorted by its label,
the oldest on top, and only messages were newest first. Observations have no
date column: theirs is the date their label starts with, so `label DESC`. Their
editor offers that label (`column:label`, either direction) and the fields
designed for them — where a label does not start with the date, a designer
orders by such a field instead.

**apflora is the exception.** apf2 orders its dated lists by year and date,
ascending, and its observations newest first; a project imported from it
keeps that (`backend/db/apfloraRowOrder.mjs`: the values, and the apf2 hooks
they follow). The generator writes them into the project row it makes;
`33_apfloraRowOrder.sql` gives them to the pinned public seed and to imported
projects that exist already — only where nothing is designed, so a designer's
order stays. `tests/datedRowOrder.test.ts` holds the three together and walks
list, arrows and queue for every table, in both orders.

## How to add table views to a project

1. (optional, for column views) Design mode → project configuration →
   section "Feldergruppen" → add a group: name, fields (multiselect, kept
   in form order)
2. Design mode → project → "Ansichten" (or Project Configuration →
   section "Ansichten") → choose the table → add a view: names, optional
   filter field (from the project's `fields` of the table) + value,
   optional field group, sort (or drag the row in the table's views list)
3. Ort-Stufen (place levels) → enable the view per level (switch named
   after the view's plural name). Usually disable the plain table
   (`checks`) there so the views replace it.
4. The nav tree under a place then shows one node per enabled view, with
   the view's checks as children; the check form shows only the field
   group's fields when the view has one.

Place labels can combine built-in columns and project data fields with literal
separators (`place_levels.label_recipe`, one per level). Place labels remain stored:
changing a level's recipe updates only labels that actually change in that level, producing history
and sync traffic for those rows. Plan redesigns of established projects.
Check and action views can set their own `table_views.label_recipe`; these
labels are computed in the navigation query, without rewriting the rows.
For older views the editor shows the equivalent of `label_by` (year and its
fields), including imported apflora views. An empty view recipe or one with
no output uses the year alone. A cleared place-level recipe uses the place
ID; a place recipe with no output falls back to the existing project rule.

## Deploying to an existing database

- Row ordering for place levels and table views: apply `08_rowOrder.sql` to
  the server, followed by `33_apfloraRowOrder.sql` for existing apflora
  designs. Reload PostgREST's schema cache (`NOTIFY pgrst, 'reload schema'`)
  and deploy the updated auth shape definitions before the frontend.
  The new clients add the columns to an existing local database before
  syncing; older clients can still request their original column lists.
- The order of the dated collections (chapter 8, "The order of the rows",
  16 December 2026) lives in the same two files: `08_rowOrder.sql` now also
  adds `projects.<table>_order_by` — live table, history, partman template —
  and `33_apfloraRowOrder.sql` gives the two imported projects apf2's order.
  Back up, apply both again in that order, then `NOTIFY pgrst, 'reload
  schema'`, and deploy the frontend after: the `projects` shape has no column
  list, so a browser gets the columns as the server has them — until then the
  imported projects show the newest on top too. The companions add the
  columns from the mirrored `rowOrder.sql` on their next start. Applied to
  the dev database on 16 December 2026.
- The sync's guard against a replayed insert (17 December 2026):
  `08_syncIgnoreDuplicateInsertTriggers.sql` puts it on exactly the tables a
  sync delivers: every table of `public` with a single-column key except five
  — the login tables the auth server alone writes (`auth_passkeys`,
  `auth_two_factors`, `auth_verifications`, `auth_desktop_devices`) and
  `error_report`, which the browsers send through the api. `auth_sessions` and
  `auth_accounts` are delivered and keep it. Until then the file asked only
  for the key, so a table had the guard or not by the history of a database: a
  fresh build made it unless the table came in a later file (`error_report`),
  and a table applied by hand to an existing one never got it
  (`auth_desktop_devices` on production). A run now takes every guard of this
  kind off first and puts it back exactly there, so databases converge.
  Browsers and companions get the changed file through their later-run lists
  (`SqlInitializer.tsx`, `companion/src/agent/database.ts`). Re-running it on
  an existing server database is optional — there the guard never acts — and
  until it is, production carries it on three of those login tables. The list
  is held against the shapes in
  `tests/syncIgnoreDuplicateInsertTriggers.test.ts`. Applied to the dev
  database on 17 December 2026.
- Label recipes: back up the database, apply `08_labelRecipes.sql` (it adds the
  columns to the live and history tables and partman templates and replaces the
  label triggers), and notify PostgREST to reload its schema. Deploy the updated
  auth shape definitions before the frontend: the table-view and place-level
  shapes include `label_recipe`. Existing PGlite databases run the mirrored script during
  initialization. A shape column change can require a refetch; run
  `e2e/sync-shape-change.spec.ts` and `e2e/offline-sync.spec.ts` against the
  updated stack before release. Do not apply a production migration without
  separate authorization. After `08`, apply `32_apfloraPlaceLabelRecipes.sql`
  on an existing database to install the two imported apflora recipes. It
  refuses to change a level if any existing label would differ, and does not
  replace a designer's existing recipe. Fresh databases run it after the seed.
- Value lists' order and check taxa's data (`04_apfloraValueFields.sql`): back
  up, apply the file on an existing database — four `ADD COLUMN IF NOT
  EXISTS`; the history parents propagate the columns to their partitions —,
  and notify PostgREST to reload its schema. Fresh databases get the columns
  from `createTables`. Deploy it before a frontend whose shapes name `sort`:
  **on 5 December 2026 it was not**, and from the release of 0.1.199 that day
  production's `list_values` shape answered 400 ("The following columns are
  not found on the table: sort"). Found by the owner on 7 December 2026, after
  a hard reload; applied then, a dump first
  (`/root/ps-backup-20261207-1443-before-apflora-value-fields.dump`), and
  production's tables, columns, functions, triggers and views were compared
  with the dev database's before and after: these four columns were the whole
  difference. The comparison is one read of `information_schema.columns` (and
  of `pg_proc`, `pg_trigger`, `pg_get_viewdef`) on each side — worth running
  before every frontend release. The same comparison found the dev database
  of one machine behind the file on `ps_label_from_recipe` — one line, the
  `default` of a column part —: `08_labelRecipes.sql` was re-applied there
  on 7 December 2026, a dump first and rehearsed on a copy. A dev database
  is an existing database too; `npm run sync-sql` mirrors the files and
  applies none.
- Backend: the init SQL is idempotent and heals the rename — `04` renames
  `filtered_views` → `table_views` (table, pk column, constraint, indexes),
  adds `field_group_id` and creates `field_groups`; `05` renames
  `filtered_views_history` → `table_views_history` (incl. its partman
  registration) and creates `field_groups_history`. Re-applying
  `04`/`05`/`12`/`14` plus `NOTIFY pgrst, 'reload schema';` is enough.
- Client (PGlite): `src/sql/healFilteredViewsRename.sql` (imported by
  `SqlInitializer.tsx`) performs the same renames and creates
  `field_groups` on existing local databases; fresh ones get the new
  schema from `createTables.sql`. The healing is guarded and idempotent,
  and covered by a test (`tests/fieldGroups.test.ts`).
- Layers of views (section 9): `04_ownVectorLayers.sql` adds
  `vector_layers.table_view_id` (live table, history, partman template) and
  states the rule; `29_ownVectorLayerTriggers.sql` installs the triggers;
  `26_vectorLayerPublications.sql` refuses to publish a view's layer. Then
  `NOTIFY pgrst, 'reload schema';` and, once,
  `30_backfillOwnVectorLayers.sql` — it brings every project in line with its
  place levels: creates the layers they ask for and removes the ones they no
  longer do (a back-up of the database first, as before any apply).
- Client (PGlite): `SqlInitializer.tsx` runs the mirrored `ownVectorLayers.sql`
  on existing databases, before the sync guards — which it feeds a new
  foreign key: it adds the column and drops the two old triggers.
- Seeded exports and quality controls of the old user model (section 6,
  "App-side consequences"): apply `37_fixSeededUserQueries.sql` once. It
  rewrites the two exports and two project QCs and removes the four
  subproject and place user QCs, each only where the row still holds the old
  seed's text; a second run changes nothing. The clients get the rows through
  the sync. Applied to the dev database on 14 December 2026.
- A subproject's qc and export assignments without their project (chapter 19,
  "Rules for changes"): apply `38_assignmentProjectId.sql` once, then
  `NOTIFY pgrst, 'reload schema';`. It drops the two `(project_id, x)` keys
  for partial indexes, installs the trigger that fills `project_id` from the
  subproject, and backfills the rows written without it — which the sync then
  delivers. A second run changes nothing. Browsers drop the old keys and make
  their sync guard anew on the next load (`SqlInitializer.tsx`); the
  companion does on its next start, from the release that carries
  `droppedKeysSql` (`companion/src/agent/database.ts`) — until then its guard
  may drop one of two subprojects' assignments of the same project qc or
  export from its local copy. Applied to the dev database on 14 December 2026
  (50 qc assignments, 1 export assignment).
- **Production, 14 December 2026:** applied both repairs together with the
  pending validation increments (section 19), after the private server-side
  backup `/root/ps-release-20261214-validation/before-live.dump` and a
  rehearsal on a restored copy. Two export queries and two project QCs were
  corrected, four obsolete QCs removed; no assignment needed backfilling.
  The unrelated data and role fingerprints were unchanged, and production's
  catalog matched the rehearsal. All 106 stored export and QC queries ran
  successfully in a read-only transaction.
- The narrowed qc and export assignment shapes and the new
  `project_qc_assignments` shape (chapter 19, "Rules for changes"): apply
  `31_rolePolicies.sql` (idempotent, see chapter 19) and deploy the auth
  server — it accepts the old clause of the three older shapes, so browsers
  and companions from before keep syncing — then the frontend. No data
  changes. A companion syncs the new and narrowed shapes from the release
  that carries them; until then it keeps the old ones. Applied to the dev
  database on 14 December 2026.
- The apflora split ("Two projects", above) is not applied to an existing
  database: the example project's row ids became derived, so both stacks were
  rebuilt from scratch (`cd backend-dev && docker compose down -v && docker
  compose up -d --build`; on production `--from-scratch`). The init chain
  does not create `apflora_migrated`: generate its seed and apply it by hand
  (CLAUDE.md, "Seeding `apflora_migrated`").
- pg_partman (`PARTMAN_VERSION` in both Dockerfiles; 5.4.3 → 5.5.1 on
  2026-12-01): the extension's SQL objects in an existing database stay at the
  old version until they are updated by hand, once per stack, after the new
  image is up: `docker exec ps_db psql -U postgres -d ps -c "ALTER EXTENSION
  pg_partman UPDATE"` — no target version, it takes the image's. Until then the
  new worker runs on the old SQL: maintenance completes, with one version
  warning per partition set per run. 5.5.1 fixes the worker for PostgreSQL
  18.7, whose `PortalDrop` refuses a portal that is still being set up — the
  5.4.3 worker logged `cannot drop portal "<unnamed portal 1>" while it is
  being set up` and exit code 1 after every run, with every partition set
  already maintained and committed. Rehearsed on a throwaway volume for both
  paths (existing volume, from scratch): the init chain,
  `15_historyPartitionOwners.sql` and the `run_maintenance(_proc)` signatures
  are the same on 5.5.1. A from-scratch init logs one `FATAL: role
  "partman_user" does not exist` before its scripts: the worker starts on the
  entrypoint's temporary server, and `03_extensions.sql` creates its role; the
  first real run follows with the final server.
- The delete scope of the policies (22 December 2026): `31_rolePolicies.sql`
  deletes within the write scope on the thirteen tables without a
  write-permission trigger — `users`, `accounts`, `messages` and the child
  tables but `goal_reports` — where a member's delete of another user's row
  took the login and every project under the user's accounts along. An
  existing database gets the new policies only by applying the file again:
  back up, then `31_rolePolicies.sql` in one transaction with a lock timeout,
  as the policies are (chapter 19). It drops and creates the policies of every
  scoped table, each under a lock on its table for the moment, so apply it at
  a quiet moment; `NOTIFY pgrst, 'reload schema'` is its last statement.
  `deploy-backend.sh` refuses a database where the thirteen delete policies
  differ from the insert policies' check. Rehearsed on the dev database inside
  a rolled-back transaction only: both stacks are open until it is applied.
- The anonymous function surface (22 December 2026):
  `99_closePublicFunctions.sql` closes every routine of every schema that is
  not the system's to `web_anon`, and hands back what three roles need.
  Measured before, on a fresh database and on the production one: 1081
  routines outside the system schemas answered the anonymous role, 914 of
  them in `public` — the schema the API exposes — and so were RPCs that
  needed no JWT: 809 of PostGIS, 39 of dblink and 65 of the app's own, the
  `SECURITY DEFINER` oracle `user_can_design_project` among them.
  `18_hardenFunctionPrivileges.sql` had meant to close them with a loop over
  the functions whose default ACL lists PUBLIC; on PostgreSQL 18.7 that
  default lists the owner alone, so the loop matched nothing that was open,
  and both left the file. Its `ALTER DEFAULT PRIVILEGES … REVOKE EXECUTE ON
  FUNCTIONS` changed nothing there either — no default row appears, and the
  next function is open — which is why the file is `99_` and has to stay the
  last of the init files: a function a later file adds is closed when it
  runs, and a file added to the directory takes a number below 99. What the
  roles keep: `app_user` every function that runs as its caller and that a
  write of its evaluates — defaults, generated columns, the label triggers —
  found by rule, and never a `SECURITY DEFINER` function, which stays with
  the grant its own file makes; `oapif_reader` the twelve PostGIS functions
  its SQL names and the operator of its bbox filter, the `box3d(box2d)` cast
  of a collection's box included; `partman_user` what its extensions grant
  it — its worker runs with the job monitor off (`pg_partman_bgw.jobmon`) and
  calls nothing else — and two functions of `pg_partman` granted by the file:
  `run_maintenance` calls `partman_safe_obj_name` itself and every partition
  it makes goes through `inherit_parent_properties`; a fresh install of 5.5.1
  grants both to the role, a database updated to it does not (production had
  the owner alone, reachable through PUBLIC only, until the closure was
  applied there on 22 December 2026); `web_anon` nothing, its error report
  calling no function of its own. An existing database gets the closure only
  by applying the file again: back up, then the file in one transaction with
  a lock timeout, as the policies are (chapter 19), after any other init file.
  `deploy-backend.sh` refuses a database where a routine answers the
  anonymous role, or where a role lost what the closure grants it. Rehearsed
  on the dev database inside a rolled-back transaction only — which found two
  things the first draft lacked, the cast and a starting point of the rule
  that handed the API role the job monitor's functions.
  `tests/closedFunctions.test.ts` pins it; the policy fixture closes its
  database the same way, so every write test of the API role runs under the
  closure.

## Apflora example

`backend/db/generate_apflora_example_sql.mjs` seeds two views
(Feld-Kontrollen / Freiwilligen-Kontrollen, deterministic derived ids)
and sets `place_levels.checks = false` + the `table_views` map for level 2
(Teil-Population). Regenerate with `npm run apflora:generate`. NB: the
derived ids keep the salt `'filtered_view'` so regenerated seeds match the
ids already present in seeded databases.

Labels follow apflora.ch (`apf2/sql/apflora/createComputedLabels.sql`):

- Feld-Kontrollen (EK): `typ IS DISTINCT FROM 'Freiwilligen-Kontrolle'`
  (includes Ausgangszustand and rows without typ), rows labeled
  `jahr: typ` (label_by `["typ"]`)
- Freiwilligen-Kontrollen (EKF): `typ = 'Freiwilligen-Kontrolle'`, rows
  labeled `jahr` (label_by empty)
- places: name is built as `nr: name` (pop) resp. `nr: flurname` (tpop);
  the places label follows via `projects.places_label_by = 'name'`.
  The imported `place_levels.order_by` matches apf2's `usePopsNavData`
  (`data:nr,data:name`) and `useTpopsNavData` (`data:nr,data:flurname`).
  `nr` is numeric; `data:name` is the population's name, not the combined label.
- Both check views order by `column:source_year,column:source_date`, matching
  apf2's `useTpopfeldkontrsNavData` and `useTpopfreiwkontrsNavData`: `jahr`,
  then `datum`, ascending with nulls last. The import preserves them as
  `checks.data.apflora_jahr` and `apflora_datum`, including explicit nulls.
  The editable `checks.date` is unchanged: a year without a date becomes
  January 1, and a supplied date takes precedence over a conflicting year.
  Older imports and checks created in ps lack the source keys and sort by
  the year and date of `checks.date` instead. A reimport with the extract
  restores missing source keys where the editable date still matches; a
  database without the extract cannot recover the distinction.
- The project row keeps apf2's order of the dated lists too
  (`backend/db/apfloraRowOrder.mjs`; chapter 8, "The order of the rows"):
  checks by `column:source_year,column:source_date`, actions by
  `column:date` (a Massnahme's date carries its year), goals and the reports
  by `column:year`, observations by `datum DESC,autor ASC` — as apf2's
  `useTpopfeldkontrsNavData`, `useTpopmassnsNavData`, `useZielsOfJahrNavData`,
  `useApbersNavData` and `useBeob*NavData` order them. Every other project
  shows the newest row on top.
- check_taxa (Zaehlungen): `einheit: anzahl`; the counting method is stored
  separately as the configurable `methode` field.

On an existing server apply `08_rowOrder.sql` and then `33_apfloraRowOrder.sql`.
The latter also runs after the pinned public seed on a fresh install: it updates
only the imported levels and check views, preserving explicit order settings
and custom legacy project sorts, and gives the two imported projects apf2's
order of the dated lists where nothing is designed. No private extract or
reseed is required.

### Importing apflora data into the dev backend

The dev stack holds what production holds (see "Two projects" below):
`apflora_example` with Abies alba alone, and the private `apflora_migrated`
to test with. Two npm scripts drive the pipeline (extract → generate →
apply):

```bash
npm run apflora:import:example    # resets apflora_example: Abies alba, as on production
npm run apflora:import:migrated   # adds (or re-applies) apflora_migrated: the three test species
```

`scripts/import-apflora.mjs` extracts the apf2 dump (default
`../apf2/backend-dev/db/apflora.backup`, override with `APF2_DUMP`) to
`seed-data/apflora/apf2-abies.json` if missing, regenerates the local `11b`
from it (`APF2_APPLY_LATER=1`), resets `apflora_example` (the delete
cascades all its data), applies 11a–11d inside the `ps_db` container (files
copied to `/var/tmp` — `/tmp` is a tmpfs mount where `docker cp` does not
stick), and refreshes the place labels (the label triggers skip while
`electric.syncing` is set, because normally Electric delivers labels with
the rows). The reset cascades away all access rows (`project_users`,
`project_roles`, `subproject_roles`, `place_roles`) and the triggers that
would recreate them skip while `electric.syncing` is set, so the script
snapshots them first and restores them afterwards by hand (re-creating the
owner's directory row and `own` role, replicating the role-propagation
triggers) — without this, nobody can read the imported data and the app's
sync shows stale remnants.

`scripts/import-apflora-migrated.mjs` is additive: it never resets anything.
`APF2_JSON` seeds another extract into `apflora_migrated` — `apf2-all.json`
for every species, which then has to exist already.

All 15 apf2 `_werte` tables are imported as lists, retaining their order and
historic flags. Counting methods and goal types have configurable fields;
the unused assessment-criteria and billing-type lists stand alone. List values
without an order follow ordered values, using the existing label or typed-value
ordering of each picker.

Existing cached extracts must be refreshed with `extract_apflora_example.mjs`:
older files lack some value tables and historic flags and are rejected by the
generator. To prepare a non-destructive configuration upgrade for an existing
`apflora_migrated`, generate a separate file with `APF2_PROJECT=migrated`,
`APF2_CONFIGURATION_ONLY=1`, `APF2_JSON`, `APF2_OWNER_EMAIL` and `APF2_SQL`.
Apply it only after the additive database schema and sync shape are upgraded.
It preserves changed records and configuration, fails on conflicting list or
field names, and updates counting methods only on untouched imported counts.
It does not recreate missing counts (they may have been deleted intentionally);
counts omitted by an older import therefore require a separately planned
re-import. Existing lists and their deleted values are not recreated, but a
missing one of the five newly introduced lists is created; review before
re-running if one was intentionally deleted. Existing sync snapshots must be
refreshed after a server-side seed.

Manual equivalent for a single file: `APF2_APPLY_LATER=1
npm run apflora:generate`, then psql the file with `SET electric.syncing TO
'true'` first (the write-permission triggers otherwise reject the writes).
If an observation lacks its configured source ID, it is retained with a null
`id_in_source`; the generator warns how many cannot be matched by source ID
on subsequent updates.

### Two projects: `apflora_example` and `apflora_migrated`

The public backend keeps the apf2 species in two projects (CLAUDE.md,
"apflora species on the public backend"):

| | `apflora_example` | `apflora_migrated` |
|---|---|---|
| id | `0195a101-0000-7000-8000-000000000001` (called `apflora` until 2026-11-30) | `0195a101-0000-7000-8000-000000000101` |
| holds | Abies alba | the three test species, later all |
| members | the preview login designs it | the owner alone |
| row ids | derived from apf2's | apf2's, unchanged |
| seeded by | `11a`–`11d` (the init chain; the pinned Abies-only `11b` on production) | the generator's `migrated` target, applied by hand |

`backend/db/generate_apflora_example_sql.mjs` takes the target as
`APF2_PROJECT`:

- `example` (default) writes the init seed from the Abies-only extract
  (`apf2-abies.json`): the project holds the public test species alone, on
  every stack. Its row ids are derived from apf2's (`derivedId('apf2', id)`
  in the namespace `apflora-example`), one id per apf2 id whichever table it
  belongs to; configuration ids come from the same namespace as before.
  Whatever names an example-project row outside the seed therefore names a
  derived id: `public-preview-scope.sql`, the preview login's grant in
  `backend/auth/server.mjs` and `16_propagateSeededRoles.sql`.
- `migrated` is private: the output must lie outside the init directories
  (the generator refuses them), `APF2_OWNER_EMAIL` names the owner, and the
  seed always sets `electric.syncing`. It keeps apf2's row ids as they are —
  subprojects, places, checks, check taxa, actions, goals, reports,
  observations — because it is where the real migration lands one day; only
  `observation_imports` get derived ids, apf2 having no import entity. Since
  Abies alba lives in both projects and primary keys are global, that is why
  the example project derives its ids. The seed also copies the example
  project's DB-TAXREF (2017) into the project — the taxon lookups are scoped
  by project since —, carries `11c` and `11d` over with mapped ids and
  without their replacing `DELETE`s, and writes the owner's directory row,
  `own` role and the cascade to every subproject and place (the statements of
  `scripts/import-apflora.mjs`). Every id literal in `11c`/`11d` has to be
  known to the generator; a new one fails it.

Two properties matter when the seed is re-applied:

- Its label refresh (places, check taxa) and the subproject data update
  touch only rows whose value differs. Otherwise `update_places_updated_at`
  changes every row and the versioning trigger archives a version of each —
  and the seed's own `places_history` count refuses the run.
- It replaces what it seeds for the species in its input: actions, subproject
  reports, goals, observations and the historized versions are deleted and
  re-created. Places, checks, check taxa, check and action reports are not.
  Add species with a seed for the new ones only.

Dev: `npm run apflora:import:migrated` generates
`seed-data/apflora/apf2-migrated.sql` (gitignored), applies it in one
transaction and recreates Electric without its state volume
(`scripts/recreate-electric.mjs`, shared with `import-apflora.mjs`: after a
seed ran under `electric.syncing`, existing shape handles keep serving the
old snapshot). `--remove` deletes the project again. The dev login hands out
`own` on every project, so the dev stack syncs the private project to every
dev user — remove it when you do not need it.

`11a` deletes its taxonomies scoped to the project id. By name alone it
would cascade away the copy `apflora_migrated` makes, on every dev reset.

### PDF attachment thumbnails

To enable conversion, set `UPLOADCARE_PUBLIC_KEY`
and `UPLOADCARE_SECRET_KEY` in the auth service's backend environment (never
`VITE_*`) and recreate the auth container. Use the same Uploadcare project as
the uploader; it must support [document conversion](https://uploadcare.com/docs/transformations/file-conversion/).
Enabling this also backfills existing PDFs without a preview and can incur
conversion/storage charges. No original PDF is uploaded again. Until page one
is ready the list shows a PDF icon; offline files keep the original and the
same thumbnail URL used in the list.

The worker creates a private `pdf_thumbnails.jobs` table at startup, records
the status token, and resumes polling across restarts. On success it sets
`files.preview_uuid`. Multiple rows for one Uploadcare UUID share one result.
On a rejected or ambiguous submission or terminal conversion error, check the
auth log and Uploadcare job state before retrying: removing that source UUID's
job row permits another billable submission. No provider keys are needed
for development with conversions disabled.

### Project dumps (export / import)

A project can be moved as one SQL file — between installations, as a backup,
or to restore a deleted project — with its original ids.

- **Table list:** `scripts/project-dump-tables.mjs` (`projectTables` in FK
  order, `projectTableWhere()` builds each table's project scope). Access
  rows (`project_users`, `*_roles`) are part of a dump; history tables,
  global catalogs and account-scoped fields are not. A test keeps the list
  equal to the schema's project tables — every table with a `project_id`
  and every table under one through a single-column foreign key — and
  parents before children (`tests/projectDump.test.ts`): a new project
  table goes into the list, or the test fails by its name. Until 15
  December 2026 the list still named `table_views` `filtered_views` (so
  table views were skipped without a word), lacked `field_groups`,
  `form_designs`, `tile_layers` and `vector_layer_publications`, and kept
  the layers of table views out; a dump written then has none of them.
- **SQLite snapshot:** project header → “Export project” → “SQLite (.sqlite)”
  downloads a database for analysis in SQLite tools, not for in-app restore.
  It uses the same project tables and local row scope as the SQL dump, including
  empty tables, and materializes generated labels. UUIDs, dates, JSON and exact
  decimals are text, geometries are GeoJSON text, file bytes are BLOBs, and
  foreign keys between exported tables are declared. References to excluded global
  tables keep their UUID values without a constraint. If a referenced row is
  missing from the locally synced project, the export warns rather than dropping data.
- **GeoPackage snapshot:** “Export to:” → “GeoPackage (.gpkg)” downloads the same
  relational snapshot, with native WGS 84 feature layers and nonspatial attribute
  tables (including rows with no geometry). GeoPackage adds integer `fid` primary
  keys; original UUID keys remain unique and are used for all project relations.
  Geometry collections of just one family are exported as a QGIS-renderable point,
  line or polygon layer under the original table name (multipart when needed).
  For mixed families, the original table keeps every record and its original geometry as EWKB;
  companion layers such as `places_points` and `places_lines` carry the source
  UUID for joining attributes. Empty collection tables remain attribute tables.
  Open the file in a GIS such as QGIS. Like SQLite, it is not an app restore format.
- **SQL restore format:** project header → “Export project” → “SQL dumpfile” writes the
  locally synced rows (`src/modules/projectDump/exportProjectDump.ts`) as one
  `INSERT … SELECT … FROM jsonb_populate_recordset(NULL::table, $ps_dump$[…]$ps_dump$)`
  statement per table chunk — valid SQL _and_ parseable without a SQL
  parser (`parseProjectDump.ts`). Generated columns and the browser's own
  columns (`search_text`: the server has none) are not written, so a file
  restores through `psql` as well. A file written before the rename of 11
  November 2026 (`filtered_views`, `filtered_view_id`,
  `place_levels.filtered_views`) is read as today's names. The projects
  list offers the import (“Aus SQL-Dumpdatei importieren”), the project
  header the export. The underlying in-app import implementation
  uploads the rows to the server through `apply_operations` in FK order
  (`importProjectDump.ts`): the project row first (attached to the chosen
  account; the owner trigger grants the importer the `own` role), then
  chunks of 250 rows; access rows are skipped, the cascade triggers recreate
  them. Rows the project insert's triggers make on their own — the own
  layers, among them the one made when a table view arrives, and the
  seeded map providers (§21) — are
  removed right before the dump's version of their table goes in, so the
  dump's rows replace them (`TRIGGER_DERIVED_TABLES`). Nothing is written
  locally — Electric streams the project down. A
  project with the same id must not exist; on any server failure the
  partially imported project is deleted again.
- **Validations:** the file keeps the validation columns, and a `psql`
  restore keeps them (the server's rule stands back under
  `electric.syncing`). The in-app import sends none of them
  (`src/modules/validationColumns.ts`): the server refuses a discussion
  that is not restored from the record's history and sets the result anew
  on an insert, so the records count as “to validate” again. The dialog
  says so beforehand; a notice after the import says how many records it
  concerns, when the dump had validated ones.
- **Scripts (dev backend, pg_dump format):** `npm run project:dump <projectId> <file>`
  and `npm run project:import:dump <file> <projectId>` — the import also
  accepts files written by the app.

Known limits: `apply_operations` stamps `created_at`/`updated_at` with the
import time; the in-app import does not read pg_dump-format files and
carries no validation results — they count as “to validate” again (the
`psql` restore keeps them). After a
large import Electric needs minutes before the data streams to clients: it
evaluates every uploaded row against all ~60 subquery shapes (the apflora
project, 250k rows, took ~7 min end to end; a cold client sync of the
same data takes ~1 min). The importing tab pauses its shape streams during
the upload (`syncPausedAtom`), otherwise the rows would arrive
child-before-parent across stages and abort the applies.

### User data export (settings)

Settings → “Deine Daten” → “Alle Daten herunterladen” offers two files with the
same rows: the user's **owned data** of the local database
(`src/modules/userDump/`).

- **Scope** (`ownedData.ts`, `pruneToOwnedData`): the user's own user and
  account rows and the projects attached to their accounts, with everything
  that belongs to those projects. Other users' rows go first and take their
  accounts and projects with them (the foreign keys cascade); projects
  without an account go too. The kept projects lose their other
  collaborators: their directory rows and, by cascade, their roles. Global
  catalogs (field types, widgets, crs, messages) stay. The root quality
  controls and exports the user's accounts made are part of the export, the
  installation's stay and other accounts' go with their accounts (see
  “Whose a root quality control or export is”). The
  login tables (`auth_*`) go entirely, the user's own rows included:
  sessions, tokens, passkeys and e-mail codes are of no use in a file that
  gets passed around. `exportableTables()` lists what is exported: the public
  schema, parents before children, without partitions (read through their
  parent), extension tables (`spatial_ref_sys`) and `_ps_local_meta`.
- **SQL file** (`exportUserSql.ts`): `psql -v ON_ERROR_STOP=1 -f` into an
  empty database restores it (PostgreSQL 18+ with PostGIS, unaccent and
  pg_trgm). It holds the extensions, the schema sources `SqlInitializer`
  creates a new local database from, then — from “the data” on, which is all
  a database with the app's schema needs — the rows in the project dump's
  format (`tableDump`) inside `BEGIN … SET LOCAL electric.syncing = 'true' …
  COMMIT`. Without the flag the owner trigger creates a directory row before
  the dumped one arrives; that is then skipped by `ON CONFLICT DO NOTHING`
  and the roles pointing at its id fail.
- **SQLite file** (`exportUserSqlite.ts`): the same tables through the
  project snapshot's copy routine (`copyTablesToSqlite`), for SQLite tools.
- Pruning and reading run in one `db.transaction` that is rolled back.
  Never a manual `BEGIN`: other callers' statements run inside it, and one
  that commits — a sync batch uses `db.transaction` — commits the deletions
  (`tests/userDump.test.ts` keeps a regression test). The lock keeps those
  callers waiting for the duration, as for the project exports.
- No pg_dump (the export's original form; it had been failing since the
  collaborator tables lost their `user_id` columns): pg_dump 19 opens a
  transaction of its own (`BEGIN`, `SET TRANSACTION ISOLATION LEVEL …`),
  which the server rejects inside the pruning one, and leaves it open,
  read-only, on the shared connection; it needs the instance's filesystem,
  which only exists in the worker; and `@electric-sql/pglite-tools` 0.5.x
  hands libpq's 8 KiB write chunks to the database one by one, so a longer
  statement (pg_dump's for `spatial_ref_sys`) hangs the thread.
- **Not in it, by decision (12 December 2026):** the rows' history — the
  `*_history` tables, which the owner does not want in it — and the contents
  of files, which are at Uploadcare. The rows keep their `url` and `uuid`;
  the contents are for a download of its own, told apart by `file_id`.

### User data import (SQL file)

Settings → “Deine Daten” → “Daten importieren” reads the SQL export back in
(`src/modules/userDump/`, `src/formsAndLists/userDump/`). It **adds** to what
is there: everything goes into one chosen account — one of the user's or a
new one — with the file's ids. Nothing is written locally: the rows go up
through `apply_operations` as a project dump's do, and the sync brings them
down.

Only the SQL file is read. The SQLite file is a snapshot for other programs
— a fixed list of tables, types as text, no schema of its day — so it
cannot be brought up to today's model; the export menus of the account and
of a project say at each entry whether it can be imported again, and an
import that is given such a file says why it does not read it
(`snapshotFormatOf` in `src/modules/importUpload.ts`).

- **Checked first, in a database of the import's own** (`scratchDb.ts`,
  `src/user-dump-scratch-worker.ts`): the file holds the schema sources of
  its day, so it is loaded into an in-memory PGlite with PostGIS, in a worker
  of its own — a unique election id keeps it apart from the synced database's
  worker. `parseUserDump.ts` splits the schema from the rows and lets only
  known statements through. Then the statements `SqlInitializer` runs on an
  **existing** database are run on it (`upgradeSteps.ts`): an export of any
  age arrives at today's model before a row is read — renames, backfills,
  new columns, the same heals. A step that fails ends the import before
  anything is written.
- **The report** (`importPreflight.ts`): the catalogs of the file's database
  and of the browser's are compared. A table or column today's model no
  longer has stays out, with its row and value counts said; a column that did
  not exist at export time stays empty; a column whose type changed, or a
  required one the file has no values for, blocks the import. What is there
  already — a project, a root quality control or export, an account-level
  field the browser has by its id — is removed from the file's database and
  reported; its foreign keys are made `ON DELETE CASCADE` for that, so a
  project's rows go with it. Then what is never imported goes too: `users`,
  `accounts`, messages, the login and access tables, the installation's
  quality controls and exports, root activations without a project, and rows
  that reference a catalog row the server has not got. The dialog shows all
  of it with the account to import into; with nothing left it says so and
  offers no import.
- **The upload** (`importUserDump.ts`): the tables in foreign-key order taken
  from the catalog (`importOrder.ts`), not from a list, so a table added
  later is not forgotten. The account's root quality controls and exports
  first, one per operation; then the projects, one per operation, under the
  chosen account (the owner trigger gives the importer the `own` role); then
  every other table in chunks of 250 rows, 4 operations per request; then
  what pointed at a table later in the order (a project's default units);
  then the map preferences per project. A `duplicate` on a definition or a
  project — the server has it, though the browser has not — leaves that one
  out and is reported; the file's database takes its rows along, so nothing
  of it is uploaded into the server's row. Validation columns are never sent:
  the server refuses a discussion on insert and sets the result anew
  (`rowValidation.sql`). Any other server failure removes everything the
  import had made; a marker in `localStorage` (`ps-user-dump-import-pending`)
  lets `InterruptedImportCleanup` do that after a reload or a tab close.
- **Tests:** `tests/userDumpImport.test.ts` — the upload against the real
  `apply_operations`, with the write-permission triggers loaded — and
  `e2e/user-data-import.spec.ts`. Two wiring tests keep the lists equal to
  the initializer's: the export's schema sources to its first run
  (`tests/userDump.test.ts`), the import's upgrade steps to its
  existing-database branch.

Known limits: times become the import time and “changed by” the importing
person; validation results are not imported — the report counts the records
that count as “to validate” again — and discussions are dropped; access
roles are not imported, the importer becomes owner; the file contents stay at
Uploadcare; the browser has to be online; a large file takes long, as it is
held in memory a second time, and the sync afterwards needs minutes, as after
a project dump's.

### Whose a root quality control or export is

Decision, 12 December 2026. `qcs` and `exports` carry an `account_id`
(`04_createTables.sql`; nullable, `ON DELETE CASCADE`). It gives the rows an
owner — they are exported with the account and go when it goes — without
taking anything from anybody:

- **A row made through the app belongs to an account.** The browser writes the
  user's first account into the local row and the queued insert (`createQc`,
  `createExport` in `createRows.ts`: the account `createProject` picks too).
  On the server `enforce_account_owned_definition`
  (`12_writePermissionTriggers.sql`, server-only) stamps a row that arrives
  without an account — an older browser tab makes one — and refuses a row
  that names an account the caller does not own. A user without an account
  makes the installation's row, as before.
- **An account's row is its owner's to change and delete, and it keeps its
  account.** The installation's — no account — stays everybody's, as before.
  The browser's `checkWritePermission` says the same up front where it can
  (`checkAccountOwnedDefinition`); an edit that carries neither the account
  nor the row's id is left to the server, like the other partial rows.
- **Reading and assigning are not changed.** The two tables carry no policy
  and their shapes have no `where`: every signed-in user syncs and reads all
  of them and assigns them to projects. Making an account's rows private
  means giving their shapes a `where`. The companions in the field ask for
  these two without any clause, which `legacyWheres` does not cover (it
  lists older clauses, for clients that ask with one), so they would end at
  “Update needed” until a companion release — a decision of its own, to
  take together with the root activations (`qc_assignments` and
  `export_assignments` without a project), which are still everybody's.
- **A browser's and a companion's database carry the column without the
  key.** `src/sql/accountOwned.sql` (client only, mirrored into the
  companion) gives it to every local database and takes the key
  `createTables.sql` makes on a first run. It runs on a first run and on
  every later one — `SqlInitializer`, and the companion's `setupSchema`;
  `createTables.sql` runs on a first run only —, after `createTables.sql`
  and before `syncParkOrphanedRows.sql`, which is made from the keys the
  catalog has then. Why no key: every user syncs every root quality control
  and export, and the accounts shape brings each user their own account and
  those of the projects they see; the companion syncs no account. With the
  key the parked-rows guard would hold another user's row back and drop it
  after five seconds — and where the guard does not know the key, the apply
  fails at commit and the sync stops for good. The server's key does what a
  local one could not: it takes the rows with the account, and the sync
  brings the deletion.
- **Export and deletion.** The owned-data export keeps the user's accounts'
  rows and the installation's (see above). Deleting an account takes its rows
  — the foreign key cascades and the rule stands back for it — and with a row
  its assignments, in whose project soever.
- **Seeds.** `09_seedQcs.sql` and `13_seedExports.sql` are the installation's
  and run under `electric.syncing`, where the rule stands back. Their
  generators write that wrapper, so the files run wherever they are applied:
  `13` runs after `12` in the init chain, and without the wrapper a fresh
  database would not build. A root quality control or export for every
  account goes into those CSVs, not through the app.
  `37_fixSeededUserQueries.sql` repairs them under the flag too. It changes
  rows only on an existing server, so a fresh database never met the rule
  there — only a test that starts from the old rows does.
- **By hand on the server.** `psql` as `postgres` speaks for no user, so the
  rule refuses with `42501` until `SET electric.syncing TO 'true'` comes
  first — as on every table the write-permission triggers protect.

Tests: `tests/accountOwnedDefinitions.test.ts` (the rule through
`apply_operations`, the seeds and the repair file past it, the browser's
side) and `tests/userDump.test.ts` (the export).

**An existing server** gets the column and the rule by hand, once — the
init scripts do not run on a volume that has data. The browser's and the
companion's databases get the column from `src/sql/accountOwned.sql`, on a
first run and on every later one. Rehearsed on a server database built
without the column: afterwards the history partitions and pg_partman's
templates carry it too.

```bash
docker exec -i ps_db psql -X -v ON_ERROR_STOP=1 -1 -U postgres -d ps <<'SQL'
ALTER TABLE qcs ADD COLUMN IF NOT EXISTS account_id uuid DEFAULT NULL
  REFERENCES accounts(account_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX IF NOT EXISTS qcs_account_id_idx ON qcs USING btree(account_id);
ALTER TABLE qcs_history ADD COLUMN IF NOT EXISTS account_id uuid;
ALTER TABLE partman.template_public_qcs_history ADD COLUMN IF NOT EXISTS account_id uuid;
ALTER TABLE exports ADD COLUMN IF NOT EXISTS account_id uuid DEFAULT NULL
  REFERENCES accounts(account_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX IF NOT EXISTS exports_account_id_idx ON exports USING btree(account_id);
ALTER TABLE exports_history ADD COLUMN IF NOT EXISTS account_id uuid;
ALTER TABLE partman.template_public_exports_history ADD COLUMN IF NOT EXISTS account_id uuid;
NOTIFY pgrst, 'reload schema';
SQL
# the rule: the file is CREATE OR REPLACE throughout and applies again
docker exec -i ps_db psql -X -v ON_ERROR_STOP=1 -1 -U postgres -d ps \
  < backend/db/init/12_writePermissionTriggers.sql
```

**Applied to production on 15 December 2026**, after the owner's
authorization: both parts as one bundle, in one transaction with a
five-second lock timeout and a two-minute statement timeout. A dump first
(`/root/ps-release-20261215-account-owned-qcs-exports/before.dump`), then a
rehearsal on a restored copy in a scratch database of the server's own
cluster. The copy matched production, definition for definition and row for
row. The bundle added the 33 objects the column and the rule are — the
column on `qcs` and `exports`, on their history tables with every partition
and on pg_partman's two templates; the two indexes and foreign keys with
their constraint triggers; the function and its two triggers — and
redefined nothing: applying the file whole left the 25 functions and 43
triggers it already carried as they were. No row changed. On the copy the
rule held through `apply_operations` as `app_user`, with production's own
account and its user without one, in 68 checks — the cases of
`tests/accountOwnedDefinitions.test.ts`, the by-hand write and the
account's deletion; a second run of the bundle changed nothing; and a
partition pg_partman made for 2031 carried the column. Production's end
state matched the copy's, all 16,728 definitions. PostgREST reloaded its
schema on the notification; Electric dropped the two old shapes and built
them anew at the next request, a full read of 101 and 5 rows. Then frontend
0.1.214; no backend deploy, the merge having changed init files only. The
scratch database was dropped; dump, bundle and snapshots stayed in the
folder. A companion release with the column had not followed at the time
of writing (0.1.9 predates it).

**Found afterwards, the same day.** 0.1.214 could not make a root quality
control or export on a browser database made before the column:
`createTables.sql` runs on a first run only, and the lists for a later run
did not have it — the tests had started from fresh databases. And the key
`createTables.sql` gives the column would have held back the rows of other
accounts in every local database (see above). `src/sql/accountOwned.sql`
closes both. Checked by hand on a browser database made from the files of
0.1.213 and brought up to date by the statements a later run makes now:
making a root quality control failed before, as on 0.1.214, and worked
after. Then frontend 0.1.215, then companion `0.1.10` — built from the
workflow as it stood committed, the one that had built all three
installers in a trial run that day; the installers are not signed, for no
secrets are set.

**Clients on the old schema.** The two shapes deliver every column (they have
no column list), and a live insert carries the new one. A client whose local
database lacks it — an open browser tab until it reloads, an installed
companion until a release carries the schema — cannot apply a root quality
control or export created from then on, and its sync stops on that message.
Edits arrive without the column (Electric sends the changed columns),
deletions only the id, and a first sync drops what the local table lacks
(`ps:json-column-list`). So apply the column and deploy the app together, and
let a companion release follow before anybody creates a root quality control
or export. The same holds for every shape without a column list.

## Known limitations (v1)

- only `checks` (the `table_name` column and UI structure are prepared for
  actions/places)
- the view editor edits the first condition of the filter only (single field +
  value); more complex filters can be set via SQL/seed
- no history-compare UI for `table_views` itself (history rows are tracked
  and retained, only the compare form is missing)
- maps: a view gets an own vector layer per place level it is enabled on
  (section 9) — a view on `subprojects` gets none

# 9 Map Own Layers

## What they are

The current project area is an own `vector_layers` row with
`own_table = 'current_project_area'` and no place level. It uses ordinary
feature displays and a layer presentation. Its polygon comes directly
from the selected project's `geometry`, not from a copy. The
`projects` Electric shape includes all columns. `04_projectArea.sql` adds the
area to existing PGlite databases without resetting their sync data. Both
spatial filters and the three project-level quality controls use
`project_area_matches`: coverage includes the perimeter, partial coverage
counts as outside, and active modes exclude missing or empty geometries.
Choose a project first: its header's area-filter button opens All / Inside /
Outside and is highlighted when active. The map drawer and tree use the
same per-project setting.

Vector layers with `type = 'own'` draw the project's own data tables on the
map: `places`, `actions`, `checks` and the observation tables (`observations_assigned`,
`observations_assigned_lines`, `observations_to_assess`, `observations_not_to_assign`).
There is one layer per table **and place level** — `own_table` +
`own_table_level` select both. The `name` is the stable identity key
(`<own_table>_<level>`, e.g. `checks_2`; observation layers without a level
have no suffix, e.g. `observations_to_assess`). It is used for drag/drop state
and deduplication — never localize or rename it.

A **table view** on places, actions or checks has a layer per place level it
is enabled on (`place_levels.table_views`): `table_view_id` names the view,
`own_table` + `own_table_level` the table and the level whose places its rows
belong to, and the `name` is `view_<level>_<table_view_id>`. It draws what the
view's filter selects. As it draws a table's rows, everything that looks up
"the" layer of a table at a level — the form's geometry menu, the observation
header, the assign targets, publishing — asks for `table_view_id IS NULL`.
The `LayerMenu` of a list goes by what the list shows
(`src/modules/layerMenuQueries.ts`): a table's list offers the table's layer
and zooms to all of its rows; the list of a view (`tableChecks.tsx`) offers
the view's layer, names its buttons after the view and zooms to the view's
rows. Dumps leave these layers out: a dump has no table views, and the layer
needs its view (a foreign key).

## The rule

Stated once, in the database — `own_vector_layers_needed(project)` in
`backend/db/init/04_ownVectorLayers.sql`, mirrored into the browser database
— and applied by both sides, so they cannot drift. **A table's own layer
exists for exactly the place levels it is configured for:**

- the base: `places_1`. Level 1 is there before any level is configured
- per place level: `actions_<level>`, `checks_<level>`,
  `observations_assigned_<level>` and `observations_assigned_lines_<level>`
  where the level's flag is on; a second level also has `places_2`
- one layer per table view the level enables (`place_levels.table_views`):
  `view_<level>_<table_view_id>`, for a view on places, actions or checks
- `observations_to_assess` and `observations_not_to_assign` (level-less)
  where some level has observations

The observation layers are created once the project has observations to draw
(`ready` in the rule's answer), and kept. What the rule no longer asks for is
**removed**, with its displays and presentations: a table switched off, a view
disabled, a place level deleted — all of its layers, `places_2` included (its
places stay in the database, off the map). Never the base, `places_1` — a
project can be level 1 alone — nor a places layer without a level (older
data), nor a layer with a name of its own (fixtures name them freely; one
counts as its table's layer), nor the project area.

`reconcile_own_vector_layers(project)` applies the rule: creates what is
missing, keeps a layer of that table and level whatever its name, renames the
layers of a renamed view, deletes the rest.

## Who applies it

Three paths, all idempotent:

1. **Server triggers** (`backend/db/init/29_ownVectorLayerTriggers.sql`, the
   normal path): a new project gets its base; any change to `place_levels`
   (a level added, moved or deleted, a table switched on or off, a view
   enabled) or to `table_views` (added, renamed, deleted) reconciles the
   project in the same write. They stand back while `electric.syncing` is set
   (Electric's own writes, seeds, imports): `30_backfillOwnVectorLayers.sql`
   reconciles every project once, after them.
   - `vector_layers_insert_trigger` still gives every trigger-made layer the
     one `vector_layer_displays` row it needs to be drawn — except for a layer
     a client inserts itself (path 2). Those are direct inserts in an app
     session (JWT claims set), and the client brings the display as a queued
     operation. A trigger-made row carries no operation: in a client's
     database it never reached the server, where the trigger made the real
     one for the synced insert — the layer had two displays on the client
     that created it. `dedupeVectorLayerDisplays` (`src/modules/`) leaves such
     a layer with one, there and on the server: it keeps the newest, deletes
     the others and upserts the kept one, so whichever of them the server
     had, it ends up with that one. `TableLayersProvider` runs it once the
     sync is done.
   - The two older triggers of `07_triggers.sql` are gone — they made
     `places_1`/`actions_1`/`checks_1` on every project and the level-2 layers
     whatever the configuration said. `04` drops them where they still exist,
     in the browser databases too.
2. **The client** (`createVectorLayer` in `src/modules/createRows.ts` —
   dedups by name before inserting, so calling it again is free; it creates
   the layer and its display as two queued operations, and the local insert
   runs with `electric.syncing` set, so the trigger makes no second display).
   - new wfs layers: the add buttons of the vector layers list, the layer
     form's header and the map drawer. The form header opens the new layer at
     `vector-layers/<new-id>/vector-layer`, also when a display subform is open.
   - creating a place ensures the places layer of its level
     (`ensurePlacesLayer`; `src/formsAndLists/places.tsx`,
     `src/formsAndLists/place/Header.tsx`): the first level's always, the
     second's only while that place level is configured — the rule would
     remove `places_2` at once otherwise
   - `src/components/TableLayersProvider.tsx` completes what the triggers
     cannot (`ensureOwnVectorLayers` in `src/modules/`): a project that came
     in under `electric.syncing` (a fixture, a seed, an import), the
     observation layers once observations arrive, a server that does not run
     the triggers yet. Once the initial sync is done, and again whenever the
     configuration changes or a project gets its first observations, it
     brings every project the user may write in line with the rule — it asks
     the rule itself, in the local database: creates what is missing, and
     removes what is no longer asked for, here and — as the queued delete
     operation the layer drawer uses — on the server. A run waits until the
     configuration's own operations are applied: the triggers' work is then
     the server's, and a layer built before it was a duplicate under an id of
     its own.
     - Only for users with write-all+ on the project
       (`user_can_write_project`, the server's rule for `vector_layers`):
       without the check a lesser role's insert is reverted — by the client's
       write check or by the server's rejection — and queued again each time
       the queue changes.
     - **"Done" is `initialSyncAppliedAtom`** (set by the last stage's
       `onInitialSync`), not the boot gate `initialSyncingAtom`: the gate also
       opens on a database still syncing (inactivity fallback, sync error, a
       tab that does not sync). On such a database the provider rebuilt
       layers the server has, under new ids — see the next point.
     - **The server's layers are the measure**
       (`fetchServerVectorLayers`: one read of `vector_layers` per run, its
       displays along). A layer the server has is not built again, here or
       there: its queued insert was a *duplicate* on the server, which passes
       as done, and the display's insert — for a layer id the server never
       got — was refused by `enforce_vector_layer_child_write` with "Project
       write permission required" (the trigger's check is false for a missing
       layer too). The user saw: *Not authorized — You do not have permission
       to insert in "vector_layer_displays"*. Nothing is built while the
       server cannot be read.
     - **Leftovers are removed** (`repairOwnVectorLayers` →
       `removeOrphanOwnVectorLayers`, as soon as the app is usable, gate or
       no gate): an own layer that exists here only, under a name the server
       gives a layer of its own, blocks that layer's arrival — every name is
       taken once per project here too — so the sync stopped on it. With the
       initial sync not applied the page then starts over, once per session.
     - **A layer the server holds without any display gets one**
       (`createVectorLayerDefaultDisplay`): a layer and its display are two
       operations, flushed in separate batches, and a client that closed
       between them left the layer alone on the server — it draws nothing,
       for everyone. Measured like the layers: only when the server has no
       display for it, the copy has none and none is queued here. A layer
       displayed by a field keeps to its per-value displays.
3. **Seeds/imports replicate by hand** — because the triggers skip while
   syncing. `backend/db/generate_apflora_example_sql.mjs` inserts the
   apflora project's layers plus one display and one presentation each
   (the import's row-count asserts check all of this). It deviates from the
   rule deliberately — only the two places layers: apf2's Massnahmen and
   Kontrollen carry no own geometries (apflora.ch presents them at their
   TPop's location), so actions/checks layers would stay empty; level-1 ones
   anyway, as apf2 has no pop-level Massnahmen or Kontrollen at all. What
   the place levels have on is added anyway — by the backfill (path 1) after
   a container's init, by the client (path 2) on an existing server: in the
   dev import that is `actions_2` only, and `checks_2` once the second level
   has checks switched on. The observation layers are client-created too
   (path 2) — the import seeds the species' Beobachtungen (apf2: `beob`) as
   observations, so those layers appear as soon as a client opens the
   project.

## Labels are derived, not stored

Own layers carry no label. `src/modules/vectorLayerLabel.ts` derives the
display label at render time from the project's `place_levels` names: places
layers use the level's plural name (en: 'Populations' / 'Sub-Populations'),
actions/checks/assigned-observation layers prefix the level's singular name
('{place}: Actions', '{place}: Checks'). Missing translations fall back to
the German name, then to generic i18n labels ('Places', 'Checks', …). So a
project whose place levels only define German names still gets specific
labels in an English UI. (This replaced the old
`updateTableVectorLayerLabels.ts`, which wrote the derived label back into
`vector_layers.label` on every load, producing spurious pending operations.)

The layer of a table view carries the view's plural names in `label_de` …
`label_it` — the rule copies them when it makes the layer, and a renamed view
renames its layers. Its display label puts the place level's plural name
before them, read from `place_levels` at render time like the other own
layers' parts: 'Sub-Populations: Field checks', so that a view of the same
name on another level is told apart ('Populations: Field checks'). Either part
falls back to German; where no place level is known, the view's name stands
alone.

WFS and upload layers use the current language's label, then the German
label. If neither is filled in, the UI shows the layer name, or the layer ID
if the name is also blank. Empty and whitespace-only fields count as missing.

## Rendering

`src/components/Map/layers/tableLayerToComponent.ts` maps `own_table` +
`own_table_level` to a component in `src/components/Map/layers/TableLayers/`
(Places1/2, Actions1/2, Checks1/2, Observations…). Each queries its table
joined on `places` — level 1 filters `places.parent_id IS NULL`, level 2
`IS NOT NULL` — and only rows with `geometry IS NOT NULL` are drawn:
checks/actions appear on the map only once a geometry was drawn for them
(neither the demo project nor the apflora import seeds check/action
geometries). The Own list in the map drawer
(`Map/LeftMenuDrawer/Layers/Own/index.tsx`) shows the project's inactive own
layers; activating one creates or reuses its `layer_presentations` row. The
layer of a table view follows its table's layer in that list, and is drawn by
one component for all of them, `TableLayers/TableViewLayer.tsx` (`Layer.tsx`
picks it when `table_view_id` is set): the view's rows — places, checks or
actions of the layer's level — narrowed by the view's filter, otherwise drawn
by `TableLayer` like the table's own layer.

On active own place, check and action layers, **+** next to **Zoom to layer**
starts a drawing. It uses the parent selected in the current route if writable;
otherwise choose a writable parent in the search dialog. Click to place a point,
or choose a line or area tool. Cancel or press Escape before finishing to leave
the database unchanged. Finishing the first geometry creates the object and
opens its regular form in the map's Info drawer. A check or action drawn on
the layer of a table view gets the view's values (`tableViewId`), as one
created in the view's list does. The drawer uses the same
route outlet as the data pane, including configured subforms and their lists
and detail views. For existing objects, Info
offers separate controls for editing geometry and opening the form.
Info defaults to the form for editable own objects and remembers an explicit
form/table choice in this browser.
When a click hits multiple results, Info shows own objects as selectable list
rows grouped by layer instead of picking an editor. When the results span
multiple subprojects, each subproject has its own layer groups. Selecting a
row opens only that record; the sticky Back button or layer title returns
to the same results.
When form view is preferred, inspecting an editable own object opens its
form directly, without displaying properties while permissions and navigation
resolve. Read-only and external hits still show their properties.
Observation hits use the regular assessment form: unassigned observations
open under the import's subproject (to assess or not to assign), and assigned
ones under their place. Changing the assignment keeps the form in Info.
Place group headings use the navigation tree's current localized plural for
the hit's place level, even when the map marker predates the naming settings.
Data and Info forms share a live subscription to the project's field definitions,
ordering and field-group reservations. Switching records reuses that configuration
instead of rendering provisional inputs while the same metadata loads again.

On the experimental branch, when the map is the **only** pane, the Info
editor also presents the object's tree children as collapsible sections.
Place sections use the configured tree labels and table views; checks,
actions and reports show enabled child collections even when configured
as separate tree entries. Opening a section uses the real child route.
For place Users, the setting on that place level also controls the member form:
inline Users keep the place form selected in the tree, while a Users branch
opens its own list and member form, including in the map's Info drawer.
Showing the tree or data pane restores the regular inline configuration.
In map-only mode, opening an object's form shows the regular breadcrumb trail
below the Info header. Location results and read-only properties have no
breadcrumbs. Selecting a data breadcrumb opens that list or
form in the drawer, even outside the original map hit. Clicking a new map
feature returns the drawer to inspection.

## Choosing the project and subproject on the map

The map's Layers drawer lets users switch between accessible projects and
select multiple species/subprojects. The project area filter comes directly below
the project selector, followed by the filter named for the project's configured
subproject plural (for example, **Arten Filter**). Type in the Fluent UI multiselect combobox
to narrow its options. When closed, it shows the selected names. Explicit choices are regular `f-subprojects`
OR filters by ID, shared with the navigation tree and species list. In the
regular filter each OR tab can select an exact record or use other fields.
Rule-based filters show their matching species in the drawer; editing that
selection asks before replacing the rules. Clearing selects all accessible
records. A single selection opens its subproject, multiple selections use the
project view.
The selection navigates to the project or subproject route, retaining the map
pane and viewport. Switching projects drops the previous project's layer URL
override. At project level, own layers render all locally synced subprojects;
selecting a subproject narrows both rendering and zoom-to-layer. Opening an
own feature from the overview shows its subproject above the feature name in
Info (for observations, the import's subproject). The prefix uses the project's
term in the selected language. If a translation is missing, standard terms
such as `Art` use their built-in translation; custom terms keep their German name.
Navigating to its form retains
`mapOverview=<project id>` so its form
can navigate to the correct subproject without narrowing the map. Selecting a
scope in the drawer clears that override. Creation still requires a writable
parent.

### Project boundaries

Designers and owners can use the geometry button in the project header to
draw or edit the project area, including disconnected polygons. Under **Own**
in the Layers panel, the boundary uses the project label (for
example, **apflora area** in English) and has its own visibility and zoom
controls. When enabled it appears under **Active**, where dragging its
handle changes the overlay order. Designers can edit **Overall Display** and
**Feature Displays** as for other own layers. An empty area is offered only
to designers and owners. Outside a project the layer is not available. With no
linked or saved viewport, the map fits the current project's area.

The `current_project_area` own vector layer has no level. Offline project
creation and server creation derive the same layer, display and presentation
IDs. Receiving clients install `08_projectAreaLayer.sql` but rely on Electric
for existing rows. On an existing server, apply this file, then
`22_backfillProjectAreaLayers.sql` in a separate transaction. Imports or test
fixtures that insert projects with `electric.syncing = true` can explicitly
call `provision_project_area_layer(project_id)` as the database owner.

The project header and Layers panel control the same **All / Inside / Outside**
filter for places, observations, actions and checks. Inside means the whole
geometry is covered, including the boundary itself. Crossing the boundary
counts as outside. Records without geometry match neither spatial filter;
without a project area, no spatial filter applies. The choice is per project
and lasts for the browser tab's session. Regular lists and map layers match
each record's own geometry; the tree also retains nonmatching ancestors so
matching descendants remain reachable. The boundary does not
restrict data entry. Separate quality controls flag outside places, actions
and checks.

An existing server database needs the project geometry column and spatial
functions, write-permission checks and quality-control definitions before the
dependent frontend is released. Deploying a new container alone does not
rerun database initialization.

## The active object glows yellow on the map

The object whose form is open (the "active" object of the navigation) is
marked on the map with a yellow halo instead of a color change — objects
configured yellow themselves stay recognizable. Mechanism: each TableLayer
component derives `activeId` from the URL (the id segment after its
entity's path segment, e.g. `observations-to-assess/<id>`; observations use
the shared hook `useActiveObservationId.ts`) and passes it to
`TableLayer.tsx` together with its `activeIdField`. Matching features get
the CSS class `.activeHalo` (`TableLayer.module.css`, stacked yellow
`drop-shadow`s) — on the vector path for lines/polygons, on the visual
circle for point circles and on the icon element for marker icons. The
class is applied at path creation, which works because TableLayer's
`resetKey` includes `activeId`. Level-1 place layers only mark their place
when no level-2 place is in the URL (the deeper place is the active one).

# 10 Observation Absences

## What it is

`observations.absence` marks a confirmed absence: the record states the
species was NOT found. Absences behave like observations everywhere (same
lists, layers, assignment) but are visually distinct: a red translated
badge (`AbsenzBadge`) next to the label in tree, lists and breadcrumbs,
hollow red circles / faded red markers on the map, and an "Absenz" switch
on the observation form.

## How absence is derived on import

The rule is stored on the import (`observation_imports`), exactly like
geometry and label config:

- `absence_method` — `NULL` (no absence handling) | `'boolean_column'` |
  `'sql_expression'`
- `absence_field` — the boolean data column (boolean_column mode)
- `absence_expression` — a boolean SQL expression over the row
  (sql_expression mode), e.g. `data->>'ANZAHL' = '0'`

Wizard tab 3 "Absenz" (`src/formsAndLists/observationImport/3.tsx`) edits
these; its set button (`3/Set.tsx` → `3/setAbsence.ts`) re-derives
`absence` for all observations of the import. Changing the rule resets
`absence` (like changing geometry config nulls geometries). Re-imports
("Ersetzen" and "Aktualisieren und erweitern" in `updateObservations.ts`)
re-apply the stored rule after importing, so observations added later
derive their absence the same way. `applyAbsenceRule` queues one update
operation per changed row, so the result syncs to the server.

The apflora import sets the column directly (apf2's `beob.absenz`), with
`absence_method` left NULL — the rule documents how to derive absence from
imported data, and apf2's Absenzen come from the source, not the data.

## Schema notes

Adding columns means editing `04_createTables.sql` (source of truth, then
`npm run sync-sql`) and regenerating the kanel models
(`npm run models:generate` against a database built from the new schema).
There are no migrations by design: backend-dev (and the preview
production) are rebuilt from the init files
(`cd backend-dev && docker compose down -v && docker compose up -d --build`)
— installed browser clients need a local reset after the backend rebuild.
This changes at production launch — see §15 for the decision and plan.
History tables follow automatically on fresh builds (`LIKE <table>
INCLUDING DEFAULTS` at creation; partman templates are created from the
parent by `create_parent`).

## Per-property styling (display_by_property)

Own layers can be styled per property value. The vector layer form's
"Anzeigen nach" dropdown (`vectorLayer/Form/Property.tsx`) sets
`vector_layers.display_by_property` to a field of the layer's table or to a
built-in column (`absence` on observation layers);
`upsertVectorLayerDisplaysForVectorLayer` then creates/updates one
`vector_layer_displays` row per value — list fields get one display per list
value (extracted from the typed `value_*` column the widgets write into
`data`), other fields one per distinct value. Values are stored as text.
`Layer.tsx` aggregates `display_property_value` with the displays,
`displayFromFeature` (`src/modules/displayByProperty.ts`, used by `TableLayer`
and the wfs layer) picks the display whose value matches the
feature's property (raw jsonb booleans/numbers are compared via their text
representation — `propertyValueToText` in the same module, which also holds
the `own_table` →
`fields.table_name` mapping: observation layers style the `observations`
table; the assigned-lines layer has fixed properties and no fields). The
display form has a "Wert der Eigenschaft" field to edit the value.

Absence styling remains hardcoded in `TableLayer` (hollow red circles /
faded markers) as a fallback: when a layer sets
`display_by_property = 'absence'`, the configured displays replace the
hardcoded look.

### WFS layers

WFS layers (`type = 'wfs'`) are displayed by a field too — but their fields and
values are not in the db, the service delivers them
(`src/modules/wfsDisplayByProperty.ts`):

- **Fields:** `DescribeFeatureType` returns the layer's schema; its element
  names minus the geometry are the dropdown's options. The parameter is
  `typeName` on wfs 1.x and `typeNames` on 2.0 — 1.x services ignore the
  latter and answer a schema without the layer. The fields are cached in
  `vector_layers.properties` once the layer is chosen, and reset when another
  layer is chosen (`LayersDropdown`).
- **Values:** `GetPropertyValue` (wfs 2.0, optional) delivers the values of
  one field without the geometries, paged with `startindex`/`count`. Services
  that do not offer it fall back to the values of the features the layer has
  loaded (`rememberWfsFeatureValues`, published by `WFS.tsx` after every
  fetch) — a part only.
- A field with more than 30 distinct values (`WFS_MAX_DISPLAY_VALUES`) is
  refused. The values are read before anything is written, so the layer stays
  as it was.

`vectorLayer/Form/syncWfsLayerDisplays.ts` brings this to the layer. Choosing
a field stores `display_by_property` and creates the missing displays
(`syncVectorLayerDisplaysForValues`). When the values were read completely,
the displays of the values the field does not have are dropped — switching
the field replaces the previous field's displays. The button "Felder und Werte
neu lesen" reads the schema and the values anew (the service's data changes):
it adds displays for new values and removes none, so a display styled in
advance for a value still to come survives. `WFS.tsx` draws each feature with
the display of its value; features whose value has no display yet use the
layer's first display — `Layer.tsx` orders the valueless display first for
that.

Ending the display by a field — clearing it, or choosing another wfs layer —
goes through `clearVectorLayerDisplaysByValue`: it deletes the valued displays
and leaves the one without a value — that is the layer's look again —, or
creates one when none is left.

### Marker clustering

Point symbols on own, uploaded and WFS layers cluster separately per layer.
Designers can change the initially enabled default in **Overall Display**.
The cluster menu on each active vector layer lets a user follow that default
or override it on this device. Clicking a cluster zooms in or spreads overlapping
points. Lines and polygons remain visible; observation assignment temporarily
shows individual markers on the drag and target layers.

For an existing backend, add `cluster_markers boolean NOT NULL DEFAULT TRUE`
to `layer_presentations` and apply `12_writePermissionTriggers.sql` before
releasing the frontend. Existing browser databases add the column on startup.

The default reaches the browsers through the `layer_presentations` shape:
`cluster_markers` is in its column list since 2026-12-02. Until then the list
did not name it, and every browser but the one that made the setting
clustered anyway ("A shape's column list", above). Now
`e2e/offline-maps-wfs.spec.ts` draws a layer whose presentation is seeded
with clustering off and counts its markers.

### Uploaded vector layers

**Designer spreadsheet imports.** In design mode, project designers and owners
can import subprojects or places into the open list. Download the example
workbook, replace the example row, and review the column mapping. Unknown
headers need an explicit destination (extra JSON text, a mapped field, or
skip). Blank cells leave defaults in place. No coordinates, IDs or existing
records are updated. The online [import_list_records RPC](backend/db/init/21_import_list_records.sql)
validates the parent and writes one batch in a transaction. The importing
browser inserts the committed rows into PGlite immediately, without queueing
another server write; Electric continues syncing changes. Apply this server SQL
before releasing the corresponding frontend.

`src/modules/importVectorFeatures.ts` calls the online `import_vector_features`
RPC ([SQL](backend/db/init/20_importVectorFeatures.sql)). The target must
already be synced to the server and have type `upload`. A project `write-all`,
`design` or `own` role is required. The RPC locks that layer and commits the
append or replacement, counts, property names and missing styles together.
Invalid input rolls back the entire import. There is no client-side replay:
after an ambiguous network failure, check the layer before retrying an append.

Each feature becomes one flat WGS84 geometry collection with its original
properties. The three geometry counts count features containing that kind
(a mixed collection can increment more than one count). The existing Electric
shapes sync the rows and displays to project members, including read-only
collaborators. The property picker uses the resulting data rather than a WFS
schema. It preserves the default display and existing styles for matching
values. As with WFS, it refuses fields with more than 30 distinct values;
individual labels over 2,000 bytes use the fallback rather than a btree key.

On an existing backend, apply the updated `12_writePermissionTriggers.sql`
and then `20_importVectorFeatures.sql`; a frontend-only deployment does not
install the RPC.

**Geometry imports into existing objects.** Projects, places, actions and checks use
the same file reader as uploaded layers. Their [separate RPC](backend/db/init/23_importOwnGeometries.sql)
locks the matched objects in UUID order, checks write permissions on each and
updates them in one transaction. A project boundary requires designer/owner access
and polygons; overlapping polygons are merged. Other targets store a flat
geometry collection with refreshed bounds and no GPS accuracy estimate.
Apply the RPC on an existing backend before releasing this frontend. As for vector
uploads, check the objects before retrying an append after a connection loss.

**Bulk geometry exchange** lives in the project, subproject and place object headers
(list and form). [ChildGeometryMenu](src/components/shared/ChildGeometryMenu.tsx)
gets its targets from `own_vector_layers_needed` in PGlite: child places, actions
and checks, including enabled named views, separated by place level. It selects
accessible descendants of the owner and applies only the saved view filter, not
temporary list or map filters. Import matches against this set, including rows
without geometry. The separate object geometry menu needs no UUID.

**Geometry exports** read the matching IDs with non-empty geometries from
PGlite. They do not change the database or require a server RPC. GeoPackage,
GeoJSON, CSV (WKT) and KML keep the native UUID column. The export flattens
custom `data` fields into `data_<key>` columns, then adds `<column>_label`
columns for lookups. Labels come from locally available lookup rows; missing
labels never replace a raw value. A case-insensitive name collision adds `_2`,
`_3`, etc. Nested custom objects and arrays are represented as JSON text.

# 11 Error Telemetry

Client errors are collected in `public.error_report` (init file
[19_errorReport.sql](backend/db/init/19_errorReport.sql), client reporter
[src/modules/errorTelemetry.ts](src/modules/errorTelemetry.ts)). The setup is
ported from apflora (apf2).

- **Opt-in, privacy by default:** the reporter is a complete no-op unless
  `VITE_ERROR_TELEMETRY=true` is set at build time (Netlify env var). In dev
  nothing is ever sent. The endpoint resolves through
  `constants.getPostgrestUri()` at runtime, so it is correct on every host
  (localhost:3002 in dev, `api.promote-species.app` in production).
- **Payload:** message, stack, url (path + search), user agent and the
  bundle version (`__APP_VERSION__` from package.json) — no user identity.
  The client caps itself at 25 reports per session and 3 per distinct
  message, and drops benign browser noise (ResizeObserver loop). The table
  enforces the same discipline server-side: CHECK caps on every field, a
  `kind` enum (`window.error` | `unhandledrejection` | `boundary` |
  `manual`), and a trigger that overwrites `id`/`created_at` no matter what
  the client sends.
- **Access:** anyone (`web_anon`) may insert; only `ps_manager` may read
  via PostgREST (mint a JWT with `{"role": "ps_manager"}` signed with
  `PGRST_JWT_SECRET`; `app_user` has no privileges on the table). psql as
  postgres always can.
- **Where errors come from:** global `error`/`unhandledrejection` handlers
  (installed in `main.tsx`), the root `ErrorBoundary`, the router's
  `RouterErrorBoundary`, and the map's `MapErrorBoundary` — all reporting
  with kind `boundary`.
- **Tests:** `tests/errorTelemetry.test.ts` (reporter module),
  `tests/errorReport.test.ts` (trigger + CHECKs in PGlite),
  `e2e/errorReport.spec.ts` (anonymous insert, forced defaults, role
  denials, `ps_manager` read — against the dev PostgREST).

## Phone notifications (production, owner-only)

New reports notify via a webhook (default ntfy). The repo copy is
[scripts/notify-error-reports.sh](scripts/notify-error-reports.sh) — install
it on the VM next to `deploy-backend.sh`, then:

- create `.error-notify.env` (mode 600) next to it with
  `NOTIFY_URL='https://ntfy.sh/<topic>'` (or any endpoint accepting ntfy
  semantics: `Title` header + plain-text body)
- add the cron line from the script header (every 5 minutes)
- the topic name is the secret — anyone who knows it can read the
  notifications (which carry only count, release and a 120-char preview;
  full reports stay in the database)

Delivery is at-least-once: the watermark file only advances after a
successful send.

## Nightly backups

Since 22 December 2026 production has the nightly backup of apf2, ae3 and vermehrung, ported: the design, the key and the files on the VM are described in CLAUDE.md, "Nightly backups". The VM's `/root/backup/rclone.conf` has held the Nextcloud remote since 23 December 2026 (apf2's, at the owner's word). Three decisions made there are this section's to keep:

- `error_report` is excluded from the data fingerprint that decides whether a dump is made at all. Client-error telemetry arrives almost daily without real data changing, which would defeat the skip and force a full dump and upload every night. The table stays in every dump; if a retention for it is ever wanted, cap it in the same cron, e.g. `delete from error_report where created_at < now() - interval '6 months'`.
- `auth_desktop_devices` is excluded for the same reason, since 25 December 2026. A desktop companion touches its device row — `last_used_at`, `rotated_at`, the sign-in code and its expiry — whenever it connects: across the backups of 22, 24 and 25 December 2026 it was the only table of `public` that differed (three rows, same count) while no project data had changed, and each such day forced a dump. The table stays in every dump; a device registered on a day with no other change therefore reaches the next backup only with the next real change — after a restore from an older one, that device signs in again.
- The fingerprint reads its table list from the catalog (every base table of `public`), so tables a later init file adds are covered without a change — the partitions of the history tables too, which are base tables of their own.

The backup script lives in the repository (`backend/db/backup.sh`), as apf2's does, so it stays reviewable.

# 12 URL State (Search Params)

View state lives in url search params so that every view is a shareable
link and survives reloads. Identity is in routes (as before); everything
"how you look at it" moved here.

## The plumbing

- **Registry:** [src/modules/urlSearchKeys.ts](src/modules/urlSearchKeys.ts)
  — `isRetainedSearchParam(key)`. Every param name that must survive
  navigation is registered there (`f-*` filter params via prefix, plus
  the explicit keys below).
- **Route integration:** the `/data` route
  ([src/routes/data/route.tsx](src/routes/data/route.tsx)) passes
  retained keys through its `validateSearch` unvalidated (hooks coerce
  defensively — urls are user-editable) and retains them across
  navigations via a custom `search` middleware: TanStack Router builds a
  navigation's search from the destination route's defaults, so without
  the middleware every link would drop the state. A navigation that sets
  a retained key (to `undefined` = remove) wins over retention.
- **Writing:** hooks navigate with `replace: true` — intermediate states
  (every filter keystroke) must not spam the history.

## The params

| Param(s) | State | Hook | Storage model |
| --- | --- | --- | --- |
| `f-<key>` (e.g. `f-checks1`, `f-tableView-<id>`) | list/table-view filters (JSON or-filter array) | `useUrlFilter` | url only |
| `c`, `z` | map center/zoom | `useUrlMapViewport` | url wins, `mapCenter`/`mapZoom` atoms are the persisted fallback |
| `panes` | visible layout panes (`tree,data,map`) | `useUrlPanes` | At least one stays open. The URL wins over `tabsAtom`; an empty saved selection uses the default (tree + data), which produces no param. |
| `layers` | the map's render list (layer presentation IDs and the chosen background ID), in draw order | `useUrlLayers` | URL override; otherwise the design flags and `mapLayerSorting`. Light appearance defaults to Positron, dark to Dark Matter. Changing appearance swaps only the previous theme's background; other selections stay put. |
| `designing` | design mode (`designing=1`) | `useUrlDesigning` | url wins for the session, the per-project `designingAtom` map persists; the hook mirrors an explicit url value into the map so the atom readers stay unchanged |
| `<page>Label`, `<page>OnlyWithResults` | label filter / only-with-results toggle of the qcs/exports run pages | `useUrlSearchParam` (`useStringSearchParam`/`useBooleanSearchParam`) | url only |

Deliberately **not** in the url: tree open nodes (the tree mirrors the
route anyway), and minor toggles like `mapMaximized`/`mapHideUi`.

## `?layers=` semantics

The param is the map's render list. When present it replaces both the
`layer_presentations.active` design flags and the `mapLayerSorting`
atom — so a link reproduces the exact layer stack, and view changes need
no write permission (readers can toggle layers). The drawer's Active
section sorts by the effective list so drawer order, map order and url
agree; drag reordering rewrites the param while an override is active.
The design flags remain the default view and the config forms keep
writing them.

## Project map templates

Apply `backend/db/init/34_projectMapTemplates.sql` once on an existing backend before releasing the frontend (in one transaction; the script notifies PostgREST). There is no backfill. The insert of a `project_users` directory row snapshots the current template, including for an unclaimed invitation. Private tables in `map_preferences` are neither synced nor exposed by PostgREST. The authenticated RPCs check the caller’s project role; only designers/owners save. A member can acknowledge only their own starting view. An explicit load fetches the latest template instead. The applied view uses ordinary map URL state and a user/project-specific device fallback cleared at logout. It references presentation IDs, not copied styles, downloads or credentials. Shared links take priority over automatic initialization. Applied to production on 11 December 2026, together with `07b_placeRoleInheritance.sql` (same dump and rehearsal), before frontend 0.1.206.

Project and account exports fetch these preferences from the server when online; the local database does not contain them. A project export includes the shared template and only the exporting member's initial view. An account export includes preferences for that user's owned projects, again with only their own initial views. The in-app project importer restores the initial view for the importing member rather than reusing the exporter's membership ID. Offline exports proceed without server-only preferences and show a warning. The privileged `scripts/dump-project.mjs` maintenance dump is separate: it has no authenticated exporting member, so it does not include member-specific initial views. Before releasing this export support, apply the updated `34_projectMapTemplates.sql` to existing backends so the export and restore RPCs are available.

## Conventions for adding a param

1. Register the key in `urlSearchKeys.ts`.
2. Read via `useSearch({ strict: false })` and coerce values
   defensively (hand-crafted links are input).
3. Write via `navigate({ search: (prev) => ({...prev, key: value}), replace: true })`; set `undefined` to remove.
4. If it has a localStorage-atom fallback, document which one wins.
5. Cover it in an e2e spec (`e2e/url-*.spec.ts`) — at minimum
   set-param-in-url, retention across a navigation, reload, and deep
   link.

# 13 Web App vs Native Apps (Decision, 2026-11-19)

**Decision: stay a web app (installable PWA).** A native app for
Windows/Mac/Linux/Android/iOS was evaluated and rejected. If native ever
becomes necessary, *wrap* the existing web app (Tauri 2 for all five
platforms, Capacitor for mobile — see below) — never rewrite.

## Why the web wins for this app

- **Deploy cadence:** `npm run deploy` reaches every user in minutes;
  the project ships patch releases near-daily. App stores add 24–48h
  review per release (Apple), staged rollouts, and slow hotfixes.
- **Zero-install collaboration:** deep links to a project/place work for
  any invited expert without an install step. Native moves that friction
  to exactly the moment of onboarding.
- **No version skew:** on the web every client is current, keeping the
  ElectricSQL sync protocol and PostgREST contract simple. Native apps
  strand users on old clients for weeks → forced-update machinery and
  backward-compatible sync APIs we don't want to build.
- **Offline is already solved:** PGlite + ElectricSQL
  ([startSyncing.ts](src/modules/startSyncing.ts),
  [observeOperations.ts](src/modules/observeOperations.ts)) deliver a
  local Postgres with optimistic writes and queued sync — a stronger
  offline story than most native apps. The classic native pitch (local
  data, offline edits, conflict handling) is already in place.
- **Security is a wash:** permissions are enforced server-side by
  JWT-checked triggers (42501 rollback). A native client would not be
  more trusted by the server.
- **Maintenance reality:** five native targets ≈ 3–5× frontend
  maintenance (solo project). A cross-platform rewrite (Flutter/RN/MAUI)
  discards essentially the whole frontend — React, Fluent UI, Leaflet,
  PGlite-in-browser, Playwright e2e — months to reach parity.

## What native would still buy (the honest list)

1. **Immunity to browser storage eviction** — largely mitigated by PWA
   install (see below).
2. **Background sync/push while the app is closed** — web background
   sync is unreliable/nonexistent on iOS.
3. **Deeper device integration** — background GPS tracks, EXIF camera,
   share sheet.
4. **Store presence/institutional trust** — some agencies perceive
   store-listed apps as more serious than a URL.
5. **Smoother offline vector maps** (MapLibre Native) vs Leaflet raster
   WMS.

None of these justify the costs above today.

## PWA install and data persistence

The app is already installable: `VitePWA` in
[vite.config.ts](vite.config.ts) (manifest `display: standalone`, SW
precache incl. the PGlite wasm); SW-driven updates are handled by
[VersionCheck](src/components/VersionCheck/index.tsx). The banner fetches the
new HTML to check reachability, then starts a real navigation to the same URL
with `__ps_update=1`. The worker fetches this navigation from the network
(falling back to the offline page if connectivity drops), and the
page removes the marker before the router starts. Unlike `document.write`,
this gives the new app fresh module instances. The new page checks for the
replacement worker and lets it finish precaching in the background; the update does not delete the running worker's
cache or files marked for offline use. Boot requests persistent storage
([requestPersistentStorage.ts](src/modules/requestPersistentStorage.ts),
called from `main.tsx`), and
[InstallPrompt](src/components/InstallPrompt.tsx) nudges mobile users to
install: Android shows an install button via the captured
`beforeinstallprompt` event, iOS shows share-menu instructions (iOS
never fires the event). The banner is dismissible (30-day snooze,
localStorage) and hidden when running standalone or in desktop view.

**What the service worker keeps** ([src/sw.ts](src/sw.ts)):

- **The precache:** the app shell, down to the PGlite wasm and its two
  small extension bundles (`unaccent`, `pg_trgm`), the icons statically
  imported by the UI and the document viewer's chunk (`Viewer-*.js`, 500 KB — shared
  helpers landed in it, see `precacheIgnores` in
  [vite.config.ts](vite.config.ts)). It is downloaded on every install and
  update, so large things stay out of it. TanStack Router bundles each lazy
  route screen with its not-found component instead of precaching a separate
  wrapper per route. Error components remain split separately.
- **Cold chunks, on first use** (`assets-on-first-use`): the lazily
  loaded features, cached the first time each is requested.
- **Map marker symbols** (`marker-symbols`): the browser never imports the
  Material icon namespace. The build converts it to 64 content-hashed JSON
  files plus a name index. `MarkerSymbolsManager` watches the distinct symbol
  names in the locally synced layer styles, including hidden layers, and
  saves just their files directly in Cache Storage. This also works before
  the first service worker controls the page. A map renders synchronously
  from memory, redrawing the affected layer when its symbols arrive. Only
  opening the designer's symbol picker fetches the index and the full set;
  after that the picker also works offline. To check a production build
  against the dev backend, run `PS_E2E_BUILT_APP=1 npx playwright test
  e2e/marker-symbols.spec.ts` after `npm run build`. The test monitors actual
  install requests, empties Chromium's HTTP cache, restarts the browser
  offline, and checks the SVGs of previously hidden own and uploaded layers.
- **The PostGIS bundle, on first use** (`pglite-postgis`): the browser
  database's 20 MB extension bundle. Too large for the precache and
  needed at every database start, it is cached the first time the
  database worker fetches it. Before, an offline start depended on the
  browser's HTTP cache still holding it. The cache keeps one copy: when
  a dependency upgrade changes the bundle, the previous one is dropped.
- **Files marked offline** (`offline-files`, see
  [offline-files-proposal.md](proposals/offline-files-proposal.md); user docs:
  `docs/docsMd/offline-files_*.md`). Its route serves what a controlled page
  fetches: the list thumbnail, the preview image, what the document viewer and
  the download button fetch. A navigation of another origin is outside the
  worker — an `iframe`, or `<object data={url}>` as the browser loads a PDF —
  so a marked PDF used to stay empty offline. `FilePreview` fetches a PDF
  that is on the device and shows it as an object url when offline
  ([useOfflineObjectUrl.ts](src/modules/useOfflineObjectUrl.ts)).
  `e2e/service-worker.spec.ts` pins both.

**Only lazily loaded chunks may stay out of the precache.** A precached
chunk that *statically* imports an excluded one cannot run until the network
delivers it. The worker is registered while the first page load is already
under way, so it does not control that page: what the page needs then is in
the browser's HTTP cache only, never in the worker's. That is how a freshly
installed app that was reopened offline used to stop at "Failed to fetch
dynamically imported module" — the icon chunk was excluded as a rarely used
feature. `vite.config.ts` therefore keeps the exclusions in one list
(`precacheIgnores`), and the build refuses to produce such a bundle
(`check-precache-closure`: every precached chunk's static imports, checked
against the manifest Workbox actually wrote). When it does, precache the
chunk or load it lazily — as the SQL editor does
([SqlEditorField.tsx](src/components/shared/SqlEditorField.tsx)): CodeMirror
is imported lazily, so the qc and export forms no longer depend on it.

Signing out deletes every one of these caches
([src/modules/clearLocalSyncedData.ts](src/modules/clearLocalSyncedData.ts)),
so they are downloaded again on the next login. The worker's routes and the
offline start are covered by
[e2e/service-worker.spec.ts](e2e/service-worker.spec.ts), which builds the
app and runs the real service worker on an isolated origin.

**In `npm run dev` there is no worker**, and Vite serves each route's
component as its own module on first navigation. Offline, a route that was
not visited in that page load cannot be fetched, and the router reloads the
page (it assumes a deploy changed the chunks under it). That is a property
of the dev server, not of the app: the build precaches every route. E2e
tests that go offline therefore open the routes they visit before going
offline.

**Yes — installing as a PWA materially changes persistence:**

- **iOS/Safari (the critical case):** Safari's ITP caps script-writable
  storage at **7 days without user interaction** (clock ticks only on
  days Safari is used): IndexedDB — the entire synced PGlite database —
  *and* the service worker registration get erased. **Installed
  home-screen web apps are exempt** from this cap; their storage is
  treated like app storage.
- **Android/Chrome:** no time-based cap, eviction only under disk
  pressure (least-recently-used first). Installing makes eviction
  practically a non-issue, and Chrome auto-grants
  `navigator.storage.persist()` for installed sites.
- **Caveats:**
  - On iOS the installed PWA gets a **separate storage partition**:
    data synced in Safari does *not* carry over. After installing:
    fresh login + re-sync. Field users should therefore **install
    first, then sync**.
  - Uninstalling the PWA wipes its storage. (Logout also wipes local
    synced data by design.)

## If native ever becomes necessary

Wrap, don't rewrite. The whole stack (React, PGlite WASM, ElectricSQL
JS client) runs in a webview — on phones the same one under either
wrapper: Android's system WebView, iOS's WKWebView. So two points are
open for both alike: the PGlite persistence driver on native, and store
compliance (Sign in with Apple alongside GitHub/Google OAuth, in-app
account deletion).

- **Tauri 2 (all five platforms):** one framework, small binaries, same
  webview app. It costs a Rust toolchain this repo has no other use for
  and, on Linux, WebKitGTK instead of Chromium. Its mobile support is
  stable since October 2024 and younger than Capacitor's: the official
  updater leaves Android and iOS out, and push notifications are left to
  third-party plugins ([plugin table](https://v2.tauri.app/plugin/),
  read on 5 December 2026).
- **Capacitor (Android/iOS):** TypeScript throughout, and the more
  seasoned mobile wrapper — store presence, background sync, native
  GPS/camera with ~all code shared — with an official push plugin and a
  live-update ecosystem. It reaches the desktop only through a
  community Electron platform.

Desktop native is unlikely to ever pay for itself — Linux users in
particular will use the web app.

# 14 Production DB Access From pgAdmin (owner-only)

The production database is **not reachable from the internet** — by design.
`backend/docker-compose.yml` publishes it loopback-only
(`127.0.0.1:54321:5432`), so any direct pgAdmin connection to the VM times
out. Access always goes through an SSH tunnel.

The VM address lives in the gitignored `.deploy-backend.env`
(`PS_DEPLOY_SERVER`) and in the `PS_DEPLOY_SERVER` repo secret — it is
intentionally kept out of this public repo. SSH key auth to it works
non-interactively with the owner's key.

## pgAdmin setup (built-in SSH tunnel, pgAdmin 4 ≥ 7)

1. Fetch the DB password (it only exists on the VM):
   `ssh "$PS_DEPLOY_SERVER" 'grep ^POSTGRES_PASSWORD= /root/ps/.env'`
2. Register → Server…, then:
   - **Connection tab** (host as seen *from the VM*, not from your
     machine): host `127.0.0.1`, port `54321`, maintenance DB `ps`,
     username `postgres`, password from step 1
   - **SSH Tunnel tab:** enable tunneling, tunnel host = the VM, port 22,
     username from `PS_DEPLOY_SERVER`, authentication via the SSH
     identity file (passphrase empty)
3. Save — it connects immediately.

## Gotchas

- **Manual `ssh -L` tunnels need a different local port:** the dev stack
  occupies `127.0.0.1:54321` locally (same port as production, see
  CLAUDE.md). Use e.g.
  `ssh -N -L 15432:127.0.0.1:54321 "$PS_DEPLOY_SERVER"` and point pgAdmin
  at `localhost:15432` with tunneling disabled. pgAdmin's built-in tunnel
  avoids the collision entirely.
- **This connects as the `postgres` superuser on production, and every
  changed state of it is in Nextcloud since the nightly backup** (§11) —
  browse and `SELECT` freely, be deliberate about writes.

# 15 Migration System For Production (Decision, 2026-11-20)

**Decision: once production holds data we can't wipe, schema changes move
to an in-place migration path — a minimal hand-rolled mechanism (~30 lines
of shell), not a migration framework.** Until then preview keeps
rebuilding from scratch exactly as today (§2). The mechanism is built as
launch prep (weeks before launch), rehearsed once against the preview
production, and the per-change migration discipline starts only at the
cutover — not now (see "Why nothing starts now" below).

## Why "rebuild from scratch" stops working at launch

- **Data loss is only the headline.** A `--from-scratch` rebuild also
  forces every installed browser client to log out and back in (logout
  wipes the local synced data), taking queued offline operations with it.
  Real users will have queued field-work edits. An in-place migration
  keeps server data and the sync pipeline standing; schema changes
  already heal themselves client-side
  ([SqlInitializer.tsx](src/components/SqlInitializer.tsx)), so users
  don't even notice.
- **Backups need it (§11):** restoring a dump requires knowing its schema
  version — exactly what a `schema_migrations` table records (restore old
  dump → replay migrations since version X). Without one, restoring means
  guessing.
- **Dump data / rebuild / restore is not an alternative.** It only covers
  additive changes; renames, drops, type changes and data transformations
  can't be expressed — and we already do those in dev (the users→roles
  rebuild, the column renames now in SqlInitializer's heal script). It
  also has the same client-disruption cost as a rebuild.
- **The init files are not a production bootstrap.** `backend/db/init/`
  mixes DDL with seeds (09–11d: test data, apflora example data, charts).
  Re-running all init scripts on a real production database would
  re-insert demo data — seeds must be split out (or env-gated) before
  launch anyway.

## The minimal design

1. **The source of truth stays `backend/db/init/`** — it always produces
   a fresh database at the latest schema. Dev, e2e and the
   disaster-recovery from-scratch path keep working unchanged.
2. **Add `backend/db/migrations/NNN_description.sql` plus a
   `schema_migrations` table**, applied in order, each inside a
   transaction, skipping already-applied ones — a step in
   [deploy-backend.sh](deploy-backend.sh) running `psql` against the db
   container. No drizzle/prisma/dbmate needed.
3. **From the cutover on, every schema change is written twice:** once in
   the init files (fresh databases) and once as a migration (existing
   databases). This dual bookkeeping is the real cost — every migration
   framework has it (Rails' schema.rb vs. migrations) — and can be
   squashed away periodically by regenerating the init files. The
   client-side precedent is SqlInitializer's version stamp +
   `healExistingDbSql`: that *is* a hand-rolled migration system, for
   PGlite instead of Postgres. Old heals can eventually be dropped
   (clients from before that era are expected to have reset), the same
   way migrations get squashed.
4. **Invariant to keep:** a database built from the init files must be
   indistinguishable from one built from init-at-launch + all migrations.
   If drift ever becomes a worry, a CI schema-fingerprint diff can check
   it.

## Launch-prep checklist (weeks before launch)

1. **Migration runner:** `migrations/` dir (initially empty),
   `schema_migrations` table, apply step in deploy-backend.sh — rehearsed
   once against the preview production, which is free to test on since it
   is rebuilt anyway. Launch day must not be the runner's first run.
2. **Backups** — done since 22 December 2026, ahead of this list
   (the reasoning in §16; the `error_report` and
   `auth_desktop_devices` fingerprint exclusions in §11). Still open
   from it: the fire drill §16 names, a disaster restore on the VM.
3. **Seeds split out of** (or env-gated in) **the init path.**
4. **`--from-scratch` demoted to disaster recovery only** (it basically
   is already).
5. **Verify ElectricSQL behavior on `ALTER TABLE` of tables with active
   shapes** — dev practice of restarting the electric container to drop
   stale snapshots suggests a "restart electric after DDL" step may be
   needed in the deploy script.

## Why nothing starts now

- The expensive part is the per-change dual bookkeeping; starting it now
  would double the cost of every schema change for months while rebuilds
  are still the norm. The cutover can start with an empty migrations
  directory — init-as-of-launch becomes version 0.
- The infrastructure (~50 lines total) is cheap, but if built today it
  would sit untested for months; built as launch prep it is fresh and
  immediately rehearsed.

# 16 Nightly Encrypted Backups (Decision, 2026-11-20; built 2026-12-22)

**Decision: `pg_dump` on the VM, encrypted with `age` before it
leaves the VM, uploaded to Nextcloud via rclone — the existing
NAS → Backblaze chain takes it from there.** The pipeline reuses apf2's
proven shape (fingerprint skip, `pg_dump -Fc -Z9`, rclone —
`../apf2/backend/db/backup.sh`) and adds what apf2 lacked at the time:
encryption at the source, a dead-man's-switch alert, and a restore drill.
It was planned as launch prep (§15 checklist item 2); the owner had it
built on 22 December 2026 instead, while the preview production is still
rebuilt from scratch. How it runs is CLAUDE.md's to say ("Nightly
backups"), the decisions behind its details are §11's; this chapter
keeps the reasoning, in the shape that was built.

## Why encrypted at the source

The live database is plaintext on the VM regardless — encryption is
about every hop after it: the Nextcloud instance, the NAS, the Backblaze
account. At the time of the decision apf2 landed plaintext dumps in
Nextcloud, with only the NAS → Backblaze leg encrypted. Encrypting at
the source protects all hops at once; apf2 and vermehrung encrypt the
same way since, with the same key.

## What gets backed up

- `pg_dump -Fc -Z9` of the app database — covers everything: users,
  sessions, roles, project data, `error_report`. The auth server
  persists to the same database
  ([auth.mjs](backend/auth/auth.mjs) uses one `pg` Pool), so there is
  exactly one database to dump. The schema lives in git
  (`backend/db/init/`), but the dump is the restore source of truth —
  production roles and data drift from the init files.
- `pg_dumpall --globals-only` (roles) and the server's `.env` — without
  `PGRST_JWT_SECRET` etc. a restored database is useless — in a second,
  small encrypted file, the meta bundle, which every dump uploads first.
- `caddy_data` (TLS certs): one-time copy or skip — `--from-scratch`
  already keeps the volume, and cert re-issue is not a disaster.

## Skip-if-unchanged

Port apf2's fingerprint (per table the row count plus an
order-independent sum of row hashes, table list from the catalog):
dump + upload only when real data changed. The `error_report` and
`auth_desktop_devices` exclusions are documented in §11.

## Encryption: age

- One `age` keypair. The **public** key lives on the VM, in
  `backup.sh` — which puts it in git, where it does no harm — so its
  holders can only *create* backups.
- The **private** key never touches the VM, Nextcloud or NAS: notebook +
  print/USB. This is what makes the backups ransomware-survivable — a
  wiped or compromised VM cannot decrypt the offsite copies.
- If the private key is lost, the backups are cryptographically garbage.
  The offline copies are part of the system — print the key.
- `age` over GPG: single-purpose, no config sprawl, key material is a
  short printable string.

## Delivery and retention

- rclone over WebDAV into the project's `sik` folder in Nextcloud
  (`Gabriel Software/projekte/promote species/sik`), where the owner's
  other backups live too.
- VM: only the newest dump and its meta bundle stay local, as
  `last.backup.age` and `last.meta.age` in the `sik_data` volume; the
  older ones exist in Nextcloud only.
- Nextcloud folder, pruned by the script: 7 daily + 4 weekly +
  12 monthly + the oldest of each calendar year, kept indefinitely. The
  yearly backup is the first backup *event* of the year — with the fingerprint
  skip that may not be Jan 1, but any change produces a dump, so it
  still contains the complete passed year (a year with zero changes has
  no yearly backup; the previous year's then remains the latest state).
- The yearly tier is deliberate: reports evaluate the passed year, and
  apflora once needed every dump since project start (~12 years) to
  build historization — requirements can surface a decade later, and a
  full dump per year costs ~nothing.
- The NAS → Backblaze retention applies on top → 3-2-1
  (dumps on VM, copies on NAS/Nextcloud, encrypted offsite at
  Backblaze).

## Monitoring

Dead-man's switch (healthchecks.io, free tier): the wrapper pings a
URL on success — a skip because nothing changed counts as success —
and with `/fail` on an error; no ping by the expected time → email. A
cron job that silently fails is worse than no backup.

## Restore: the drill, and what it leaves open

`npm run fetchBackup -- --restore` (CLAUDE.md, "Restore drill"):

1. run the backup on the VM — cheap when nothing changed
2. copy the newest dump out of the container and download it, encrypted
3. decrypt with the age key on the notebook — every run re-proves that
   *this machine's key* still decrypts *current* backups
4. restore it into a scratch database of the dev stack's Postgres —
   through the `ps_db` container's own `pg_restore` and `psql`, the
   server's version — count every table of `public`, and drop the
   database again on every path. That count *is* the drill.

The dev database itself is left alone. The plan had the drill reset it
from the backup; that would undo days with in-flight
`backend/db/init/` changes, since a production dump carries production's
schema — so the scratch rebuild stays the way to work on the schema,
and the drill only proves that the backups open. While production is
young the two are nearly identical; the drill becomes valuable exactly
when real data accumulates. Dev and production build from the same
`postgis/postgis:18-3.7` base image, so there is no version friction.

Not rehearsed yet: a disaster restore on the VM. It additionally
exercises what the drill skips — the globals of the meta bundle and its
copy of the VM's `.env`, which a new VM needs before anything starts
(`deploy-backend.sh` refuses without it). The pieces exist: the meta
bundle decrypts to `globals.sql` and `env`, and the drill proves that the
dump restores into an empty database of the same image with its policies,
event triggers and extensions. Cover with a rare full fire drill
(quarterly, and once before launch): restore into a scratch compose
project on the VM (different port), probe, tear down.

## Caveats

- RPO is up to 24 h (nightly dump); offline edits queued in browsers
  after the dump are lost on restore. PITR via pgBackRest/WAL archiving
  is a deliberate complexity jump — deferred until proven necessary.
- Solo-owner design: real user data lands on the dev machine (fine — it
  is the owner's). If collaborators ever join they do NOT get the key;
  they keep using scratch rebuilds. That is the key-management model
  working as intended, not a limitation to work around.

## In-repo layout

deploy-backend.sh rsyncs all of `backend/` to the VM, so the pieces are
versioned with the code:

- `backend/db/backup.sh` — fingerprint, meta bundle, dump, encrypt,
  upload, prune
- `backend/db/prune-backups.sh` — the retention; `--dry-run` previews
- `backend/db/host-backup.sh` — the cron wrapper with the ping; on the
  VM `/root/backup/backup.sh` is a symlink to the deployed copy
- `scripts/fetchBackup.mjs` (`npm run fetchBackup -- --restore`) — the
  drill
- `tests/dbBackup.test.ts` pins all of it to the text

The container-side scripts are baked into the `ps-db` image
(`backend/db/Dockerfile`), so a change to them is a backend deploy. On
the VM, by hand: the cron line, `/root/backup/rclone.conf` (the
Nextcloud remote, named `nextcloud` — apf2's since 23 December 2026, at
the owner's word, so one login serves both VMs and has to be changed for
both or neither) and `/root/backup/healthcheck.env` (the ping URL).
Nothing backup-related lives in the server's `.env`: the public key is
in the script, and `deploy-backend.sh` mounts what the container needs.
It also refuses `--from-scratch` while the database's fingerprint
differs from the last uploaded one.

## Why it started early

- The plan was launch prep (§15), like the migration system: built late
  so it would be fresh and immediately rehearsed, not sitting untested
  for months — with the exception (§15 checklist item 2) of starting
  earlier if real, non-test data accumulated in the preview production.
- On 22 December 2026 the owner asked for it anyway — "production is
  only preview now but better to have it and know it works" — and the
  first real backup was in Nextcloud that night.

# 17 Global Search

A search palette in the header finds rows across every entity and opens the
form of the hit that is chosen. It runs one query over the rows the browser
already holds, so it works offline and can only ever find what the user may
see. Design and measurements: [global-search-proposal.md](proposals/global-search-proposal.md).

## How a search works

- **Open it** with the magnifier in the header, or with `/` or Ctrl+K from
  anywhere outside a text field.
- **Every word must occur** in a row's own label or in its `search_text`.
  One word finds an entity itself and, for a place name, everything below
  it; two words narrow: `Hohwülflingen Süd 2015` is that place's checks and
  reports from 2015.
- **Case and accents do not matter** for place names: the stored text and
  the term are both folded by `ps_fold()`. A date matches in any notation
  (`19.3.2015`, `2015-03-19`), because checks, actions and reports are
  labelled by their date or year.
- **At most 8 hits per group**, best matches first (exact, prefix, word
  start, inside); the heading shows the group's full size. Each hit names
  what lies above it, to tell same-labelled rows apart.
- **Choosing a hit** navigates to its form. On a phone that also switches to
  the data pane, otherwise the form would open behind the map or the tree.

## The column: `search_text`, in the browser only

The server has no `search_text`. [src/sql/searchText.sql](src/sql/searchText.sql)
(client-only, not mirrored) creates it on `places`, `checks`, `actions`,
`check_reports` and `action_reports`, with a trigram index on each and on
the `label` of the four date-labelled tables.

- `places.search_text` holds the folded subproject label, the parent
  place's label and name, and the place's own label and name. The four
  other tables copy their place's value. The project name is left out on
  purpose.
- **It is computed as a row arrives.** Rows come in with their ancestors
  already local (the sync applies parents before children, and the foreign
  keys insist), so a `BEFORE` trigger sets the value while the row is
  written. These are the only triggers that do real work while
  `electric.syncing` is set: there is no server value to receive.
- **A rename rewrites what sits below it**, in an `AFTER` trigger (in
  `BEFORE` the renamed row is not visible yet), only when a name-bearing
  column actually changed (a synced update lists every column), and only
  rows whose value differs.
- **A rewrite by the cascade is not an edit.** The `updated_at` triggers of
  the four tables get `WHEN (pg_trigger_depth() < 1)`. `places` compares the
  row instead: its label trigger relabels every place of the project from
  inside a trigger, and the map layer must still redraw.
- A row's own label is **not** copied into `search_text`: on these tables
  `label` is a generated column, which does not exist yet when a `BEFORE
INSERT` trigger reads `NEW`.

Costs, measured on the dev data: about +30 µs per row applied (the five
tables take about twice as long in the worker), and a renamed subproject
holds the worker for its cascade (0.5 s for the biggest one, 7,988 rows).

## Existing browsers

`SqlInitializer` runs the file in both branches, after
`triggersUpdatedAt.sql` (that file recreates the `updated_at` triggers
without their `WHEN`). On a database from before the column, it adds the
column, fills the rows that are already local, and builds the indexes. The
backfill disables the `updated_at` triggers around itself, so filling does
not stamp the rows. The whole file is one transaction.

## Keeping the column out of the server's way

The server rejects a payload that names `search_text`, so
[src/modules/clientOnlyColumns.ts](src/modules/clientOnlyColumns.ts) strips
it from every draft the two senders hand to PostgREST. No code builds such
a draft today; the strip guards the day someone spreads a row read from
PGlite into one.

## Where things live

| Concern                                            | Location                                                                                                                                                                                                |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Column, fold function, triggers, indexes, backfill | [src/sql/searchText.sql](src/sql/searchText.sql)                                                                                                                                                        |
| Extensions in the browser worker                   | [src/pglite-worker.ts](src/pglite-worker.ts) (`unaccent`, `pg_trgm`)                                                                                                                                    |
| Loading on fresh and existing databases            | [src/components/SqlInitializer.tsx](src/components/SqlInitializer.tsx)                                                                                                                                  |
| Term, query, routes, breadcrumbs, highlighting     | [src/modules/globalSearch.ts](src/modules/globalSearch.ts)                                                                                                                                              |
| Palette and shortcuts                              | [src/components/GlobalSearch/index.tsx](src/components/GlobalSearch/index.tsx)                                                                                                                          |
| Header wiring                                      | [src/components/LayoutProtected/Header/Menu.tsx](src/components/LayoutProtected/Header/Menu.tsx)                                                                                                        |
| Open state                                         | `globalSearchOpenAtom` in [src/store.ts](src/store.ts)                                                                                                                                                  |
| Payload guard                                      | [src/modules/clientOnlyColumns.ts](src/modules/clientOnlyColumns.ts)                                                                                                                                    |
| Tests                                              | [tests/searchText.test.ts](tests/searchText.test.ts) (triggers), [tests/globalSearch.test.ts](tests/globalSearch.test.ts) (term, query, routes), [e2e/global-search.spec.ts](e2e/global-search.spec.ts) |

## Adding an entity to the search

1. Add a `SELECT … AS ord, 'entity' AS entity, … AS id, … AS label, … AS
rank, ${above({ … })}` arm to `buildSearchSql` and its key to
   `SearchEntityKey` and `searchEntityHeadings` (with en/fr/it entries).
2. Give it a branch in `searchTarget` that returns a const-asserted route.
   The typed `to` is checked by the compiler against the registered routes
   — and it names the form of an index route **without** its trailing slash.
3. Say which row's names lie above it in `pathSource`.

## Caveats

- **The in-app browser of the agent environment** may hang on this app's
  initial sync regardless of this feature; Playwright (the e2e suite) is the
  supported way to look at it.
- **A stale dev server**: Vite's watcher has missed an edit to the header
  module once. When a change to an existing file does not show up in a
  test, check what the server returns before debugging the app.
- Two-character terms cannot use the trigram index and fall back to a scan.
- Typo tolerance is not built in; a trigram-similarity second tier is
  sketched in the proposal.

# 18 OGC API – Features (Serving Vector Layers)

## What it is

Designers and owners publish a vector layer of type `own` (places, actions,
checks, the project area) or `upload` as one or more collections of an **OGC
API – Features** service. GIS clients (QGIS, ArcGIS Pro, GDAL) read a
collection over HTTPS with a service credential of the project (HTTP Basic
auth). One layer can be published several times, each publication with its
own row filter and property selection. Observations and `wfs` layers cannot
be published: their data is imported, not the project's to hand out.

Design and decisions: [ogc-api-features-proposal.md](proposals/ogc-api-features-proposal.md).
User docs: `docs/docsMd/ogc-api-features_*.md`.

For a continuously synchronized local SQL database rather than an online
feature service, see [the local PostGIS companion proposal](proposals/local-postgis-sync-proposal.md)
(the agent, the shell and the desktop sign-in are built, from a checkout, and
the installers since phase B's fourth part — the one for macOS signed since
`companion-v0.1.12`, the others unsigned; chapters 23 and 26).

## Where things live

| Piece | Where |
| --- | --- |
| The publications | `vector_layer_publications` (`04_createTables.sql`, history in `05_`), rules in `26_vectorLayerPublications.sql` |
| The service | `backend/auth/oapifCore.mjs` — the six paths, the documents, the SQL of a page of features; no Express, no driver, so tests run it against PGlite |
| The wiring | `backend/auth/oapif.mjs` — Express router at `/ogc`, CORS, limits, the credential endpoints, the reader connection |
| The credentials | `backend/auth/oapifCredentials.mjs` and schema `oapif` (`27_oapif.sql`) |
| Shared with the client | `oapifProperties.mjs` (property names and where a value comes from), `rowFilterSql.mjs` (table row filters → SQL; the list views, table views, exports and the service use the same one) — mirrored by `npm run sync-sql` |
| The service's database role | `oapif_reader` (`27_oapif.sql`) |
| The client | `src/formsAndLists/vectorLayerPublications.tsx`, `src/formsAndLists/vectorLayerPublication/`, the routes under `…/vector-layers/$id_/publications/`, `src/modules/oapifCredentials.ts`, `vectorLayerPublications.ts`, `publicationFilterText.ts`, `createVectorLayerPublication.ts` |
| The address | `features.promote-species.app` → `/ogc` on the auth server (`backend/caddy/Caddyfile`) |

## The service

- **Paths** (Part 1 core): `/`, `/conformance`, `/api` (OpenAPI 3.0),
  `/collections`, `/collections/{id}`, `/collections/{id}/items`,
  `/collections/{id}/items/{featureId}`. The first three are public.
- **Collection id** = the publication row's uuid. The title is the
  publication's label, in the language of `Accept-Language` (German as the
  fallback).
- **Which rows:** the publication's `filter`, a `TableRowFilter[]` exactly as
  the list view keeps it, compiled by `rowFilterSql.mjs`. It covers the whole
  project — a list filter does not contain the open subproject. A filter that
  does not compile any more (a field was deleted) stops the collection with a
  500; it never opens it.
- **Which properties:** the publication's `properties` list, in its order.
  `null` = everything (a publication that never got a list), `[]` = none. A
  property the layer no longer has is served as `null`, so consumers' field
  lists stay stable; one the layer gains later is published once the designer
  selects it. The names and their values come from `oapifProperties.mjs`:
  an upload's keys (unique ignoring case, `id`/`fid`/`geometry`/`geom`/`wkt`
  reserved), an own layer's columns, the project's fields of that table and
  level, and the labels of what a row refers to (`subproject_id_label`,
  `parent_id_label`, `place_id_label`, `data_<field>_label` for list fields).
  Objects and arrays are JSON text.
- **Geometry:** every geometry column is a `GeometryCollection`. A feature
  whose collection holds one kind of geometry is served as that geometry (a
  GIS then reports `Point`, not `GeometryCollection`); only mixed ones stay a
  collection.
- **Items parameters:** `limit` (default 1 000, max 10 000), `offset` (the
  `next` link carries it), `bbox` (+ `bbox-crs`, CRS84 only), `datetime`
  (the row's `updated_at`; a date is its whole day), a property's name for an
  exact match, `sortby` (`-` for descending), `f` (`json`). An unknown
  parameter is a 400, as the core requires — on the items path only: GDAL
  attaches its query parameters to every document.
- **Nice to have, budgeted:** `numberMatched` runs on the first page only,
  the extent and geometry type of a collection are kept for ten minutes; each
  gets a few seconds and is left out when that is not enough.
- **Access:** a credential of the project (HTTP Basic). Missing or wrong:
  401 with the Basic challenge, also on `/collections`. A credential of
  another project: 404, not 403. Ten wrong secrets from one address for one
  username in 15 minutes block that pair. A verified credential is remembered
  for five minutes; revoking clears it at once.
- **Connections:** features are read as `oapif_reader` — read-only, 30 s
  statement timeout, `SELECT` on `places`, `actions`, `checks`,
  `subprojects`, `list_values`, `vector_layer_geoms` and some columns of
  `projects`, one connection per request in a read-only transaction in UTC.
  The publication rows and the field definitions are read over the auth
  server's own connection. The role gets its password when the auth server
  starts (`OAPIF_READER_PASSWORD`); without that variable the service is off.
- **Credential endpoints** on the auth server, for a signed-in designer of the
  project: `GET`/`POST /auth/oapif/credentials`, `DELETE
  /auth/oapif/credentials/:id`. The GET answer carries `serviceUrl`. The
  secret exists in the POST answer only; the server keeps its scrypt hash.
- **CORS** for any origin: the credential travels in the `Authorization`
  header, no cookies are involved.

## Rules in the database

- `26_vectorLayerPublications.sql`: writes to `vector_layer_publications`
  need the designer or owner role on the layer's project (trigger); on insert
  the layer must be `upload`, or `own` with `places`, `actions`, `checks` or
  `current_project_area`. While publications exist, a trigger on
  `vector_layers` refuses a change of `type`, `own_table`, `own_table_level`
  or `project_id`. Reads over PostgREST: the policy `vector_layer_member`.
- `14_applyOperations.sql`: the table is in the client's write allow-list.
- `27_oapif.sql`: schema `oapif` with `project_credentials` — PostgREST
  exposes `public` only and no shape syncs it. The role `oapif_reader`.
  **Its policy on `vector_layer_geoms` matters:** that table has row-level
  security and its policy names `app_user`; a role no policy names sees no
  row at all, so without the second policy every uploaded layer would be
  served empty.
- The Electric shape of `vector_layer_publications` lists its columns: its
  `label` is generated, and the browser database refuses a synced row that
  carries a value for it. `tests/shapeScopeIntegrity.test.ts` now holds that
  rule for every shape.

## The client

- **Where:** the layer form (`WithDisplays.tsx`) has a second section
  **Publikationen (n)** next to "Anzeigen": the list, or the form in its
  place. Designers and owners only, and only for a layer that can be
  published. The navigation tree lists the publications under the layer, for
  the same people.
- **Form:** the label in four languages (pre-filled with the project and the
  layer — "apflora – Kontrollen"; the owner of the project is left out, a
  collection is told apart by its id —
  `tests/createVectorLayerPublication.test.ts`), a description, and:
  - **Zeilen** (own layers of places, actions, checks): the checkbox
    "Aktuellen Filter anwenden" copies the filter the designer currently has
    on that table's list (`f-<table><level>` in the address) into the
    publication, and shows it as conditions. The form says that it holds for
    the whole project.
  - **Eigenschaften:** a checklist, everything selected when the publication
    is created. A property the layer gained since shows as new, one it lost
    as gone (deselect it to drop it).
  - **Zugriff:** the service and collection addresses, the project's
    credentials (create: the secret is shown this once; revoke), and the form
    for a new one.
- **Publishing is an ordinary queued write:** the row is in the local
  database at once and reaches the server with the queue; the service serves
  the collection from then on. The client's write check and the server's
  trigger both require the designer role. A writer who types the list's or
  the form's address gets the not-found page.
- **Deleting a layer** that has publications asks first and says how many go
  with it (the form header through the cascade dialog's `confirmNote`, the
  map drawer's menu in its heading).
- Navigations from the list to a publication carry the current search
  explicitly, so the list's filter is still in the address on the form.

## Verified with

- Unit: `tests/rowFilterSql.test.ts` (142 cases the compiler answered before
  it was moved), `oapifProperties.test.ts` (parity with the geometry export),
  `oapif.test.ts` (the six paths on PGlite, with a reader that refuses every
  configuration table), `oapifCredentials.test.ts` (real scrypt),
  `vectorLayerPublications.test.ts` (the database rules, incl. the reader and
  row-level security), `publicationFilterText.test.ts`.
- E2e: `e2e/ogc-api-features.spec.ts` — a designer publishes an upload layer
  and a GIS reads it with a credential created in the form; a writer of the
  project gets nothing; the list's current filter is published and the
  service honours it.
- GDAL 3.12 (`ogrinfo`, `ogr2ogr`) against the dev stack: it discovers the
  collection, reports `Point`, 956 features, the extent and WGS 84, and
  copies all of them following the `next` links. **GDAL with credentials in
  an `http://` URL crashes inside GDAL** (it re-injects credentials into the
  links of a document for `https://` only); use HTTPS, as production does, or
  `GDAL_HTTP_USERPWD`. QGIS and ArcGIS Pro themselves were not run.
- GDAL reads a service's page size from the OpenAPI document only when
  `limit` is a `$ref` to `components/parameters`; the document is written
  that way. The `Content-Crs` header is a URI in angle brackets, the grammar
  of Part 2.

## Dev stack

- `OAPIF_READER_PASSWORD` and `OAPIF_BASE_URL` belong in `backend-dev/.env`
  (the example has them). The service answers on
  `http://localhost:3003/ogc`.
- Rebuild the auth server with `docker compose up -d --build --no-deps auth`.
  Without `--no-deps`, a changed shared `.env` makes compose recreate the
  database container too, which restarts Postgres.
- The SQL of an existing volume does not update itself; see the next section.

## Production

- A DNS record for `features.promote-species.app`; Caddy gets the
  certificate.
- The server's `.env` needs `OAPIF_READER_PASSWORD` (a long random secret)
  and `OAPIF_BASE_URL=https://features.promote-species.app`.
- Applied to the existing database by hand on 30 November 2026, before the
  new auth image went live. The per-table blocks alone (the new blocks of
  `04` and `05`, `14`'s `apply_operations_allowed_tables`, `26`, `27`) are
  not enough on an existing volume: `06_triggersUpdatedAt.sql`,
  `08_syncIgnoreDuplicateInsertTriggers.sql` and the grants at the end of
  `05_createHistoryTables.sql` act on every table. To find everything that
  is missing, initialise a throwaway database from the init files and diff
  its schema against production (`pg_dump -s -t '<table>*'`).
- Not in v1: public collections, other coordinate systems (Part 2), HTML, the
  CQL `filter`, a `filter` parameter in the app's format, credentials for
  single publications, a restriction to subprojects, a publications tab in
  the map drawer, the history compare view for publications.
- Known simplifications: a collection's extent is its layer's, not the
  filtered subset's; `datetime` is the row's `updated_at`; the collection
  document declares no property types.

# 19 Row-Level Security: The Database Enforces The Roles

Decision, 2026-11-30. Until now the roles were enforced in two places: the
Electric shapes (`backend/auth/shapeDefinitions.mjs`, checked by the auth
server) scoped what a client _synced_, and the write-permission triggers
(`12_writePermissionTriggers.sql`) scoped what it _wrote_. Reads through
PostgREST were not scoped at all: PostgREST runs every signed-in user as
`app_user`, and `00_roles.sql` grants that role `SELECT` on every table. Any
account could read every project, and the `auth_*` tables. Child tables such
as `check_taxa` also had no write check (section 6, item 15 knew).

## What it does

`backend/db/init/31_rolePolicies.sql` enables row-level security on every
table a shape scopes and on their `*_history` tables, with four policies for
`app_user` on each:

| Policy            | Says                                                                                                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `select_in_scope` | the rows the sync shape delivers, nesting included: a subproject only in a project the caller holds a role on, a place only in a subproject the caller holds a role on |
| `insert_in_scope` | the row is inside the caller's write scope (`user_can_write_*` at its level, or at the parent's for a child row)                                                       |
| `update_in_scope` | the row is in read scope (`USING`), the new row in write scope (`WITH CHECK`)                                                                                          |
| `delete_in_scope` | the row is in read scope                                                                                                                                               |

The write-permission triggers stay and keep the precise rules (designers
create subprojects, only the account owner creates a project, only triggers
set `own`) and the readable `42501`. The policies are the second gate, and
the only one on reads and on tables without a trigger.

Tables that belong to no project: `users`, `accounts` and `user_messages` are
each user's own (an app admin may change any user row and account);
`messages` are read by everybody and written by app admins only. The admin
claim comes from the auth server (`backend/auth/postgrestToken.mjs`,
`APP_ADMIN_EMAILS`: the list the client reads as `VITE_APP_ADMIN_EMAILS`).

better-auth's tables (`auth_*`) and pg_jobmon's get no API access at all.

## Why every policy calls probes only

apf2's write policies were slow for the same reason a first draft of this
was slow here: a policy written as `column IN (SELECT … FROM role tables …)`
becomes a hashed subplan that materializes the caller's whole visible set —
and PostgreSQL applies the SELECT policy to every `UPDATE` and `DELETE` with
a `WHERE`, so a one-row save paid it too. On the dev stack (1410 visible
places): 561 ms for one `UPDATE checks … WHERE check_id = …`, and the nested
policies of the role tables ran three probes for every _other_ user's row.

Now every policy calls `SECURITY DEFINER` functions that answer by index
lookups outward from the row: `user_reads_project`, `user_reads_subproject`,
`user_reads_place`, `user_reads_scoped`, `user_reads_parent`,
`user_reads_taxonomy`, `user_reads_taxon`, `user_reads_vector_layer`,
`user_reads_observation_import`, `user_reads_user`, `user_reads_account`,
and `user_can_write_scoped`, `user_can_write_parent`,
`user_can_write_place_row`, `user_can_write_observation`. The same update
takes 0.3 ms, whatever the caller can see. A bulk read pays per row (about
25 µs): one species' 9216 `places_history` rows take 0.24 s as `app_user`.
Those are the reports, the only bulk reads through PostgREST; Electric syncs
by replication and sees no policy.

## Rules for changes

- A table the client syncs needs a shape **and** a row in the spec table of
  `31_rolePolicies.sql`. Without a policy every signed-in user reads it
  through the API. `tests/rolePolicies.test.ts` fails when a shaped table
  lacks one of the four policies.
- Never select from a table inside a policy. From its own table it is
  infinite recursion; from another, that table's policies nest into every
  row checked. Write a probe.
- Writes that SECURITY INVOKER triggers make run as `app_user` and must pass
  the policies. The role cascade, inherit and label triggers write rows for
  _other_ members, so the role tables let whoever manages or writes a scope
  read and write its role rows; `projects_insert_owner_trigger` writes the
  creator's directory and owner rows before any role exists, so the account
  owner may read and write the member rows of their own projects.
- Under row-level security an `INSERT … ON CONFLICT` also has to pass the
  read scope for the row it proposes (a plain INSERT does not; verified on
  PostgreSQL 18.7). `projects_insert_owner_trigger` inserts the owner row
  with `ON CONFLICT DO UPDATE`: project creation failed until the read scope
  of `project_roles` had the account-owner arm.
- A partition read directly does not get its parent's policies (PostgreSQL
  18.7). `app_user` loses its grants on history partitions, and the event
  trigger `role_policies_partition_created` revokes them on every partition
  made under a protected parent (pg_partman's, a seed's, an import's).
  Through the parent a partition needs no grant.
- `versioning()` runs as the caller: the history tables' write checks accept
  a row in the caller's write or read scope.
- Reference data (`field_types`, `widget_types`, `widgets_for_fields`,
  `crs`, `qcs`, `exports`) has no policy: readable and writable by any
  signed-in user, as before. `qcs` and `exports` have had an owner since
  12 December 2026 — a write-permission trigger, not a policy (“Whose a root
  quality control or export is”); reading stays open.
  `qcs_name_update_qc_assignments_label_trigger`
  and `exports_name_update_export_assignments_label_trigger` propagate a
  renamed row's label only into projects the caller can read.
- The four qc and export assignment tables are read as their shapes deliver
  them: a project's row (`subproject_id` NULL) with its project, a
  subproject's with its subproject (`user_reads_scoped(project_id,
  subproject_id, NULL)`, the shapes' `assignmentScope`). Until 14 December
  2026 both read a subproject's row by its project: a member of the project
  without that subproject received an assignment whose subproject never
  arrived, and the browser parked it and dropped it five seconds later
  (`syncParkOrphanedRows`). `project_qc_assignments` had no shape at all
  until then: no device but the writer's saw a project QC's assignments. The
  three older shapes still accept their old clause for clients from before
  (chapter 2, "A shape's `where`"). `38_assignmentProjectId.sql` fills
  `project_id` from the subproject, whatever the client sent. Before 14
  December 2026 the clients wrote a subproject's assignments without it, and
  no one received them or could change them through the API. With
  `project_id` on
  every row, `project_qc_assignments` and `project_export_assignments` are no
  longer unique by `(project_id, x)`: the server keeps the project level
  unique with a partial index (`WHERE subproject_id IS NULL`), the shared
  schema only by `(subproject_id, x)` — the clients' stale-unique sync guard
  knows constraints, not partial indexes, and receives no duplicates.
- The OGC API – Features role `oapif_reader` gets `USING (true)` on the six
  tables it reads (section 18).

## Applying it to an existing database

The init scripts do not run on an existing volume; the file needs the
helpers of `11e`, `get_jwt_user_id` of `12` and the role `oapif_reader` of
`27`. Apply it as `postgres` in one transaction. It is idempotent and ends
with `NOTIFY pgrst, 'reload schema'`:

```bash
docker exec -i ps_db psql -X -v ON_ERROR_STOP=1 -1 -U postgres -d ps \
  < backend/db/init/31_rolePolicies.sql
```

`deploy-backend.sh` refuses to deploy a database without the policies and
the event trigger. Undo is documented at the top of the file.

### Optional row validation

An appointment (`project_users.is_validator`) is not a role. Keep the read
policies and shape predicates unchanged. A reader who is a validator gets an
UPDATE exception for a decision on a readable record, or for the project's
validation settings, **not** ordinary writes. `12_writePermissionTriggers.sql`
checks the changed columns; `31_rolePolicies.sql` allows that update through
the write policy. Queue decisions separately from field edits so they are
authorized independently, including on replay after revocation.

`35_rowValidation.sql` defines the scopes (whole tables and selected views
per place level) and eligible records, including observations in their
importing subproject. Enrollment, the browser's markers and the bulk button
use those definitions. Selecting a scope does not backfill; sync applies
the server's marker rather than treating downloaded rows as new records.

The first phase-2 increment is frontend-only: the subproject's `validation`
route lists open records across places. `validationQueue.ts` reads the same
scope view, resolves the place path and a matching configured view, and
reuses the form's permission expressions. URL parameters keep the queue's
state/table/text filters and the originating subproject while a record is
open; next-record navigation uses a stable table/ID cursor even after the
current row is validated. The list is virtualized. Its bulk action shares
`ValidationRecordsBulkButton` with the existing check/action lists and
rechecks eligibility before each write. This increment changes no schema or
sync shape and needs no migration. The validation e2e covers level-2 view
links, preserved filters, next-record navigation, offline filtered bulk
validation and revocation.

The second increment guards decisions against stale copies. Before the
local UPDATE, the panel and the bulk button read what the validator saw:
`ps_validation.record_versions` gives the `updated_at` of the record and of
the parts its form shows (quantities, taxa, files; a place's own files), and
`readValidationBase` (`src/modules/validationBase.ts`) keeps them as the
database's text — a JavaScript `Date` drops the microseconds. The operation
carries them as `validationBase`. `apply_operations` puts them into
`ps.validation_base` outside the operation's subtransaction, and
`apply_row_validation` refuses the decision with `PSV01` when
`ps_validation.changed_since` finds a row someone else changed, added or
removed. The validator's own writes do not count (`updated_by`), nor their
own decisions: a reader's decision keeps the record's `updated_by` and sets
`validation_at` to its `updated_at`. The status is `stale`, its detail the
server's validation columns: `observeOperations` writes those back under
`electric.syncing`, so the local `updated_at` keeps the version the
validator saw — a revert would stamp the device's clock — and warns once per
batch. Operations without a base (older clients, the one-by-one fallback)
are taken as before. A designer's change of a label configuration rewrites
labels and so refuses pending decisions once.
No schema or shape change: apply `35_rowValidation.sql` and
`14_applyOperations.sql` on an existing database before the frontend ships.
**Applied to production on 12 December 2026**, after a dump
(`/root/ps-backup-20261212-2302-before-validation-stale-guard.dump`): only
the four functions the increment changes (`record_versions`,
`changed_since`, `apply_row_validation`, `apply_operations`), in one
transaction. Before, production's two existing functions had the previous
release's `md5(pg_get_functiondef(…))`; a rehearsal in a rolled-back
transaction and the commit both gave the dev database's. Then frontend
0.1.208.

The current rows alone miss a change the validator never saw when they
wrote the same row after it: the row is theirs then (the loophole, closed on
14 December 2026). So `changed_since` also reads the server's history tables
(`05_createHistoryTables.sql`, indexed by row and `updated_at`): a version of
a current row that someone else wrote after the one in the base counts too,
except the validator's own decisions. PGlite has no history tables; versions
within one millisecond, or replaced inside one transaction, are not told
apart. This needs a base the server had, and a local edit stamps the
device's clock. `src/sql/validationUnsyncedVersions.sql` (client only, in the
browser and the companion) keeps in `ps_validation.unsynced_versions`, for
each row of the 16 tables of `record_versions` this device changed and has
not had back from the sync, the server's version before the change — `NULL`
for a row it inserted. `readValidationBase` sends that version, and leaves a
row the device inserted out. A marker holds while the row's local
`updated_at` is the one it recorded; what the sync brings carries the
server's, so it lapses by itself, and the startup prunes it (`SqlInitializer`,
the companion's `setupSchema`). Sync applies run under `electric.syncing` and
set none. `tests/rowValidation.test.ts` reproduces the loophole and checks
the markers. Only `changed_since` changes on the server: apply it on an
existing database. Either side may ship first — an older client's base still
works, without the protection.

The third increment's optional generated *To validate* views are superseded
by automatic scope nodes (owner's choice, 13 December 2026), still frontend-only.
`validationScopes.ts` derives active scopes from the level configuration and
current table views; `useValidationScopeNavs` supplies tree and breadcrumb labels.
The navigation interleaves each scope immediately after its table or view,
preserving the configured view order. Child-place view scopes stay with the
places collection; observation scopes follow the observation folders.
Places use their containing subproject or parent place; checks/actions use their
place; observations use their importing subproject. Each `validation/<table-or-view-id>` route uses the existing queue with a
scope constraint, including pending and returned rows. View-specific links keep
the selected view even when scopes overlap. Next/back navigation retains the
scope and place in URL search parameters. No duplicate table views are written.
Scoped queues use the source list's row order too (chapter 8, "The order of
the rows"): the newest on top for every dated table, or what its project
designed for it; the level's order (or legacy project fallback) for places;
and the view's label and order for check/action views — its own, else its
project's. The shared row-order compiler builds both lists. A source row's
position is retained
after validation so *Next* continues in that order even when it leaves the queue.
Old switch-generated views stay in the database for saved links, but are hidden
from ordinary tree children; their list hooks recognize the exact original names
and filter, include returned rows, and prefix the table name. Custom views keep
their names and exact filters. `tests/toValidateView.test.ts` and the validation
e2e cover the scope nodes, counts, labels, navigation and configuration layout.
A view whose filter reads a `validation_*` column is not offered as a new
validation scope: a new row has no state when its scope is decided. The view
form's filter editor still offers *Validation state* for checks and actions.

The fourth increment enrolls existing unstated records explicitly, per enabled
table/level or for observations in `ValidationSettings`. `validationBatch.ts`
shares the per-row write path with ordinary bulk validation: scope and permission
are rechecked, and the base versions are read with the local update in one
transaction. Enrollment additionally selects only `validation_state IS NULL`.
Every operation carries `validationEnrollment: true` along with `validationBase`;
the RPC passes it to `apply_row_validation`, which returns the usual `stale`
result if the server's record already has a state, even when the same user set it.
The one-by-one support fallback still sends enrollment through the guarded RPC.
No column or shape changes. **Before releasing this frontend**, apply the updated
`35_rowValidation.sql` and `14_applyOperations.sql` to the backend, in that order
(production requires separate authorization). Older functions ignore the flag
and cannot guarantee that existing decisions survive offline enrollment. The
unit and browser tests cover scoped enrollment, preserved decisions, cancellation,
offline replay and same-user races; user guides explain the history cost.

The fifth increment validates place reports. `check_reports` and
`action_reports` get the four validation columns, and `place_levels` gets
`validate_check_reports` and `validate_action_reports`. These scopes are whole
tables only, because reports have no table views. A report's quantities are its
parts:
- `record_versions` includes them in the stale guard.
- A quantity insert, update or delete by someone who cannot validate reopens the
  report (`reset_parent_validation_after_child_change`).

The validator-only update exception in `12_writePermissionTriggers.sql` and
`31_rolePolicies.sql` now covers both report tables. Reports use hyphenated
navigation segments (`check-reports`), so `validationScopes.ts` and
`validationRecordUrl` translate table names.

The report shapes deliver the new columns, and `place_levels` delivers the two
switches. A new `action_report_quantities` shape also closes an old gap:
browsers never synced that table. The stages derive it from the foreign keys.
The auth server accepts a subset of a shape's columns, so older frontends and
companions keep syncing after the backend ships. The new frontend needs the
backend first.

On an existing database, apply `35_rowValidation.sql`,
`12_writePermissionTriggers.sql`, `31_rolePolicies.sql` and
`14_applyOperations.sql` in that order, in one transaction (production needs
separate authorization). The last file also installs the preceding increment's
enrollment guard if it has not shipped yet. Then release the backend, then the
frontend. `tests/rowValidation.test.ts` covers enrollment, the
scope and queue listing, reader-validator decisions, the stale guard and the
reopening by quantity inserts, edits and deletions for both report tables.
`e2e/row-validation.spec.ts` keeps a browser regression for both: configuring
scopes as a reader-validator, enrolling existing reports, marks and scoped
queues, single and bulk decisions, and a quantity edited on the server syncing
before a fresh review. The action-report quantity must reach the browser too:
without its new shape, the stale guard would refuse every such decision.

The sixth increment adds goals, goal reports and subproject reports. Each has its
own project switch (`validate_goals`, `validate_goal_reports`,
`validate_subproject_reports`) and the four validation columns on live rows,
history and partman templates. Their scope level is `0` (not a place level).
`user_can_validate_subproject` requires ordinary subproject access plus an
appointment, or design/ownership of that scope. `user_can_validate_goal` resolves
a goal report's parent. The UPDATE exceptions never permit content, parent or
identity changes by readers, nor INSERT/DELETE. The source subproject is checked
as well as the destination when moving a record.

Goals and their reports are independent records, not each other's parts. The
stale base includes the stored row only, not generated report output or the
changing data it displays. Unlike the other two labels, a goal report's `label`
is stored rather than generated, so changing it counts as content. Merely
blurring a goal's empty name must not write an empty string over NULL: that
changed the local version just before a reader's decision and made it stale.

Settings offer enrollment for all three types. Source lists and tree nodes show
open marks/counts; inline report lists also offer bulk validation. Goal and
subproject-report scopes live under the subproject, goal-report scopes under
each goal, including with inline reports. The scope query's parent parameter
may be a place or goal ID; `validationQueueGoal` retains the latter for
next/back links. Scoped order is the source list's `label` order. The global
queue includes all three. History restore excludes validation columns and the
discussion, so reverting content never removes a newer reply.

**Rollout:** apply the same four SQL files as the fifth increment, without a
reset; release the backend and matching frontend **and companion** together.
This increment changes the no-column-list shapes `projects` and `goal_reports`,
so unlike adding columns to a listed shape it does affect old clients: they
cannot apply new columns until they reload/update. The mirrored SQL upgrades
existing browser and companion databases before syncing. Production migration
and companion release still require the owner's authorization. The focused
unit and browser tests cover subproject permissions, enrollment, independent
states, stale decisions, inline lists, scoped order, offline decisions and
next/back navigation.

The reply-and-resubmit conversation is stored in a `validation_discussion`
JSONB array on each of the nine reviewed record types, their history tables and
partition templates. This keeps messages inside the parent's existing read and
sync scope, preserves them in history, and lets Undo restore an older record
without replacing a newer discussion. Do not replace the array from a client:
`36_validationConversation.sql` defines `ps_validation.reply`, which locks the
parent row and appends one message server-side. Concurrent replies serialize on
that row instead of overwriting one another. Each message has a stable UUID, so
retries are idempotent.

The reply function checks the parent's read scope, enabled validation scope and
writer/reviewer authority. A resubmission also checks the exact decision
(including its microsecond timestamp) and the reviewed versions before changing
`returned` to `to_validate` in the same transaction. The `validationReply`
operation always uses `apply_operations`, including when its one-by-one support
switch is on. Return comments from older clients and direct API decisions are
appended by the row-validation trigger. The one-time migration folds in
available legacy message-table rows and current/history decision comments,
preserving their attribution; the four existing validation columns remain the
latest decision for filters and older clients, not the discussion.

`ValidationConversation` shows synced messages and locally queued replies.
Replies do not optimistically change the parent: “Waiting to sync” stays visible
until the local live query renders the server's message. A server-accepted reply
leaves the upload queue but stays in the tab's `acceptedValidationRepliesAtom`
until then, including across form navigation; logout clears it. Sync's `onApplied`
notifies only the tables changed in that commit, so the gated statement triggers
do not leave small live updates invisible until reload. Rejected/stale replies go to persisted
`failedValidationReplies` drafts, with an explicit error and edit/discard
controls; logout clears them along with queued edits. Message UUIDs and
timestamps are included in `record_versions`, so another person's reply also
invalidates an older offline decision.

**Conversation rollout:** on an existing database apply
`35_rowValidation.sql`, `12_writePermissionTriggers.sql`,
`31_rolePolicies.sql`, `36_validationConversation.sql` and
`14_applyOperations.sql`, in that order, without resetting or reseeding.
`31_rolePolicies.sql` and `14_applyOperations.sql` contain their own
transactions; do not wrap either in a second `BEGIN`/`COMMIT`. Reload the
PostgREST schema and deploy the auth shape before clients. Existing browser and
companion databases add the JSONB column before syncing it; no separate message
shape or table is required. Production migration and companion release remain
separately authorized. `tests/validationConversation.test.ts` covers
permissions, all nine parent scopes, append-only enforcement, migration,
retries and atomic stale rejection. `e2e/row-validation.spec.ts` exercises two
users, offline replies, resubmission, retained discussion and an unsent reply
surviving reload.

Phase 3 lets outputs leave out records waiting for a decision. One condition
serves all of them: `coalesce(validation_state, 'validated') = 'validated'`, so
`to_validate` and `returned` drop out and records outside validation stay
(`src/modules/validatedOnly.ts`, `validatedCondition`). Each record counts by its
own state; a table that only qualifies other rows (a place whose checks are
counted) is not filtered, and quantities, taxa and files follow their check or
action.

- **Exports:** a per-run checkbox. `exportSql` shadows every validatable table
  the SQL names, and its parts and files, with a filtered CTE of the same name
  (`keepCondition`), so a join to a pending parent also drops its validated
  children. The SQL is free; a qualifying
  table cannot be told apart from a counted one. Only unqualified names are
  shadowed, so `queryExport` reads the plan first (`EXPLAIN (FORMAT JSON)`,
  same parameters) whenever the checkbox or the app filter narrows anything.
  A plan that scans a narrowed table under any alias but the app's own
  (`ps_shadowed`, `ps_pending_record`, numbered by the planner when repeated)
  reads around the narrowing — `public.checks`, a view, an inlined SQL
  function — and the export is refused with `ExportBypassError`, which the
  runners show as a notification naming the tables (`useNotifyExportError`,
  which also shows any other failure). With validated only, every validatable
  table, part and `files` counts as narrowed, named in the SQL or not; with
  the filter, the base table. The SQL is not rewritten: an export's own CTE
  may carry a table's name. Not seen: a table read inside a function the
  planner does not inline (plpgsql). A self-join on the key that PostgreSQL
  eliminates leaves one, narrowed scan and passes.
- **Charts:** `charts.validated_only`, read by `buildData`.
- **Reports:** a Puck root prop of the design (`validatedOnlyRoot.tsx`, read by
  `designValidatedOnly`), shown by `PuckPropsPanel` while no block is
  selected. The report contexts pass it to their blocks; a project report
  hands it to the subproject reports it contains. A chart's own setting still
  applies (`validatedOnly || chart.validated_only`).
- **OGC:** `vector_layer_publications.validated_only`; `sourceOf`
  (`backend/auth/oapifCore.mjs`) adds the condition to the scope of places,
  checks and actions. The extent cache is keyed by collection, so a toggle may
  show the old extent for up to ten minutes, like a filter change.

The options show only where `useProjectValidates` finds an enabled scope, and
stay visible while on. `tests/validatedOnly.test.ts` covers the conditions,
the export shadowing and the refusal of a read around it on the real schema;
`tests/oapif.test.ts` a publication
with and without the column. Both new columns are in listed shapes, so older
clients keep syncing. **Rollout:** apply the outputs block of
`35_rowValidation.sql` (it adds the column to the live, history and partman
template tables) **before** the backend: the OGC server selects
`p.validated_only`. Then the backend, with the shapes, then the frontend.
Production needs separate authorization.

**Production rollout, 14 December 2026:** after the owner authorized the
migration and all three releases, applied `35_rowValidation.sql`,
`12_writePermissionTriggers.sql`, `31_rolePolicies.sql`,
`36_validationConversation.sql`, `14_applyOperations.sql`,
`37_fixSeededUserQueries.sql` and `38_assignmentProjectId.sql` in that order.
The bundle removed the files' top-level transaction wrappers and used one
transaction with a five-second lock timeout and a two-minute statement
timeout. A fresh backup stayed on the server at
`/root/ps-release-20261214-validation/before-live.dump`; its restored
rehearsal changed 145 catalog objects, all matching the tested dev schema.
Repeating the migration changed no rows or catalog objects. The live
catalog matched the rehearsal exactly and unrelated data and roles were
preserved. PostgREST was notified, then backend run `49186588425` succeeded.
Companion `0.1.8` carries the updated shapes, validation schema and
assignment-key healing; existing browsers need to reload and companions
need to update for the no-column-list shapes.

On an **existing database**, with separate authorization for production,
apply `35_rowValidation.sql`, `12_writePermissionTriggers.sql` and
`31_rolePolicies.sql` in that order, in one transaction. Reload the
PostgREST schema, then ship the auth service with the expanded shape column
lists before shipping clients that request them. No reset or reseed is
necessary. **Applied to production on 12 December 2026**, after a dump
(`/root/ps-backup-20261212-2029-before-row-validation.dump`) and a rehearsal
on a restored copy in a scratch database of the server's own cluster: the
rehearsal's catalog matched the dev database's for every validation object,
grants included, and production's end state matched the rehearsal's. Then
backend, then frontend 0.1.207.

`places`, `projects` and `observations` have no column list, so their new
columns also reach clients that predate them, and pglite-sync's live insert
names every column a message carries. A browser on an older frontend fails
such an apply until it loads the new one, which adds the columns to its
local database before syncing (`SqlInitializer.tsx`). A failed apply
persists no offset, so nothing is lost. The desktop companion heals the same
way from `companion-v0.1.7` (`setupSchema`, `companion/src/agent/database.ts`).
0.1.6 does not: an installed one fails on such an insert, and a fresh one
cannot finish its first sync — on the dev stack it stopped at stage 5 with
`column "validation_at" of relation "places" does not exist` and failed the
same way on every retry. 0.1.7 over the directory that 0.1.6 had left
logged `schema: exists` and applied all seven stages. A place inserted and
deleted on the server arrived and left, and the real QGIS loaded every
layer. The schema and permission tests are in
`tests/rowValidation.test.ts`; `e2e/row-validation.spec.ts` exercises a
designer and an appointed reader through their separate browser sessions.

## Tests

- `tests/rolePoliciesParity.test.ts`: for six users, every scoped table, live
  and in its history table, shows `app_user` exactly the rows the shape's
  `where` clause selects. This is the guard against drift between the shapes
  and the policies.
- `tests/rolePolicies.test.ts`: coverage, who may write what, the trigger
  paths (project creation, subproject, place, granting and lowering roles),
  history partitions, users/accounts/messages, the OGC reader role, and that
  a one-row update's plan scans none of the role tables.
- `tests/postgrestToken.test.ts`: the admin claim.
- `tests/helpers/rolePoliciesFixture.ts` seeds one row per table, scope and
  level for them. Against the dev stack the same comparison ran for seven
  staged users over 113 tables (live and history) with no mismatch.

# 20 Offline Maps

## What it is

Users download the map layers of an area — the background map and the
project's tile layers — to their device and work there with no connection or
a bad one. Downloaded tiles are served from the device first, online or not;
offline, a level beyond the download is scaled up from a stored parent, and
the map stops asking the network outside the downloaded areas. Every raster
layer of the app renders through one tile layer that does this. A project
declares for the providers it adds what may be downloaded; the built-in
backgrounds pair two sources; each keeps its own download policy.

### Swiss backgrounds

The eight choices in `layers/backgroundLayers.ts` pair swisstopo with an
outside source. The colour and winter national maps and colour TLM map use
OpenStreetMap; the grey national map, grey TLM map and relief use CARTO
Positron; the dark national map (the grey tiles inverted) uses CARTO Dark
Matter. SWISSIMAGE uses Esri outside Switzerland, or OpenStreetMap if the app
has no Esri key. The saved ids of the former Swiss-only backgrounds are
aliases, not extra picker entries.

The offline mask in `src/modules/offlineMaps/swissOutline.json` is derived
from [swissBOUNDARIES3D, © swisstopo (CH feature)](https://api3.geo.admin.ch/rest/services/api/MapServer/ch.swisstopo.swissboundaries3d-land-flaeche.fill/CH?sr=4326&geometryFormat=geojson).
It is a display boundary, not a survey boundary. To update it, extract
`feature.geometry`, simplify with OGR `-simplify 0.00015` in EPSG:4326 and
write the polygon rings at five decimal places, retaining both foreign
enclaves. Bump the outline version in `useLayerPlans.ts` so existing areas
offer a refresh. No boundary service is contacted in the field.

The same tile rule applies to rendering, estimates and offline downloads:

- Clip Swiss covers to the national outline. For an opaque cover, request
  only swisstopo on wholly Swiss tiles, only the outside source on wholly
  foreign tiles, and both on tiles crossing the border. A low-zoom tile can
  cross the border even when the selected area is entirely inland.
- For the transparent TLM and relief maps, use only the outside source below
  zoom 9. From zoom 9, keep that source underneath the Swiss cover as well.
- Count only eligible tiles from each source. swisstopo is free and keyless;
  CARTO and Esri tiles count towards their respective budgets, including
  tiles needed underneath a cover. OpenStreetMap’s tile server is never
  downloaded; that does not prevent downloading the Swiss part of a pair.
- Each source keeps its own native zoom ceiling: for example, CARTO outside
  goes to level 20 even when its Swiss cover stops at level 19.

Design and decisions: [offline-maps-proposal.md](proposals/offline-maps-proposal.md).
User docs: `docs/docsMd/offline-maps_*.md`.

Own layers and uploaded vector layers rendered offline before this: they
live in PGlite. WMS and WFS layers download too since 2026-12-02
([offline-maps-wms-wfs-proposal.md](proposals/offline-maps-wms-wfs-proposal.md)): a
WMS layer's pictures come from the device offline, and online the WMS is
asked first; a WFS layer's features are rows of a client-only PGlite table,
shown whenever the connection is not `online`.

## Where things live

| Piece | Where |
| --- | --- |
| Web mercator arithmetic, Leaflet's projection | `src/modules/offlineMaps/tileMath.ts` |
| Tile keys, source keys, template filling | `src/modules/offlineMaps/tileKeys.ts` |
| Built-in policies, the catalog, whose key whose budget; a WMS service's policy | `src/modules/offlineMaps/sourcePolicies.ts` |
| What identifies a WMS layer's pictures, the urls of its tiles, the sample the view measures | `src/modules/offlineMaps/wms.ts` |
| Is what a server answered a picture | `src/modules/offlineMaps/tileImage.ts` |
| A WFS layer's request, the count of a hits answer, the boxes an area is fetched in, the view's measuring | `src/modules/offlineMaps/wfs.ts` |
| The browser's table of downloaded WFS features: DDL, the writes, the viewport query | `src/modules/offlineMaps/offlineWfsStore.ts` |
| The WFS job: count, fetch in boxes, reproject, store | `src/modules/offlineMaps/wfsDownload.ts` |
| Counts per level, budgets, starting levels | `src/modules/offlineMaps/estimate.ts` |
| The connection state machine; its browser glue; what feeds it | `connectivity.ts`, `connectivityTracker.ts` (same folder); `src/components/MapConnectivityTracker.tsx`, `ApiDetector.tsx` (probe timing) |
| Capped, timed fetches | `src/modules/offlineMaps/requestScheduler.ts` |
| The store: interface, IndexedDB, in-memory double | `src/modules/offlineMaps/store/` |
| The download queue, the engine, what the UI and the manager call | `plan.ts`, `downloadEngine.ts`, `actions.ts` |
| Which tiles are downloaded; what a layer shows for one tile; object URLs | `coverage.ts`, `offlineTile.ts`, `objectUrls.ts` |
| What a tile layer needs from the app | `src/modules/offlineMaps/tileHost.ts` |
| The tile layers every raster layer renders through, and the loader both share | `src/components/Map/layers/offline/`: `OfflineTileLayer.ts`, `OfflineWMSTileLayer.ts`, `offlineTileLoader.ts`, `offlineGrid.ts` |
| The renderers using them | `Background.tsx`, `TilesLayer.tsx`, `WmsLayer/WMS.tsx` |
| The WFS layer, from the server or from the table | `VectorLayer/WFS.tsx` |
| Outlines on the map, the pill | `OfflineMapCoverage.tsx`, `OfflineMapStatus.tsx` |
| Lifecycle between sessions | `src/components/OfflineMapsManager.tsx` |
| Where the WFS table is created | `src/components/SqlInitializer.tsx`, at each of its three exits |
| The view in the layer drawer | `src/components/Map/LeftMenuDrawer/OfflineMaps/`, the tab in `Content.tsx`, the section `Layers/OfflineMapsSection.tsx` |
| The provider picker | `Layers/Tile/AddTileLayerButton.tsx` |
| The policy fields in the forms | `src/components/shared/OfflinePolicyFields.tsx` |
| The columns | `backend/db/init/04_createTables.sql` (`tile_layers`, `wms_services`, `wfs_services`); `wms_services` and `wfs_services` list them in `shapeDefinitions.mjs` |
| The atoms | `src/store.ts`: `offlineMapRegionsAtom`, `offlineMapCoverageAtom`, `mapConnectivityAtom`, `offlineMapsOnlyAtom`, `effectiveMapConnectivityAtom`, `apiProbeResultAtom`, `offlineMapsTabAtom`, `offlineMapsRevisionAtom`, `openLeftDrawerAtom` |

## The store and tile keys

- IndexedDB `ps-offline-maps`, four object stores: `regions`, `tiles`,
  `region_tiles` (a tile shared by two areas is stored once and goes when
  the last link goes: `tiles.links` counts), `queue` (what a download still
  has to fetch — a reload resumes there). The name matches the wipe filter
  `/ps|pglite|electric/i` of `clearLocalSyncedData.ts` and `ensurePgliteDb.ts`
  on purpose: sign-out and the emergency rebuild remove it with everything
  else, and `tests/offlineMaps/sourcePolicies.test.ts` pins the name. A new
  `OFFLINE_MAPS_DB_VERSION` empties the store — areas are downloadable again.
- **An index yields its own keys.** `by_region` is keyed by the region id
  alone: query it with `IDBKeyRange.only(id)` and read rows, never keys —
  `getAllKeys` on an index returns index keys, and an array range never
  matches a string key. Both mistakes shipped for a moment and made every
  "tiles of this area" query come back empty: a refresh planned nothing, a
  removal unlinked nothing. The e2e caught it; the unit tests could not.
- Node has no IndexedDB: the unit tests run `MemoryOfflineMapsStore`, the
  same interface. The IndexedDB store is covered by the e2e only — change it,
  run the e2e.
- A tile's key: `sourceKey | z/x/y | r`. The source key is a hash of the
  URL template with its subdomain label dropped and the values of `key`,
  `token`, `apikey`, `api_key`, `access_token` removed: the same tile through
  another subdomain or after a key rotation is one entry. `{r}` is Leaflet's
  retina suffix: a tile is keyed for the device that downloaded it.
- A WMS layer's source key is a hash of what selects its picture — the
  service URL (normalized the same way), `layers`, `styles`, `version`,
  `format`, `transparent` (`wmsSourceKey` in `wms.ts`). Two layers with the
  same request share their tiles; the same layer with another format or
  transparency is another source. A layer entry (`OfflineMapLayer`) and a
  queue item carry how they are requested: `{ template, subdomains }` for
  tiles, `{ kind: 'wms', wms: WmsConfig }` for WMS. Entries without a kind
  were stored before WMS came and are tiles — the store needs no new version.
  An entry also stores `layerId`, to find its configuration of today.
- A tile is an `ArrayBuffer` (content type, bytes, fetch time, `ETag`,
  `Last-Modified`), shown through an object URL; a small cache keeps the last
  400 so a pan does not reread the store per tile.

## Source policies, budgets and the seeded providers

`sourcePolicies.ts` is the single place that decides what may be downloaded.
Terms read on 2026-12-01 — the links are in the proposal; the owner confirmed
the CARTO and swisstopo readings the same day:

- **OpenStreetMap** (`tile.openstreetmap.org`): never, whoever adds the
  server. Its tile usage policy forbids offline use.
- **CARTO**: 30 days on a device at most; the app's key gets a budget of
  `APP_BUDGET_TILES` (20,000) tiles per area — the key's fair-use quota
  belongs to all users of the app together.
- **Esri**: offline-enabled by default; the app's key gets the same budget.
- **swisstopo**: free, no budget.
- **MapTiler**: seeded as not allowed; a project decides for its own key.

`resolvePolicy(template, appKeys, fields)` settles a layer: a template
carrying one of the app's keys gets the app's budget whatever a project's
fields say; OpenStreetMap stays never; otherwise the project's fields decide.
The download view groups the layers by key — all layers on the app's CARTO
key share one budget, each own-key layer has its own — and `startDownload`
refuses a plan that breaks one, a second gate behind the disabled button.

The catalog offers known providers in the add-tile-layer menu, prefilled:
template (a `{key}` placeholder where one is needed), attribution, the
provider's last level and the policy. `matchCatalog` compares templates
without their keys. Adding a provider there or changing a built-in policy is
one edit in this module and one in its test.

## Provider policy fields

Four columns on `tile_layers`, `wms_services` and `wfs_services` (`wfs` has
the first two only — vectors have no zoom):

```sql
offline_allowed  boolean DEFAULT FALSE -- the provider allows downloading
offline_max_days  integer DEFAULT NULL -- how long tiles may stay on a device
offline_max_zoom  integer DEFAULT NULL -- no level of ours beyond this
offline_max_tiles integer DEFAULT NULL -- tiles one area may take; NULL: no budget
```

- Blank means no limit; the placeholders say so ("unbegrenzt", "keine",
  "kein Budget"). The helper text under the switch names the responsibility.
- `tile_layers` syncs whole rows, so its columns arrived without a shape
  change; `wms_services` and `wfs_services` list them in
  `backend/auth/shapeDefinitions.mjs` and its mirrors.
- The browser database heals itself: `SqlInitializer.tsx` adds the columns
  to the three tables and their history tables. An existing server database
  needs them applied by hand — the statements are the block in
  `SqlInitializer.tsx`, `grep "offline_"` gives all twenty; run them with
  psql, then rebuild the auth image on the dev stack
  (`cd backend-dev && docker compose up -d --build auth`): the shapes are
  baked into it, not mounted. `npm run models:generate` afterwards.

## Downloading

- `planDownload` queues every tile of an area's layers from zoom 0 to the
  layer's level, each once, zoom levels ascending and inside a level from
  the centre out. The levels below 12 are nearly free and are needed: to see
  a 10 km area whole, a phone zooms to about level 12.
- A layer starts at 17, aerial imagery at 18, never beyond its limit (the
  map's 22, the provider's last level, the layer's own "Max. Zoom", the
  policy's) and within its budget. `deepestLevelWithinBudget` is why small
  sites go deeper than large ones: with 20,000 tiles, imagery reaches 18 for
  a 10 km square, 19 for 5 km, 20 for 3 km and 21 for a 1 km site.
- The engine works through the persisted queue: at most six tiles in flight
  and four per host, 15 s per request, a pause once on `Retry-After`, a stop
  after ten failures in a row (the area is `incomplete`, its queue stays). A
  response counts as a tile only when it is a picture of 0 to 5 MB
  (`readImage` in `tileImage.ts`): an `image/*` content type, or — some WMS
  label a picture `application/octet-stream` — an image's first bytes. A WMS
  exception report comes with status 200 and is no picture: a failed tile.
  It waits while `onlineAtom` is false and resumes by itself. Every
  processed tile leaves the queue as it is processed — a reload resumes.
- WMS items go through a second scheduler: four in flight, **two per
  service** — a WMS renders each tile on request. The url of a WMS item is
  built by Leaflet itself (`wmsTileUrl`): a detached `WMSTileLayer` whose
  `_map` is an object with `Map.prototype`'s methods and the CRS. That is
  what `getTileUrl` needs of a map — `unproject` and `getPixelWorldBounds` —
  so the queue asks for the very tiles the layer on the map requests,
  whatever Leaflet's parameter order and encoding. `tests/offlineMaps/wms.test.ts`
  pins the parity against a real map mounted under happy-dom, and one url.
- A refresh queues the stored tiles with their validators: an unchanged tile
  costs a 304 and only its fetch time is renewed. After a refresh the layers
  redraw (`offlineMapsRevisionAtom`).
- “Show” identifies a downloaded background by its stored layer id, not its
  tile source: grey and dark share a cover, and multiple pairs use Positron.
  Only records without ids fall back to source matching. Refresh resolves
  legacy swisstopo ids to the paired plans. If a changed plan would exceed a
  provider budget together with the retained layers, it leaves the existing
  area and its tiles untouched.
- **Tiles enter the store only through the engine.** For the reason
  `src/sw.ts` gives for offline files: written as a side effect of viewing,
  removing an area could never free its space. The map layer fetches for
  display and stores nothing.

## Serving

WMS tiles use the map's EPSG:3857 first. If the service explicitly rejects
that CRS (`InvalidSRS` or `InvalidCRS`), the map, download sampler and download
engine retry the same tile in EPSG:4326 and remember a successful choice for
that service, layer and version for the session. Leaflet computes both BBOXes
from the same Mercator tile grid. Other WMS exceptions are not retried in
another CRS; an unrelated layer on the same server keeps its own choice.

React Leaflet 6 beta.1 and its core 4 beta.1 use Leaflet 2 without a postinstall
patch. Their published peer dependency is Leaflet 2 beta.5; the app keeps
beta.6 through its existing Leaflet override. When changing this combination,
check pane remounting (`e2e/layer-activation.spec.ts`), geometry editing
(`e2e/choose-geometry.spec.ts`) and the three `e2e/offline-maps*.spec.ts` suites.

`OfflineTileLayer` (a Leaflet `TileLayer` subclass behind a react-leaflet
wrapper) answers the backgrounds and the tile layers — `Background.tsx`,
`TilesLayer.tsx`. `OfflineWMSTileLayer` (Leaflet's `WMSTileLayer` behind its
own wrapper) answers the WMS layers — `WmsLayer/WMS.tsx`. Both show a tile
through one loader, `offlineTileLoader.ts`; `offlineGrid.ts` binds either to
its host and to Leaflet's tile lifecycle.

1. A stored tile is shown from the device, online or not.
2. Offline — the state, or "Karten nur vom Gerät laden" — a tile beyond the
   downloaded level gets its nearest stored ancestor, scaled into its place
   as the image's background (`offline-tile-scaled`), up to three levels up.
3. Without one, a hatched placeholder (`offline-tile-missing`), so a hole in
   a download is visible as such.
4. Otherwise the network, through the scheduler with the state's timeout, the
   request aborted when the tile leaves the map. The outcome feeds the
   connection state; a status response counts as reachable.

A server that refuses to be read — no CORS headers, which `fetch` needs and an
`<img>` does not — is shown the way Leaflet always showed it, as an image:
such a layer renders as before, it just cannot be downloaded. The first
refused fetch marks the source (`cors.ts`), the next tiles skip the fetch.
The download view probes one tile of a selected layer and leaves it out with
a hint when the probe fails.

`_isValidTile` keeps the layer from asking for anything outside the
downloaded areas while offline. Every tile carries its URL in
`data-tile-url` — the e2e specs find tiles by it, since `src` is an object
URL. A tile past its cache duration is not served.

Leaflet 2 retains old tiles during a redraw until their replacements load.
The layers release their requests and object URLs on `tileunload`, including
those retained tiles, and on `tileabort` for unfinished tiles dropped by a
zoom. The listeners stay bound until layer removal has unloaded its tiles.

**WMS layers take the server first while online** (`networkFirst` in the
loader): a WMS layer's pictures change (parcels, protection zones), a
downloaded tile shown from the device would freeze at download time and form
a seam against everything outside the area. Where the server does not answer
— a timeout, no connection, a status, an exception report — the device does:
a stored tile, else a scaled parent, else the placeholder. Not `online` —
offline, unstable, "Karten nur vom Gerät laden" — the device comes first, as
for every tile layer. When the server's answer was an exception, the failure
reaches the `tileerror` handler with the answer's text (`TileFailure`), so
`onTileError.ts` parses it and fetches nothing a second time; the handler
retries a tile once in place (`retry`) before it reports it. Only a tile
shown as an image (a server without CORS) is fetched again for its body.

## WFS layers

**The table.** `_ps_offline_wfs_features` (DDL in `offlineWfsStore.ts`):
`offline_map_id`, `vector_layer_id`, `feature_id` (primary key together),
`properties jsonb`, `geometry geometry(Geometry, 4326)`, `bytes`,
`fetched_at`; a GiST index on the geometry and one on area and layer.
Client-only — never in a shape, never in a role policy; sign-out wipes
PGlite with it. `SqlInitializer` creates it at each of its three exits
(stamped, healed, fresh): it needs PostGIS, which exists only once the
schema does — an earlier placement next to `_ps_local_meta` failed on every
fresh database with `type "geometry" does not exist`, and the e2e's red
banner caught it. Rows enter only through the job, one transaction per box.

**The job** (`wfsDownloader` in `actions.ts`, `WfsDownloader`): per WFS layer
of an area, after the tiles.

1. The area's bounds in the service's CRS, as the renderer sends them
   (`wfsBoxOf`: the `crs` table's proj4, easting first, no CRS named — the
   services read a bare box in their own CRS and ignore one in EPSG:4326).
2. A sample of 20 features: what one weighs. A request carries at most
   2'000 features and 16 MB, never fewer than 20 — 13.6 KB a polygon makes
   1'176 a request.
3. `resultType=hits` for the area (`parseWfsHits`: `numberMatched` in 2.0.0,
   `numberOfFeatures` in 1.1.0, attribute or element; `unknown` is null).
   More than `WFS_MAX_FEATURES` (50'000): nothing is fetched, the area is
   incomplete. 1.0.0 does not count.
4. `planWfsBoxes`: a box holding fewer than the limit is fetched as it is,
   one holding more is split in four, to a depth of six; the root's count is
   reused.
5. Each box: a GetFeature for what it was counted at, reprojection to
   WGS84 (by the CRS the answer names, else the service's, through the `crs`
   table — `projectGeometry`), stored in one transaction. Fewer features
   than counted: the service caps below the count, and the quarters are
   counted and fetched anew — a silent cap costs no features. The most a
   request carries of an uncounted box: its quarters follow.
6. Five boxes failed in a row: the rest counts as missing.

A feature's id is the service's own (`s…`) or a hash of its geometry and
properties (`h…`): MapServer sends none, so the hash is the rule. It stays
the same as long as the feature does — a refresh renews row by row and
deletes what the service no longer has only once it is through
(`fetched_at` before the refresh's start); a stopped refresh leaves the old
rows. A download (first, resumed, after a changed layer) starts afresh for a
layer that is not complete; a layer whose `features` count the area holds
already is left as it is. Results: `total` (null where nobody counted),
`done`, `failed`, `bytes`, `tooMany`, `truncated`, `error`.

**The renderer** (`VectorLayer/WFS.tsx`): while `online`, the fetch per
viewport as before; where it fails and the table holds features of the
viewport, they stand in. Not `online` — offline, unstable, "Karten nur vom
Gerät laden" — the server is not asked at all: the layer runs the uploaded
layers' viewport query (`offlineWfsFeaturesSql`) over the areas that hold
it, not expired, and shows the result; `display_by_property` reads the same
values (`rememberWfsFeatureValues`). Where no area holds the layer, nothing
is queried.

**The click** (`ClickListener`): the rendered features are hit-tested with
their properties, so a feature's info works offline. The per-click GetFeature
of a WFS layer is skipped while offline; a click on an active WFS layer
outside every area that holds it says so once (`wfsInfoNeedsConnection`).

**The view:** a WFS layer has no level. `useWfsMeasure` counts the area
(`measureWfsArea`: one hits and one sample of 20) and shows *n Objekte ·
size · time*, recounted when the view comes to rest; the total line counts
tiles and features (`offlineMapsTotalWithFeatures`). More than 50'000
features, or none: the row says why and the layer stays out of the download;
an uncounted or unreachable service shows the count as unknown and lets the
download try.

**The spike** (2026-12-02, the federal wild quiet zones and Zürich's
OGD-Daten, both UMN MapServer): `hits` in 1.1.0 and 2.0.0; `count` and
`startIndex` page; no cap below what was asked (1165 of 1165 unpaged);
GeoJSON `application/json; subtype=geojson`; no feature ids; the answer in
EPSG:2056, easting first, in both versions alike; CORS `*` / the reflected
origin. Bytes: 13.6 KB a polygon (15.8 MB for 1165), 3.4 KB a groundwater
protection polygon — the proposal's 600 bytes hold for points only. That is
why requests are bounded by measured bytes and the view measures instead of
assuming.

## Connection states

One atom, `mapConnectivityAtom`, written by `connectivityTracker.ts` from
`connectivity.ts` — a pure state machine, unit-tested:

- `offline`: `navigator.onLine` is false; or two backend probes failed in a
  row; or six tile timeouts or network errors within 20 s. Two probes, not
  the proposal's one: a single dropped probe must not blank the map for five
  seconds.
- `unstable`: one failed or slow (over 2 s) probe; or three failed tiles
  within 10 s; or `navigator.connection` reporting `slow-2g`, `2g` or
  `saveData`.
- `online`: the default, and again once the last two probes were fast
  successes.

`ApiDetector` records each probe's duration into `apiProbeResultAtom`;
`MapConnectivityTracker` forwards it, the `online`/`offline` events and the
connection type, and ages outcomes out every second. The states decide the
tile requests: online 8 s and at most 6 in flight, unstable 5 s and at most
4, offline none outside downloads. The in-flight cap protects the sync on a
weak link — one pan starts 20–60 tile requests, and over HTTP/2 they can all
leave at once. `offlineMapsOnlyAtom` ("Karten nur vom Gerät laden", per
device) makes the map behave as offline whatever the connection is.

The thresholds are starting values, to be tuned with Chrome's throttling and
one rehearsal in a dead spot.

## Lifecycle

`OfflineMapsManager` (mounted in `LayoutProtected`) keeps the areas alive
between sessions:

- at boot: the stored areas into the atom, the sweep of expired tiles, then —
  online — downloads a reload interrupted and refreshes that are due;
- every six hours: the sweep and the due refreshes;
- an area at 80% of its cache duration refreshes by itself while online, one
  at a time — otherwise CARTO areas would expire in the field;
- tiles past their duration are deleted; an area that lost every layer to it
  stays as `expired`, and **Aktualisieren** downloads it again;
- **a changed layer**: an area whose stored layer carries a `layerId` whose
  plan of today has another `configHash` (a WMS layer's transparency, a tile
  layer's template) shows *Ebene geändert – aktualisieren*. The status is
  derived in the view (`changedLayersOf` in `plan.ts`), never stored.
  **Aktualisieren** then re-plans the area with the configuration of today:
  the tiles of the old one that nothing needs go, every tile is queued —
  the stored ones are linked, not fetched — and the changed layer downloads
  anew.
- the features of a WFS layer past the service's `offline_max_days` go row
  by row (`fetched_at`); a layer without rows is stale like a tile layer
  past its duration, and an area that lost every layer stays `expired`;
  removal deletes the area's rows with it;
- an area whose project the account no longer has goes — **only once the
  sync is up to date**. A project whose rows have not arrived yet is not
  gone; an earlier version removed areas on an empty `projects` table at
  every start, and the e2e caught it;
- a leave-page prompt while a download runs.

## Rules for changes

1. Every raster layer renders through `OfflineTileLayer` or
   `OfflineWMSTileLayer`, and through the one loader. A react-leaflet
   `<TileLayer>` or `WMSTileLayer` for map data is a bug.
2. Tiles enter the store only through the download engine.
3. A new built-in source goes into `sourcePolicies.ts` first, with its terms
   read and dated. OpenStreetMap stays `never`.
4. Anything that changes the bytes a URL returns goes into the tile key.
5. The database name keeps matching `/ps|pglite|electric/i`.
6. Query the store's indexes by their own keys and read rows, never keys.
7. The policy columns are the project's to set; an app key in a template
   overrides them with the app's budget.
8. The WFS table is the browser's alone: never in a shape, never in a role
   policy, and rows enter it only through the job. A WFS layer asks its
   service only while `online`.

## Verified with

- `tests/offlineMaps/tileMath.test.ts` (7): the per-level counts the
  proposal states, coverage of coarser and finer tiles, the tile pyramid.
- `tests/offlineMaps/tileKeys.test.ts` (5), `sourcePolicies.test.ts` (11,
  including the store name and the catalog), `estimate.test.ts` (6),
  `connectivity.test.ts` (7), `requestScheduler.test.ts` (4),
  `downloadEngine.test.ts` (10): the engine against the in-memory store with
  a fetch double — download, linking, failures, pause while offline, cancel,
  `Retry-After`, the 304 of a refresh, a tile freed with its last area.
- `tests/offlineMaps/wfs.test.ts` (22): the request per version, the count
  of a hits answer, the box of an area in LV95, the splitting by count and by
  depth, the id of a feature, the measuring of an area.
  `tests/offlineMaps/wfsDownload.test.ts` (12) runs the job against a real
  PGlite and a fetch double of a server in LV95: one box, 2'100 features in
  four, a cap below the count, a 1.0.0 service that does not count, too
  many, no GeoJSON, failing requests, a refresh, a cancel, the offline
  pause, and the viewport query reading the features back in WGS84.
- `e2e/offline-maps-wfs.spec.ts`: the WFS server routed in the page, in
  LV95 — the view counts 6 features, the download stores them in WGS84 keyed
  by content (read through `window.__pglite_db__`), a zoom asks the service
  online (the control) and nothing "device only" or offline, a click shows a
  feature's properties with no request and no hint, removal empties the
  table.
- `e2e/offline-maps.spec.ts`: on the dev stack, with the tile server routed
  in the page — the download view downloads the view at level 12, the store
  holds exactly the planned tiles, "device only" serves every tile with no
  request, a level beyond the download is scaled from a stored parent after a
  reload, offline (two failed probes) the map asks for nothing, **Refresh**
  renews every tile with a conditional request, **Remove** empties the store.
- `tests/offlineMaps/wms.test.ts` (22, happy-dom): the WMS source key, the
  parity of the queue's urls with a mounted Leaflet layer, the engine at two
  per service, an exception report with status 200 as failed, an
  `application/octet-stream` picture stored, the sample, the cost, the
  changed layers.
- `e2e/offline-maps-wms.spec.ts`: the WMS server routed in the page — the
  view lists the layer with its service and downloads it (every request a
  GetMap the map would make), "device only" serves it with no request,
  online again the WMS is asked first, offline the map asks for nothing, an
  exception report is reported from the answer (two requests per tile, not
  three) with the device standing in, a changed transparency shows *Layer
  changed* and **Refresh** downloads the layer anew, **Remove** empties the
  store. `e2e/wms-info-offline.spec.ts` and `e2e/layer-activation.spec.ts`
  read `data-tile-url` now too.
- `e2e/tile-layers.spec.ts`, `e2e/background-layers.spec.ts` read
  `data-tile-url` now; `e2e/offline-sync.spec.ts` is unaffected.
- The serving paths were also driven by hand in a browser against a seeded
  store: 24 tiles from the device with zero requests, scaled parents two
  levels up, nothing outside the area.

## Not in v1

- A WFS that answers GML only: the job reports it and the layer is missing
  from the area. The seed list leaves such services out.
- The info of a WFS layer outside every downloaded area, offline: the hint
  says so. Within an area the downloaded features answer.
- Geometry is not simplified: features are stored as delivered.
- The info of a WMS layer is a GetFeatureInfo request the server answers per
  click; there is nothing to store for it. It carries the rendered layer's
  GetMap format and styles (including an empty default style). For EPSG:4326,
  WMS 1.3 uses latitude-first bounds and I/J pixels; 1.1 uses longitude-first
  bounds and X/Y. A visible layer marked non-queryable by the service is named
  as display-only in the Info drawer, without sending a request. A feature returned
  without attributes is still a hit: the drawer shows its ID if supplied and
  explains that the response contained no further details. While the app is offline, or the
  map's state is `offline`, a click on the map skips those requests and shows
  one hint instead of an error per layer (`ClickListener`,
  `e2e/wms-info-offline.spec.ts`). A layer that is also offered as WFS gets
  its info offline once WFS downloads exist.
- Areas prepared for a whole project, a shortcut per place, downloads while
  the app is closed.

# 21 Map Providers Of A New Project

## What it is

A new project starts with the map services a Swiss nature-conservation user
typically needs, without anyone adding them: the federal WMS, the services of
twenty-one cantons — their general WMS, or the nature-conservation ones where
the canton has no single service —, the WFS that answer GeoJSON, and four
intercantonal data sets (wildlife rest zones, forest reserves, biodiversity
promotion areas, river revitalisation).
Backgrounds need no rows. The eight built-in pairs and their download rules
are described in §20. The Swiss covers end at native level 19, or 20 for
SWISSIMAGE.

## The seed

One list, in `provision_project_map_providers` of
`backend/db/init/08_mapProviders.sql`, by canton; to add a provider is a line
there and a re-run of the backfill. Verified on 2026-12-01 and 02, each by a
request from this machine with the app's origin — from the 2nd on the way a
browser fetches, following no redirect: a redirect answer has to carry
`Access-Control-Allow-Origin` too, or the browser blocks it. GetCapabilities
answers 200 with a real OGC document and that header, a WFS answered a
GetFeature in GeoJSON. The counts are what the app's listing offers
(`listableWmsLayers`, below).

| Canton | URL | What it offers |
| --- | --- | --- |
| Bund | `https://wms.geo.admin.ch/` (WMS) | 899 layers: the federal inventories (BLN, amphibians, raised bogs, fens, dry grasslands, floodplains, moor landscapes, forest reserves), wildlife zones, the national park, agriculture, hydrology, boundaries |
| Zürich | `https://maps.zh.ch/wfs/OGDZHWFS` (WFS) | 532 feature types: nature reserves, protection zones, forest reserves, inventories of dragonflies, reptiles, butterflies, grasshoppers, bird records, waters, forest lines, zoning |
| Zürich | `https://wms.zh.ch/BundInvZH`, `…/FnsInvZHWMS`, `…/FnsSchutzanordnungenZHWMS`, `…/FnsLRKZHWMS`, `…/FNSAmphZH`, `…/WaldWNBZHWMS`, `…/WaldVKWMS`, `…/OrthoZHWMS` (WMS) | 11, 2, 18, 23, 7, 3, 2 and 27 layers: the federal inventories in the canton's view, the nature reserve inventory of 1980/1995, legally binding protection zones, biotope and vegetation mapping, amphibian passage structures, forest sites of natural value, the forest vegetation map, orthophotos 2014–2025 |
| Appenzell AR | `https://www.geoportal.ch/services/wms/ktar` (WMS) | 262: all open geodata |
| Appenzell IR | `https://www.geoportal.ch/services/wms/ktai` (WMS) | 231: all open geodata |
| Aargau | `https://wms.geo.ag.ch/public/` (WMS) | 387: all open geodata |
| Basel-Landschaft | `https://geowms.bl.ch` (WMS) | 589 in EPSG:4326: all open geodata — asked for 1.3.0, see below |
| Basel-Stadt | `https://wms.geo.bs.ch/` (WMS) | 1'899: all open geodata |
| Bern | `www.geoservice.apps.be.ch/geoservice3/services/a42geo/of_biota01_de_ms_wms/MapServer/WMSServer` (WMS) | 43: hunting and regulation zones, predator reports |
| Freiburg | `geo.fr.ch/arcgis/services/PortailCarto/{Theme_nature_paysage, Theme_faune_chasse_peche, Theme_foret}/MapServer/WMSServer` (WMS) | 39, 22 and 17: nature and landscape, fauna, hunting and fishing, forest |
| Genf | `vector.sitg.ge.ch/arcgis/services/{DPS_INVENTAIRE, FFP_CORRIDORS_GRANDE_FAUNE, FFP_SITES_PRIORITAIRES_FAUNE}/MapServer/WMSServer` (WMS) | 1 each: the inventories, wildlife corridors, priority fauna sites |
| Glarus | `https://wms.geo.gl.ch` (WMS), `https://wfs.geo.gl.ch` (WFS) | 261 layers, 185 feature types: all open geodata |
| Graubünden | `https://wms.geo.gr.ch/naturschutz` (WMS) | 23: biotopes, fens, floodplains, amphibian spawning areas |
| Neuenburg | `https://sitn.ne.ch/services/wms` (WMS) | 365: all open geodata |
| Schaffhausen | `https://wms.geo.sh.ch/wms` (WMS), `https://wfs.geo.sh.ch/wfs` (WFS) | 216 layers, 196 feature types |
| Schwyz | `https://map.geo.sz.ch/mapserv_proxy` (WMS) | 172: the layers in EPSG:4326 — the rest of the service is LV95 only. Until 2026-12-02 `https://wms.geo.sz.ch`, which since answers with a redirect no browser may follow |
| Solothurn | `https://geo.so.ch/api/wms` (WMS), `https://geo.so.ch/api/wfs` (WFS) | 569 layers, 201 feature types |
| Thurgau | `https://ows.geo.tg.ch/geofy_access_proxy/{oereb_amphibienlaichgebiete, oereb_waldreservate, fischereiverbote, jagdreviere, waldentwicklungsplan}` (WMS) | 8, 4, 6, 4 and 6 layers |
| Thurgau | `https://ows.geo.tg.ch/geofy_access_proxy/oereb_amphibienlaichgebiete` (WFS) | amphibian spawning areas |
| Tessin | `https://wms.geo.ti.ch/service` (WMS) | 1'215: all open geodata |
| Uri | `https://geo.ur.ch/wms` (WMS), `https://geo.ur.ch/wfs` (WFS) | 343 layers, 466 feature types: all open geodata |
| Waadt | `https://www.ogc.vd.ch/public/services/OGC/wmsVD/Mapserver/Wmsserver` (WMS) | 440: all open geodata |
| Zug | `https://services.geo.zg.ch/ows/naturschutz` (WMS and WFS), `…/ows/naturobjekte` (WMS) | 11 layers and 9 feature types, 8 layers: nature reserves, contractual areas, natural objects |
| Wallis | `https://sit.vs.ch/arcgis/services/{Nature, ENVIRONNEMENT}/MapServer/WMSServer` (WMS) | 14 and 35: nature, environment |
| interkantonal | `https://geodienste.ch/db/{wildruhezonen_v2_1_1, waldreservate_v2_0_0, lwb_biodiversitaetsfoerderflaechen_v2_0_0, revitalisierung_fliessgewaesser_v1_2_0}/deu` (WMS and WFS each) | 6, 6, 6 and 12 layers; the data sets of the harmonised cantonal model, for the cantons that deliver them |

What it costs: nothing is downloaded until someone asks for a service's
layers (the pickers below). Fetching all of them is about 23 MB of
capabilities (the federal service, Tessin, Basel-Stadt, Basel-Landschaft,
Aargau, Schwyz, Uri, Glarus, Waadt and the two Appenzell carry most of it;
parsing takes 30–235 ms per service) and stores about 8'200 WMS layer rows
and 1'400 WFS rows, which sync once — from the device that pressed the
button, to everyone. The thematic services are a few KB each.

Only the url is seeded. Version, formats and layers come from the
capabilities fetch, and that is the user's: the "Fähigkeiten laden" button
of the service form, or the one the layer form offers for a service without
layers. The offline fields keep their defaults — whether a provider may be
downloaded is the project's answer to give.

## How it works

As the project area layer (§9), in the same file's manner:

- `provision_project_map_providers(project_id)` inserts the services, each
  under an id derived (md5, version and variant nibble set to 8) from its
  kind, url and the project — so the client that creates a project offline
  and the server that applies its queued insert make the same rows with the
  same ids, and what Electric delivers of them reconciles by primary key.
  Nothing is queued for them.
- `projects_provision_map_providers_trigger` runs after
  `projects_insert_owner_trigger` and is silent while `electric.syncing` is
  set: a project that syncs in gets its providers as rows. The browser
  database installs the file through `SqlInitializer.tsx` (it is part of the
  sources hash), the unit databases through `tests/helpers/createTestDb.ts`.
- A service is not seeded over one the project already has with that url,
  with or without the trailing slash (your own `wms.geo.admin.ch` stayed
  yours). Zug's WMS and WFS share a url; they are two rows in two tables.
- A project may remove a seeded service; nothing brings it back but the
  backfill, which gives every project the providers it lacks.
- A provider that moves to a new address: the new url replaces the old one in
  the list, the old one goes into the moved ones at the top of the function
  (Schwyz's WMS is the first). A re-run of the backfill re-points the row a
  project has under the old url — the same row under its id, so the layers
  built on it stay valid — unless the project has the new url already. Electric
  delivers that update to the browsers that have the row. Layers fetched
  under the old address stay what they are — the same service is behind it —
  until the next fetch of the service, on the button, replaces them.
- `23_backfillMapProviders.sql` runs it for all projects after the seed data
  of a from-scratch init, and is safe to apply to an existing server — in a
  transaction with `electric.syncing` set, as the file does: called plainly it
  is a write like any other and needs a session with a role on the project.
- An in-app dump import (`importProjectDump.ts`) removes the freshly seeded
  services right before the dump's own rows go in (`TRIGGER_DERIVED_TABLES`,
  §8), so a dump restores exactly what was dumped.

On an existing server or the dev stack: apply `08_mapProviders.sql`, then
`23_backfillMapProviders.sql`, each in its own transaction (as `postgres`
into `ps_db`); then `npm run models:generate`, the two new functions get
models. A rebuilt dev database gets both from its init chain.

## The pickers and the listing

- **Capabilities are fetched when the user asks for them, never by the app.**
  A fetch starts at the "Fähigkeiten laden" button: the service form's
  (`FetchWmsCapabilities` / `FetchWfsCapabilities`), or the one the layer form
  offers for a service that has no layers on the device
  (`components/shared/ServiceLayersNotLoaded.tsx`) — the picker does not ask
  for a choice until there is one to make. The WMS layer form keeps the
  button available after loading so cached layer bounds can be refreshed.
  What one device fetched is the
  server's by the next sync, so everyone else gets the layers. Until
  2026-12-02 the app fetched every service without layers at every load
  (`AutoFetchCapabilities`): about 23 MB and a stall on the first open of a
  project, and a service that had moved or was down showed an error on every
  load and paused the sync. The fetch takes the service by its id, or — a url
  typed in the layer form — among the services of the layer's project: the
  seeded ones share their urls across projects. `e2e/service-layer-picker.spec.ts`
  counts the requests.
- `components/shared/FilterableCombobox.tsx` is a dropdown with a filter, for
  lists too long to scroll. The input shows the chosen option's label, typing
  narrows the options by label and by value, closing without a choice brings
  the label back. The choice stands while the list is narrowed — an editable
  combobox reports its selection cleared as soon as the typed text leaves the
  chosen label, and that report comes from the input, before the component
  re-renders and whether or not the list is open yet, so it is told apart by
  the event's target. The filter is `modules/filterOptions.ts`.
- It is the layer dropdown of the WMS and the WFS form
  (`ServiceLayerPicker.tsx`), and — `filterable` on `DropdownField` — the
  service dropdown of both forms. Each lists only the layer's project's
  services (the route's project in a list filter): a shared URL in another
  synced project belongs to a different service row. Every other `DropdownField` of the app
  stays a plain dropdown.
- `listableWmsLayers` (`getWmsCapabilitiesData.ts`) offers every named layer
  at any depth that renders in EPSG:4326, each once — with the coordinate
  systems of its parent where it declares none of its own, as the WMS
  standard says (Ticino's service declares them on its groups only). The
  federal service keeps its orthophoto and the wildlife rest zones inside
  groups of their own name. The listing used to stop at the top level (132
  of Ticino's 1'215).
- Zoom to a WMS layer reads its cached longitude/latitude extent. In WMS
  1.3, an EPSG:4326 `BoundingBox` is latitude-first; CRS:84 and the explicit
  geographic extent are longitude-first. Newly fetched extents carry their
  axis order. On zoom, older 1.3 extents still work but the drawer advises
  fetching capabilities again if they put the layer in the wrong place.
- Asked without a version, a server may answer in WMS 1.1.1 — the parser
  gives its layers no CRS, so none would be listed.
  `getWmsCapabilitiesData` asks such a server once more for 1.3.0, quietly (a
  refusal is no error of the user's, and does not count as the network being
  down); Basel-Landschaft speaks it. A server that has only 1.1.1 keeps that
  answer.

## Terms

- **Read, on 2026-12-01.** The [general terms of the
  FSDI](https://www.geo.admin.ch/en/general-terms-of-use-fsdi) (swisstopo
  COSIG / 01.01.2025): use "does not require registration and is
  free-of-charge"; fair use — the WMS is rated at 20 requests a minute for a
  360'000-pixel image, web applications with 20'000 users a day count as fair
  use; a source reference is required, as the map viewer shows it. The app
  requests 256-pixel tiles, one request each. There is no federal WFS any
  more: `wfs.geo.admin.ch` and `ogc.geo.admin.ch` do not resolve, and the
  WMS host rejects `service=WFS`. — [swisstopo's terms for the free geodata
  and geoservices](https://www.swisstopo.admin.ch/de/nutzungsbedingungen-kostenlose-geodaten-und-geodienste)
  (the backgrounds) §2 allow commercial use, "©swisstopo" is an accepted
  source reference, the WMTS is rated at 1'200 requests a minute. — Kanton
  Zürich: opendata.swiss "Freie Nutzung", commercial use allowed, a source
  reference recommended; every service declares `Fees` and
  `AccessConstraints` none. — Glarus (Open Data, commercial use allowed,
  a source reference asked for), Appenzell AR (free for non-commercial and
  commercial use; "Quelle: Geodaten des Kantons Appenzell Ausserrhoden" when
  published), Uri (Lisag, Open Government Data, commercial use allowed),
  Bern (Nutzungsbedingungen kantonaler Geodaten: free for private and
  commercial use), Aargau (Nutzungsbedingungen AGIS), Basel-Stadt and
  Solothurn (free of charge), Graubünden (free of charge), Valais
  (CC BY-SA 4.0), Basel-Landschaft (embedding with the source "WMS data: ©
  Amt für Geoinformation BL") — the smaller cantons read on 2026-12-02.
- **Not read one by one:** the services of the remaining cantons. The owner
  decided on 2026-12-01 to seed them too, on the ground that the cantons are
  obliged by law to keep their geodata open (the owner's reading; it is the
  owner who answers for a seeded provider's terms). The intercantonal
  `geodienste.ch` services defer to the terms of the cantons that deliver
  the data set.

Left out:

- **Not usable from a browser:** St. Gallen (403 as soon as an `Origin`
  header is sent; confirmed again on 2026-12-02, no alternative host), Jura
  (EPSG:4326 on 1 of 540 layers, 10 requests a minute).
- **Commercial use needs a permit:** Obwalden and Nidwalden, whose operator
  GIS Daten AG says so in its terms
  ([gis-daten.ch](https://www.gis-daten.ch/geodaten/nutzungsbedingungen-fuer-geodaten-und-geodienste/),
  read 2026-12-02). Their services (`https://www.gis-daten.ch/wms/ow/service`
  and `…/wms/nw/service`) work from a browser and are two lines in the list
  once the owner holds the permit or decides otherwise.
- **WFS that answer GML only:** Basel-Stadt, Schwyz, Bern, Fribourg, Valais.
- **The cadastre** (`AVfarbigZHWMS` and the like): commercial use needs a
  licence.
- **Lucerne** serves one product per service and has no general WMS to seed.
- No public WMS/WFS exists from InfoSpecies, InfoFlora, info fauna/karch, the
  Vogelwarte, Pro Natura or BirdLife; species records come through the
  federal service and the cantonal inventories.

## Verified with

- `tests/mapProviders.test.ts` (6): two in-memory Postgres — the offline
  creator and the server with the permission triggers and
  `apply_operations` — get the same rows under the same ids, what Electric
  re-delivers does not double, the trigger is silent for a synced project,
  the backfill is idempotent and refused outside its transaction, an existing
  service is not taken over, a removed one stays removed.
- `tests/wmsServiceLayers.test.ts` (5), `tests/filterOptions.test.ts` (2),
  `tests/swisstopoBackgrounds.test.ts` (2), `tests/projectDumpImport.test.ts`
  (the seeded services of a dump), `tests/capabilitiesFetch.test.ts` (the
  second request for 1.3.0, and a server that has only 1.1.1).
- `e2e/service-layer-picker.spec.ts`: the pickers in a real browser — the
  service field narrowed with the service standing, the layer picker's filter
  by label and by name, nothing matches, Escape, a choice stored and synced,
  kept over a reload, replaced, cleared with the icon.
- `e2e/background-layers.spec.ts`: browser coverage for the background picker,
  tile sources and attribution.
- On the dev database, in a rolled-back transaction: a project created
  through `apply_operations` as `app_user` gets its services, the owner reads
  them through the row policies, a synced insert stays silent.

# 22 Upstream Bugs We Work Around

## PGliteWorker: the page can miss its worker's "leader-now" (fixed here)

**Symptom:** after signing in, the boot card ticks off "Initializing
database" and then sits on "Syncing with server" for the whole 90 s of
`InitialSyncManager`'s inactivity fallback — and opens on an **empty**
database, because this tab never started its shape streams. A reload cures
it. Intermittent — a page is only rarely busy at exactly that moment: twice
in the e2e runs of 2026-12-02, both under load. For a user it reads as an
app without projects, until they reload.

**Cause:** only the tab whose database worker won the tab election syncs
([syncLeader.ts](src/modules/syncLeader.ts)), and the page reads that from
`PGliteWorker.isLeader`. The client starts with `isLeader = false` and sets
it on the worker's `leader-now` message — but installs the listener for that
message only after `await acquireLock("pglite-tab-close:<tab>")`, while the
worker posts `ready` and `leader-now` back to back. A page that is busy at
that moment (a first run is still evaluating its modules) handles both
messages in a row and the second one has no listener. Nothing else changes
afterwards: queries work (this worker is the leader and answers them), so
the boot proceeds, and `isLeader` stays false until the tab closes.

**Fix:** the worker announces the election itself.
[pglite-worker.ts](src/pglite-worker.ts) posts `LEADER_ANNOUNCEMENT` at the
top of `init()` — PGliteWorker calls `init` on the winner only, right after
it took the election lock. `createDb` in
[ensurePgliteDb.ts](src/modules/ensurePgliteDb.ts) listens for it on the raw
worker from the moment it creates it, so it cannot be missed, and gives the
database an `isLeader` that is true on the announcement or on the library's
own flag. `Syncer` learns of it through `watchSyncLeader`'s poll, within a
second. A tab that is not the leader gets no announcement and stays a
follower, as before.

**Reproduce and verify:** a busy page is the same as a page that gets the
tab-close lock late, so [e2e/sync-leader.spec.ts](e2e/sync-leader.spec.ts)
delays every `pglite-tab-close:` grant by 300 ms from an init script and
signs in. Without the fix it fails exactly like the stalls (the project
never appears); with it, the project shows as fast as in a plain sign-in.

**Upstream:** the same order is in the installed 0.6.0 and in `main` on
2026-12-02 (`packages/pglite/src/worker/index.ts`: the lock await at line
154, the `leader-now` listener at line 184); 0.6.1 is the newest release.
Worth a report. The workaround can stay once it is fixed: it only ever adds
a leadership that the library's flag missed.

## Electric 1.8.1: a shape is dropped when a value moves out of a dependency

**What happens:** when a user loses access to a project (a role revoked, a
directory entry removed) while shapes are live, a parameter value moves out
of one of the subqueries a shape's `where` depends on. The materializer
(`Materializer.process_move_event/6`, materializer.ex:839) then hands a
binary uuid to `Casting.uuid_to_string/1` (casting.ex:51), which matches on
text and crashes with `{:badmatch, :error}`. Electric logs `Removing shape
"…" due to abnormal shutdown`, `Materializer down for a dependency`, 80–90 ×
`Materializer shape invalidated`, and removes the shapes concerned. Nothing
is lost and nothing wrong is delivered: the shapes are gone, not wrong.

**Effect on clients:** the next request for a removed shape gets `409` with
a new `electric-handle` and a `must-refetch` message (verified against the
dev service on 2026-12-02 with a handle removed in a crash);
`@electric-sql/client` 1.5.28 resets the stream and fetches the snapshot
again, and Electric builds the shape anew on demand. Users see a short
background sync, `startSyncing` deliberately keeps the boot closed
meanwhile (its `is409` branch).

**What we do:** nothing in this repo — there is no version to move to. The
installed image is `electricsql/electric:latest` (1.8.1, September 2026),
the same in dev and production, no newer release exists and
`materializer.ex` has not changed upstream since September. Worth a report
too. In dev, the e2e specs that revoke access while shapes are live
(map-scope, sync-shape-change, directory-entry-access) cause such bursts:
the ones in Electric's dev log are expected, not a regression.

**Not the same thing:** a `404` from `/v1/shape`. The client treats only a
409 as a refetch; on a 404 the stream errors, `startSyncing` logs it, and
the requests come again with the handle they have — right as long as the
shape still exists. Seen once, in dev only, on 2026-12-02
16:41:42–16:43:22: Electric 1.8.1 answered `404 Not found` to a rolling set
of shape requests, fresh ones included, while other shapes got `200` at the
same instant, and logged nothing. The same requests returned `200`
afterwards; not reproduced since.

# 23 The Desktop Companions' Sign-In

## What it is

A desktop companion — the local PostGIS database of
[local-postgis-sync-proposal.md](proposals/local-postgis-sync-proposal.md), phase B's
second part — signs a user in through the browser and holds a credential of
its own. The auth server gained one small flow for it: an authorization code
with PKCE (S256) and state over loopback (RFC 8252, §7.3), and no client
secret. The access token is the one the browser's requests carry
(`signPostgrestToken`, an hour): nothing changes for PostgREST, Electric or
the shapes.

Decided with the owner: where the desktop has no secure place, the companion
is signed in for the session only, and says so in its window; signing out
keeps the local database — its removal comes with part 3.

How to run the companion: [companion/README.md](companion/README.md), "The
shell".

## Where things live

| Piece | Where |
| --- | --- |
| The table | `auth_desktop_devices` (`04_createTables.sql`) — one row per companion, with the hash of its credential; a row begins as a sign-in waiting to be completed |
| The trigger | `revoke_desktop_devices_on_password_change` (`07_triggers.sql`) — a password that changes ends the account's companions, as it ends its sessions |
| The flow | `backend/auth/desktopSignInCore.mjs` — the paths, the consent page, the credential; no Express and no driver, so the tests run it against PGlite |
| The wiring | `backend/auth/desktopSignIn.mjs` — Express router at `/auth/desktop`, its limits; mounted in `backend/auth/server.mjs` before better-auth's catch-all |
| Mirrored | both files to `backend-dev/auth/` by `npm run sync-sql` (named in `scripts/sync-sql.mjs`) |
| The hand-over | `src/modules/whereNext.ts` — used by `src/components/Auth/index.tsx`, and since 7 December 2026 by `Sso.tsx` for the address a provider's round trip ends at (`addressOfNext`) |
| The settings card | `src/formsAndLists/settings/DesktopCompanions.tsx`, `src/modules/desktopCompanions.ts`; its words are `settings.desktopCompanions.*` |
| The vault | `companion/src/main/vault.ts`, `companion/src/main/identity.ts` |
| The model | `src/models/public/AuthDesktopDevices.ts` (generated) |

## The flow

- `GET /auth/desktop/authorize` takes `client_id=ps-companion`, a loopback
  `redirect_uri` (`http://127.0.0.1:<port>/callback`, or `[::1]`; any port),
  a `state`, a `code_challenge` with `code_challenge_method=S256`, and a
  `device_name` of at most 60 characters. Signed out: 302 to
  `<app>/auth?redirect=<this address>` — the app takes the browser back
  after its sign-in, and to the auth server's origin only. Signed in: a
  pending row, with the code hashed and good for sixty seconds, and the
  consent page.
- `POST /auth/desktop/authorize` is the form's answer. Allow: 302 to the
  `redirect_uri` with `code` and `state`. Cancel: 302 with
  `error=access_denied`. While the sign-in is open, allowing again gives the
  same code; once the code is exchanged, nothing.
- `POST /auth/desktop/token`: `authorization_code` with the verifier makes the
  code the hour's token and the device credential; `refresh_token` makes the
  credential a new token and a **new credential**, the one before staying
  good for ten minutes — a companion that dies between issuing and storing
  asks again with it. Ninety days without a use: `invalid_grant`. Both
  answers carry `user`, so the companion learns of a renamed account.
- `POST /auth/desktop/revoke`, with the credential; it is idempotent.
- `GET /auth/desktop/devices` and `POST /auth/desktop/devices/:id/revoke` are
  the app's settings': the session's companions, and ending one; `Origin`
  has to be trusted.
- Where the table is missing: 503 `NOT_CONFIGURED`, said in the log once.

## Two things a real browser taught

Both were found by running the real shell with a real Chromium, after the
tests on requests made by hand had passed. **A page the auth server serves
is seen in a real browser before a change to it is called done.**

- **A page with `Referrer-Policy: no-referrer` gets `Origin: null` for a
  form's POST.** The consent's guard took that for a page of another site,
  and answered 403 to every browser. The pages send
  `strict-origin-when-cross-origin` now — the browser's own default, said —
  and the guard reads `Sec-Fetch-Site` where the browser sends it (every
  browser since 2023, and no page can bend it), and the origin only where it
  sends none (`isSameSite`).
- **Chromium holds a form to `form-action` on the way back, too.** The
  consent's answer is a redirect to the companion, which is another origin;
  under `form-action 'self'` Chromium blocked it. The consent page's policy
  names the one loopback this sign-in asked for beside itself:
  `form-action 'self' http://127.0.0.1:<port>` (`pagePolicy`).
- **With a provider, the way back was this app's origin in front of the auth
  server's address.** `Sso.tsx` built `callbackURL` as
  `window.location.origin + redirectTo`: right for a page of the app, wrong
  for the hand-over — `https://promote-species.apphttps://auth…`, which
  better-auth refuses with `Invalid callbackURL` (403). The password
  sign-in passed `redirectTo` as it was, and the shell's check plays the
  browser's part below the app's page: neither saw it. The owner did, on
  7 December 2026, on a Mac — signed out of the app in that browser, and
  Google's button. Since, both buttons take `addressOfNext(whereNext(…))`:
  seen failing and passing in a real Chromium on the dev stack, and by
  request against the dev auth server — 403 before, Google's address after.
- Behind both stands the page's own secret: the code is in its form, and a
  page of another site cannot know it.

## Rules for changes

- **The table is the auth server's alone.** `app_user` is granted its share
  of every new table (`00_roles.sql`), and `31_rolePolicies.sql` withdraws
  it from every `auth_*` table on a fresh build only. A row written through
  PostgREST would be a credential its writer knows — for any account. The
  auth server withdraws the grant at its start, and the trigger function's
  public execute with it (`closeDesktopDevicesToApi`): that is what a
  database gets whose table was applied by hand.
- A new file of `backend/auth` reaches the dev stack only once
  `scripts/sync-sql.mjs` names it.
- The agent never sees the credential. It asks the main process for the
  session and for tokens over the channel (`session`, `token`), and keeps
  the hour's token only.

## Production

The init scripts do not run on the existing volume. Apply by hand as
`postgres`, **before the auth image that reads the table is deployed**, and
**in one transaction**. Before, because the new image finds the table at its
start: the sign-in answers from the first moment, and nothing is logged as
missing. In one transaction, because the table's default grant is withdrawn
in the same transaction that makes the table — not from the moment the new
image starts:

1. The block `auth_desktop_devices` of `backend/db/init/04_createTables.sql`,
   as it is: the table, its four indexes, its comment.
2. The block `desktop companions` at the end of `backend/db/init/07_triggers.sql`,
   as it is: the function, and its trigger on `auth_accounts`.
3. What `06_triggersUpdatedAt.sql` gives a table made in the init's course —
   its loop ran before this table was, and the flow does not maintain
   `updated_at` itself:

   ```sql
   CREATE TRIGGER update_auth_desktop_devices_updated_at
   BEFORE UPDATE ON public.auth_desktop_devices
   FOR EACH ROW
   EXECUTE FUNCTION update_updated_at_column();
   ```

4. What `99_closePublicFunctions.sql` gives a function made before it — it
   runs last of the init files, and a database initialised earlier has not
   run it:

   ```sql
   REVOKE EXECUTE ON FUNCTION public.revoke_desktop_devices_on_password_change() FROM PUBLIC;
   ```

5. What `31_rolePolicies.sql` gives every `auth_*` table:

   ```sql
   REVOKE ALL ON TABLE public.auth_desktop_devices FROM app_user;
   NOTIFY pgrst, 'reload schema';
   ```

Put into one file and applied with `psql -X -v ON_ERROR_STOP=1 -1`, as the
policies are (chapter 19). To check what it came to: `\d auth_desktop_devices`
lists the `updated_at` trigger; through the API, as a signed-in user,
`GET /auth_desktop_devices` is refused with `42501`, and
`POST /rpc/revoke_desktop_devices_on_password_change` is not found. Caddy
passes the browser's `Host` through (`backend/caddy/Caddyfile`), so the
consent's guard holds behind it.

The same file ran on the dev database first, and was applied to production on
5 December 2026: once, in one transaction, before the auth image that reads
the table was deployed. Checked there after the deploys by reading the
database: five indexes, the `updated_at` trigger, the trigger on
`auth_accounts`, the table granted to `postgres` alone, the function closed
to `app_user` and to PUBLIC (`has_function_privilege`), no row, the accounts
untouched. Through the API it was not tried: that takes an account.

Found on production after the first deploy, and fixed the same day: behind
Caddy two of its baseline headers arrived twice on the sign-in's pages —
`X-Content-Type-Options` and `Referrer-Policy`, which the pages send
themselves. Caddy defers both since (`?`, `backend/caddy/Caddyfile`): set
only where the answer carries none.

## Dev stack

- Rebuild the auth server with `docker compose up -d --build --no-deps auth`
  (chapter 18).
- The consent page is at `http://localhost:3003/auth/desktop/authorize`; the
  app is handed back to `http://localhost:5176`.

## Verified with

- Unit: `tests/desktopSignIn.test.ts` (35 — the whole flow on the real
  schema in PGlite, request by request, the shape of a real browser's answer
  included), `tests/whereNext.test.ts`, `tests/desktopCompanions.test.ts`,
  and `tests/companionParity.test.ts` (the bridge's calls — ten then,
  thirteen since part 3).
- E2e: `e2e/desktopCompanions.spec.ts` — a signed-in user sees a companion
  and ends it from the settings.
- The shell: `cd companion && npm run test:desktop`, six runs at the time,
  eight since part 3 (companion/README.md, "Tests").
- Real: the built shell, started as a user starts it, and a real Chromium
  where the default browser opens — 22 checks — and QGIS's run-through
  through that agent (the proposal, §12, "State of phase B"). Firefox and
  Safari were not run.
- Real, since 7 December 2026: the app's sign-in page in a real Chromium
  with a companion's sign-in waiting at the auth server. Google's and
  Microsoft's buttons hand the auth server its own address (200, and the
  browser goes on to the provider's page); the same check, before the fix,
  `Invalid callbackURL`. The same on production with 0.1.200, the web app
  deployed the same day. What follows the provider's page is the owner's
  hand.
- Production, on 5 December 2026, after the deploys — without an account:
  health; the companions' list answered 401; a signed-out browser was sent
  to the app's sign-in with the way back; the page that says no, in German;
  behind Caddy the page's own policy and its referrer policy, each once; a
  credential nobody has was refused with `invalid_grant` — 503 would say the
  table is not there — and revoke answered 200 to it. Each of Caddy's four
  baseline headers arrived once on seven answers: health, the auth server's
  JSON, its page, its redirect (no body, a `no-referrer` of its own),
  PostgREST, Electric and the OGC service. A headless Chromium showed the
  released app's sign-in page (0.1.199) without an error.

# 24 Allotment Or react-resizable-panels For The Panes (Decision, 2026-12-05)

**Decision: the panes stay with allotment.** The nav tree, the data and
the map are the panes of one horizontal `<Allotment>`
([Main.tsx](src/components/LayoutProtected/Main.tsx)). Moving them to
[react-resizable-panels](https://github.com/bvaughn/react-resizable-panels)
was weighed and put off: nothing hurts under allotment, and the one thing
the other library adds that this app lacks is a splitter a keyboard can
use. Move when that is wanted, or when the panes are to collapse or keep
their widths over a reload — the layout and its two style files, see
below. Until then there is no reason to.

## What the layout stands on

- **Which panes there are** is url state, `?panes=` (chapter 12), read
  through `usePaneVisibility`. On mobile one pane remains, so the
  splitter is a desktop thing.
- **A toggle keeps the others mounted.** Allotment adds and removes a
  pane without unmounting the rest, so the nav tree and the form keep
  their state. On its own it splits evenly when a pane is added and hands
  a removed pane's width to its neighbour; the layout effect in
  `Main.tsx` applies the default layout of the new pane set instead, in
  the same commit — the tree takes a third when it is one of two.
- **Its DOM is reached from the styles.** The sash is restyled by
  overriding its classes in
  [Main.module.css](src/components/LayoutProtected/Main.module.css);
  printing — `@media print` in [style.css](src/style.css) — hides the
  tree and the map and gives the data pane the page's width, through
  Allotment's `.split-view-view` and `.sash-container`. The e2e specs
  find the panes by the app's own classes, `.allotment-tree` and
  `.allotment-data`.

## The two, read on 5 December 2026

| | allotment 1.20.6 | react-resizable-panels 4.27.1 |
| --- | --- | --- |
| Releases in the year before | 2 | 101 |
| Open issues, open pull requests | 60, 21 — one maintainer | 0, 1 |
| Breaking changes | none: 1.x since 2021 | v1 in December 2023, v4 since December 2025 |
| Runtime dependencies | 6 | none |
| Size, minified and gzipped, React apart | 9.7 KB | 17.2 KB — `Group`, `Panel` and `Separator` only; 51 KB with its grid and its tabbed workspace |
| Stylesheet | 6 KB, imported and overridden with `!important` | none: the separator takes `className` and `style`, and `data-separator` carries its state |
| Splitter by keyboard | no — a `div` with pointer listeners: no tab stop, no ARIA | yes — a focusable `role="separator"` with its ARIA values; the arrow keys and Home/End resize, Enter collapses and expands |

The sizes are a measurement, not a figure from either project: each
library bundled on its own with rolldown 1.2.19, minified, `gzip -9`,
`react` left out.

## What a move would give

- **A splitter a keyboard can use.** The toolbar switches the panes; a
  keyboard user cannot size them. That is the one thing in the layout
  out of their reach today.
- **A library that is looked after**, and six dependencies fewer.
- **The sash as an ordinary element**, with its class on `<Separator>`
  and no stylesheet to override.
- **What allotment has no answer for**, should the panes want it:
  collapsible panes, a layout that survives a reload (`defaultLayout`,
  `onLayoutChanged`), sizes in px, `%` or `rem`.

## What a move would cost

- **An API that moves.** Version 4 renamed `PanelGroup` to `Group` and
  the resize handle to `Separator`, and removed `autoSaveId`, `order`
  and the `onCollapse` and `onExpand` callbacks; version 3 made the
  package ESM-only. An upgrade is now and then a small port — the exact
  version stays pinned, as now.
- **7.5 KB more, gzipped.**
- **Another shape for `Main.tsx`.** Every pane is a `<Panel id="…">`, a
  `<Separator>` is rendered next to whichever panes are visible (the
  pattern its own release notes show for conditional panels), and the
  layout is percentages by id — `setLayout({ tree: 33, data: 67 })` —
  where `resize(…)` takes pixels today.
- **Printing, verified again.** The print rules name Allotment's
  classes; they are rewritten against `[data-panel]` and
  `[data-separator]`, and tried in a print preview.
- **One thing to try first.** What becomes of the widths when a panel is
  added or removed is not written down. The group renders its children
  in place, so the others should stay mounted: try a toggle before
  anything is moved. The layout effect stays under either library —
  that Allotment hands a removed pane's width to its neighbour is an
  open request on it ("Preserve user sizes when adding/removing panes").

The move was not tried in the app. This is read from both projects'
published code, types, release notes and issue lists.

# 25 The File Preview's Document Viewer (Decisions, 2026-12-05 to 2026-12-07)

**Decision, 6 December 2026: the preview runs on the continuation.**
`@cyntler/react-doc-viewer` is abandoned — its README says work has stopped,
and an advisory on it has waited for a fix since May — so the viewer moved
to [@jdominguezg89/react-doc-viewer](https://github.com/jdominguezg89/react-doc-viewer),
kept by one person. CSV, HTML and video preview again, which they had not
since 23 November.

**Decision, 6 December 2026: Office files go to Microsoft's online viewer.**
`MSDocRenderer` is on the list, as it was before 23 November: an Office file
opens in an iframe of `view.officeapps.live.com`, which receives the file's
public URL and renders it. That is online only, and the file goes to
Microsoft — the owner weighed it and chose it over a download link.
`config.msdoc.enabled` set to false in `index.tsx` is the way back, and
nothing else needs to change.

**Decision, 7 December 2026: a note says so.** Above an Office file's
preview, a message bar says which service shows the document, that it
receives the file's URL and fetches the file, and that this works online
only — in the four languages.

**Decision, 5 December 2026: File Viewer is watched, not adopted.**
[File Viewer](https://github.com/flyfish-dev/file-viewer) — Office, PDF
and many more formats rendered in the browser, with no server and no third
party — was weighed and put off. Two things decide a move, and neither is
known: how the young project develops (three months from its first release
to its second major version), and whether Office files that open offline are
a need the users have. Move when one of them is answered (the last section).

## What the preview shows

`FilePreview`
([filePreview/index.tsx](src/formsAndLists/filePreview/index.tsx)) shows
images and PDFs itself — native elements, a PDF on the device as an object
url when offline (chapter 13) — and gives the rest to the document viewer
for the mime types `isReactDocViewable` names: CSV, HTML, text, Markdown,
audio, video and the Office types. The viewer loads on demand
([Viewer.tsx](src/formsAndLists/filePreview/Viewer.tsx); its chunk, 58 KB
minified and 20 KB gzipped, is in the precache).

**The list the app passes replaces the library's own renderers.**
`pluginRenderers` is the whole list; the built-ins are not added to it. With
the custom renderers for Markdown and audio (23 November 2026) the app began
passing `[markdownRenderer, audioRenderer]` — the library's text renderer
joined three days later, for this reason, and nothing else did. Until then
the library's defaults had been active.

| File                                 | Since 6 December 2026                                  | 23 November 2026 to 5 December 2026                                     |
| ------------------------------------ | ------------------------------------------------------ | ----------------------------------------------------------------------- |
| Text, Markdown                       | rendered                                               | rendered                                                                |
| CSV, HTML, video                     | a table, an iframe and a `<video>`, all in the browser | "No renderer for file type: …", and a download link — on production too |
| DOCX, DOC, ODT, XLS, XLSX, PPT, PPTX | Microsoft's online viewer, as before 23 November       | the same message and link                                               |

An Office file goes to Microsoft's online viewer, the library's way of
showing Office files: the file's public URL is handed to Microsoft, which
fetches and renders it. So it works online only, a file marked offline no
better than any other, and nothing leaves the browser but the URL. That was
so before 23 November 2026 and is again. A note above the preview says so.

## Rules for changes

- **A format previews only with both:** its mime type in the allowlist of
  `index.tsx` and a renderer for it on the list in `Viewer.tsx`. A new
  format needs both, and a line in
  [file-preview.spec.ts](e2e/file-preview.spec.ts).
- **Text goes through the app's own renderer** ([renderers.tsx](src/formsAndLists/filePreview/renderers.tsx)),
  as a string, which React escapes. The library's own text renderer hands
  the file data to React unchecked — the advisory on its predecessor — and
  stays off the list; nothing in the package is patched.
- **The viewer's root carries `styles.docViewer`;** the viewer scrolls in
  one place of its own and gives each renderer the width of that scroll
  area. A renderer is as tall as its content unless it stretches itself,
  and the renderer's padding is its own.
- **What stretches needs `styles.docViewerArea`:** an Office document — an
  iframe, with no height of its own — and the audio control, which is
  centred in the area. Embedded in a page, no ancestor of the preview has a
  height, and sized by its content an Office document was 150px, an
  iframe's default, from 6 to 7 December 2026. The area is a flex item and
  takes what the white area has left, its floor of 60vh included. The
  other formats keep `styles.object`, sized by their content: a video
  keeps its shape, and a long document grows the page.
- **A rule of the app's on a renderer carries the viewer's root in its
  selector** (`.docViewer .audio`): the library lines its renderers up at
  the start with a rule of equal weight, and in the build its stylesheet
  follows the app's — in the dev server it is the other way round. Of
  equal weight, the audio rule lost in the build from 23 November 2026 to
  7 December 2026: the control sat at the top there.
- **In the precache:** the viewer's chunk. Out of it: the library's PDF
  engine, a chunk of its own (653 KB), and its two decoders — the app shows
  no PDF through the viewer (`precacheIgnores` in
  [vite.config.ts](vite.config.ts)).
- **Files marked offline** are fetched by the viewer like any other fetch of
  a controlled page: the worker's `offline-files` route answers them
  ([sw.ts](src/sw.ts)). A file that cannot be fetched shows the viewer's
  error state, not an endless spinner.
- **Office files are Microsoft's to show:** the renderer on the list is the
  library's and has no code of the app's. So an Office file needs a public
  URL and the network, and Microsoft gets the URL and fetches the file. The
  way back to a download link is `msdoc: { enabled: false }` in the `config`
  `index.tsx` passes — the library's switch, meant for private URLs. The
  note is shown for the mime types of `officeMimetypes`
  ([mimetypes.ts](src/formsAndLists/filePreview/mimetypes.ts)), which the
  allowlist spreads.

## The library and its continuation

|                                         | @cyntler/react-doc-viewer 1.17.1                                                                                                                                             | @jdominguezg89/react-doc-viewer 2.0.7                                                                                                                                                          |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| State                                   | README: "I am stopping work on this library"; last release 24 September 2025, no commit since                                                                                | a continuation by one person, announced on the original as [issue 321](https://github.com/cyntler/react-doc-viewer/issues/321) on 5 October 2026; 2.0.0 to 2.0.7 since, the last on 2 December |
| Use                                     | 482 stars, 1.09 million downloads in 30 days                                                                                                                                 | 1 star, 0 forks, 658 downloads in 30 days                                                                                                                                                      |
| Advisory                                | [GHSA-fvhg-p4hf-79x3](https://github.com/advisories/GHSA-fvhg-p4hf-79x3), medium, since 20 May 2026, no fixed version: the text renderer passes file data to React unchecked | none filed; the text renderer is the same code                                                                                                                                                 |
| Runtime dependencies                    | papaparse, react-pdf 9, styled-components, mustache, ajv, core-js                                                                                                            | papaparse, react-pdf 11, pdfjs-dist                                                                                                                                                            |
| `npm audit` of its tree                 | an advisory in the ajv it declares and never imports                                                                                                                         | none                                                                                                                                                                                           |
| Size, minified and gzipped, React apart | 599 KB, 185 KB — 499 KB, 152 KB of it one chunk with the PDF engine inside                                                                                                   | 703 KB, 213 KB — 42 KB, 15 KB for everything but PDF; the PDF engine 644 KB, 192 KB in a chunk of its own                                                                                      |
| React, modules                          | 17 and up, CommonJS and ESM                                                                                                                                                  | React 19 only, ESM only                                                                                                                                                                        |

Read on 5 December 2026. The sizes are a measurement, not a figure from
either project: each bundled on its own with rolldown 1.2.19, minified,
`gzip -9`, `react` left out.

**What the move gave** (its [migration guide](https://github.com/jdominguezg89/react-doc-viewer/blob/main/MIGRATION.md)
and its published code said so, and the app confirmed it):

- **Nearly a drop-in.** The package name changed in four files; the
  stylesheet path (`dist/index.css`), the element ids and the `theme` prop
  stayed, and so did `documents`, `config`, `pluginRenderers`,
  `textFileLoader` and `DocRenderer`. React 19 and ESM are what the app has,
  and on Vite 8 the PDF worker needs nothing.
- **A smaller viewer.** Its chunk went from 490 KB to 58 KB minified; the
  PDF engine left it. The precache stands at 21.08 MB.
- **Two things fewer to carry.** The `ajv` override went with the package,
  and with the app's own text renderer the patch script went too (it wrapped
  the old library's text renderer in `String()` after every install).
- **What the preview gained:** HTML in a fully sandboxed iframe
  (`sandbox=""`, `srcdoc`; before `allow-same-origin`), an error state
  instead of an endless spinner, text decoded from the byte-order mark, and
  video streamed instead of downloaded first.
- **What it did not give:** a preview of Office files in the browser.
  Microsoft's viewer shows them, as before (the decision above).
- **The risk is what it was:** one person. The difference is a package that
  is small, current and clean to audit, pinned exactly.

## File Viewer, read on 5 December 2026

`@file-viewer/react` 3.3.7: Apache-2.0 (the CAD part is AGPL-3.0 and not
needed; the `.ppt` runtime is published as a build, its source private).
The repository dates from 18 May 2026, the packages from 20 June: 72
releases of the core since, a second major (3.0) on 27 August, the last
release on 26 November and the last commit on 4 December. 3,242 stars; about
90% of the commits are one person's, behind a company with paid support.
React below 20 and Vite below 9 are in its peer ranges.

|                                                                          | Measured                                                                                                                                                       |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shell, for any preview                                                   | 584 KB minified, 160 KB gzipped — about 450 KB of it UI text in seven languages                                                                                |
| Per format, on top                                                       | Word 250 KB, 90 KB · spreadsheet 160 KB, 55 KB · PPTX 130 KB, 45 KB · legacy PPT 300 KB, 100 KB · text 180 KB, 65 KB · audio and video 75 KB, 25 KB            |
| Worker files, served same-origin, fetched when a file of that type opens | DOCX 760 KB · spreadsheet 775 KB, for files over 1 MB · PPTX 484 KB · PPT 2.3 MB                                                                               |
| `npm audit` of its tree                                                  | 11 high — one DOMPurify advisory ([GHSA-hrxw-jjj6-2g2j](https://github.com/advisories/GHSA-hrxw-jjj6-2g2j), 3 December 2026) in a mode the viewer does not use |

Same measurement as above, for the shell and each format on its own.

**What a move would give**

- **Office files in the browser, offline included, and no third party.**
- **A viewer that is looked after:** light, dark and system theme, Shadow
  DOM, a `File` or `ArrayBuffer` taken directly — the offline cache can hand
  a file over — and the toolbar switched off by option.
- **More formats when wanted:** RTF, ODS, archives, mail.

**What a move would cost**

- **Size.** Today the viewer is one chunk of 58 KB; then a larger shell
  comes first and each format on top, and the worker files are the service
  worker's to cache — a route in [sw.ts](src/sw.ts), as for the cold chunks,
  under `check-precache-closure`.
- **Work in the PWA, more than in React.** The worker files must be
  same-origin under `/file-viewer/` (the project's Vite plugin copies them),
  and Netlify must serve them.
- **A young project:** a renamed package scope, two majors in three months,
  breaking changes on the way.
- **Defaults from elsewhere.** Text that is not UTF-8 is read as GB18030
  unless `text.fallbackEncoding` is set; there is no French or Italian UI
  text; Markdown goes through `marked` and DOMPurify — raw HTML allowed,
  sanitized — where the app's renderer shows it as text.
- **Fidelity with real files is unverified.** The project says so itself:
  Word is a continuous flow by default, PPT leans on the host's fonts.
  Microsoft's viewer is page-accurate.

**How a move would look:** lean, and for Office only. `@file-viewer/react`
with `renderer-word`, `renderer-spreadsheet` and `renderer-pptx` — not
`preset-office`, which adds PDF, OFD, iWork, Hangul and WordPerfect; the
legacy `.ppt` renderer only if it is worth 2.3 MB. Images, PDFs, Markdown,
audio, video, text, HTML and CSV stay as they are.

## When to look again

- Users need Office files offline, or object to their going to Microsoft.
- File Viewer's pace settles and the advisory is behind it.

Either starts with a time-boxed trial of the lean install on real project
files, online and offline, and a look at the precache.

## Verified with

- **[file-preview.spec.ts](e2e/file-preview.spec.ts) on 7 December 2026: 3
  of 3 against the production build** (`PS_E2E_BUILT_APP=1`, the way
  [marker-symbols.spec.ts](e2e/marker-symbols.spec.ts) runs) **and 2 of 3
  against the dev server** — the third is skipped there, it needs the
  worker. Every format on the list renders, the audio control is centred
  in its area, and CSV and HTML marked offline render from the device
  through the worker's route. Seen in screenshots too: text, a long text,
  Markdown, CSV, HTML, video, audio.
- **An Office file in Microsoft's viewer.** In the spec: the iframe's
  `src` carries the file's URL, no request of the browser fetches the
  file, the note is above the document and more than 300px of document
  follow it, and Microsoft's page — answered with a stand-in — shows, also
  against the build with the worker controlling the page. And once for
  real, in the built app: a public sample DOCX from calibre-ebook.com,
  rendered by Microsoft's viewer. The worker does not answer the foreign
  iframe with the app shell, so [sw.ts](src/sw.ts) needed nothing.
- **The note in the four languages**, each seen in a browser set to its
  language. Placing it found two things, both older than it and both fixed
  with it: embedded in a page, an Office document had been 150px tall
  since the day before — the screenshot of the real viewer was read as
  showing a document area — and in the build the audio renderer had never
  stretched.
- **The spec waits for a fresh account's first sync** (120 seconds, as the
  other specs do) and removes the account of its run. Its first run against
  the dev server failed for want of that wait: the page still said
  "Building local database" after the default 15 seconds.
- **A dev server that was running across the swap answered 504** for the
  new package for about an hour — it had begun to pre-bundle it while
  `npm install` removed the old one under it — and served it again without
  a restart. Should it persist, the remedy is the one for the sync library
  (CLAUDE.md, "Catching Up After a Pull"): clear `node_modules/.vite`,
  restart.
- **`e2e/service-worker.spec.ts`, 3 of 3, and `npm run verify`.**

File Viewer was not tried in the app. This is read from its published code,
types, docs and issue lists.

# 26 Code Signing Of The Companion's Installers (Decisions, 2026-12-15 to 2026-12-21)

**Decision, 21 December 2026: signing for Windows waits.** The installer
for Windows stays unsigned until the app has launched and the companion is
in regular use. When it is time, the likely certificate is Certum's
commercial one, in the cloud: Gabriel Software is not "registered", as the
owner puts it, and Microsoft's Artifact Signing — the cheapest and the
easiest of the routes read below — validates organisations, and individuals
only in the United States and Canada. Nothing is bought and nothing is wired
into the workflow before then.

## What it is

The installers come from
[companion-installers.yml](.github/workflows/companion-installers.yml); how,
is in [companion/README.md](companion/README.md), "Installers".

- **macOS:** signed with the owner's Developer ID certificate, notarized by
  Apple and stapled — the app and the image — since `companion-v0.1.12`
  (20 December 2026), so that Gatekeeper opens it. The certificate was
  issued that day and **expires on 19 January 2028**: a release after that
  day is not made until it and the two signing secrets are renewed.
- **Windows:** unsigned. SmartScreen shows its "unrecognised app"; under
  **More info** a user chooses **Run anyway**. On Windows 11, Smart App
  Control blocks an unsigned file that has no reputation.
- **Linux:** the packages are not signed.

What users are told is on the docs page
[code-signing-policy](docs/docsMd/code-signing-policy_en.md) and on the
installation page, in the four languages.

## How it came about

- **15 December 2026, the owner:** Windows stays unsigned for now.
  Certum's open-source certificate is for software that is not distributed
  commercially, and the app is a paid service; the SignPath Foundation
  declined the application that day, and its step left the workflow
  (`7f0974633`).
- **20 December 2026:** macOS is signed. The owner joined the Apple
  Developer Program and App Store Connect; the certificate, the
  notarization key and the workflow's two hooks are the companion's
  README's to describe.
- **21 December 2026, the owner:** the decision above, after the routes
  below were read.

## The routes, read on 21 December 2026

- **Microsoft Artifact Signing** (formerly Trusted Signing) — from $9.99
  a month. It takes an Azure subscription and a validation of an
  organisation: a legal entity with a business identifier, a website and
  two mailboxes on its domain, documents of the last twelve months, and a
  person verified by ID; 1 to 30 business days. Windows shows a warning,
  with the publisher's name, until reputation has built.
- **Certum, code signing in the cloud** — from €209 a year, and Certum's
  validation. The same warning.
- **SSL.com, a certificate and its cloud signing** — about $309 a year, and
  SSL.com's validation. The same warning.
- **A certificate on a USB token** — about $200 a year, and the token:
  signing on Windows, by hand, at every release. The same warning.
- **An EV certificate** — from about $350 a year. The same warning: EV no
  longer bypasses SmartScreen.
- **The Microsoft Store** — a free registration, an MSIX package, the
  Store's review, and updates through the Store. No warning.

Microsoft's $9.99 are from its own documentation, and so is what the
validation needs. The other figures are a research helper's reading of the
providers' and resellers' pages that day; none was re-read.

## What no certificate buys

The warning does not go with the signature. Microsoft's page *SmartScreen
reputation for Windows app developers* (17 August 2026) says that a signed
app "is flagged as unrecognized until reputation accumulates", which "can
take several weeks and hundreds of clean installs"; that "EV certificates
no longer bypass SmartScreen"; and that the simplest way to avoid the
warnings is the Microsoft Store. What signing does buy: the publisher's
name in the dialog; a reputation that a new version can inherit, where an
unsigned file starts from nothing with every release; and an answer to
Smart App Control.

## What the repository would need

- **For Microsoft's service**, electron-builder 26.18 signs by itself:
  `win.azureSignOptions` in
  [electron-builder.yml](companion/build/electron-builder.yml) names the
  account, the certificate profile and the publisher. It signs in the
  order that is right — the app's executable, the uninstaller, the
  installer —, with a trusted timestamp, and measures the installer for
  `latest.yml` afterwards. It takes a tenant, a client id and a client
  secret from the environment.
- **For a certificate of a certificate authority**, `signtoolOptions` takes
  one from the Windows certificate store or from a file, and `sign` a
  script of one's own. How Certum's cloud certificate is reached from a
  build is not researched. The two blocks exclude each other: where both
  are, the service wins.
- **Either way**: the secrets under names of their own and a step that
  hands them on, as the Apple ones are; `-c.forceCodeSigning=true` on a
  tag; a read-back of the signature by PowerShell's
  `Get-AuthenticodeSignature`, written to `signed-windows.txt`, which the
  release notes already read; and the texts that say "not signed":
  [packaging.test.ts](companion/test/packaging.test.ts), the two docs
  pages in the four languages, CLAUDE.md and the companion's README.

## When to look again

When the app has launched and the companion is in regular use — the owner's
word. Then: whether Certum's validation accepts a business that is not
entered in the commercial register, and what its certificate costs by then;
whether Microsoft's service takes individuals from Switzerland by then
([its quickstart](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart));
and whether the Microsoft Store is worth a second channel, as the one route
without a warning.

## Sources

- Microsoft, [Quickstart: Set up Artifact Signing](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart):
  who may use it, what the validation needs, how long it takes. Read on
  21 December 2026.
- Microsoft, [SmartScreen reputation for Windows app developers](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation):
  what each kind of certificate shows at first. Read on 21 December 2026.
- Certum's shop, SSL.com's product pages and resellers' comparisons: the
  prices, read by a research helper that day.
- The build tool's configuration schema (app-builder-lib 26.18.0):
  `azureSignOptions`, `signtoolOptions`, `sign`.

No certificate was bought and no installer for Windows was signed. The
routes are read from the pages above.
