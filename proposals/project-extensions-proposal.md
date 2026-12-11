# Proposal: dealing with client wishes that configuration cannot meet

Status: **proposal, nothing built.** Written 2026-12-03 after the question:
_what if a client needs a single form in a single project to be different —
without forking the app and running it on a new server?_

## Summary

- **Do not fork per client.** A fork is the right answer to very few wishes,
  and an operational one (where the data lives, who runs it), not a
  functional one.
- **Climb a ladder, one rung at a time:** (1) configure → (2) express as data
  (SQL, filters, recipes) → (3) build into the core when more than one client
  would use it → (4) a **per-project extension** inside the one app → (5) a
  companion app on the public API → (6) a separate stack of the same code →
  (7) a fork. Most wishes stop at rungs 1–3.
- **Prepare with rules, not with code.** Four rules keep every option open
  and cost almost nothing (see "Rules"). The app already follows the first
  one: `src` contains no project names, ids or `if (project is X)` branches —
  apflora is data only.
- **Build the extension seam when the first real case needs it**, not before.
  It is small, because the app already has most of its parts: form designs
  that place components, a runtime context for them, a lazy-chunk policy that
  works offline, SQL stored as data. Section "The extension seam" sketches it.
- **The first likely case is apflora itself**: "EKF form ui", "plan checks"
  and "prepare and print EKF-Kontrollen" are on the task list (`src/tasks.md`).
  Let them decide what the seam has to offer.

## Where the app stands

What is already configurable, and which file decides it:

| Variation                   | Mechanism today                                                                                            |
| --------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Extra form fields           | `fields` rows → values in the `data jsonb` column of every table                                           |
| Form layout                 | `form_designs` (Puck JSON per project, table and table view); toggled by `active`                          |
| Subsets of rows and columns | `table_views` (row filter + field group)                                                                   |
| Row labels                  | `label_recipe` on place levels and table views                                                             |
| Levels, child tables        | `place_levels` switches                                                                                    |
| Rules on data               | `qcs`, `project_qcs`, `exports`, `project_exports` hold **SQL as data** and run it in the browser database |
| Reports, charts             | `project_report_designs`, `charts` (data-driven)                                                           |
| Vocabulary                  | `projectTypeNames`, `name_*_de/en/fr/it` columns                                                           |

Facts that shape the options below:

- **One static bundle, one backend.** Netlify serves one PWA; the api and
  sync hosts are constants (`src/modules/constants.ts`, `api.promote-species.app`
  and `sync.promote-species.app`). Every user of every project runs the same
  code.
- **Cold chunks already work offline.** `vite.config.ts` keeps lazily loaded
  features out of the precache; the service worker caches them on first use
  (`src/sw.ts`, `assets-on-first-use`) and the build refuses a precached chunk
  that imports one statically (`check-precache-closure`). An extension is such
  a chunk.
- **The form seam exists.** `WithFormDesign` decides between the generated and
  the designed form; `buildFormDesignConfig` builds the Puck config from
  fields and columns; `FormDesignRuntimeContext` hands a placed component the
  table, id, row data, `mode` (`live` / `preview` / `print`) and the write path.
- **Writes go through one queue** (`executeOperation`, `observeOperations`):
  permissions, optimistic updates, rollback on 42501 and offline sync only work
  for code that uses it.
- **The repository is public** (ISC). Anything committed here is readable by
  everybody, and a lazy chunk is fetchable by anyone who knows its URL.
  Whatever must stay secret belongs on the server.
- **Production is experimental** — rebuilt from scratch, no nightly backups
  (dev-documentation.md §15). That matters for rung 6.

## Likely wishes

Grouped by what they change. The right-hand column is the rung where I expect
each to end (see "Recommendation").

**Forms and data entry**

| Wish                                                                                         | Rung   |
| -------------------------------------------------------------------------------------------- | ------ |
| Different layout, grouping, headings, images, print version                                  | 1      |
| Show a field depending on another (exists: follow-up fields); require or lock it instead     | 3      |
| Computed fields (density = count / area, status from several values), cross-field validation | 2 → 3  |
| Tabs, repeating blocks, a table inside a form, a wizard for field work                       | 3      |
| Capture helpers: photo annotation, signature, barcode/QR of a plot tag, GPS track            | 3 or 4 |
| A scoring widget or checklist that exists only in one client's method                        | 4      |

**Data model**

| Wish                                                                          | Rung                                              |
| ----------------------------------------------------------------------------- | ------------------------------------------------- |
| More jsonb fields, other levels, other child tables                           | 1                                                 |
| New entities: landowners, contracts, costs, working hours; many-to-many links | 3 (a generic mechanism), never a per-client table |
| Workflow states (draft → submitted → approved) with role-gated transitions    | 3                                                 |
| Deadlines, tasks, reminders                                                   | 3                                                 |

**Logic, reporting, exchange**

| Wish                                                                                              | Rung            |
| ------------------------------------------------------------------------------------------------- | --------------- |
| New quality controls, exports, filters                                                            | 2               |
| Annual report in the client's or the federal agency's template, PDF/Word/Excel                    | 1 → 4           |
| Exports to external formats (Info Flora, GBIF Darwin Core, GeoPackage, INSPIRE)                   | 2 → 3           |
| Imports from Excel templates, loggers, cantonal systems; scheduled sync with an external database | 3 or 5          |
| Webhooks, e-mail notifications, payments (better-auth has a Stripe plugin)                        | 3 (server side) |

**Maps, navigation, look**

| Wish                                                                                  | Rung           |
| ------------------------------------------------------------------------------------- | -------------- |
| Own layers, symbology, services                                                       | 1              |
| Special tools: split or buffer a polygon, print sheets, non-standard coordinate input | 3 or 4         |
| A dashboard or landing page per project and role                                      | 3 or 4         |
| Another navigation structure; kiosk or glove mode for field use                       | 3              |
| Branding: logo, colours, a client domain                                              | 3 (theme) or 6 |

**Operations — a different kind of wish**

| Wish                                                                | Rung                     |
| ------------------------------------------------------------------- | ------------------------ |
| Data must stay in a given country or on the client's servers        | 6                        |
| "Do not update the app during the field season"                     | 6 (or a release channel) |
| Own login/identity provider, own backup and retention rules, an SLA | 6                        |
| A different data model at the core, for a different product         | 7                        |

Code cannot answer the last group. Telling the two apart early avoids building
a plugin system for a client who really needs a server.

## Options

| Option                                                  | What it is                                                                       | Good                                                                   | Costs                                                                                                                      |
| ------------------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **A. Configure more**                                   | Grow designer features: conditions, computed fields, tabs, repeaters             | Every client benefits; no code per client; offline for free            | A JSON "language" that grows without end if nothing says no (the inner-platform trap)                                      |
| **B. In-tree extensions**                               | `src/extensions/<key>/`, lazy chunks, switched on per project                    | One build, one deploy, one database, one sync; CI sees every extension | Code is public; one release train; a bug can hurt the shared app unless slots are isolated                                 |
| **C. Out-of-tree, build-time**                          | Same as B, but the extension lives in a private repo and is composed in at build | Private client code; same runtime as B                                 | Build/CI complexity; secrets handling; contributors need access                                                            |
| **D. Runtime plugins from a URL**                       | The app loads an ES module named in project settings                             | Extensions release on their own                                        | Runs with the user's token and local database: needs trust, CSP, a frozen versioned API, offline caching                   |
| **E. Sandboxed plugins** (iframe / worker, message API) | Same, but isolated                                                               | Safe for third parties                                                 | A real product of its own; poor UI integration. Not justified for one developer                                            |
| **F. Companion app on the public API**                  | A separate front end using PostgREST/OGC with a project credential               | No coupling to the app; any stack                                      | No offline sync; auth and permissions rebuilt; users leave the app                                                         |
| **G. Separate stack, same code**                        | Second Netlify site + second backend from the same repo and tag                  | Isolation, residency, own release timing                               | Server, backups, updates and monitoring per client; hosts become configuration; separate login and offline data per origin |
| **H. Fork**                                             | A copy that evolves alone                                                        | Total freedom                                                          | Every security fix and schema change twice; drifts into a second product                                                   |

Judgement:

- **A, B and G cover nearly everything.** A for what recurs, B for what is
  specific to one client's method, G for what is operational.
- **C only when a client's code must stay private** — then it is still B at
  runtime. Decide at that point, not now.
- **D and E are not worth it** while the code is written by the same person
  who runs the app. D would also hand the user's token and local data to
  arbitrary code. Revisit only if third parties write extensions.
- **F suits integrations and one-off tools** (a dashboard in a client's
  intranet, a script), not data entry in the field.
- **H is the failure mode** to design against: each rule below exists to
  avoid arriving there by small steps.

## Recommendation: an escalation ladder

For every wish, ask in this order and stop at the first yes:

1. **Is it presentation or vocabulary?** Configure it (form design, label
   recipe, table view, names).
2. **Is it a rule about data** — validation, calculation, selection, export,
   quality control? Express it as data: SQL (as QCs and exports already are),
   filters, recipes. It stays in the database, versioned with the project and
   visible to its designers.
3. **Would a second client, or the apflora migration, plausibly want it?**
   Build it into the core as a configurable feature (a Puck component such as
   tabs, a repeater, required/locked-by-condition; a field setting). Do not hide
   generic work in an extension. This is the rung that keeps the app one
   product.
4. **Is it UI for one client's own method, inside the app?** Write a
   **per-project extension** (next section).
5. **Is it another application over the same data** — own users, own UX, no
   offline need? A companion app on the public API.
6. **Is it about where the data lives, who operates it, or when it changes?**
   A separate stack of the same code. Not before the production database has
   a migration path and backups (see "Separate stack").
7. **Is it a different data model or product?** Fork on purpose, under another
   name — and then it is no longer this project's maintenance.

Rung 3 is where discipline pays. Each time rung 4 is chosen, ask whether the
missing piece is a generic building block; if it is, build the block and let the
client's wish use it.

## Rules that keep every option open

These cost nothing today. Break one, and options B, C and G become harder.

1. **Capabilities, never names.** No `if (projectId === …)`, no project name or
   slug in code, no client-specific seed in `backend/db/init` beyond today's
   example data. A project differs by **rows** (settings, extension switches),
   never by branches. This holds today: `src` mentions apflora only in
   comments. A small test can keep it so (grep `src` for project ids and
   names).
2. **Extensions add; they never own data.** Values live in the generic tables
   (`data jsonb` plus `fields`). Then the generated UI can always read and
   write what an extension wrote, a broken or removed extension costs
   convenience and never data, and exports, history and the time machine keep
   working.
3. **No client-specific DDL.** A table, column or trigger for one client is a
   fork through the back door: it cannot be tested, synced and migrated like
   the rest. If a real new entity is needed, build a generic mechanism (rung
   3).
4. **Everything has a way back.** Each extension slot sits in an
   `ErrorBoundary` and falls back to the generated component. A form design
   that places an extension component whose extension is off or missing shows a
   placeholder, not a crash.
5. **Every extension has an owner, a test and a line in this document's
   register** (below) — including the condition under which it should move into
   the core or be deleted.

## The extension seam (rung 4)

To be built when the first case needs it. A sketch, so the case can be judged
against it.

**Enabling.** A table `project_extensions(project_id, extension_key, enabled,
settings jsonb)`, writable by **app admins only** (the `admin` claim of the
token, `backend/auth/postgrestToken.mjs`) — enabling code changes behaviour for
every user of a project, so a designer cannot do it. It is a synced table: it
needs a shape in `shapeDefinitions.mjs` and a row in the spec table of
`31_rolePolicies.sql` (CLAUDE.md, "Rules for changes"). Keys are checked
against the build's registry; an unknown key is ignored.

**Manifest.** One module per extension, loaded with `import()`:

```ts
type ProjectExtension = {
  apiVersion: 1
  // Puck components that designers place in form designs, by name
  formComponents?: Record<string, ComponentType<FormComponentProps>>
  // replaces a whole form: 'checks' or 'checks:<tableViewKey>'
  forms?: Record<string, ComponentType<FormOverrideProps>>
  // widgets for jsonb fields (widget_types rows name them)
  widgets?: Record<string, ComponentType<WidgetProps>>
  // pages under /data/projects/$projectId/x/<key>/…, nodes in the tree
  pages?: Record<string, ComponentType<PageProps>>
  treeNodes?: TreeNodeFactory
  // buttons in headers and toolbars ("print EKF sheets")
  actions?: Record<string, ComponentType<ActionProps>>
}
```

**Slots, in the order I expect them to be needed:**

1. `formComponents` — extend `buildFormDesignConfig` with the enabled
   extensions' components under `ext_<key>_<name>` types. They read
   `FormDesignRuntimeContext` (table, id, row data, `mode`, write path) like
   `FieldWidget` does and must honour `mode` (`print` and `preview` stay
   read-only). This alone answers "a custom piece in one form".
2. `forms` — one more branch in `WithFormDesign` for a whole-form override.
3. `actions` — toolbar buttons (print, plan, export) next to existing ones.
4. `pages` and `treeNodes` — one **splat route** (`…/x/$extensionKey/*`) that
   renders the extension's page. The router stays static (file-based); the
   extension's own sub-routing lives inside the chunk.
5. `widgets` — new widget names for `widget_types`.

**Host API (the contract).** A deliberately small module, `src/extensions/api`:
the current row and its jsonb data, a **read-only** query hook over the local
database (`useLiveQuery`), a write function that goes through
`executeOperation`, the project and the current user's role, `react-intl`, the
shared form components (Fluent). Extensions must not call PostgREST or touch
the database object directly — that would bypass permissions, the queue and
offline. A lint rule can enforce the import boundary.

**Loading and offline.** A registry `Record<key, () => Promise<ProjectExtension>>`
from `import.meta.glob` (lazy by default). Each extension becomes its own cold
chunk, outside the precache like CodeMirror and xlsx. To make it available
offline, request the chunk as soon as the project's `project_extensions` row
has synced; the service worker then holds it. Until it is cached, a slot shows
its fallback (rule 4). The first start of a client without a network is the
only case that cannot work.

**Confidentiality.** Chunk URLs are not secret and the repository is public, so
code in `src/extensions` must hold no secrets and no logic whose content is
confidential. Server-side logic goes into SQL functions or the auth server. If
a client's method itself must stay private, use option C (private repo composed
at build); the runtime and the contract are the same.

**Testing.** A tiny reference extension (`hello`, with one form component and
one page) ships in-tree and has an e2e test. Every change to a seam must keep
it green. Real extensions add their own tests beside them and run in `npm run
verify`, so a refactor of the core cannot silently break a client.

**Cost estimate (unmeasured):** the table with shape and policy, the registry,
the three first slots, the splat route, the reference extension, tests and
documentation — a matter of days, not weeks. The estimate is mine from reading
the seams, not from a spike.

## Worked example: one form in one project

A client wants the check form to show a score computed from four fields, as a
coloured badge, plus a "print this sheet" button with their layout.

1. **Form design first.** Group the fields, add headings and images, print
   the design. No code, and probably 80% of the wish.
2. **Computed value as data.** If the score is a formula, put it in a
   computed field (rung 2/3 — a generic Puck component or field setting that
   takes an expression). Other clients with indices (condition class, trend)
   benefit.
3. **Only if the badge and layout are truly specific:** an extension
   `acme-checks` with `formComponents.ScoreBadge` (reads four fields from the
   runtime context, renders the badge) and `actions.PrintSheet`. The designer
   places `ext_acme-checks_ScoreBadge` in the design like any field.
4. **The data never moves.** The four fields stay jsonb values; the score is
   derived. Switch the extension off and the form still works, only without the
   badge.

No fork, no second server, and it ships with `npm run deploy` like everything
else.

## Separate stack (rung 6)

When a client needs isolation, the same code can run twice. What stands in the
way today:

- the api and sync hosts are constants (`src/modules/constants.ts`); they
  would become build-time configuration;
- `deploy-backend.sh` and the GitHub workflow target one VM through repo
  secrets; they need a target parameter;
- OAuth apps, the auth server's CORS allowlist and cookies are per origin;
- IndexedDB and the service worker are per origin: users sign in again and sync
  again, and cannot see projects of the other stack;
- production has no migration path (it is rebuilt) and no nightly backups.
  Running a second client's data on that basis is not responsible.

So: write the runbook when the first client asks, and fix the migration and
backup gaps first. Both are worth doing for the first real organisation anyway.

## When a fork is right

Only when the wish changes the core model (for example, no places and no
checks), or the client buys ownership of a code base. Then it is a different
product that happens to share history. Treat it as one: another name, its own
release cadence, no promise to merge back.

## What not to do

- **Do not grow the form designer into a programming language.** It is a
  layout tool. Conditions and computed values should be small, declarative and
  generic; anything more is an extension.
- **Do not load remote code** into the app (options D, E) while one person
  writes all the code.
- **Do not add a per-client switch "just this once".** The second such switch
  is the start of a fork.
- **Do not keep an extension nobody owns.** Each one has a register line
  (below), and one that outlives its client is removed.

## Extension register

Empty. When an extension is written, one line here: key, client or project,
what it adds, owner, test, and when it moves into the core or is removed.

## Triggers: when to build what

| Trigger                                                                       | Build                                                                        |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Now                                                                           | This document; rules 1–5; a guard test for rule 1 (optional)                 |
| A wish that needs a component no generic building block offers (EKF form ui?) | Rung 3 first; the seam's `formComponents` slot only if it stays specific     |
| A second request of the same kind from another client                         | Move it into the core; retire the extension                                  |
| A client asks for residency, own operation or own release timing              | Fix migration and backups; write the second-stack runbook; parametrize hosts |
| A client's method must not be public                                          | Option C: private repo composed at build                                     |
| Third parties want to write extensions                                        | Re-open options D and E                                                      |

## Open questions

1. **Who writes extensions?** If only the owner, the plan stands. If a client
   or an agency writes their own, rule 5 and the contract become a service the
   app has to maintain, and option C or E comes closer.
2. **Which apflora wishes need code?** The EKF form ui, planning checks and
   printing EKF-Kontrollen are the first test. A walk through them against the
   ladder would show whether `formComponents` and `actions` are enough.
3. **Are client-specific method details confidential?** If yes, decide C early
   so nothing client-specific enters this public repository.
4. **Is there a client with residency or operation demands in sight?** That
   moves the migration and backup work (see "Separate stack") from "someday"
   to "before onboarding".
