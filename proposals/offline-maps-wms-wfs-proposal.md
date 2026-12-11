# Proposal: offline maps for WMS and WFS layers

Status: **implemented** — WMS on 2026-12-02, WFS the same day. The second
step of [offline-maps-proposal.md](offline-maps-proposal.md): its "WMS and
WFS" section, worked out to the file. How it works and what it was verified
with: dev-documentation.md §20. What differs from this proposal:

- **D3: the layer id is not part of the source key.** Two layers with the
  same request share their tiles; the id is stored beside it (`layerId`) to
  find the layer's configuration of today. The CRS is not hashed either: it
  is the map's, which the app never changes.
- **D2: a lost connection is not a failed tile.** Where the server does not
  answer — a timeout, a network error — the device stands in and nothing is
  reported; the connection state tells it. Only an answer that is no tile
  (an exception report, a status) is reported, after the one retry in place.
- **D4: the sample is taken at the view's own zoom** — tiles the service has
  just delivered — not at the chosen level.
- **Some WMS label a picture `application/octet-stream`.** The engine and
  the loader tell a picture by its first bytes where the type does not
  (`tileImage.ts`); such tiles download.
- **"Ebene geändert" is derived in the view, never stored** (the stored
  status has no such value). Refreshing such an area re-plans it with the
  configuration of today: the changed layer downloads anew, the stored tiles
  of the other layers are linked, not fetched.
- **A WMS layer names its service by its host.** `wms_services.label` is a
  generated column holding the url.

WFS:

- **D11, the spike:** both services were UMN MapServer (the federal wild
  quiet zones, Zürich's OGD data). `resultType=hits` works in 1.1.0 and
  2.0.0; `count`/`startIndex` page; no cap below what was asked for; the
  answer in EPSG:2056, easting first; a bare x,y bbox in that CRS filters,
  one in EPSG:4326 is silently ignored; GeoJSON features carry **no id**.
- **A polygon weighs 13.6 KB on average**, not 600 bytes (that holds for
  points). So a request is bounded by measured bytes too (16 MB, at most
  2'000 features, at least 20), the view measures a sample of 20 instead of
  assuming, and the time is estimated from the sample.
- **D8: the count is asked per box**, not only per area — the boxes need
  their counts to be planned (the area's count is reused for the root). And
  where a service delivers fewer features than it counted, the box is split
  and the quarters are counted anew: a cap below the count costs no
  features. A 1.0.0 service, which does not count, is fetched by what comes
  back and split where that is the most a request carries.
- **D8: the hash is the rule, not the fallback** — no id comes from these
  services. The row also stores its bytes, for the area's size.
- **D9: the renderer keeps its fetch while online** and lets the table stand
  in where the fetch fails; not online it does not ask at all. The query
  runs over the downloaded areas that hold the layer; none, nothing is
  queried.
- **D10: a click outside every area that holds an active WFS layer says so
  once offline**, instead of a request that can only fail.
- **The table is created at each exit of `SqlInitializer`**, after the
  schema: it needs PostGIS, which exists only then. It is no part of the
  stamp.

## Goal

A user downloads an area with WMS and WFS layers in it and works there with no
connection or a bad one:

- **WMS layers** render from the device, at the downloaded levels and scaled
  beyond them, like tile layers do.
- **WFS layers** render from features stored on the device; their info by click
  works as it does now.

**Not in scope:** the info of a WMS layer offline (a GetFeatureInfo request the
server answers per pixel — there is nothing to store; the app says so while
offline), WMTS (no such layer kind), downloading while the app is closed.

## What exists today

- **WMS** renders through the app's wrapper for Leaflet's `WMSTileLayer`
  (`WmsLayer/WMS.tsx`, `WmsLayer/WMSTileLayer.tsx`): `url`, `layers`,
  `version`, `format`, `transparent`, the presentation's zoom range. A failed
  tile is fetched a second time to read the server's exception
  (`WmsLayer/onTileError.ts`). Legends are local where a `legend_image` was
  stored (`wms_service_layers` syncs whole rows).
- **WFS** fetches one `GetFeature` per padded viewport into React state and
  reprojects it to WGS84 (`VectorLayer/WFS.tsx`): `typeName`, `version`, the
  service's `default_crs`, `info_format` as the output format. `max_features`
  (1000 by default) limits nothing on the wire. Nothing persists.
- **Uploaded vector layers** render from PGlite with a viewport query
  (`VectorLayer/Upload.tsx`, `uploadFeatures.ts`: `geometry &&
ST_MakeEnvelope(…)`), and their features answer clicks by hit-testing what is
  rendered (`ClickListener`). That is the model for WFS offline.
- **Client-only tables in PGlite** exist: `_ps_local_meta`, `_ps_sync_parked`
  are created by `SqlInitializer.tsx` and never synced.
- **The policy fields** for WMS and WFS services exist and are in their forms
  (`OfflinePolicyFields.tsx`): `offline_allowed`, `offline_max_days`,
  `offline_max_zoom`, `offline_max_tiles` on `wms_services`; the first two on
  `wfs_services`. The production database has the columns. Nothing reads them
  yet.
- **Offline maps** (dev-documentation.md §20): the IndexedDB store, the tile
  keys, the engine, the connection states, the view, `OfflineTileLayer` with
  its loader, the CORS probe and the image fallback, the lifecycle.
- **A click on a WMS layer while offline** asks nothing and shows a hint.

## Decisions

### D1 — WMS renders through the offline tile layer (recommended)

The loader of `OfflineTileLayer` (device first, scaled parent, placeholder,
network through the scheduler, image fallback) moves into a helper that any
Leaflet tile layer can use; `OfflineTileLayer` (XYZ) and a new
`OfflineWMSTileLayer` (Leaflet's `WMSTileLayer`) both delegate to it. `WMS.tsx`
switches to the new layer; its pane, opacity, grayscale and the redraw key in
`Layer.tsx` stay as they are.

**Option B (rejected): a second, offline-only layer under the WMS layer.** Two
layers for one source fight over the same pixels and double the requests.

### D2 — WMS answers from the device only when the connection is not `online` (recommended)

As the first proposal decided: WMS layers change (parcels, protection zones,
works), so a downloaded layer shown from the device while online would freeze
at download time and form a seam against everything outside the area. Online,
the WMS is asked first; when that fails with a timeout or a network error, the
device answers — a stored tile, else a scaled parent, else the placeholder.

### D3 — one source key per GetMap configuration; URLs from Leaflet itself (recommended)

- The source key of a WMS layer is a hash of what selects the picture: the
  service URL, `layers`, `styles`, `version`, `format`, `transparent`, `crs`
  and the layer id. Not `bbox`, `width`, `height`, `x`, `y` — those are the
  tile. A changed layer configuration is another key, and the area shows
  "Ebene geändert – aktualisieren" (the stored `configHash` differs).
- The download queue keeps the GetMap parameters, and the URL of a tile comes
  from a detached Leaflet `WMSTileLayer` instance's `getTileUrl` — the exact
  URL the map layer requests, whatever Leaflet's parameter order and encoding.

### D4 — a WMS download is polite and its size is measured (recommended)

At most two requests in flight per WMS service (a WMS renders each tile on
request), and the view estimates the size from a sample of five tiles of the
current view instead of the assumed 25 KB.

### D5 — a WMS layer is probed before it can be downloaded (recommended)

The view fetches one GetMap tile; a service the page cannot read (no CORS)
is left out with the hint, as for tile layers. Most WMS services send the
headers — their capabilities are fetched cross-origin to add them at all.

### D6 — the server's exception is read from the body the loader already has (recommended)

A WMS answers an exception with status 200 and an XML body. The loader sees
that body: it hands it to the existing exception parser, so `onTileError.ts`
fetches nothing a second time. In a download such a tile counts as failed.

### D7 — offline WFS features live in a client-only PGlite table (recommended)

`_ps_offline_wfs_features`, created by `SqlInitializer.tsx` like
`_ps_local_meta`: the area's id, the vector layer's id, the feature id,
`properties jsonb`, `geometry geometry(Geometry, 4326)`, `fetched_at`, with a
GiST index and an index on the area. Never in a shape, never in
`31_rolePolicies.sql`: it is the browser's alone.

**Option B (rejected): an object store of the offline maps IndexedDB.** It
would need its own spatial index; PGlite has `&&` with a GiST index and the
rendering path of the uploaded layers ready.

**Option C (rejected): the synced `vector_layer_geoms`.** In a shape Electric
would push every feature to every member of the project, and the schema says
so itself: WFS data is "saved locally on the client"
(`vector_layers`' comment, `04_createTables.sql:1898`).

### D8 — a WFS download counts first, then fetches in sub-boxes (recommended)

Per area and layer: the area's bounds in the service's CRS (as `WFS.tsx`
builds them), one `GetFeature` with `resultType=hits` where the version has it
(1.1.0, 2.0.0) for the count; then the area is fetched in boxes, `count` set
to the cap, and any box that returns the cap is split in four until each is
under it. A feature id that the service omits is a hash of its geometry and
properties. The rows of a layer go into the table in one transaction per box.

The cap is 50,000 features per layer and area; the view shows the count and
warns above it. The server's own cap is found by the spike (D11).

### D9 — a WFS layer answers from the device only when the connection is not `online` (recommended)

As for WMS (D2), for the same reason. `WFS.tsx` renders the local table through
the viewport query of the uploaded layers when the state is not `online`, and
falls back to it when a fetch fails online. Styling, `display_by_property` and
clustering are unchanged: they read the features' `properties`.

### D10 — offline, a click asks no WFS (recommended)

`ClickListener`'s WFS branch sends a `GetFeature` for the clicked point. While
offline it is skipped: the rendered features are hit-tested already, which is
why WFS info works offline today.

### D11 — a half-day spike against two real services comes first (recommended)

For caps, `hits` support, CORS on `GetFeature`, CRS quirks and volumes. Then
the estimate for WFS stands.

## Design (for the recommended options)

### The region record

A region's `layers[]` entry gets a kind and what the kind needs:

```ts
type OfflineMapLayer = {
  kind: 'tiles' | 'wms' | 'wfs'
  // tiles: sourceKey, template, subdomains — as today
  // wms: sourceKey, wms: { url, params: { layers, styles, version, format, transparent } }
  // wfs: vectorLayerId, wfs: { url, typeName, version, outputFormat, crs }
  label
  provider
  keyKind
  level
  maxDays
  budget
  imagery
  configHash
}
```

Entries without `kind` are tiles, so the store needs no new version.

### WMS: the layer

`OfflineWMSTileLayer extends WMSTileLayer` with the `createTile`,
`_isValidTile` and `_removeTile` overrides of `OfflineTileLayer`, both on the
shared loader. The host gets `networkFirst: true`: online, the network is
asked first and the device answers when that fails.

### WMS: download

The engine's queue items carry the GetMap parameters; `urlOfItem` builds the
URL through the detached `WMSTileLayer`. The engine runs two schedulers —
tiles at six in flight and four per host, WMS at four and two — and picks by
the item's kind. Everything else is as for tiles: the order (levels ascending,
centre out), the 15 s timeout, `Retry-After`, the stop after ten failures in a
row, the queue that survives a reload. A refresh sends the validators.

### WFS: download

A second job type next to the tile engine, in `actions.ts`:
`downloadWfs(area, layer)` counts (D8), fetches the boxes, reprojects to
WGS84 the way `WFS.tsx` does, and writes the rows. It reports its progress into
the region's counters the way the engine does. A refresh deletes the layer's
rows of the area and downloads again, in one transaction per box so a stopped
refresh leaves the old rows until the first new box lands.

### WFS: rendering

`WFS.tsx` keeps its fetch for `online`. Otherwise it runs the uploaded layers'
query on `_ps_offline_wfs_features` with the viewport envelope, maps the rows
to features like `uploadFeature`, and hands them to `VectorFeatures`. The
fetched values are remembered for `display_by_property` as today.

### The download view

- WMS layers of the project are listed like tile layers, with a level and the
  numbers; the size from the five-tile sample (D4), the time from the sample's
  latency at two in flight. The budget is the service's `offline_max_tiles`.
- WFS layers are listed with the feature count and the storage it takes (a
  measured 600 bytes per feature until something was measured), no level.
- Policy from the services' fields, as for tile layers
  (`resolvePolicy` gets the WMS and WFS cases).

### Lifecycle

- **Expiry:** rows of a WFS layer past the service's `offline_max_days` are
  deleted in the sweep; an area that lost every layer to it stays `expired`.
- **Removal** deletes the area's rows. **Sign-out** wipes PGlite with them.
- **Lost access, interrupted downloads, the leave-page prompt:** as for tiles.

### Rollout

The backend must be deployed (`npm run deploy-backend`) for the WMS and WFS
policy columns to sync — the shapes are baked into the auth image. Until then
the fields stay on the device that set them. The frontend after it.

## Tests

- **Unit:** the WMS source key (same configuration, another tile: one source;
  another style: another), URL parity — for sample coordinates the queue's URL
  is Leaflet's `getTileUrl`; the WFS box splitting (a box at the cap is split,
  one under it is not; the count of a `hits` answer); the feature id fallback.
- **E2E on the dev stack**, the WMS server routed in the page like the tile
  server: download at a low level → the store holds exactly the planned tiles
  → "device only" serves them with no request → online again the WMS is asked
  first → a changed layer shows "Ebene geändert" → an exception body with
  status 200 counts as failed. For WFS: a routed service answers `hits` and
  `GetFeature` → the rows are in the table → "device only" renders them from
  the table with no request → a click offline asks nothing and shows the
  feature's info.
- **The spike's two services by hand**, online and in Chrome's offline mode.

## Documentation

- **User docs:** the "WMS and WFS cannot be downloaded yet" sentences go, in
  the four `offline-maps_*.md`; a paragraph each on WMS (levels, info needs a
  connection) and WFS (features, count).
- **For agents:** dev-documentation.md §20 gets the WMS layer and key, the WFS
  table and download; `CLAUDE.md` one line under Geospatial Features.

## Files this touches

For whoever else works in the tree: `WmsLayer/WMS.tsx`,
`WmsLayer/WMSTileLayer.tsx`, `WmsLayer/onTileError.ts`,
`layers/offline/OfflineTileLayer.ts` and `.tsx`, a new `OfflineWMSTileLayer`,
`VectorLayer/WFS.tsx`, `ClickListener/index.tsx`, `SqlInitializer.tsx`,
`src/modules/offlineMaps/{types,plan,downloadEngine,estimate,sourcePolicies,actions}.ts`,
`LeftMenuDrawer/OfflineMaps/*`, the four user docs, `dev-documentation.md`,
`CLAUDE.md`. No SQL in `backend/db/init/` changes: the columns exist.

## Caveats

- **A WMS can be slow to download.** Two requests per service is polite; a
  large area at a deep level takes its time. The view shows the estimate.
- **Servers cap WFS results silently.** The sub-box splitting finds the cap;
  a service that returns the cap for every box however small stops at a depth
  of six and reports the layer as truncated.
- **Geometry columns are not simplified.** Features are stored as delivered.
- **The spike decides the WFS estimate.** The cap, the splitting and the
  measured bytes per feature are tuned against real services.

## Effort sketch

Estimates, not measurements.

1. WMS: the shared loader, `OfflineWMSTileLayer`, `WMS.tsx` on it — 1 day.
2. WMS: source key, queue parameters, URL parity, two schedulers — 0.5 day.
3. WMS: the view (probe, sample, budgets), the exception body — 0.5 day.
4. WMS: unit and e2e tests — 1 day.
5. WFS: the spike — 0.5 day.
6. WFS: the table, the download job, the rendering — 2 days.
7. WFS: the view, the click, unit and e2e tests — 1.5 days.
8. Docs, i18n, `npm run verify`, the e2e on the dev stack — 0.5 day.

Roughly seven days including verification: three for WMS, four for WFS.
