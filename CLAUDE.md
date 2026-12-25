# CLAUDE.md

This file provides guidance to AI coding agents (Claude Code and others, via AGENTS.md) when working with code in this repository.

## Project Overview

**arten-fördern.app** — A collaborative platform for nature conservation experts to manage rare/endangered species and habitats. Inspired by apflora.ch.

**Tech Stack:** TypeScript, React 19, TanStack Router/Query, PostgreSQL, ElectricSQL, PGlite (in-browser), Fluent UI

---

## Common Commands

### Development

```bash
npm run dev           # Start Vite dev server + Caddy proxy (localhost:5176)
npm run dev-host      # Expose dev server to network
npm run build         # Production build → frontend/dist
npm run preview       # Preview production build
npm run deploy        # Deploy: bump patch version + date, push main, update production branch (Netlify deploys production)
npm run deploy minor  # Same with a minor bump (or: major)
npm run deploy-backend  # Trigger the Deploy backend GitHub Actions workflow (see Deployment)
npm run fetchBackup -- --restore  # Restore drill: newest production backup, decrypted on the notebook and restored into a scratch database (see Nightly backups)
```

### Code Quality

```bash
npm run lint          # ESLint (max 0 warnings allowed)
npm run format        # Prettier formatting
```

### Testing

```bash
npm run verify       # lint + unit tests + sync-sql + i18n checks — run before claiming any task done
npm test             # Unit tests only (vitest) — no backend needed: loads the real SQL schema into in-memory PGlite
npm run test:e2e     # Playwright e2e — requires the dev stack running and Caddy installed; starts `npm run dev` itself if missing
```

- Unit tests (`tests/`) never touch Docker — `tests/helpers/createTestDb.ts` boots PGlite with the real schema and provides reader/writer/designer/outsider fixtures
- The desktop companion's own tests are the exception to the root install: `cd companion && npm install && npm run verify` (both type-checks + the build of its Electron shell + `companion/test/`). The tests that tie it to the app, `tests/companionParity.test.ts`, run with the others
- The workflows' actions are at their Node 24 majors — `actions/checkout@v7`, `setup-node@v7`, `upload-artifact@v7`, `download-artifact@v8`, since 21 December 2026 — in all three files of `.github/workflows/`: at v4 they were built for Node 20, which GitHub's runners force onto Node 24, warning on every job. `companion/test/packaging.test.ts` refuses a Node 20 major of the four in any workflow of the directory. A new major is a change like any other: read its notes against what the workflows pass it
- E2e specs (`e2e/`) provision their own users and roles against the dev stack via `e2e/helpers.ts` (`ensureUser`, `grantRoles`, `ensureProjectFixture`, `login`)
- `E2E_EMAIL` / `E2E_PASSWORD` env vars override the account a spec uses (each spec has its own default)
- The charts spec runs on `apflora_migrated`: `npm run apflora:import:migrated` seeds it (requires the local apf2 dump; the import restarts the electric container to drop stale shape snapshots). Without that project the spec skips

### Testing sync as an agent

- `e2e/offline-sync.spec.ts` is THE sync test: it provisions its own user, edits a place while the
  browser is offline, asserts the edit reconciles to Postgres via ElectricSQL, and survives a
  reload. Run it alone: `npx playwright test e2e/offline-sync.spec.ts` (dev stack must be up; the
  web server starts itself if missing). Don't write your own sync check from scratch — if this spec
  is green, Electric → PGlite sync works.
- `e2e/sync-shape-change.spec.ts` is THE test for a changed shape: a browser of its own syncs
  with a narrower column list for `checks`, loads the real one, and the column arrives while the
  check's files stay. Change a column list, `clearForRefetch` or the sync's apply → run it alone:
  `npx playwright test e2e/sync-shape-change.spec.ts`.
- `e2e/offline-maps.spec.ts` is THE test for offline maps, and the only one that runs the
  IndexedDB store (Node has none; the unit tests use the in-memory double). Change the store,
  the download engine or the tile layer → run it alone:
  `npx playwright test e2e/offline-maps.spec.ts`. `e2e/offline-maps-wms.spec.ts` is the WMS
  layer's and `e2e/offline-maps-wfs.spec.ts` the WFS layer's, each with its server routed in
  the page (the WFS one answers in LV95 and is read back through `window.__pglite_db__`).
  The specs find tiles by `data-tile-url`, never
  by `src` — tiles are shown from object URLs (dev-documentation.md §20).
- The dev server's file watcher has missed an edit once: a spec kept testing a stale module. If a
  change you know you made does not show in e2e, check what the server serves
  (`curl http://localhost:5176/src/<file>`), then `touch` the file.
- Playwright drives headless Chromium with `ignoreHTTPSErrors: true` — no Caddy CA / browser
  certificate setup is needed for e2e. Trusting Caddy's root CA manually (chrome://settings) is
  only for opening the app in a real desktop browser.
- Don't run two e2e suites at once — they share the dev database and fixtures, and concurrent
  runs used to wipe each other's trace artifacts (passing tests failing with
  `browserContext.close: ENOENT`). Each run now gets its own `test-results/run-*` outputDir and a
  lock in `test-results/.run-lock` makes a second run fail fast with a clear message
  (`PS_E2E_ALLOW_CONCURRENT=1` overrides). If a run fails with that ENOENT again, check for a
  concurrent `playwright`/`test-server` process before debugging the app.

### Database & Types

```bash
npm run models:generate      # Generate TypeScript types from PostgreSQL schema (Kanel)
npm run sync-sql             # Mirror SQL files from backend/db/init/ → backend-dev, src/sql and companion/src/shared
npm run sync-sql:check       # Verify SQL files are in sync (pre-commit hook)
```

### Documentation

```bash
npm run docs:build    # Build docs from docsMd/ + docsHtml/ → docs/docs/
npm run i18n:extract  # Extract react-intl strings
npm run i18n:punctuation:check  # Check i18n punctuation consistency
```

### One-time Setup

Prerequisites: Node 26 (see `.nvmrc`), Docker, and the `caddy` binary on PATH.

```bash
nvm install                                     # install and select the Node major from .nvmrc
npm install                                     # also patches node_modules (see devRemarks in package.json)
npm run hooks:install                           # git pre-commit hooks (sync-sql + i18n checks)
cp backend-dev/.env.example backend-dev/.env    # dev-stack env, local-only values
cd backend-dev && docker compose up -d --build  # db, postgrest, electric, auth — first build takes a while
npm run dev                                     # app on http://localhost:5176
```

A fresh clone has no `11b_seedApfloraExampleData.sql` — it is git-ignored (unpublished apf2 data) —
and a database built without it is half-built. Generate it before the first
`docker compose up -d --build`: [A from-scratch build needs the local `11b` seed](#catching-up-after-a-pull).

### Catching Up After a Pull

Run this when returning to the project (e.g. on the notebook) after pulling changes:

```bash
nvm use                                        # select the same Node major as CI
npm install                                    # also re-applies the node_modules patches (postinstall)
diff backend-dev/.env.example backend-dev/.env # add any new vars to your local .env (it is gitignored)
cd backend-dev && docker compose up -d --build # rebuild/restart the dev backend
npm run verify                                 # lint + unit tests + sync-sql + i18n checks — no backend needed
npm run dev                                    # app on http://localhost:5176
```

Depending on what the pull changed:

- **`backend/db/init/` changed**: the docker entrypoint runs init scripts only on an empty volume —
  rebuild the dev database from scratch with `cd backend-dev && docker compose down -v && docker
  compose up -d --build`. This wipes dev data. With the local `11b` seed in place (see below) the
  init chain seeds `apflora_example` with Abies alba, as on production; add the private project you
  test in with `npm run apflora:import:migrated` (requires the local apf2 dump; `--remove` deletes
  it again, `APF2_JSON` seeds another extract).
- **`backend-dev/db/Dockerfile` bumps `PARTMAN_VERSION` (pg_partman)**: `docker compose up -d
  --build` brings the new worker, but the init scripts do not run on an existing volume, so update
  the extension once: `docker exec ps_db psql -U postgres -d ps -c "ALTER EXTENSION pg_partman
  UPDATE"`. Until then the partition-maintenance worker logs a version warning per partition set
  and run.
- **After a dev-database rebuild**: reset the local browser client too — log out (logout wipes the
  local synced data) and back in (`test@test.ch` / `test-test-2026`). Smaller schema changes heal
  themselves on the next load (`src/components/SqlInitializer.tsx`).
- **`@playwright/test` bumped** and you plan to run e2e: `npx playwright install`.
- **`companion/package-lock.json` changed** and you work on the desktop companion: `cd companion && npm ci` (its postinstall re-applies the sync patch to its `node_modules`).
- **`scripts/patch-pglite-sync.mjs` changed, or `@electric-sql/pglite-sync` bumped**: re-apply the
  patch where it runs — in the root `node scripts/patch-pglite-sync.mjs` (`npm install` does it
  too), in the companion `cd companion && npm ci`. Then `rm -rf node_modules/.vite` and restart the
  dev server: it pre-bundles the library into that directory and keeps the copy it loaded in
  memory, so pages go on running the old library (a production build reads `node_modules` fresh).
- Generated files (`src/sql/`, `src/models/`, `docs/docs/`, `src/routeTree.gen.ts`) are committed or
  auto-generated on dev — nothing to regenerate. `npm run hooks:install` is one-time per clone (the
  git config persists) — not needed again.

**A from-scratch build needs the local `11b` seed.**
`backend-dev/db/init/11b_seedApfloraExampleData.sql` is git-ignored (unpublished apf2 data) and
exists only where it was generated. `11c_seedApfloraCharts.sql` references a unit that only it
seeds, so without it the init stops at `11c`: the entrypoint exits, `restart: always` brings `ps_db`
back on the half-built database ("Skipping initialization"), the healthcheck passes, and the app
fails on the first column, policy or function the files from `11c` on would have made — a shape
answering 400, "The following columns are not found on the table". `docker logs ps_db` shows it:
the last `running /docker-entrypoint-initdb.d/…` line is `11c`, and `select count(*) from
pg_policies` is 0. Generate the seed before the rebuild:

```bash
APF2_SCOPE='single:Abies alba Mill.' APF2_OUT="$PWD/seed-data/apflora/apf2-abies.json" npm run apflora:extract
npm run apflora:generate # apf2-abies.json -> backend/db/init/11b_seedApfloraExampleData.sql
npm run sync-sql         # -> backend-dev/db/init/, which the dev image is built from
```

The dump (`../apf2/backend-dev/db/apflora.backup`, or `APF2_DUMP`) is in archive format 1.16: the
`pg_restore` on PATH must be PostgreSQL 17 or newer (`pg_restore --version`). A database built
without the seed need not be wiped: generate it, then run the files from `11b` on in the order of
`docker exec ps_db ls /docker-entrypoint-initdb.d/`, each as the entrypoint does —
`docker exec ps_db psql -v ON_ERROR_STOP=1 --username postgres --no-psqlrc --dbname ps -f <file>`
(`11b` copied in, the rest from that directory) — and recreate the Electric container without its
state volume (`scripts/recreate-electric.mjs`).

---

## Deployment

**apflora species on the public backend (applies to agents and operators):** apf2 species other than the public test species **Abies alba** are confidential, including their observations, coordinates, reports and history. Production protects them with roles, not by absence: they may live in its database, but only the owner account (`alex.barbalex@gmail.com`) may see them. Every other account, the shared preview login included, sees Abies alba only. Do not copy the dev auth bootstrap into production.

The owner's plan, one step at a time — a later step starts only on the owner's explicit request:

1. Two projects — done. `apflora_example` holds Abies alba only and is the preview login's project, which it designs so testers can try the designer features. `apflora_migrated` holds the three test species — Abies alba, Aldrovanda vesiculosa and Pulsatilla vulgaris — for the owner's own testing with real data.
2. All apf2 species in `apflora_migrated`, owner account only, to find out how the app performs.
3. The apflora migration: a few dozen Artverantwortliche get accounts in `apflora_migrated`, and every species gets roles so that each user sees what they need and no more.

What holds through all of them:

- **Only the owner's role reaches every species.** A general role (`own`, `design`, `read-all`, `write-all`) reaches everything below its level, private species included. Every other account gets rows on the Abies alba subtree of `apflora_example` only: a specific project role plus explicit subproject and place roles. The shared preview login is such an account and never an owner: `grantPreviewUserAccess` (`backend/auth/server.mjs`) writes its subproject and place rows for that subtree only, and those rows are all it syncs. `apflora_migrated` has a single directory row, the owner's, and its account is theirs.
- **No path may lead from another account to a private species.**
  - _Reads and writes._ The database enforces the roles for everything that reaches it as `app_user` (`backend/db/init/31_rolePolicies.sql`, see User Roles & Permissions): a row is readable only with the role rows the sync shapes require, and writable only inside the write scope. `deploy-backend.sh` refuses a database the file has not been applied to.
  - _Designer rights._ A project designer may manage the members of every subproject and place of its project (`user_can_manage_subproject_roles`, `12_writePermissionTriggers.sql`), and that reaches every species in the project. So private species never go into the project the preview login designs: design rights end at the project.
  - _A tripwire._ `deploy-backend.sh` also refuses to deploy while `apflora_migrated` lists anyone but its account owner. Step 3 starts by loosening that on purpose.
- **The database allowlist guards the example project.** `backend/db/public-preview-scope.sql` lets `apflora_example` hold only allowlisted species — today Abies alba alone — and rejects any other subproject and its history; `deploy-backend.sh` refuses to deploy unless the constraints are live. Admitting a species to it means adding its subproject id in the init file and in the live database, nothing wider. `apflora_migrated` has no allowlist: roles alone keep it private, and it holds what the owner last asked to seed.
- **Seeding `apflora_migrated`.** `backend/db/generate_apflora_example_sql.mjs` has two targets (`APF2_PROJECT`): `example`, the default and the init seed, and `migrated`, which is private. `apflora_migrated` keeps apf2's row ids as they are — it is where the real migration lands one day — while `apflora_example` derives its ids from them: a species lives in both projects, primary keys are global, and the example project's ids may change. That is why the allowlist, the preview login's grant, `16_propagateSeededRoles.sql` and `e2e/charts.spec.ts` name the example project's derived ids. The private seed gives the project its own taxonomy, the example project's charts and report design, and the owner's roles, and resolves the owner's account from `APF2_OWNER_EMAIL` when the seed runs. On the dev stack: `npm run apflora:import:migrated` (`--remove` deletes the project again, `APF2_JSON` seeds another extract). On production: generate to a file outside the init directories, pipe it to `psql` inside `ps_db` in one transaction, then recreate the Electric container without its state volume — after a seed ran under `electric.syncing`, shapes keep serving their old snapshots. Never commit a dump or seed; the JSON files and `seed-data/apflora/apf2-migrated.sql` stay local-only, and the generator refuses an output path inside an init directory.
- **Re-applying a private seed resets the species it contains** wherever the seed replaces rows: actions, subproject reports, goals, observations and the historized versions go back to the apf2 data. Places, checks, check taxa, check and action reports, charts, fields and the report design are left alone. So add species with a seed generated for the new species only (`APF2_JSON`). Never run the dev import/reset script (`scripts/import-apflora.mjs`) against production: it resets `apflora_example` and wipes the public Abies data and every role on it.
- **The from-scratch init stays Abies-only.** `apflora_migrated` is not part of it: it lives only in the production database and is gone after a `--from-scratch` rebuild — generate and apply its seed again when the owner asks. A rebuild also leaves the owner without roles on the demo and example projects (the seeds create none): restore them with the owner statements of `scripts/import-apflora.mjs`.

The private production `11b` seed stays on the server, excluded from rsync. To prepare a replacement, extract **only** `APF2_SCOPE='single:Abies alba Mill.'` to a separate private JSON file. Run `backend/db/generate_apflora_example_sql.mjs` with `APF2_PUBLIC_PREVIEW=1`, that file as `APF2_JSON`, and a separate temporary `APF2_SQL` output (not a dev init directory). The public mode rejects mixed input and omits copied report prose. Review the scope, rehearse a fresh build, then pin the reviewed artifact in `backend/db/public-preview.sha256` before installing it on the server. Never update the pin just to get a failing build through; it changes only with a deliberate change of the seed, as when the example project's ids became derived. Existing volumes must be checked separately: a new image does **not** sanitize a live database. For suspected exposure, contain public access, preserve a restricted backup, and verify live rows, child/history records, grants and fresh sync results before reopening. Previously downloaded offline data or exports cannot be remotely recalled.

For agent-driven releases, use the [release skill](.github/skills/release/SKILL.md) to scope the commit, select the deployment target, and verify what went live.

- **Frontend:** `npm run deploy` (from main, see Common Commands) — bumps the version, pushes main, updates the `production` branch; Netlify builds and deploys it. Nothing else to do.
- **Backend:** `npm run deploy-backend` — triggers the _Deploy backend_ GitHub Actions workflow, which runs the committed `deploy-backend.sh` over SSH (VM address and keys live in repo secrets, or the gitignored `.deploy-backend.env` for local runs; the address never enters this public repo). Deploys committed `main` only — run `./deploy-backend.sh` locally to ship uncommitted `backend/` changes. The production DB is experimental and is rebuilt from scratch rather than migrated (see dev-documentation.md §15 for when this changes). `--from-scratch` (wipes the DB) is owner-only, interactive, over SSH — agents must never run it; since the nightly backup it also refuses while the database is not backed up (Nightly backups, below). When that deploy bumps `PARTMAN_VERSION` in `backend/db/Dockerfile`, run `docker exec ps_db psql -U postgres -d ps -c "ALTER EXTENSION pg_partman UPDATE"` on the server once, right after it: the init scripts do not run on an existing volume, and until the database catches up the partition-maintenance worker logs a version warning per partition set and run (dev-documentation.md, "Deploying to an existing database").

### Nightly backups

Ported from apf2, ae3 and vermehrung on 22 December 2026, where it has run nightly since November (the reasoning is dev-documentation.md §16, the decisions behind its details §11). Cron on the VM (23:00, root) runs `/root/backup/backup.sh` (the deployed `backend/db/host-backup.sh`) → `backend/db/backup.sh` inside the `ps_db` container:

1. Catalog-generated data fingerprint (per `public` base table the row count plus an order-independent sum of row hashes; `error_report`, `auth_desktop_devices` and `spatial_ref_sys` excluded — the first two change without project data changing, and stay in every dump) — an unchanged fingerprint means no dump.
2. Meta bundle: tar of `pg_dumpall --globals-only` (roles with passwords) + the compose `.env` (mounted read-only at `/backup-env/.env`), age-encrypted as `<timestamp>_ps.meta.age` — a lost VM restores self-contained. Uploaded first, as it is small and a dead Nextcloud fails the run before the dump is built.
3. `pg_dump -Fc -Z9 ps` → age-encrypted as `<timestamp>_ps.backup.age` — the plaintext never leaves the container.
4. Both uploaded with rclone to the project's `sik` folder in Nextcloud (`nextcloud:Gabriel Software/projekte/promote species/sik`), from where the owner's other backups take them on; only after success are `last.*.age` and the fingerprint replaced in the `sik_data` volume.
5. `backend/db/prune-backups.sh` prunes the folder server-side to 7 daily + 4 weekly (newest per ISO week) + 12 monthly (newest per month) + the oldest backup per calendar year forever. Deleted files land in the Nextcloud trash; `--dry-run` previews.

- **Encryption:** the same age keypair as apf2's and vermehrung's backups — one key to print, one to keep. Only the public key is committed (in `backup.sh`); the private key lives on the notebook (`~/.config/age/keys.txt`) plus Vaultwarden and a printout, and if it is lost the encrypted backups are cryptographically garbage. The VM holds no private key: a compromised VM must not decrypt the off-site copies.
- **Dead-man's switch:** the wrapper pings healthchecks.io after every run — the plain URL on success (a fingerprint skip counts as success), `/fail` on error, and silence within the check's period (24h + 1h grace) alerts too. The URL lives in `/root/backup/healthcheck.env` on the VM (mode 600), never in this repository.
- **Restore drill:** `npm run fetchBackup` runs the backup on the VM, downloads the newest file and decrypts it with the notebook's key — every fetch is proof that the key still opens current backups. `npm run fetchBackup -- --restore` (the double dash passes the flag through npm) also restores the dump into a scratch database of the dev stack's Postgres — through the `ps_db` container's own `pg_restore` and `psql`, as the notebook's may be older than the archive — counts every table of `public`, and drops the database again on every path, so no copy of production stays on the notebook. The VM's address comes from the gitignored `.deploy-backend.env`. A disaster restore on the VM — with the meta bundle's globals and its copy of the `.env` — is not rehearsed yet; §16 of dev-documentation.md names the fire drill for it.
- **On the VM, outside a deploy:** `/root/backup/backup.sh` is a symlink to the deployed copy of `host-backup.sh` (`/root/ps/db/host-backup.sh`), so a deploy keeps the wrapper current; `/root/backup/rclone.conf` (the Nextcloud remote, named `nextcloud` — apf2's since 23 December 2026, at the owner's word: one login for both VMs, to be changed for both or neither) and `/root/backup/healthcheck.env` (ps's own check) are the owner's, by hand; and the cron line `0 23 * * * /root/backup/backup.sh >> /root/backup/backup.log 2>&1`. The container-side scripts deploy with the database image. The compose file mounts `/root/backup/rclone.conf` and `/root/ps/.env` into `ps_db`, so both have to exist as files before a deploy — a missing one becomes an empty directory. An empty `rclone.conf` placeholder is fine: until the remote is configured every run fails cleanly at its first upload and leaves nothing behind.
- **The destructive deploy:** `--from-scratch` refuses while the database's fingerprint differs from the last uploaded one — while something in it is not in Nextcloud. Run the backup by hand first, or pass `--allow-no-backup`.

---

## Architecture

### Database-First Design

- **Source of Truth:** `backend/db/init/` — Edit SQL files ONLY here
- **Auto-synced mirrors:** `backend-dev/db/init/` and `src/sql/` (via `sync-sql`)
- **Type generation:** Kanel reads PostgreSQL schema and generates TypeScript types to `src/models/`
- **Runtime:** ElectricSQL syncs PostgREST → PGlite (in-browser PostgreSQL)

### Key Directories

| Path                 | Purpose                                                     |
| -------------------- | ----------------------------------------------------------- |
| `src/components/`    | React components (Auth, Map, Forms, Tree, etc.)             |
| `src/routes/`        | TanStack Router configuration and route components          |
| `src/formsAndLists/` | CRUD forms/lists for each domain entity                     |
| `src/modules/`       | Core business logic, utilities, sync orchestration          |
| `src/models/`        | **Generated** TypeScript types from database (DO NOT edit)  |
| `src/i18n/`          | Internationalization files (de, en, fr, it)                 |
| `src/sql/`           | **Auto-synced** SQL files from backend (DO NOT edit)        |
| `backend/db/init/`   | **SQL source of truth** — edit here, run `sync-sql`         |
| `backend-dev/`       | Development backend (auth, GBIF, docker-compose)            |
| `companion/`         | The desktop companion — own package: the agent and its Electron shell, reaching the app through `companion/src/shared/` only |
| `docs/`              | Documentation system (sources in `docsMd/` and `docsHtml/`) |

### Data Flow

1. **PostgreSQL** → PostgREST API → **ElectricSQL** → **PGlite** (browser)
2. Role-based sync filters in `src/modules/startSyncing.ts` control what data reaches the client
3. Optimistic updates queue locally, sync via ElectricSQL on reconnection
4. JWT Bearer tokens authorize both PostgREST writes and ElectricSQL subscriptions

---

## Important Constraints

### SQL Files — Single Source of Truth

- **Edit ONLY:** `backend/db/init/` and shared generator files in `backend/db/`
- **NEVER edit:** `backend-dev/db/init/`, `src/sql/`, `companion/src/shared/` (these are auto-synced)
- Pre-commit hook runs `sync-sql:check` — will block commits if drift detected
- After editing SQL, run `npm run sync-sql` before committing

### Desktop companion

`companion/` is the desktop companion ([local-postgis-sync-proposal.md](proposals/local-postgis-sync-proposal.md), §12–§13): a local PostGIS database (PGlite) set up like the browser's, synced with the signed-in user's shapes, served on loopback for a GIS, with `gis` views through which geometry edits go to `import_own_geometries`. Phase A, the headless agent, is complete; phase B has the Electron shell around it (`src/main/`, `src/renderer/`), the desktop sign-in, made in the browser, — its third part — the window that says what the companion is for, lists the edits one by one and shows and removes the local data, and — its fourth part — the installers: a deb and an rpm, a dmg and an exe — the dmg signed, notarized by Apple and stapled since `companion-v0.1.12`, the others unsigned. A script and a checkout's shell speak to the dev stack, an installed companion to production. ArcGIS Pro has not been tried (the guide for whoever does: `companion/testing/`). Phase C's companion side is released, as `companion-v0.1.4`: "update needed" where the server refuses a shape, the report for support, the waiting edits kept in a file and brought back, and the start with the computer; the working set (`src/agent/workingSet.ts`) and the docs page with the home page's tile are released with `companion-v0.1.5` — the first regular release, by the owner's word of the same day, since which the installers' workflow publishes regular releases —, and the server's narrowing of the download (proposal, §8) is not built, by the owner's word: the download is fast enough; what a topos manager needs is fewer of a project's subprojects in the GIS.

- **An own package, not a workspace:** it pins the same PGlite and Electric versions as the root, and its postinstall runs `scripts/patch-pglite-sync.mjs` on its own `node_modules` (the script takes the directory to patch)
- **It reaches the app through `companion/src/shared/` only** — generated copies, never edited by hand, nor reformatted: they have to stay byte-identical to the app's, so name the files you change when you run Prettier, never `companion/src`. `npm run sync-sql` mirrors the shape definitions, the whole of `src/sql/` and the sync modules there. A shared file imports nothing but shared files and types, and the agent imports nothing from outside `companion/src` (ESLint, on the import path as written)
- **The agent's files are erasable TypeScript only** — no parameter properties, no enums, no namespaces: the agent runs unbundled under Electron's Node (24.23), which strips types and transforms nothing else, while the unit suite runs on Node 26, which accepts them. A parameter property in `src/agent/localData.ts` passed 284 unit tests, and the agent the shell started died at parse time, five times over. ESLint names the line for `src/agent/**`; `companion/test/agentUnderElectron.test.ts` runs the entry under Electron's binary — the shared files, the app's, included. Neither `npm run verify` on Node 26 nor the suite under Electron's Node sees it: Vitest transforms what it loads
- **The shell holds the same line, and tighter** (`src/main/` is Electron's main process, `src/renderer/` the window): the main process holds no database — no database or sync package, and from the agent only `protocol.ts` and `caddy.ts`; the window has no Node and no Electron, imports React and nothing else, and takes from the main process values only from `state.ts` and `bridge.ts`. A new call the window may make is one more channel in `bridge.ts`, answered in `ipc.ts` and exposed in `preload.ts` — nothing else reaches the window; nineteen today. ESLint holds it, and `tests/companionParity.test.ts` on the text, the list of channels with it. Two links lead out of the window — to the tester's guide, in the repository, and to the repository's releases where a newer companion exists — and only by address: the main process hands the desktop's browser what `src/main/outside.ts` knows for either, and denies every window the page would open (`src/main/window.ts`; the parity test holds the handler on the text). The main process names the data directory (`PS_DATA_DIR`, else `companion/data` in a checkout, and the system's place for a user's data in an installed companion: `src/main/installation.ts`) and hands it to the agent on every start: what the directory holds is read and removed by the agent alone — the running one over the channel (`src/agent/overview.ts`), or one run started for it where none serves (`src/agent/localData.ts`, `src/main/dataRemoval.ts`) — never by a database call from the main process. **The start with the computer is the platform's switch** (`src/main/startUp.ts`), offered by an installed companion alone: on Linux an entry of the freedesktop autostart specification, `ps-gis-companion.desktop` under `$XDG_CONFIG_HOME/autostart`; elsewhere the app's login item, as Electron keeps it. **Never write the owner's entry:** every shell the check starts gets an `XDG_CONFIG_HOME` of its own (`startShell`), and a run by hand sets it too — and, for a packaged companion, `XDG_DATA_HOME` beside it, for that one keeps its data where the desktop's variable says (`src/main/installation.ts`) unless `PS_DATA_DIR` names a directory
- **The sign-in is the user's, made in the browser** (proposal, §8; the server's side is `backend/auth/desktopSignIn.mjs`). The main process is the vault: it keeps the companion's device credential encrypted with Electron's `safeStorage` (`src/main/vault.ts`, `src/main/identity.ts`) — or, where Linux has no secret service, for the session only, which the window says — and the agent never sees it: it asks for the session and for the hour's token over the channel (`protocol.ts`, `control.ts`). The data directory belongs to one account (`src/agent/ownership.ts`): a companion signed in as someone else refuses it and wipes nothing — the window names whose data it is and offers to remove it, asked about. `PS_EMAIL`/`PS_PASSWORD` are the script's only (`npm start`); the shell signs in in the browser
- **The companion speaks German, English, French and Italian — the desktop's language, said once per process, and nothing else decides one.** `src/main/state.ts` holds it: `speak`, called by `index.ts` once Electron is ready — `PS_LANGUAGE`, else `app.getLocale()` — and by the window from `navigator.language` at once, then from `app.language` with every view (`CompanionView`, `bridge.ts`). No setting in the window, so the bridge keeps its nineteen calls. The window's words are the English of `src/renderer/texts.ts` — the source and the fallback — and `texts.de.ts`, `texts.fr.ts`, `texts.it.ts` typed against it in full: a word missing or mistyped does not compile; `texts` is a binding that follows the language, read as each card renders. The badge and its reasons, the tray's menu and tooltip, and every notice the main process writes itself are four-language tables picked by `inLanguage`. The words are the app's own where it has them (`src/i18n/`), it says *du*, *tu*, *tu* as the app does, and the QGIS steps name QGIS's own labels, read off its translations (3.40). Not translated, shown as they come: the agent's output and messages, the server's refusals. The five pages the browser is shown after the sign-in follow the browser (`Accept-Language`), as the consent page does. Every test is English unless it speaks another: end such a test with `speak('en')`. The desktop suite starts every shell with `PS_LANGUAGE=en` in `startShell`, whatever the desktop speaks — except its German and its French run
- **The `gis` layers are one per project, subproject and place level**, named as the app names them — `apflora_migrated_abies_alba_mill_populations_points`, `apflora_migrated_abies_alba_mill_population_actions_points` — so that a GIS user recognises their data; they exist only where rows are, and a rename in the app renames them. **Which of them the GIS is offered is the working set** — a project's chosen subprojects (`ps_gis.reduced_projects`, `ps_gis.chosen_subprojects`, read through `ps_gis.in_working_set`; `src/agent/workingSet.ts`): a project is whole — every subproject offered, as every companion without the working set offered them — until it is reduced, and a layer no subproject carries is nobody's to choose. The choice lives in the database with the data, and a round reads it in the word it compares first, so it never depends on who wrote it: the window's picker through the channel (`chooseSubprojects` — the write and a round in one transaction) or a GIS client writing the two tables. A round that only dropped views rebuilds the column list (`gis.field_columns`). The window's picker is given an empty list in the click that opens it, never in the effect that asks for the fresh one — left, it kept the draft of the time before under a fresh list (found by the shell's check). The rule for the names lives once, in SQL (`ps_gis.layer`, `companion/src/agent/sql/gis-schema.sql`), cut to what each view's own ending leaves of PostgreSQL's 63 characters: `src/agent/fieldViews.ts` makes the views by what it says and adds nothing but `_2` where two read alike, and `ps_gis.gis_layers` is the registry — which view holds what, and the name it has. **Scale:** with a layer per subproject there are many views (the 586 species of `apflora_migrated` make more than a thousand), and the agent asks for the views on every round, every two seconds — so a round is skipped while `ps_gis.field_views_state` says nothing the views depend on changed, and whatever reads the catalog at that scale goes to the system catalogs, not `information_schema` (a list through it took a quarter of a minute). Nothing else names a layer: the window lists those the overview carries (`src/agent/overview.ts`), and `scripts/qgis-check.py` and `scripts/qgis-browser-check.py` read them from the catalog. **The layers read three views of `ps_gis`** — `places_current`, `actions_current`, `checks_current`, a synced row next to its edit —, and the schema file is applied over the database as it is on every start: a new column of one of them goes **last**, for `CREATE OR REPLACE VIEW` adds a column at the end and refuses any other change; the three are made through `ps_gis.replace_view`, which makes a view anew only where its columns would change, with the layers that read it. Companion 0.1.2 put a column in the middle and did not start on a database 0.1.1 had made — every check before that release ran on an empty data directory. **Before a companion release, open a database the release before made:** `companion/test/gis.test.ts` holds the shapes of 0.1.1 and of 0.1.2, and a run by hand starts the earlier release's agent from a worktree at its tag on a directory of a script's, then the new one on the same directory — never on the owner's
- **Change any of these → `npm run sync-sql`, then `npx vitest run tests/companionParity.test.ts`** (it also runs in `npm test`): a shape's column list (`backend/auth/shapeDefinitions.mjs`), a file of `src/sql/` or the browser's first-run order (`SqlInitializer.tsx`), `syncShapes.ts`, `syncStages.ts`, `syncRefetch.ts`, `syncMoveOuts.ts`, `mapColumns.ts`, `import_own_geometries`, `sync_scope` (the server's answer of the user's scope, which the reconciliations read), or the PGlite and Electric versions. The test fails by name: a view reading a column a shape withholds, an editable table the geometry import does not accept, a drifted version, a first-run list out of step with the browser's
- **The gate** (`companion/src/agent/gate.ts`) keeps the agent's transactions and the GIS clients' apart, and does so through the internals of `@electric-sql/pglite-socket`. Bump that package → `companion/test/gate.test.ts` has to pass, with real connections
- **The shell's own check** (`cd companion && npm run test:desktop`) is Playwright on the real, built Electron app: it needs the dev stack and a desktop — the sync proxy included (`npm run caddy:proxy`), which nothing starts for the check —, it asks the stack before anything starts and does not start where an address does not answer (`companion/test/desktop/setup.ts`: without the proxy every agent stays at "Syncing — 0 of 7 stages"), it opens the window there, and plays the browser's part in the sign-in with requests. It builds first, so it never runs a stale `dist/`. On a Linux whose Chromium sandbox cannot start, run it with `PS_DESKTOP_NO_SANDBOX=1`. Playwright gives Electron no key store (`--password-store=basic`); the check asks for the desktop's own through `PS_PASSWORD_STORE` (`src/main/index.ts`), and skips the test that keeps a sign-in where there is none. `PS_DESKTOP_EXECUTABLE=<path>` runs the same checks on a packaged companion instead — the shell's check hands it the dev stack's four addresses, and the run of the switch for the start with the computer needs one. Nothing of the desktop's own is touched: every shell gets its `XDG_CONFIG_HOME` (`startShell`), so that the switch writes its autostart entry under a directory of the run, and the check answers the two dialogs of the file of kept edits itself. **It may run beside the owner's running companion:** then the agent's default port is taken, and every agent a check starts takes a port of its own — a test reads the port of the window after an agent started anew, never the one of before (the run of the kept edits failed so once, with `ECONNREFUSED`)
- **An agent by hand is one of the script's own**: `node src/agent/main.ts --data-dir <a scratch directory> --port <a port of its own>` — never the defaults (`companion/data`, port 55432), for the owner's own agent and data are read-only, and `scripts/qgis-check.py` and `qgis-browser-check.py` take `--port` for that reason; nor an installed companion's data directory. Against the dev stack the agent **starts itself again as a child**, to load the sync proxy's certificate (`src/agent/main.ts`, `caddy.ts`; the shell hands it `NODE_EXTRA_CA_CERTS` instead — `src/main/index.ts`): the PID a script holds is the parent's, which only waits, so SIGTERM to it leaves the agent on its port. End the child (`pgrep -P <pid>`): it shuts down on SIGTERM within a second and logs "shutting down", and the parent follows. Look at the list of processes at the end of a run, whatever the script. **A by-hand start of a packaged or published companion names the dev stack's four addresses** — `PS_AUTH_URL=http://localhost:3003 PS_ELECTRIC_URL=https://localhost:3001/v1/shape PS_POSTGREST_URL=http://localhost:3002 PS_APP_ORIGIN=http://localhost:5176` —, for a published one speaks to production by default, and `XDG_CONFIG_HOME` and `XDG_DATA_HOME` on scratch, so that neither its entry nor its data is the owner's
- **A 403 from the sync service is one thing:** the server's shape check refused a request (`authorizeShapeRequest`, `backend/auth/shapeDefinitions.mjs`) — a companion out of step with the server. The agent ends the attempt for good and says one line; the window says **Update needed** (`src/agent/sync.ts`, `refusalOf`; `src/main/state.ts`, `refusedWhy`); nothing is tried again, and the waiting edits stay. Every other error is counted by its kind and tried again as before. So when the shape check or a shape's `where` changes, companions in the field end at "Update needed", not in a loop — release the companion with the server, or keep the old clause in the definition's `legacyWheres` for a transition (dev-documentation.md, "A shape's `where`")
- **The report for support holds no token and no position** (`src/main/diagnostics.ts`): versions, states, counts, cursors and the log's end, masked — never a row, a geometry or a credential. Keep it so whatever is added: `companion/test/main/diagnostics.test.ts` carries a token and a geometry in every field it can reach
- **A file of kept edits is read strictly** (`src/agent/keptEdits.ts`): table, row id, base and geometry are checked before anything reaches the database — PostGIS reads a broken GeoJSON without a word, and letters for coordinates become a point at 0 0. What is read waits again as pending; what is not is counted and left out. There is no `workspace` in what the companion syncs: the outbox is the local work
- **The installers** (`cd companion && npm run dist`) come from `companion/build/electron-builder.yml`, and `companion/test/packaging.test.ts` pins its decisions and the workflow's on the text. **The agent ships as its files** — `src/agent`, `src/shared` and their packages beside the shell's build — so the asar stays off: the Node the agent runs under reads none. One name on every desktop: `desktopName` in `companion/package.json`, the Linux executable and the desktop entry are `ps-gis-companion`, as is the class the window asks for (`app.setDesktopName`, `src/main/index.ts`). The installers are named the same in every release, with no version in the name — a guide links to `releases/latest/download/<file>`. **An installed companion differs from a checkout in three things** (`src/main/installation.ts`, `update.ts`): it speaks to the app at the web application's own four addresses — which `tests/companionParity.test.ts` holds to the web application's text, since the companion may not import it —, it keeps its database in the system's place for a user's data (on Windows the local one, never the roaming profile's), and it asks the repository's releases for a newer companion; the window says so with a line and a link, and nothing is installed from the app. The `PS_AUTH_URL`, `PS_ELECTRIC_URL`, `PS_POSTGREST_URL`, `PS_APP_ORIGIN` and `PS_DATA_DIR` variables override all of them wherever it runs. **A release is a pushed tag `companion-v<version>`**, with the version `companion/package.json` names — `.github/workflows/companion-installers.yml` makes a release of it — a regular one from `companion-v0.1.5` on, by the owner's decision of 8 December 2026, so that it counts as the latest and the docs page's download links reach it; the five before were pre-releases for the pilot —; a manual run builds trial installers and publishes nothing —, and it is the owner's call. **macOS installers are signed where the workflow's secrets are** — from `companion-v0.1.12`, of 20 December 2026, the first so released; one from before it is unsigned, and Gatekeeper's _Open Anyway_ is for those; the certificate expires on 19 January 2028, and a release after that day is not made until it and the two secrets are renewed —: electron-builder takes the identity from `CSC_LINK` and notarizes with an App Store Connect key, so a release with the identity is signed or not made. It finds that identity by itself, in the keychain it makes of `CSC_LINK` — so nothing turns its discovery off: with `CSC_IDENTITY_AUTO_DISCOVERY` false the first build with the secrets (20 December 2026) signed nothing and only warned —, it never staples, and it signs an image only when told to (`dmg.sign`): two hooks of ours finish it, `companion/build/notarization.mjs` — `afterPack` staples the ticket to the app before the dmg is made of it, and `afterAllArtifactBuild`, when the keychain is gone, has the signed image notarized by the same key and staples its ticket too. For Gatekeeper's assessor rejects an image that is not signed, notarized and stapled all three (20 December 2026), and the workflow reads the image back as it reads the app. electron-builder measures an image before its ticket is in it: the workflow writes `latest-mac.yml` anew (`scripts/refreshUpdateMetadata.mjs`), as a build by hand has to. The workflow's check of the hardened runtime asks the agent for no port — it writes one only once it is signed in —, but for its run as far as its sign-in, started by hand as the script. Windows installers stay unsigned for now, by the owner's decision of 15 December 2026: Certum's open-source certificate is for software that is not distributed commercially, and the app is a paid service. On 21 December 2026 the owner put signing for Windows off until the app has launched and the companion is in regular use; then most likely Certum's certificate in the cloud, for Gabriel Software is not a registered entity and Microsoft's Artifact Signing validates organisations (dev-documentation.md, chapter 26). The secrets are the owner's, set in the repository's settings and never in the repository. **No secret is handed to a tool under the variable the tool reads in a job's `env`:** a secret that does not exist is empty there, and a tool may take an empty value for a set one — electron-builder takes an empty `CSC_LINK` so, and the macOS build failed on the workflow's first trial run (15 December 2026). The secrets come under names of their own (`CSC_LINK_SECRET`, …), and a step hands them on where they are. Without the macOS secrets the installers are unsigned, and the release's notes say so. The code signing policy page (`docs/docsMd/code-signing-policy_*.md`) is linked from the home page's card _Open Source_.
- How to run it: [companion/README.md](companion/README.md)

### Type Generation

- `src/models/` is **generated** by Kanel from PostgreSQL schema
- Regenerate with `npm run models:generate` after schema changes
- Requires `KANEL_DATABASE_URL` or `DATABASE_URL` env var

### User Roles & Permissions

**Enum (`user_roles_enum`, low → high):** `read-specific < read-all < write-specific < write-all < design < own`
Conceptually: reader (`read-*`) < writer (`write-*`) < designer (`design`) < owner (`own`)

- **Owner** — Can set designer roles; auto-set on creation by triggers
- **Designer** — Can set writer/reader roles
- **Writer** — Can modify data
- **Reader** — Read-only

**Key Rules:**

- Roles cascade down hierarchy (project → subproject → place)
- Higher roles at lower levels extend downward; parent role required for sync
- Setting lower role at higher level nukes higher roles at lower levels (inform users!)
- Only triggers set owner roles; users cannot
- The database enforces the roles for everything that reaches it as `app_user`: writes by the write-permission triggers (the precise rules, the readable `42501`) and, as a second gate, by row-level policies; reads through PostgREST by row-level policies alone. Permission denied (42501) reverts client-side
- The database policies deliver the same rows the sync shapes do — keep the two together
- Root quality controls and exports (`qcs`, `exports`) have an owner: a row made through the app belongs to the creator's account (`account_id`; `enforce_account_owned_definition` in `12_writePermissionTriggers.sql`, said in advance by `checkWritePermission`), is exported with it and goes when it goes. Reading and assigning stay open — no policy, no `where`, so the shape check lets every installed companion through; a row without an account is the installation's. Their seed files run under `electric.syncing`, without which a fresh database does not build (dev-documentation.md, “Whose a root quality control or export is”)
- A browser's and a companion's database carry that column **without the key the server has** (`src/sql/accountOwned.sql`, client only): every user syncs every root quality control and export, and another user's account never arrives locally
- **A new column of a synced table reaches an existing local database only through the lists for a later run** — the existing-database branch of `SqlInitializer.tsx` and `setupSchema` in `companion/src/agent/database.ts`. `createTables.sql` runs on a first run only. A local foreign key must point at a row the user's shapes are certain to bring (as the `accounts` shape does for projects): the parked-rows guard holds a row back whose parent never comes and drops it, and where it does not know the key, the apply fails at commit and the sync stops for good. So: give the column its place in both lists, and test from the rows of the old schema, not from a fresh database (`tests/accountOwnedDefinitions.test.ts`). 0.1.214 shipped the column without that and could not make a root quality control or export on any existing browser database
- **Those two lists have two more readers, kept equal to them by tests:** the user data export embeds the first-run sources as the file's schema (`schemaSources` in `src/modules/userDump/exportUserSql.ts`), and the user data import runs the existing-database statements on the file's database before it reads a row (`upgradeSteps` in `src/modules/userDump/upgradeSteps.ts`). A new first-run source or later-run statement goes into `SqlInitializer.tsx` **and** the companion **and** the one list of these two it belongs to — `tests/userDump.test.ts` and `tests/userDumpImport.test.ts` fail when one is left out. An export is then imported as if the browser that wrote it had run every statement since (dev-documentation.md, “User data import (SQL file)”)
- **A rename of a synced table or column has three places**: the guarded rename in the heal (edited in `backend/db/init/`, mirrored into `src/sql/`), the list in `src/modules/schemaRenames.ts`, and the test that runs the heal and the queue's rebuild together (`tests/rebuildQueuedOperations.test.ts`). The queue outlives an app update, and an operation queued under the old name is rebuilt through that list before the queue's first send; old dumps are read through it too. Without an entry the server applies the update without the renamed column and answers `applied` — the edit is lost without a word. The companion needs none of it: its outbox holds geometries by table name. An operation the server refuses three times in a row with an error that waiting does not change leaves the queue, said once (dev-documentation.md, “Write Path: Queued Operations Across an App Update”)
- An import — a project dump's or a user data export's — never sends `validation_discussion` or the validation result (`VALIDATION_COLUMNS` in `src/modules/validationColumns.ts`): the server refuses a discussion on insert and sets the result anew (`rowValidation.sql`), so a draft that carried one would fail or be reset anyway. The records count as “to validate” again, and the user is told, with how many. The dump files keep the columns: a `psql` restore under `electric.syncing` keeps a validation. Other rows' history is not exported, by the owner's decision
- **A new project table goes into `scripts/project-dump-tables.mjs`**, parents before children: the project dump's export, snapshots and import all walk that list. `tests/projectDump.test.ts` fails by name when the schema has a project table the list lacks (one with a `project_id`, or under one through a single-column foreign key) or names one the schema no longer has — the list went without `table_views`, `field_groups`, `form_designs`, `tile_layers` and `vector_layer_publications` for weeks, and still named `table_views` `filtered_views` after its rename. Browser-only columns (`clientOnlyColumns.ts`) are never written to a dump: the server has none (dev-documentation.md, “Project dumps”)

**Implementation:**

- `backend/auth/shapeDefinitions.mjs` — the sync shapes: which rows Electric delivers to a user, and which columns. A shape with a column list delivers exactly those — a column of a synced table reaches the browsers only when it is in the list, in the same change (`npm run sync-sql` mirrors it); `tests/shapeScopeIntegrity.test.ts` fails, by name, on a column that is neither delivered nor on its short list of those left out on purpose (dev-documentation.md, "A shape's column list")
- `backend/db/init/12_writePermissionTriggers.sql` — Server-side write checks
- `backend/db/init/31_rolePolicies.sql` — Row-level security for `app_user`, the role PostgREST assumes for every signed-in user: `select_in_scope`, `insert_in_scope`, `update_in_scope`, `delete_in_scope` on every scoped table and on its `*_history` table
  - What they say: SELECT the rows the sync shape delivers, nesting included; INSERT, and the new row of an UPDATE, inside the write scope; UPDATE, and DELETE where a write-permission trigger refuses the rest, only rows in read scope, so the triggers still see the row and refuse it with their clear `42501`. DELETE is the write scope on the tables without such a trigger (`users`, `accounts`, `messages` and the child tables but `goal_reports`): there a member's delete of another user's row took the login and every project under the user's accounts along, and nothing refused it (22 December 2026). An existing database gets the new delete policies only by applying the file again, and `deploy-backend.sh` refuses one where they are missing
  - Every policy calls `SECURITY DEFINER` probes only (`user_reads_*`, `user_can_write_*`): about 25 µs per row, whatever the caller can see. Written as `column IN (SELECT …)` a policy made PostgreSQL materialize the caller's whole visible set for a one-row UPDATE
  - Rules for changes: a table the client syncs needs a shape **and** a row in the spec table of `31_rolePolicies.sql` — without a policy every signed-in user reads it through the API (`tests/rolePolicies.test.ts` fails then). Never select from a table inside a policy: its own table is infinite recursion, and nested policies multiply the cost. Writes that SECURITY INVOKER triggers make run as `app_user` and must pass the policies; under row-level security an `INSERT … ON CONFLICT` also has to pass the read scope for the row it proposes. `app_user` gets no grant on history partitions: read directly, a partition bypasses its parent's policies (an event trigger revokes them)
- `tests/rolePoliciesParity.test.ts` pins the policies to the shapes; `tests/rolePolicies.test.ts` covers the write rules and the trigger paths
- `backend/db/init/99_closePublicFunctions.sql` — closes every routine of every non-system schema to the anonymous role, and runs **last** of the init files on purpose: on PostgreSQL 18 a function made later starts executable by PUBLIC, and no default privilege changes that (the sweep and the default in `18_hardenFunctionPrivileges.sql` never closed anything; until 22 December 2026, 914 functions in `public` — 809 of PostGIS, the `SECURITY DEFINER` oracle `user_can_design_project` among them — were RPCs that needed no JWT). A file added to the init directory takes a number below 99. The API role gets every function that runs as its caller and that its writes evaluate (defaults, generated columns, the label triggers), found by rule; the OGC reader its twelve PostGIS functions; a `SECURITY DEFINER` function only the grant its own file makes. An existing database gets the closure only by applying the file again, and `deploy-backend.sh` refuses one where a routine answers the anonymous role, or where a role lost what the closure grants it — the partition role's two functions of `pg_partman` included, which a database updated to 5.5.1 leaves ungranted and the background worker's own call reaches.
- `src/modules/fetchPostgrestToken.ts` — JWT token for PostgREST + ElectricSQL
- `src/modules/executeOperation.ts` / `observeOperations.ts` — Optimistic updates with rollback on 42501
- To test a role end-to-end: `e2e/helpers.ts` (`ensureUser` + `grantRoles` + `login`) provisions a user with any role against the dev stack

### Authentication & Email Verification

- **better-auth** with OAuth (GitHub, Google, Microsoft Entra ID) and email/password. A provider is on only with its credentials, and the login page offers it only when the server lists it (`/auth/sso-providers`). The Microsoft sign-in trusts an e-mail only when Microsoft or the organisation vouches for it (`backend/auth/microsoftIdentity.mjs`); setup under "OAuth, Social sign-on" in dev-documentation.md
- **Email verification grace period:** 1 hour from account creation
- Unverified users see countdown banner; expired verification forces logout
- Dev env: verification **disabled by default** (set `REQUIRE_EMAIL_VERIFICATION=true` to test)
- **Password policy:** a password that is set from now on needs 12 characters and must not appear in a known data breach (k-anonymity lookup at Have I Been Pwned; accepted when that service is unreachable). Shorter existing passwords stay valid. After 5 failed password sign-ins for one account from one address inside 10 minutes, that address waits 15 minutes for that account — Google, passkeys and e-mail codes are not affected.

**Relevant files:**

- `src/modules/emailVerificationGrace.ts` — Grace deadline logic
- `src/components/EmailVerificationBanner.tsx` — Countdown banner with OTP flow
- `backend/auth/passwordPolicy.mjs` — Password rules and sign-in throttle (mirrored to `backend-dev/auth/` and `src/modules/` by `npm run sync-sql`)
- `backend/auth/microsoftIdentity.mjs` — Which e-mail a Microsoft sign-in vouches for (mirrored to `backend-dev/auth/`)
- `backend/auth/desktopSignIn.mjs` — The desktop companions' sign-in: an authorization code with PKCE over loopback, the device credential, the list for the app's settings; the flow itself is Express-free in `desktopSignInCore.mjs` for the tests (both mirrored to `backend-dev/auth/`). Its table `auth_desktop_devices` is closed to the API role like every `auth_*` table: where it is applied by hand, the auth server withdraws the grant at its start. On production since 5 December 2026, applied by hand before the image that reads it (dev-documentation.md, chapter 23, "Production"). **Its pages are seen in a real browser before a change to them is called done** — requests made by hand passed two faults a browser found at once: under `no-referrer` a browser names no origin for a form's POST, and Chromium holds a form to `form-action` on the way back too
- `src/routes/data/route.tsx` — Route guard enforcing expiry

### Styling Conventions

- **CSS Modules** for component styles (`.module.css`)
- **Inline styles** for dynamic values only
- Global styles in `src/style.css`
- CSS class naming: camelCase exports via Vite config

### App Admins

- Configured via `VITE_APP_ADMIN_EMAILS` env var (comma-separated emails)
- Use `src/modules/appAdmins.ts` to check admin status — **do not hardcode**
- The server knows the same list as `APP_ADMIN_EMAILS` (`backend-dev/.env`, the production `.env`): the auth server puts `admin: true` into those users' API tokens (`backend/auth/postgrestToken.mjs`), and the role policies let an admin change any user row and account and write the global messages. Everyone else changes only their own user row and accounts

---

## Offline-First & Sync

**PGlite** (in-browser PostgreSQL) enables offline work:

- Data syncs to IndexedDB via ElectricSQL
- Field edits write PGlite immediately (labels stay live) but are aggregated
  into ONE queued operation per row and form session (`src/modules/operationAggregation.ts`),
  flushed on form blur, navigation, tab hide/close or ~5s of inactivity
- Operations queue locally, sync when connection restored
- **Conflict resolution:** "Time Machine" view shows who changed what when
- **Data export:** Users can export all data at any time

**Key files:**

- `src/modules/startSyncing.ts` — Sync orchestration, role-based filters
- On startup, dependent shapes wait for the parent stage's `onInitialSync`
  (local transaction committed), not `isUpToDate` (data received).
  `scripts/patch-pglite-sync.mjs` serializes batch applies and waits for every
  shape's snapshot marker before committing the initial stage. A failed
  apply stops the run without persisting later offsets or reporting success.
- `initialSyncingAtom` only gates the boot UI: `InitialSyncManager` also
  releases it while the sync is still running (90 s without progress,
  15 min, sync error, a tab that does not sync). Work that reads the local
  data to decide what to write — `TableLayersProvider` (own vector layers) —
  waits for `initialSyncAppliedAtom` (the last stage's `onInitialSync`)
  instead.
- Electric keeps a shape's whole log, and a new client replays it: a row
  deleted since then comes as an old insert. The client-only SQL in `src/sql/`
  keeps those from failing the apply — `syncIgnoreDuplicateInsertTriggers`
  (primary key taken), `syncReplaceStaleUniqueRows` (unique key held by a
  local row), `syncParkOrphanedRows` (the row's parent is gone: the row is
  parked, written once its parent is there, dropped after a while). Without
  the last one a deleted parent — a layer, a place — kept every new client
  of that user from syncing, reload after reload.
- The service answers a changed shape — another column list, a log that no longer reaches
  back — with `must-refetch`: pglite-sync clears the table and applies the new snapshot in one
  transaction. The clear is `clearForRefetch` (`src/modules/syncRefetch.ts`), which suspends the
  referential triggers for that one statement. The browser database's keys are deferred, and a
  plain `DELETE` took the children of a cascading key along and blanked the references of a
  set-null key at the commit — in every browser that met the changed shape (dev-documentation.md,
  "A shape's column list").
- A row that leaves a shape — deleted on the server, moved out of the user's
  reach, a role revoked — arrives as a `move-out` event without a key, which
  pglite-sync drops. `src/modules/syncMoveOuts.ts` keeps each row's tags
  (`ps_sync.shape_tags`, written in the transaction that applies the row)
  through two hooks the patch gives the library (`onMessages`, `onApplied`;
  every stage gets them), and takes the row out in the library's next commit:
  after what the library held back, with the referential triggers suspended.
  The scope reconciliations (`src/modules/reconcileSyncScope.ts`, the agent's
  `scope.ts`) stay as the safety net and hand what they prune to `forget`. A
  local database from before the tags is read anew, once.
- `src/modules/observeOperations.ts` — Operation queue & conflict handling

**Offline maps** (dev-documentation.md §20): raster layers — backgrounds, tile layers, WMS
layers — are downloaded per area into an
IndexedDB database of the app's own, `ps-offline-maps`, and served from the device first, online
or not (a WMS layer: only when the connection is not `online`, otherwise the server comes
first). The features of WFS layers go into a client-only PGlite table,
`_ps_offline_wfs_features`, and are shown whenever the connection is not `online`. Sign-out
and the emergency rebuild delete both with everything else — the store's name matches the wipe
filter on purpose, a test pins it. Tiles enter the store, and features the table, only through
the download, never as a side effect of viewing.
---

## Geospatial Features

**Leaflet maps** with WMS/WFS layers:

- Swiss projection (LV95) support via `proj4` + `proj4leaflet`
- Geospatial calculations (distances, extents) run in PostGIS inside PGlite — see `src/modules/geoQueries.ts`; Turf is only used for data that never touches the database (WFS responses, drawn geometries)
- Map table layers are viewport-culled: their live queries filter with `geometry && ST_MakeEnvelope(...)` (GiST-indexed) against a padded, debounced envelope of the current viewport — see `src/components/Map/layers/viewportEnvelope.ts`. Each query returns `edit_version = max(updated_at)` over its unfiltered scope; TableLayer's `resetKey` uses it so pans reconcile features without rebuilding while edits rebuild
- WMS capabilities parsing via `wms-capabilities`
- **Capabilities are fetched only when the user presses "Fähigkeiten laden"**, never by the
  app at load (no fetching on mount): the service form's button, or the one the layer form
  offers for a service without layers (`components/shared/ServiceLayersNotLoaded.tsx`). The
  seeded services alone are about 23 MB. What one device fetched syncs to everyone; a fetch
  takes a service by its id, or among those of the layer's project (seeded urls repeat
  across projects) — dev-documentation.md §21
- **Every raster layer renders through `OfflineTileLayer` or `OfflineWMSTileLayer`**
  (`src/components/Map/layers/offline/`, one loader for both): a stored tile from the device,
  offline a scaled parent beyond the downloaded level, otherwise the network through a capped
  scheduler whose outcomes feed the connection state. A react-leaflet `<TileLayer>` or
  `<WMSTileLayer>` for map data is a bug.
- **A WMS layer asks the server first while online** — its pictures change — and the device
  answers where the server does not. Its tiles are keyed by its GetMap configuration, and the
  download asks for them through Leaflet's own `WMSTileLayer.getTileUrl`
  (`src/modules/offlineMaps/wms.ts`): never build a WMS url by hand.
- **A WFS layer asks its service only while `online`**; otherwise it renders the downloaded
  features of the browser's table through the viewport query, and a click's per-feature
  request is skipped. The download counts with `resultType=hits`, fetches in boxes bounded by
  count and measured bytes, and splits again where a service delivers fewer than it counted
  (`src/modules/offlineMaps/wfs.ts`, `wfsDownload.ts`). MapServer sends no feature ids: rows
  are keyed by a hash of geometry and properties.
- **`_ps_offline_wfs_features` is created by `SqlInitializer` at each of its exits** — after
  the schema, because PostGIS exists only then. It is not part of the stamp; keep it out of
  every shape and role policy.
- **What may be downloaded is decided in one module**,
  `src/modules/offlineMaps/sourcePolicies.ts`: OpenStreetMap never (its tile usage policy
  forbids offline use), the app's CARTO and Esri keys within a budget, and for a provider the
  project adds the four `offline_*` columns of `tile_layers`, `wms_services` and `wfs_services`.
  An app key inside a project's template gets the app's budget whatever the columns say.
- **Own layers follow the place levels' configuration.** The rule is stated
  once, in SQL — `own_vector_layers_needed` in
  `backend/db/init/04_ownVectorLayers.sql`, mirrored into the browser database
  — and applied by the server's triggers (`29_ownVectorLayerTriggers.sql`;
  `30_backfillOwnVectorLayers.sql` once on an existing server) and, for what
  they skip (seeds and imports, the observation layers), by
  `TableLayersProvider` → `ensureOwnVectorLayers`, which asks the same
  function in PGlite. A table's layer exists for exactly the place levels
  that have it switched on; a table view has one per level it is enabled on
  (`vector_layers.table_view_id`). What the rule no longer asks for is
  removed, `places_2` with its place level; only the base, `places_1`, and
  layers with a name of their own stay. A view's layer draws that table's
  rows too: a lookup of "the" layer of a table at a level filters
  `table_view_id IS NULL` — only a view's own list offers the view's layer.
  A view's layer is shown as "{place level}: {view}"
  (dev-documentation.md §9)
- **OGC API – Features:** designers publish vector layers as collections the auth
  server serves at `/ogc` (dev-documentation.md §18). The row-filter compiler
  and the property naming are shared modules between server and client
- **A new project starts with map services** (dev-documentation.md §21):
  `provision_project_map_providers` in `backend/db/init/08_mapProviders.sql`
  seeds the WMS and WFS of its one `VALUES` list through an `AFTER INSERT ON
  projects` trigger, on the offline creator and on the server alike, under
  ids derived from service and project — as the project area layer does. Add
  a provider there, mirror, and run `23_backfillMapProviders.sql` on existing
  databases. Every seeded url must answer a cross-origin GetCapabilities
  from the browser (a WMS in 1.3.0, a WFS with GeoJSON); whose terms were
  read, and what is left out and why, is in §21 — the owner decided on
  2026-12-01 to seed the cantons' services whose terms were not read one by
  one. The layer dropdown of the WMS/WFS forms is
  `components/shared/ServiceLayerPicker.tsx`, the service dropdowns are
  `filterable` on `DropdownField` — both the `FilterableCombobox`
- **Backgrounds are built-in pairs, without rows** (`layers/backgroundLayers.ts`):
  eight swisstopo maps clipped to the Swiss outline, with OpenStreetMap, CARTO
  or Esri outside. Opaque covers need the outside source only abroad and on
  border tiles; the transparent TLM maps and relief start at level 9 and keep
  the outside source underneath. Below 9 those three use the outside source
  alone. Rendering and downloads follow the same split (dev-documentation.md
  §20); source policies are in `src/modules/offlineMaps/sourcePolicies.ts`.

---

## Internationalization

**react-intl** with 4 languages: German (de), English (en), French (fr), Italian (it)

- Messages in `src/i18n/` per language
- Extract new strings with `npm run i18n:extract`
- Fallback: `label_de` used if translation missing

---

## Documentation System

- **Sources:** `docs/docsMd/` (Markdown) and `docs/docsHtml/` (HTML)
- **Build:** `npm run docs:build` → `docs/docs/` (HTML fragments)
- **NEVER edit** `docs/docs/` directly — only sources
- App imports pre-built HTML for instant rendering
- Metadata in `docs/metadata.ts` (id, label, order, isTechnical)
- The docs' way back is decided in one place, `src/modules/docsReturn.ts`: from the app they open in a tab of their own and "Zurück" returns to the untouched app; links between documents stay in the tab (dev-documentation.md, "The Way Back")

---

## Development Backend

**Start:** `cd backend-dev && docker compose up -d --build` (uses `backend-dev/.env` — copy from `backend-dev/.env.example`).

**Docker Compose** (`backend-dev/docker-compose.yml`) spins up:

- PostgreSQL with PostGIS
- PostgREST API
- ElectricSQL sync server
- Auth server (Node.js + better-auth)
- GBIF integration

**Caddy proxy** (`npm run caddy:proxy`) routes:

- `localhost:5176` → Vite dev server
- `/auth` → Auth server
- `/api` → PostgREST
- `/electric` → ElectricSQL

**Local ports:**

| Port  | Service                                                        |
| ----- | -------------------------------------------------------------- |
| 5176  | Vite dev server + Caddy proxy (the app)                        |
| 3001  | ElectricSQL proxy (Caddy, HTTPS with local CA)                 |
| 3002  | PostgREST                                                      |
| 3003  | Auth server (better-auth)                                      |
| 54321 | PostgreSQL (not 5432 — must coexist with other local projects) |

**Dev secrets and network exposure.** The dev stack must not run with production's secrets: run `node scripts/dev-secrets.mjs` once per machine (it rotates `PGRST_JWT_SECRET` and `BETTER_AUTH_SECRET` in `backend-dev/.env`, backs the file up, never prints a value), and create separate OAuth apps and a separate Mailgun key for the dev stack. The db and electric publish on loopback only (`tests/devStackBindings.test.ts` pins it; electric runs with `ELECTRIC_INSECURE=true`) — postgrest and auth stay LAN-reachable on purpose, for a phone on `npm run dev-host`, which signs in and syncs against them directly (`src/modules/constants.ts`, `src/modules/authClient.ts`). Never run the dev stack on an untrusted network.

**Dev login:** `test@test.ch` / `test-test-2026` — the dev auth server provisions this preview user automatically and idempotently (email verified, `own` role on every project, so all seeded data is visible). Override via `PREVIEW_TEST_EMAIL` / `PREVIEW_TEST_PASSWORD` in `backend-dev/.env`.

Other dev accounts stop working after the 1-hour email-verification grace period; fix with:

```bash
docker exec ps_db psql -U postgres -d ps -c "UPDATE users SET email_verified = TRUE WHERE email = 'x@y.ch'"
```

---

## Testing GBIF Import

GBIF observation import runs from `backend-dev/gbif/`:

```bash
cd backend-dev/gbif
node gbif-import.mjs
```

---

## Environment Variables

No env file is needed for `npm run dev`, `npm run build`, or the unit tests. Vite reads `VITE_*` vars from the root `.env` if present.

| Task                                        | Variable                                                                    | Notes                                                                                                                                                                             |
| ------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Type generation (`npm run models:generate`) | `KANEL_DATABASE_URL` (or `DATABASE_URL`)                                    | Root `.env`, read via dotenv                                                                                                                                                      |
| App-admin features in dev                   | `VITE_APP_ADMIN_EMAILS`                                                     | Comma-separated emails, root `.env`                                                                                                                                               |
| App admins on the server                    | `APP_ADMIN_EMAILS`                                                          | The same comma-separated emails as `VITE_APP_ADMIN_EMAILS`; `backend-dev/.env` and the production `.env`. Without it nobody is an admin for the database's policies, and users, accounts and messages stay own-row only |
| Dev backend stack                           | `backend-dev/.env`                                                          | Copy from `backend-dev/.env.example`                                                                                                                                              |
| CARTO basemap tiles (background maps)       | `VITE_CARTO_BASEMAPS_KEY` (prod), `VITE_CARTO_BASEMAPS_KEY_LOCALHOST` (dev) | Keys are issued per allowed referer (promote-species.app / localhost). Prod: Netlify env; dev: root `.env`. Without a key CARTO tiles render with an "API key required" watermark |
| Esri World Imagery (outside Switzerland)    | `VITE_ESRI_BASEMAPS_KEY` (prod), `VITE_ESRI_BASEMAPS_KEY_LOCALHOST` (dev) | Use ArcGIS Location Platform browser API keys with the basemap tiles privilege and restrict allowed referrers to the app origin or localhost respectively. Set the production key in Netlify before building; set the dev key in root `.env` and restart Vite. Aerial imagery stays selectable without a key: SWISSIMAGE in Switzerland, OpenStreetMap outside instead of Esri. Only Esri tiles count against the Esri download budget (dev-documentation.md §20). |
| Email verification in dev                   | `REQUIRE_EMAIL_VERIFICATION` (default: false)                               | `backend-dev/.env`; set `true` to test the verification flow                                                                                                                      |
| Client error telemetry                      | `VITE_ERROR_TELEMETRY`                                                      | Set `true` in the Netlify env; client errors land in `public.error_report` (see dev-documentation.md §11)                                                                         |

---

## Pre-commit Hooks

After `npm run hooks:install`, git hooks run:

1. `sync-sql:check` — Block commit if SQL files out of sync
2. `i18n:punctuation:check` — Ensure consistent punctuation in translations

Hooks configured in `.githooks/pre-commit`.

---

## Branches

- A feature or fix is developed on a branch named for it, `feat/…` or `fix/…`, and
  merged into `main` with a merge commit: `merge: <what changed> (<branch>)`.
- **A merged branch is dead and is removed at once, locally and on the remote:**
  `git branch -d <name> && git push origin --delete <name>`. Before removing a branch,
  make sure it holds nothing `main` lacks (`git rev-list --count main..<name>` is 0);
  `-d` refuses an unmerged one, `-D` does not.
- Only `main` and `production` are permanent. `production` is the deploy target of
  `npm run deploy` — never delete it.
- Before pushing, `main` must sit on top of `origin/main`. When the two have diverged,
  replay the local commits first (`git rebase --autostash origin/main`), so the push is
  a fast-forward and the history stays linear.

---

## Common Patterns

### CRUD Operations

Each domain entity has a form/list in `src/formsAndLists/{entity}/`:

- `index.tsx` — List view
- `Form.tsx` — Create/edit form
- Uses shared components from `src/components/` (e.g., `Filters`, `Sorter`)

### Route Structure

**TanStack Router** with file-based routing in `src/routes/`:

- `_layout.*` — Layout wrappers
- `{id}.tsx` — Parameterized routes
- `-` prefix = file ignored by router (see `routeFileIgnorePrefix` in vite.config.ts)

### State Management

- **Jotai** for local component state
- **TanStack Query** for server state (caching, refetching)
- **PGlite** as single source of truth for synced data

---

## Performance Considerations

- **Role changes** trigger batched updates to cascading tables
- **Sync subqueries** filter by user role — must be efficient
- **Import operations** — Batch large writes to avoid permission check overhead
- **Critical:** Changing roles must NOT re-sync rows user already has access to (avoids array-column-per-role approach)

---

## Resources

- **User docs:** `/docs` route in-app
- **Developer docs:** `dev-documentation.md`
- **Design proposals:** [proposals/](proposals/)
- **README:** `README.md` (user-facing features)
- **Optimization backlog:** `optimization-backlog.md`
