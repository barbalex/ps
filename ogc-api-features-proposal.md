# Proposal: serve vector layers as OGC API – Features

Status: **implemented.** How it works, where things live and what it was
verified with: dev-documentation.md §18. What differs from this proposal:

- **Credentials** are managed by three endpoints on the auth server
  (`GET`/`POST /auth/oapif/credentials`, `DELETE …/:id`), not by database
  functions: the secret's hash has to be made on the server.
- **No views in `oapif`.** The read-only role reads the base tables the
  collections are built from; a view would have frozen their column lists and
  could not have carried the label lookups. The schema holds the credentials
  only. The role also needs its own policy on `vector_layer_geoms`, which has
  row-level security — without it every uploaded layer is served empty.
- **Field definitions and publication rows** are read over the auth server's
  own connection; the service's role reads features only.
- **Service address** comes from the server (`OAPIF_BASE_URL`), returned with
  the credentials; the client has no configuration of its own.
- **Not built:** the map drawer's publications tab and the history compare view
  for publications.

What changed between the drafts is listed at the end.

## Summary

- **Server:** a small OGC API – Features endpoint inside the existing auth
  server — no additional service. Each credential sees only its own
  project's collections, and the schema's UUID keys are served as feature
  ids.
- **Protection:** HTTP Basic auth, with a generated *service credential per
  project*. QGIS and ArcGIS Pro support it.
- **Collections:** a new table `vector_layer_publications`. One row is one
  served collection, so one layer can serve several collections, each with
  its own row filter and property selection. The collection id is the row's
  uuid, the label is human-readable — there are no names to conflict.
- **UI:** a "Publikationen" section under the vector layer form, built like
  "Anzeigen" (list plus form).
- **Filters:** designers publish the list filter currently set for the table
  (a snapshot). Consumers get the standard parameters (`bbox`, `limit`,
  property filters). Nobody passes SQL.

## Goal

Designers and owners publish a vector layer of type `own` or `upload` as one
or more collections of an OGC API – Features service. GIS clients (QGIS,
ArcGIS Pro, scripts) load the collections over HTTPS with a URL and a login.

Not in scope: observations (imported data, see below), classic WFS
1.0/1.1/2.0, editing through the service, serving `wfs` layers, coordinate
reference systems other than WGS 84.

## What already exists

- **Data.** An upload layer is one row per feature in `vector_layer_geoms`.
  An own layer selects rows of `places`, `actions`, `checks` or the project
  area by `own_table` and `own_table_level`.
- **List filters.** A `…/filter` page renders an entity's form in filter
  mode (`src/components/shared/Filter/index.tsx`). The conditions are a
  `TableRowFilter[]` in the URL (`?f-checks2=[…]`), kept across the `/data`
  route (`useUrlFilter.ts`). `table_views.filter` stores the same format,
  and `orFilterToSql.ts` compiles it to SQL with escaped literals.
- **Exports' precedent.** `projectExportsRun.tsx` wraps a designer's SQL as
  `WITH "<table>" AS (SELECT * … WHERE <current filter>)` and offers the
  checkbox "Aktuellen Filter anwenden". That SQL runs in the designer's own
  browser, in PGlite.
- **Properties.** `src/modules/exportOwnGeometries.ts` turns an own-table row
  into properties with SQL and keeps names unique ignoring case.
- **Permissions.** `user_can_design_project` in
  `12_writePermissionTriggers.sql`; `enforce_vector_layer_child_write` finds
  the project of a layer's child rows; `vector_layer_displays` has the read
  policy `vector_layer_member`.
- **Sync and history.** `vector_layer_displays` shows the shape, the
  `can_read_vector_layer` policy and the history table a child table needs.
- **Serving.** `backend/auth/server.mjs` is an Express server with a pg pool,
  JWT verification and rate limiters, fronted by Caddy.
- **UI.** `WithDisplays.tsx` renders the layer form and below it the section
  "Anzeigen": a list, or in its place the display form (`Outlet`). Routes
  under `vector-layers/$id/displays/…`.

## 1. Server: a small endpoint in the auth server

A new module, `backend/auth/oapif.mjs`: an Express router with six paths
inside the existing auth server.

- **Why there.** The server already has the pg pool, the password hashing
  and the rate limiters, Caddy is in front of it, and it already answers
  Caddy's `forward_auth` for Electric. Nothing new to deploy.
- **How.** Identifiers come from a whitelist, values are parameters, and
  PostGIS builds each feature (`jsonb_build_object`, `ST_AsGeoJSON`), so Node
  only concatenates. About 600 lines of Node and SQL.
- **Why not a ready-made server.** ldproxy documents bearer-token
  authentication and permissions down to single collections, and it also
  speaks classic WFS — but it is a Java server with its own data model,
  worth it only if classic WFS or many more data sources are wanted.
  GeoServer and pygeoapi were not evaluated in detail.

## 2. Protection

HTTP Basic auth with service credentials.

- **Clients support it.** QGIS docs: "QGIS supports WFS 1.0.0, 1.1.0, 2.0 and
  OGC API - Features (OAPIF)", with authentication as a stored configuration
  or basic username and password per connection. ArcGIS Pro docs: "only the
  OGC API Features and OGC API Tiles … standards are supported in ArcGIS
  Pro"; for a secured service "click Server Authentication, and type the
  username and password".
- **Not app accounts.** The app's JWT expires after an hour, passwords
  change, and nobody should type their app password into a GIS tool.
- **Scope: per project.** One or more named credentials per project; any of
  them opens every collection of that project. Restricting a credential to
  single publications later is an allow-list table between credentials and
  publications — one more check in one function, nothing else changes.
- **Form.** Username generated and random; secret 32 random bytes in
  base64url, shown once, stored as a scrypt hash (`hashPassword` from
  better-auth). Created by an RPC (`create_oapif_credential`,
  `revoke_oapif_credential`, `oapif_credentials`), designers only.
- **Answers.** Missing or wrong credentials: `401` with
  `WWW-Authenticate: Basic realm="promote-species"`, also on `/collections`.
  A credential of project A asking for a collection of project B: `404`, not
  `403`. Only the landing page, `/conformance` and `/api` are public — they
  contain no collection ids or labels.
- **Limits.** Failed attempts are rate-limited per address and per username.
  A verification result is kept in memory for five minutes; revoking clears
  it.
- **No public collections.**

## 3. Collections: ids and titles

One row of `vector_layer_publications` is one collection.

- **Id = the row's uuidv7, as is.** Unique by construction: no charset rules,
  no reserved words, no "name taken" error, nothing to ask of the user. It is
  generated where the row is created, like every other row, so publishing
  works offline like any other edit.
- **Title = the publication's label**, in four languages with German as the
  fallback, served in the language of the request's `Accept-Language`. It is
  pre-filled from the owner, the project and the layer — "FNS Kt. ZH:
  apflora – Kontrollen" — so cantons with the same project name are told
  apart where users read it: the layer list of their GIS. The owner is the
  account the project belongs to (`projects.account_id`, `accounts.label`).
- **Readable URLs** can be added later as an optional slug per publication
  with a unique index; the endpoint would accept id or slug. Not built now.

## 4. Filters

### 4.1 What a list filter is

The page `…/subprojects/<id>/places/filter` is the one.

- **Where it lives.** In a `f-<table><level>` search param: `f-places1` for
  the places below a subproject, likewise `f-places2`, `f-checks1`,
  `f-checks2`, `f-actions1`, `f-actions2`. The `/data` route keeps it while
  the user navigates.
- **What it contains.** Only the conditions the user filled in — a
  `TableRowFilter[]`, the format `table_views.filter` stores.
- **What it does not contain.** The subproject or place that was open. A
  list narrows by that parent when it queries; the filter itself does not.
  A filter is a property of the table and level, not of the subproject.

### 4.2 Which rows a collection serves

- The publication form has the checkbox **"Aktuellen Filter anwenden"** —
  the exports' wording — enabled when a filter is set for that table and
  level. Checking it copies that filter into the publication's `filter`
  column. That is a snapshot: it does not follow later changes of the list
  filter, and the form shows it as conditions (field, operator, value).
- Example, checks on level 2: one publication with
  `data.typ = "Freiwilligen-Kontrolle"`, a second with
  `data.typ ≠ "Freiwilligen-Kontrolle"` — the apflora Feld- and
  Freiwilligen-Kontrollen, served as two collections from one layer.
- **Scope.** A collection serves the matching rows of the whole project, all
  subprojects alike — the filter does not know the subproject that was open.
  The form says so next to the checkbox. A selection of subprojects per
  publication can be added later.
- The project area and upload layers have no list filter: all rows.
- The filter's fields must exist on the table; the form checks that when
  saving.
- A filter that no longer compiles (a field was deleted) fails closed: the
  collection answers `500` and the error is logged. It never serves
  unfiltered rows.

### 4.3 What consumers can send

- `limit`, `bbox`, `datetime` on `updated_at`, property filters for exact
  matches (`?data_typ=Kontrolle`), `sortby` — the standard parameters.
- Desktop GIS users do not write request URLs. Their software sends `bbox`
  and paging, and they filter the loaded features inside the GIS.
- A server-side filter in the app's own filter format — for scripts that
  build URLs — can be added later; the compiler exists. Not in v1.

### 4.4 Why no SQL

- Exports accept SQL because it runs in the designer's own browser, in
  PGlite, over the rows that browser has synced. Nothing leaves it.
- A publication's SQL would run on the server, for other people, on every
  request. The role that serves collections reads every project's views — one
  process serves all accounts. A designer with a credential could read other
  accounts' data through their own publication. Preventing that needs a
  database role per project; not worth it.
- The structured format compiles to SQL in one shared module with escaped
  literals. If a case is missing, the format grows — the list views and the
  publications get it together.

## 5. What else could break

| What could break | Why | Rule |
| --- | --- | --- |
| Writers publish | Child tables of `vector_layers` need only a writer role today. | A trigger on the new table requires a designer or owner of the layer's project for every write. |
| Observation or `wfs` layers published | Observations are imported data, like WFS layers. | Not offered in the form, and the trigger refuses them. |
| New table readable by every app user | `00_roles.sql` grants `app_user` access to future tables in `public`. | The read policy `vector_layer_member`, as `vector_layer_displays` has it. |
| Secrets in a readable table | Same grant. | Credentials live in schema `oapif`: PostgREST exposes only `public`, there is no shape for it. |
| Layer type changed | The form's type radio switches `own`, `upload`, `wfs`. | While publications exist, a trigger refuses a change of `type`, `own_table`, `own_table_level` or `project_id`. |
| Layer, project or publication deleted | Cascades. | Consumers get `404`. The delete confirmations name the publications. |
| Publication created offline | It is a synced row. | The id is known at once; the server answers `404` until the row has synced. Credentials need a connection. |
| Internal columns in the collection | `bbox` and `sys_period` are bookkeeping. | Not offered in the property checklist. |
| Property names | GeoJSON reserves `type`, `geometry`, `properties`, `id`; upload keys can differ only in case or hold objects. | The export's allocator (unique ignoring case, `_2` suffix), plus reserved `id`, `fid`, `geometry`, `geom`, `wkt`. Objects and arrays become JSON text. |
| New properties later | A field is added, an upload brings new keys. | Published when the designer selects them; the form shows them as new. Nothing reaches outsiders before that. |
| A published property disappears | The designer deletes a field; an upload no longer has a key. | Served as `null` until the designer removes it from the selection, so consumers' field lists stay stable. The form marks it. A property whose type changes is served with the new type; the form marks it too. |
| Filter on a deleted field | Does not compile. | Fails closed (4.2). |
| `sortby`, property filters | Parameter values become identifiers. | Only published properties are accepted, otherwise `400`. Values are parameters. |
| Unknown query parameter | Part 1 core requires `400`. | Accept `f`; reject the rest. |
| Geometry type | Every geometry column is a `GeometryCollection`. | Serve the single geometry or a homogeneous `Multi*` when a feature has one kind, otherwise the collection; state the type in the collection metadata. Verify in QGIS and ArcGIS Pro before building the UI. |
| Upload replaced | `replace` deletes and re-inserts the rows. | Feature ids change. Documented. |
| Expensive requests | No `bbox`, `limit` 10000, deep pages, counts on big layers. | `limit` capped at 10 000, 30 s statement timeout, a read-only database role, a rate limit per credential. `numberMatched` only when the count is cheap — the standard allows omitting it. |
| Load on the auth server | It also serves logins and the Electric sync check. | Own pool and rate limiter. The module can move to its own container unchanged. |
| Forged links | Self-links built from the `Host` header. | Base URL from configuration. |
| Browser clients | A web GIS calls from another origin. | CORS for any origin with the `Authorization` header; no cookies are involved. |
| Data exposure | A credential sees every row that matches the snapshot filter, in the whole project, for people without an app role. | A warning in the form. The history table records who created, changed and deleted publications and filters. |

## Recommended design

### Data model

```sql
CREATE TABLE vector_layer_publications (
  vector_layer_publication_id uuid PRIMARY KEY DEFAULT uuidv7(), -- the collection id
  vector_layer_id uuid NOT NULL REFERENCES vector_layers(vector_layer_id)
    ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  label_de text, label_en text, label_fr text, label_it text,
  label text GENERATED ALWAYS AS
    (coalesce(nullif(label_de, ''), vector_layer_publication_id::text)) STORED,
  description text,
  filter jsonb,      -- TableRowFilter[] as the list view uses it; NULL = all rows
  properties jsonb,  -- ordered names of the published properties
  sys_period tstzrange, created_at timestamptz, updated_at timestamptz,
  updated_by text,
  CHECK (filter IS NULL OR jsonb_typeof(filter) = 'array'),
  CHECK (properties IS NULL OR jsonb_typeof(properties) = 'array')
);
-- vector_layer_publications_history: temporal, like the displays

CREATE SCHEMA oapif;                    -- server-only
CREATE TABLE oapif.project_credentials ( -- credential_id, project_id, label,
  ...                                   -- username, secret_hash, created_by,
);                                      -- created_at, last_used_at, revoked_at
```

- **Views in `oapif`**, one per publishable kind — `project_area`,
  `places_1`, `places_2`, `actions_1`, `actions_2`, `checks_1`, `checks_2`,
  `upload_features` — each exposing `project_id`, the base columns (so list
  filters compile unchanged), `data`, `geometry`; and
  `published_collections`, which resolves a collection id to its publication,
  layer, project and owner label.
- **Shared filter compiler.** The body of `orFilterToSql.ts` moves to
  `backend/auth/rowFilterSql.mjs`, mirrored by `sync-sql` like
  `shapeDefinitions.mjs`; `orFilterToSql.ts` becomes a thin wrapper. The
  server uses it for the snapshot filter.
- **Sync.** A shape `vector_layer_publications` with
  `vector_layer_id IN (vectorLayerIdsOfUser)`. New table and history table
  go into `04_createTables.sql` and `05_createHistoryTables.sql`; the history
  coverage test lists the new table. Kanel's filter (`kanel.config.mjs`)
  currently excludes only foreign tables, so it needs one more clause to
  leave `oapif` out of `src/models/`.

### Triggers and functions

| Object | Effect |
| --- | --- |
| Trigger on `vector_layer_publications` | Designer or owner of the layer's project for insert, update, delete. On insert: the layer is `upload`, or `own` with `own_table` in (`places`, `actions`, `checks`, `current_project_area`). |
| Trigger on `vector_layers`, update | Publications exist → no change of type, table, level or project. |
| Policy `vector_layer_member` | Reads limited to the layer's project members, like the displays. |
| `create_oapif_credential(project_id, label)` | Returns `credential_id`, `username` and the secret — the only time it leaves the server. Designer check inside. |
| `revoke_oapif_credential(credential_id)` | Sets `revoked_at`. |
| `oapif_credentials(project_id)` | Lists a project's credentials without secrets. |

No RPC is needed to publish or unpublish: they are ordinary synced rows.

### Endpoint

`https://features.promote-species.app` — a new DNS record, a Caddy site block
that rewrites to `/ogc{uri}` on `ps_auth:3003` and compresses. In development
the auth server answers on `http://localhost:3003/ogc`.

| Path | Access | Content |
| --- | --- | --- |
| `GET /` | public | landing page |
| `GET /conformance` | public | `core`, `oas30`, `geojson` |
| `GET /api` | public | static OpenAPI document |
| `GET /collections` | credential | only the project's collections |
| `GET /collections/{id}` | credential | title, description, extent, published properties with types, geometry type |
| `GET /collections/{id}/items` | credential | `limit` (default 1 000, max 10 000), `bbox`, `datetime`, property filters, `sortby`, `f`; links `self` and `next`, `numberReturned`, `numberMatched` |
| `GET /collections/{id}/items/{featureId}` | credential | the row's UUID as the feature `id` |

Output is GeoJSON in CRS84 with the `Content-Crs` header. Not in v1: HTML,
the CQL `filter` parameter, a `filter` parameter in the app's format, other
coordinate systems (Part 2), transactions (Part 4).

### Request flow

```
client ──Basic──▶ Caddy ──▶ auth server /ogc/…
                               │ 1. username → credential, verify secret
                               │ 2. id → oapif.published_collections
                               │ 3. credential.project_id = publication.project_id, else 404
                               ▼
                        oapif_reader pool → SQL against oapif.* views
```

The queries run under a new login role `oapif_reader`: `SELECT` on the
`oapif` schema only, `default_transaction_read_only = on`, 30 s statement
timeout, through a second pool (`OAPIF_DATABASE_URL`).

### UI

- **Section.** `WithDisplays.tsx` gets a second section, **"Publikationen
  (n)"**, next to "Anzeigen": the list of publications, or in its place the
  publication form. Designers and owners only (`useMayDesignProject`); the
  add button only for publishable layers.
- **Files**, mirroring the displays: `vectorLayerPublications.tsx` (list),
  `vectorLayerPublication/{index,Form,Header}.tsx`, the routes
  `…/publications/{route,index,$id_/route,$id_/publication}`, nav-data hooks,
  `createVectorLayerPublication` in `createRows.ts`.
- **Form.** Labels in four languages (pre-filled); description; **Zeilen** —
  the checkbox "Aktuellen Filter anwenden", the note that the collection
  covers the whole project, the conditions (own layers of places, actions,
  checks); **Eigenschaften** — a checklist of every property except `bbox`
  and `sys_period`, everything selected when the publication is created, in
  the layer's order; properties that appeared later show as new, ones that
  no longer exist are marked; **Zugriff** — the service URL, the collection
  URL, the username.
- **Credentials** are a project-wide thing: managed once above the
  publications list (create, revoke; the secret is shown once).
- **Delete confirmations** of a layer and of a publication name what
  consumers lose.
- Not in v1: a publications tab in the map drawer, copying a filter from a
  table view.

### Effort

| Part | Estimate |
| --- | --- |
| SQL: table, history, policy, triggers, `oapif` schema, views, role, credential functions | 1.5 days |
| Shared filter compiler | 0.5 day |
| Endpoint, unit tests | 2 days |
| Caddy, compose, env, deploy probe, DNS | 0.5 day |
| Client: list, form, routes, checklist, filter snapshot, credentials, i18n, Kanel | 2.5 days |
| Unit and e2e tests | 1 day |
| Docs, and the QGIS / ArcGIS Pro check | 1 day |
| **Total** | **about 9 working days** |

### Order

1. Shared filter compiler — pure, unit-tested.
2. SQL with unit tests.
3. Endpoint on the dev stack, connected to QGIS and ArcGIS Pro — this gates
   the geometry handling and confirms how the two clients take a changed
   property list.
4. UI.
5. Caddy, DNS, deploy.
6. `dev-documentation.md` and the user docs.

### Testing

- **Unit (PGlite with the real schema, JWT claims set):** the trigger accepts
  the designer and refuses reader, writer and outsider; it refuses
  observation and `wfs` layers; the type change is refused while publications
  exist; the compiler produces the same SQL as before for every value kind;
  the server-side property derivation agrees with `exportOwnGeometries` on
  one fixture; the allocator.
- **E2E:** a designer creates a publication with the current list filter;
  a request context with `httpCredentials` reads collections and items, and
  the items are only the filtered rows; an unknown property gets `400`; a
  wrong password gets `401` with `WWW-Authenticate`; a second project's
  credential gets `404`; a writer sees no section.
- `npm run verify`.

## Risks

- **Client compatibility with geometry collections.** Unverified until step 3
  of the order above.
- **Clients and a changed property list.** That an added property is simply
  a new field at the next load is how GIS clients read a collection; it is
  confirmed in the same step.
- **Compliance.** Aimed at Part 1 core and checked with two desktop clients,
  not certified.
- **Public preview.** The shared preview login has `design` on apflora, so it
  can publish there, and a collection serves the matching rows of the whole
  project. That is harmless only while the project holds Abies alba alone; a
  private species must not be publishable through the shared login.

## Decisions

All settled; none open.

- Credentials per project. Restricting a credential to single publications
  can come later (an allow-list table).
- Properties are chosen per publication: everything selected when the
  publication is created; `bbox` and `sys_period` are not offered.
- A property that appears later is published when the designer selects it.
  One that disappears is served as `null` until it is removed.
- A collection serves the matching rows of the whole project; the form says
  so. A selection of subprojects per publication can come later.
- `datetime` is accepted and filters on `updated_at`.
- No public collections.
- Host: `features.promote-species.app`.
- Own layers in v1: project area, places, actions, checks. Observations and
  `wfs` layers are not publishable.
- Collections live in their own table, one row per collection; the id is the
  publication row's uuid as is.
- The UI is a "Publikationen" section built like "Anzeigen".
- Consumers get the standard parameters; a `filter` parameter in the app's
  format can come later.

## History

Fourth draft:

- The last two decisions are settled: new properties are published when the
  designer selects them; a collection covers the whole project, a selection
  of subprojects can come later.
- The comparison with other feature servers is removed — the choice is
  settled. The sections are renumbered.

Third draft:

- The list filter is defined precisely, with what it does not contain: the
  open subproject.
- No `filter` parameter in the app's format for consumers in v1: standard
  parameters only. Desktop GIS users filter inside their GIS.
- `datetime` accepted, filtered on `updated_at`; `bbox` and `sys_period` not
  offered; the id is the publication row's uuid as is.
- A published property that disappears is served as `null`, so consumers'
  field lists stay stable.

Second draft:

- Collections moved from `published_*` columns on `vector_layers` to the
  table `vector_layer_publications`, so one layer serves several collections
  with different filters.
- Names are gone: the collection id is the row's uuid, the label is
  human-readable and pre-filled with owner, project and layer.
- Row filters: designers snapshot the current list filter; no SQL, with the
  exports' contrast explained.
- Properties are chosen per publication, all selected at first.
- The UI is a "Publikationen" section built like "Anzeigen", not part of the
  layer form.
- Credentials per project, with a path to per-publication restrictions.
- Observations are not publishable; own layers in v1 are project area,
  places, actions and checks.
