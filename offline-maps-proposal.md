# Proposal: offline maps

Status: **implemented** (2026-12-01), the main feature: backgrounds and tile
layers download, serve from the device, refresh and expire; WMS layers since
2026-12-02 ([offline-maps-wms-wfs-proposal.md](offline-maps-wms-wfs-proposal.md));
WFS has its policy fields only. How it works, where things live and what it was
verified with: dev-documentation.md §20. What differs from this proposal:

- **D4 takes two failed probes for offline**, not one: a single dropped
  probe must not blank the map for five seconds.
- **The policy fields take blank as "no limit"** — the placeholders say so —
  instead of an explicit choice between a number and "unbegrenzt".
- **A project the account lost goes only once the sync is up to date.** On
  an empty `projects` table the rule deleted every area at every start; the
  e2e caught it.
- **The add-tile-layer menu prefills the catalog**; the hint to restrict an
  own key to the referer is in the user docs, not in the form.
- Tiles carry their URL in `data-tile-url`; the e2e specs find them by it,
  since a tile's `src` is an object URL.
- The completion notification is shown briefly, the way the sync
  notification is, not for ten seconds.
- **WMS and WFS services a new project starts with are seeded rows**
  (dev-documentation.md §21), decided by the terms and CORS of each service;
  tile layers stay without rows, as this proposal decided: built-in, or a
  catalog entry.

The owner confirmed the readings of CARTO's and swisstopo's terms (D6)
on 2026-12-01.

## Goal

Users download the map layers of an area to their device and work there with
no connection or a bad one. Their own layers and uploaded vector layers
already render offline from PGlite. What is missing is everything the map
fetches per tile and per viewport:

- **Background maps** — OpenStreetMap, CARTO Positron and Dark Matter, Esri
  World Imagery (`src/components/Map/layers/backgroundLayers.ts`) — and the
  project's tile layers (`tile_layers`, `TilesLayer.tsx`). This is the main
  feature.
- **WMS and WFS layers** the project added. Secondary: the design covers them
  and they ship after the main feature.

**Not in scope:** own layers and uploaded vector layers (done), WMTS (no such
layer kind exists — `WmsLayer/WMTS.tsx` is an unused stub, swisstopo arrives
as an ordinary `tile_layers` row), vector tile backgrounds, downloading while
the app is closed, printing.

## How it works

**Downloading.** "Kartenbereich herunterladen" opens a download view: the
map stays and picks the area, a panel beside it (a sheet below on a phone)
holds the rest. The outline on the map is the current view; the user pans and
zooms until it covers the area. In the panel every raster layer of the
project is listed with a checkbox and a zoom level of its own, and while the
map moves the panel recounts — tiles and size per layer and per level, the
total, the time — and, for a provider that charges, how much of its budget
the download uses, with the reason for that budget next to it.
"Herunterladen" starts; a notification shows the progress, and the download
pauses by itself when the connection drops and resumes after.

**In the field.** Downloaded tiles come from the device, online or not: inside
a downloaded area the map never waits for the network. Outside it, three
connection states decide whether tiles are fetched, with which timeout, or
not requested at all (D4). A pill on the map names the state and the
downloaded area in view, or offers one when the user has left them all. A
switch, "Karten nur vom Gerät laden", makes the map cause no radio traffic
whatever the connection does.

**Managing.** The view's second tab, "Heruntergeladen", lists every
downloaded area with size, age, the level of each layer, and with "Anzeigen",
"Aktualisieren" and "Entfernen".

Five choices carry this:

- The map is the picker, and the panel recounts while it moves (D5).
- Every layer gets a zoom level of its own: aerial imagery deep, a street
  map shallower (D5).
- The numbers are shown — tiles and size per level — so the choice is an
  informed one (D5).
- A budget where the provider charges, none where it does not, and the
  reason shown where the budget bites (D6).
- The device first, instead of detecting a bad connection and switching over
  (D2, D4); downloads are explicit and viewing caches nothing (D1).

## What already exists and anticipates this

- **Every raster layer is a Leaflet 2 `TileLayer` loading `<img>` tiles:**
  `Background.tsx:9-12` and `TilesLayer.tsx:21-36` (react-leaflet), WMS
  through the app's own wrapper for Leaflet 2's `WMSTileLayer` class
  (`WmsLayer/WMSTileLayer.tsx:1-8`). Nothing caches tiles — no service-worker
  route (`src/sw.ts:35-104` has the precache, `assets-on-first-use`,
  `pglite-postgis` and `offline-files`), no IndexedDB, no HTTP-cache hints.
- **Leaflet 2.0.0-beta.5 has the hooks**
  (`node_modules/leaflet/src/layer/tile/GridLayer.js`): `createTile(coords,
done)` may be asynchronous and return any element (`:332`); `_isValidTile`
  decides which tiles a view requests (`:796`); `tileerror`, `tileloadstart`
  and `tileunload` report what became of them.
- **Connectivity is already polled.** `ApiDetector.tsx:8` checks the backend
  every 5 s (`isOnline.ts:7`, `HEAD` with a 5 s timeout) into `onlineAtom` and
  `shortTermOnlineAtom`; `startSyncing.ts` sets `onlineAtom` false on network
  errors. Nothing measures quality; there is no `online`/`offline` listener
  and no `navigator.connection`.
- **Offline files are the precedent for device storage**
  ([offline-files-proposal.md](offline-files-proposal.md)): the page fills a
  Cache Storage cache with a CORS fetch and an opaque fallback
  (`src/modules/offlineFiles.ts:102-119`), a pure `planReconcile` decides what
  to download and delete, a manager is mounted once
  (`OfflineFilesManager.tsx`), `navigator.storage.estimate()` feeds
  `offlineStorageAtom`, and boot requests persistent storage
  (`requestPersistentStorage.ts`).
- **Sign-out and an emergency database rebuild delete every IndexedDB
  database whose name matches `/ps|pglite|electric/i`, and every Cache
  Storage cache** (`clearLocalSyncedData.ts:35-37, 122-123`,
  `ensurePgliteDb.ts:62-64`).
- **Active layers are a list of presentation ids** — the `?layers=` URL param
  or `mapLayerSortingAtom` (`useUrlLayers.ts:27`); the background is a
  reserved id in that list (`backgroundLayers.ts:1-5`). `mapBoundsAtom` fits
  the map to bounds (`BoundsListener.tsx:85-93`); the viewport is in
  `mapViewportBoundsAtom`.
- **The layer drawer has sections and switches its content**
  (`LeftMenuDrawer/Layers/index.tsx:9-20`, `LeftMenuDrawer/Content.tsx`) —
  the place for the download view.
- **A provider's own limit exists already**: `tile_layers.max_native_zoom`,
  "Highest zoom level the provider serves tiles for. Leaflet over-zooms
  beyond it" (`04_createTables.sql:2066`). The provider forms are
  `LeftMenuDrawer/Layers/Tile/Editing.tsx:60-139` (label, URL template,
  subdomains, max native zoom, attribution) and
  `src/formsAndLists/wmsService/Form.tsx` and `wfsService/Form.tsx`.
  `tile_layers` syncs whole rows, `wms_services` and `wfs_services` with
  explicit column lists (`backend/auth/shapeDefinitions.mjs:555-596`) — that
  is what new columns touch.
- **WFS features live in React state only** (`VectorLayer/WFS.tsx:114-116`),
  refetched per padded viewport. Uploaded vector layers render from PGlite
  (`VectorLayer/uploadFeatures.ts:5-12`) — that is why they work offline.
- **The schema states the principle for WMS and WFS data already:**
  `vector_layers` "should only contain metadata, not data fetched from wms or
  wmts servers (that should only be saved locally on the client)"
  (`04_createTables.sql:1898`). `wms_layers.local_data_size` and
  `local_data_bounds` (`:1785-1786`) with `WmsLayer/LocalMap.tsx` are an
  unused earlier idea of the same thing.
- **No service worker in `npm run dev`** — no `devOptions` in
  `vite.config.ts` (dev-documentation.md §13). Anything that needs the worker
  cannot run on the dev stack.
- **Measured on 2026-12-01:** `basemaps.cartocdn.com`, `tile.openstreetmap.org`
  and `wmts.geo.admin.ch` answer with `Access-Control-Allow-Origin: *`, so
  the page can `fetch()` their tiles and store readable bytes. CARTO and
  swisstopo also send `ETag` (and swisstopo `Last-Modified`), which makes
  a refresh cheap. Esri World Imagery and swisstopo tiles are 12–29 KB at
  zoom 14–16; CARTO and OSM sizes could not be measured from curl (both serve
  a placeholder image to it), hence the 25 KB assumption.

## Decisions

### D1 — downloads are explicit and per area; viewing caches nothing (recommended)

A tile enters the device only through a download the user started for an
area. That is what makes the list in the menu truthful: every byte on the
device belongs to an area the user named, and removing it frees exactly that.

**Option B (rejected): cache every tile the user views.** No planning needed,
but the coverage is whatever happened to be viewed — holes between visited
places, nothing deeper than the zoom the user happened to use — and nothing
can be accounted or removed safely.

**Option C (rejected): the server packs an area into one file (PMTiles) per
project.** One resumable download and no CORS questions, but a packaging
pipeline, storage and stale packages — and CARTO's terms forbid caching on
the server side (§9.c(3), see D6).

### D2 — downloaded tiles are served from the device, online or not (recommended)

Tile layers and backgrounds answer from the store whenever a tile is there.
The download is not a fallback for a detected offline state; it is the first
source always.

**Option B (rejected): network first, the download only once the app has
decided it is offline.** Under an unstable connection "decided" comes late —
after timeouts — and until then every tile waits for the network. That is the
failure the download was meant to prevent. Device-first removes the question
inside the downloaded areas; D4 handles what is outside them.

The price: inside a downloaded area an online user sees the tiles as they
were at download time. The manager shows the age and offers refresh; D6 adds
automatic refresh where a provider sets a limit. WMS layers are the
exception — see "WMS and WFS".

### D3 — an IndexedDB database read by the page; the service worker stays out (recommended)

A database of the app's own, `ps-offline-maps`, opened and read by the page.
The name matches the wipe filter `/ps|pglite|electric/i` on purpose: sign-out
and the emergency rebuild remove it with everything else, and a unit test
pins the name to the filter.

- It holds metadata per tile — bytes, fetch time, `ETag` — and an index from
  area to tile, so size, age, expiry and removal are exact.
- It works in `npm run dev`, where there is no worker, and the e2e runs on
  the dev stack.
- Nothing waits for the browser's HTTP cache: OpenStreetMap sends
  `cache-control: no-cache`, so even a viewed tile may stall on
  revalidation on a weak link. A stored tile is an `ArrayBuffer`, turned
  into an object URL in the page.

**Option B (rejected): Cache Storage, as offline files do.** It stores
responses, not metadata: size, age and `ETag` would need a second store
anyway, finding an area's tiles means enumerating every entry, and serving
goes through the worker.

**Option C (rejected): a service-worker route.** Absent in `npm run dev`,
killed when idle, and unable to scale parent tiles or draw placeholders.

**Option D (rejected): PGlite or synced tables.** Thousands of image blobs
in the synced database bloat every rebuild, and in a shape Electric would
push them to every member of the project — the reason offline files stayed
out of the database (offline-files-proposal.md, D1).

### D4 — three connection states from what already exists, plus a manual switch (recommended)

One atom, `mapConnectivityAtom`, with three states:

| State      | Tiles outside the downloads                                        | Tiles inside         |
| ---------- | ------------------------------------------------------------------ | -------------------- |
| `online`   | Fetched — 8 s timeout, at most 6 in flight                         | Device               |
| `unstable` | Fetched — 5 s timeout, at most 4 in flight, `priority: 'low'`      | Device               |
| `offline`  | Not requested: nothing drawn outside, a hatched placeholder inside | Device, or scaled up |

When a state is entered:

- `offline` — `navigator.onLine` is false; or `onlineAtom` is false (the 5 s
  probe failed); or 6 tile timeouts or network errors within 20 s.
- `unstable` — the backend probe takes over 2 s or fails once; or 3 tile
  timeouts or network errors within 10 s; or `navigator.connection` reports
  `slow-2g`, `2g` or `saveData` (Chromium only).
- `online` — the default, and again after two fast probes.

What else the states decide:

- **A status response proves reachability.** A 404 or 500 from a tile server
  counts as online; only timeouts and network errors count against it.
- **The in-flight cap protects the sync.** One pan starts 20–60 tile
  requests; over HTTP/2 they can all leave at once and starve the Electric
  stream on a weak link. Tiles wait in a queue instead, and a queued tile
  whose element left the map is dropped, not fetched.
- **Recovery.** `onlineAtom` turning true redraws the layers that drew
  placeholders. `ApiDetector` keeps its 5 s poll; it only records the probe's
  duration as well.
- **The switch.** "Karten nur vom Gerät laden" (`offlineMapsOnlyAtom`,
  per device) treats the map as `offline` whatever the connection is.

**Option B (rejected): `navigator.onLine` alone.** It stays true behind a
Wi-Fi without internet — the most common case of a bad connection — and it
knows nothing about speed.

**Option C (rejected): a bandwidth probe.** It costs data on exactly the
connection that has none, and the app already probes the backend.

The thresholds are starting values. They get tuned with Chrome's network
throttling and one rehearsal in a dead spot before the feature ships.

### D5 — a download view: the map picks the area, every layer gets its own level, and the numbers are shown (recommended)

- **The area is the current view.** The outline follows the view while the
  user pans and zooms. Nothing larger is offered: a project area can be a
  canton (apflora's is 1,729 km²), and tiles for that are not a download but
  a harvest. A polygon is not offered either: tiles are rectangular, a
  polygon would only hide how much gets downloaded.
- **Layers are chosen one by one, each with a zoom level of its own.** Every
  raster layer is listed with a checkbox — the active ones ticked, background
  included — and a stepper, "bis Stufe 17", with its metres per pixel. One
  level for all layers would waste: field work reads the details of aerial
  imagery, so imagery goes deeper than a street map needs to. A layer starts
  at level 17, aerial imagery at 18.
- **The numbers are shown, per layer and per level.** For the current view a
  layer expands into its levels with tiles and size, the chosen one
  highlighted. Each level up has four times the tiles of the one below — for
  a 10 km × 10 km area, one layer, at an assumed 25 KB per tile:

  | Zoom | Metres per pixel | Tiles at this level | All levels up to here |
  | ---- | ---------------- | ------------------- | --------------------- |
  | 0–15 | 3.3 and coarser  | 257                 | 257 (6 MB)            |
  | 16   | 1.6              | 625                 | 882 (22 MB)           |
  | 17   | 0.8              | 2,401               | 3,283 (82 MB)         |
  | 18   | 0.4              | 9,409               | 12,692 (0.3 GB)       |
  | 19   | 0.2              | 37,249              | 50,000 (1.2 GB)       |
  | 20   | 0.1              | 148,225             | 198,000 (5 GB)        |
  | 21   | 0.05             | 590,592             | 789,000 (20 GB)       |
  | 22   | 0.03             | 2,357,760           | 3.1 million (79 GB)   |

  The levels below 16 are nearly free and are needed: to see a 10 km area
  whole, a phone zooms to about level 12, for a 1 km area to about 15. So a
  layer downloads from zoom 0 to its level, and beyond it the map scales
  tiles up three levels.

- **The panel recounts while the map moves**: the total, the time it takes,
  the free storage of the device.
- **A name** is the date by default ("1. Dezember 2026") and editable.

**Option B (rejected): one zoom level for all layers.** It either starves
the imagery or bloats the street map by a factor of four per level.

**Option C (rejected): a fixed deepest level for every area.** A village and
a region differ by three orders of magnitude in tiles; a fixed level is
either useless in the one or enormous in the other.

**Option D (rejected): a dialog instead of a view.** Choosing an area needs
the map visible, the numbers need room, and a dialog hides the one with the
other.

**Deferred: a shortcut per place** ("Karte für diesen Ort herunterladen",
area = the place's geometry plus a buffer). Cheap once the store exists, and
it is the most natural entry point for field work. It needs a decision on the
buffer, so it comes after the first field season's feedback.

### D6 — what may be downloaded is declared, not assumed (recommended; two readings want the owner's confirmation)

Offline maps bulk-download third-party tiles, and providers restrict that.
Who declares what depends on who added the provider:

- **The built-in backgrounds** — OpenStreetMap, CARTO, Esri — are decided in
  code: one module, `sourcePolicies.ts`, is the single place, and a unit test
  pins it.
- **A provider the project adds** — a tile layer, a WMS or a WFS service — is
  decided by the project. Its form gets explicit fields — "Herunterladen
  erlaubt", "Cache-Dauer", "Max. Zoom" and "Budget" — under the helper text
  "Sie sind verantwortlich, dass der Anbieter das Herunterladen erlaubt." A
  layer without the first is not offered for download.
- **Known providers come pre-seeded**, so the second case is a pick rather
  than a research task ("Provider policy fields").

Terms read on 2026-12-01:

| Source                                   | Download  | Stays on the device | Budget                           |
| ---------------------------------------- | --------- | ------------------- | -------------------------------- |
| OpenStreetMap (`tile.openstreetmap.org`) | **never** | —                   | —                                |
| CARTO Positron, Dark Matter              | yes       | **at most 30 days** | **20,000 tiles per offline map** |
| Esri World Imagery                       | yes       | until refreshed     | **20,000 tiles per offline map** |
| swisstopo WMTS (`wmts.geo.admin.ch`)     | yes       | until refreshed     | none                             |

Why, with the terms as read:

- **OpenStreetMap.** The
  [tile usage policy](https://operations.osmfoundation.org/policies/tiles/)
  says "Offline use is not permitted on tile.openstreetmap.org", and
  download-for-offline features "are therefore prohibited". That holds for
  whoever adds the server, so its pre-seeded value cannot be changed.
- **CARTO.** The [Basemap terms](https://carto.com/legal/basemap-terms) §9.c(2)
  forbid caching "on an end user's device … for longer than thirty (30)
  days"; §9.c(1) forbids bulk extraction, §9.c(3) server-side caching.
- **Esri.** "Esri raster basemaps and Esri vector basemaps are offline-enabled
  by default"
  ([glossary](https://developers.arcgis.com/documentation/glossary/offline-enabled/)).
- **swisstopo.** Free use with source attribution and fair-use request
  limits ([FSDI terms](https://www.geo.admin.ch/en/general-terms-of-use-fsdi));
  the [WMTS docs](https://docs.geo.admin.ch/visualize-data/wmts.html) expect
  applications to cache tiles locally.

The budgets:

- **Free providers get none.** swisstopo costs nothing per tile; the device's
  storage is the only limit, and the panel shows it.
- **Providers that charge get a budget in tiles, not a level.** CARTO counts
  every tile as a request against the app's key — 1,000,000 a month for
  commercial use since 2026-12-01 (§12.d) — and that quota belongs to all
  users of the app together: one download of 198,000 tiles would spend a
  fifth of it for everyone. A level is the same for a garden and for a
  canton; a budget adapts. With 20,000 tiles, one layer of aerial imagery
  reaches level 18 for a 10 km square (0.4 m per pixel), 19 for 5 km, 20 for
  3 km and 21 for a 1 km site. 20,000 is a starting value for CARTO and Esri
  alike, to be set with the plan behind each key.
- **The budget is enforced, and explained where it bites.** The layers of a
  provider with a budget cannot be set so that their tiles exceed it:
  "Herunterladen" stays disabled, and the panel says by how much and why —
  "CARTO zählt jede Kachel als Anfrage. Das Kontingent gilt für alle Nutzer
  gemeinsam. Darum begrenzt ein Download CARTO auf 20'000 Kacheln." The docs
  page says the same.
- **Whose key, whose budget.** The built-in backgrounds run on the app's
  keys, and so does any project layer whose template carries one of them —
  the download view compares the key parameter with the configured keys. All
  of these get the app's budget, and no field of a project overrides it. A
  layer on the project's own key gets the project's "Budget": none, or a
  number the project chooses.
- **An owner can bring an own key.** A tile layer's URL template carries the
  key (`04_createTables.sql:2064`), so an owner who adds a paid provider with
  an own key is billed there and decides the rest. With "Hintergrundkarte"
  ticked, the layer is offered as the project's background
  (`is_background`, `Background/index.tsx:56-64`). The key is readable by
  every member of the project — `tile_layers` syncs to all of them
  (`backend/auth/shapeDefinitions.mjs:579-582`) — which is why a browser key
  is restricted to a referer in the provider's dashboard. Whether each
  provider lets a customer allowlist a domain they do not own is to check
  once per provider.

**Option E (rejected): key fields on the project for the built-in
backgrounds.** One background with two sources of keys, a key in a synced
`projects` column, and a second UI — for what a tile layer does today.

- **A provider's explicit limit is never exceeded.** A `max_native_zoom` on a
  tile layer or a scale range in a WMS caps the download on its own.

Two readings want the owner's confirmation:

- **CARTO.** §9.c(2) permits exactly this feature — a cache on the end user's
  device — for 30 days; §9.c(1)'s "downloading or extracting map content in
  bulk" reads as harvesting a basemap, not a user's field area of a few
  thousand tiles. An e-mail to `support-basemaps@carto.com` settles it.
- **swisstopo.** The general terms ask that data for offline systems be taken
  from the download service rather than the web services, while the WMTS docs
  address local tile caches. A per-user field area is local caching in the
  sense of the docs; large areas are not.

**Option B (rejected): download everything and leave the terms to whoever
downloads.** The app would be built to break the rules of its default
background, and a reader in the field is in no position to read terms.

**Option C (rejected): the app researches every provider's terms.** A
project's WMS may be a canton's, a club's or a company's; only the project
can know.

**Option D (rejected): a budget for every provider, as a single number of
megabytes.** It would limit what is free, and megabytes hide what a paid
provider actually counts.

### D7 — offline maps belong to the device and the account (recommended)

An area and its tiles are the user's own, in the local store, never synced.
Nothing changes in the schema for them, in the shapes or in the role
policies.

**Deferred: areas prepared for a whole project.** A designer picks the area
once and every member's device downloads it — the natural next step for a
field campaign. It needs a synced table, a shape, a row in the spec table of
`31_rolePolicies.sql` and a download on each device, so it waits until the
local version has proven itself.

## Design (for the recommended options)

### The store

IndexedDB `ps-offline-maps`, four object stores:

- **`regions`** — key `offline_map_id`: name, `project_id`, bounds
  (`{swLat, swLng, neLat, neLng}`), status (`downloading` with a count done,
  `ready`, `incomplete`, `expired`, `layer changed`), created and last
  refreshed, and per layer a `sourceKey`, its label, its level, its cache
  duration, its budget and a hash of its configuration — as they were at
  download time.
- **`tiles`** — key `tileKey`: `ArrayBuffer`, content type, bytes, fetched at,
  `ETag`, `Last-Modified`.
- **`region_tiles`** — key `[offline_map_id, tileKey]`, indexed by area. A
  tile shared by two areas is stored once and goes when the last link goes.
- **`queue`** — the tiles still to fetch for a downloading area, so a reload
  resumes where it stopped.

The store sits behind a small interface. Unit tests run it against an
in-memory implementation (Node has no IndexedDB); the e2e covers the real
one.

### Tile keys

`sourceKey | z/x/y | r`. `{r}` is Leaflet's retina suffix: a tile is keyed for
the device that downloaded it.

- **Tile layers and backgrounds:** `sourceKey` is a hash of the URL template
  with `{s}` left as a placeholder and the values of `key`, `token`,
  `apikey`, `api_key` and `access_token` parameters removed. The same tile
  reached through another subdomain or after a key rotation is one entry —
  otherwise every CARTO tile would be stored up to four times
  (`subdomains: 'abcd'`).
- **WMS:** `wms_layer_id` plus a hash of the GetMap options (`layers`,
  `styles`, `version`, `format`, `transparent`, `crs`).

Tile size and zoom offset are not used today (256 px, no `detectRetina`); if
they ever are, they become part of the key.

### Serving: the offline tile layer

`OfflineTileLayer` (`src/components/Map/layers/offline/`) is a `TileLayer`
subclass that overrides `createTile`, `_isValidTile` and the error path. The
same loader serves WMS through the app's `WMSTileLayer` wrapper.
`Background.tsx`, `TilesLayer.tsx` and `WMS.tsx` switch to it; opacity,
grayscale and the pane stack stay as they are.

1. **Hit** — the tile is in the store: an object URL (kept in a small
   in-memory cache of about 400, so a pan does not reread the store) goes
   into an `<img>`. No network.
2. **Miss, `offline` or the switch is on** — the nearest stored parent tile,
   up to three levels up, drawn scaled into the child (a `<div>` with a
   background); without one, a hatched placeholder.
3. **Miss, `online` or `unstable`** — `fetch()` through the request scheduler,
   with the state's timeout, aborted when the tile leaves the map. A failure
   draws the placeholder and reports to D4.
4. **Outside every downloaded area, `offline` or switch on** — `_isValidTile`
   returns false and Leaflet never asks.

### Downloading

- **What:** every tile from zoom 0 to the layer's level that intersects the
  rectangle. The count is exact and is the estimate; the size is the count
  times the source's measured average tile size (25 KB until something was
  measured).
- **Order:** zoom levels ascending, and inside each level from the centre
  out. An interrupted download is still a complete map at lower levels, with
  the middle of the area in full detail.
- **Pace:** at most 6 in flight and 4 per host; `Retry-After` is honoured.
  Pauses while `onlineAtom` is false and resumes by itself.
- **Checks:** status 200, an `image/*` content type, 0 < bytes < 5 MB. A WMS
  exception with status 200 fails the content type.
- **Resume:** the queue is persisted; a reload continues. Leaving the page
  while a download runs asks first (`useBeforeunload`).
- **Space:** `navigator.storage.estimate()` before the start — a warning above
  85% of the quota, a stop with a notification on `QuotaExceededError`.
- **Progress:** a notification with a percentage (`notificationsAtom`), a
  count on the drawer's row, the percentage in the "Heruntergeladen" tab.

### Connection states

As in D4. The tile outcomes come from the loader; the probe duration from
`ApiDetector`; `navigator.connection` where it exists.

### Provider policy fields

For the providers a project adds (D6):

```sql
-- on tile_layers, wms_services and wfs_services:
offline_allowed  boolean DEFAULT FALSE -- the project declares: the provider allows downloading
offline_max_days integer DEFAULT NULL -- how long tiles may stay on a device. NULL: no limit
offline_max_zoom integer DEFAULT NULL -- deepest zoom level downloaded. NULL: no limit of ours
offline_max_tiles integer DEFAULT NULL -- tiles one offline map may take from this provider. NULL: no budget
-- wfs_services gets offline_allowed and offline_max_days only: vectors have no zoom
```

- **Sync.** `tile_layers` syncs whole rows, so its columns arrive without a
  shape change. `wms_services` and `wfs_services` have column lists: the new
  columns go there and into the mirrors (`npm run sync-sql`), then
  `npm run models:generate`. The history tables pick them up as they do for
  every column.
- **Write rules** stay those of the row: whoever edits the service or layer
  sets them.
- **Forms.** A group "Offline-Karten" in `Tile/Editing.tsx`,
  `wmsService/Form.tsx` and `wfsService/Form.tsx` (and their create dialogs,
  `wmsLayer/Form/CreateWmsService/`, `vectorLayer/Form/CreateWfsService.tsx`)
  with the switch and the fields. With the switch on, "Cache-Dauer" and
  "Max. Zoom" have to be answered — a number, or explicitly "unbegrenzt" and
  "keine"; blank is not an option. "Budget" is a number of tiles or "kein
  Budget", with the hint "Rechnet der Anbieter pro Kachel ab? Dann hier
  begrenzen." It applies to a layer on the project's own key; one on an app
  key gets the app's budget whatever it says. The group carries the helper
  text that names the responsibility.
- **What reads them.** The download view lists a layer only with
  `offline_allowed`; its stepper ends at `offline_max_zoom`; its tiles count
  against `offline_max_tiles`; expiry reads `offline_max_days`.

**Pre-seeded providers.** `sourcePolicies.ts` holds the built-in policies and
a catalog of known providers, each with a URL pattern, label, attribution,
whether it is aerial imagery, and the four values:

| Provider                              | Matched by                                 | Seeded                                |
| ------------------------------------- | ------------------------------------------ | ------------------------------------- |
| swisstopo Pixelkarte farbe, grau      | `wmts.geo.admin.ch/1.0.0/<layer>/…/3857/…` | allowed, unlimited, no budget         |
| swisstopo SWISSIMAGE (aerial imagery) | same host                                  | allowed, unlimited, no budget         |
| CARTO raster (own key)                | `{s}.basemaps.cartocdn.com/<style>/…`      | allowed, 30 days, no budget           |
| Esri World Imagery (imagery, own key) | `ibasemaps-api.arcgis.com/…/World_Imagery` | allowed, until refreshed, no budget   |
| OpenStreetMap                         | `tile.openstreetmap.org`                   | not allowed, locked                   |
| MapTiler (own key)                    | `api.maptiler.com/maps/…`                  | not allowed until the project decides |

- **swisstopo** stands for three layers, each verified to serve 3857 tiles
  on 2026-12-01: `ch.swisstopo.pixelkarte-farbe`,
  `ch.swisstopo.pixelkarte-grau` and `ch.swisstopo.swissimage`.
- **Attribution** comes with the entry: "© swisstopo" for swisstopo, and for
  CARTO and Esri what `backgroundLayers.ts:51-52` and `:66-67` show today.
- **MapTiler** is not pre-seeded as allowed: the
  [Cloud terms](https://www.maptiler.com/terms/cloud) §5.7 allow "a temporary
  personal cache" and §6.3 forbid "batch or excessive bulk download of map
  tiles". The project decides.
- The add-tile-layer form gets an "Anbieter" picker. Choosing one fills the
  template (a placeholder where a key is needed), label, attribution,
  `max_native_zoom` and the fields. A pasted template that matches an entry
  fills them the same way; without a match they start empty, under the
  helper text. The catalog is for a project's own keys: its paid providers
  are seeded without a budget, because the bill is the project's.
- **Own keys.** Where a key is needed, the form asks for it under the hint
  "Der Schlüssel liegt in der URL und ist für alle Mitglieder sichtbar.
  Beschränken Sie ihn im Anbieter-Dashboard auf promote-species.app."
- Seeded values can be changed, except OpenStreetMap's "never".
- WMS and WFS services are matched by host — `geo.admin.ch` for a start —
  and seeded the same way.

**Option B (rejected): seed rows into every project**, as the project area
layer is seeded. swisstopo layers mean nothing outside Switzerland, and rows
nobody asked for clutter the drawer. The picker gives the same convenience at
the moment of need.

### UI

- **Drawer.** A last section "Offline-Karten": "{n} Karten · {size}" and the
  button "Kartenbereich herunterladen", both opening the download view.
- **The download view** takes over the drawer's content with two tabs,
  "Herunterladen" and "Heruntergeladen". The map stays and is the picker: the
  outline is the current view and follows it as the user pans and zooms.
- **Tab "Herunterladen".**
  - **Area.** "Ausschnitt: 10.2 km × 6.4 km · 41 km²".
  - **Layers.** One row per raster layer: checkbox, name, provider, the key
    in use ("App-Schlüssel" or "eigener Schlüssel"),
    the stepper "bis Stufe 17 · 0.8 m/Pixel", and "3'283 Kacheln · 82 MB ·
    ca. 3 Min." A layer not allowed shows that in place of its checkbox
    (OpenStreetMap: "Der Anbieter erlaubt kein Herunterladen").
  - **Levels.** A row expands into the table of its levels — tiles and size
    for the current view, the chosen level highlighted, levels beyond the
    provider's last one left out.
  - **Budget.** Under the layers of a provider with a budget:
    "CARTO: 3'283 von 20'000 Kacheln", red above it, with "Warum?" beside it
    for the reason. Free layers read "kein Budget".
  - **Storage and time.** "Speicher frei: 12 GB" and the estimated time of
    the total.
  - **Start.** "Herunterladen", disabled while a budget is exceeded, until a
    level goes down or the area shrinks.
- **Tab "Heruntergeladen".** A row per offline map: name, size, age, the
  level of each layer, status. Actions: "Anzeigen", "Aktualisieren"
  (disabled with a hint while offline), "Entfernen". The total and the app's
  storage use under the list.
- **"Anzeigen"** fits the map to the area (`mapBoundsAtom`) and, when the
  current background has no downloaded tiles but the area has another,
  asks before switching ("Hintergrundkarte «Positron» einschalten?") — via
  `useUrlLayers().setLayers` or `mapLayerSortingAtom`. A dark-theme phone
  that only downloaded the light background is the case this covers.
- **On the map**, only while the state is not `online` or the switch is on: a
  pill at the top — "Offline · «1. Dezember 2026»", or "Offline · kein
  Kartenausschnitt heruntergeladen" with a button to the manager — and the
  outlines of the downloaded areas.

### Lifecycle

- **Expiry.** A tile older than its cache duration is not served and is
  deleted at boot and once a day.
- **Refresh.** Conditional requests (`If-None-Match`, `If-Modified-Since`): a
  304 renews the fetch time without downloading. While `onlineAtom` is true
  and `saveData` is off, an area at 80% of its cache duration refreshes by
  itself, one at a time — otherwise CARTO areas would expire in the field.
- **A changed layer.** A WMS layer with another hash than at download time
  marks the area "Ebene geändert – aktualisieren".
- **Lost access.** After the initial sync applied, while online: an area
  whose project is no longer in `projects` is removed — the layers it points
  at are gone.
- **Sign-out** removes the store through the existing name filter; no code,
  a test instead.
- **A new store version** empties it; the manager then says so.

### Rules for changes

1. Every raster layer renders through `OfflineTileLayer`. A react-leaflet
   `<TileLayer>` for map data is a bug.
2. Tiles enter the store only through the download engine. For the reason
   `src/sw.ts:83-89` gives for files: written as a side effect, removing an
   area could never free its space.
3. A new built-in source goes into `sourcePolicies.ts` first. OpenStreetMap
   stays `never`.
4. Anything that changes the bytes a URL returns goes into the tile key.
5. The database name keeps matching `/ps|pglite|electric/i`.
6. A template that carries one of the app's keys gets the app's budget,
   whatever the fields of a project say.

## WMS and WFS

Both after the main feature, in this order. Their policy comes from the
provider fields of their service.

### WMS

- **Same loader**, keyed as under "Tile keys"; the zoom range ends at the
  layer's presentation zoom and at its "Max. Zoom".
- **Network first while online.** WMS layers change — parcels, protection
  zones, works — so a downloaded layer shown from the device would freeze at
  download time and form a seam against everything outside the area. Only
  `unstable`, `offline` and the switch use the device copy. This is the one
  exception to D2.
- **Pace and size.** A WMS renders each tile on request: at most 2 in flight
  per service, and the view samples 5 tiles for its size estimate, since
  there is no typical WMS tile.
- **Errors.** `onTileError.ts` reads the body the loader already fetched
  instead of fetching the tile URL again; its exception notification stays.
- **No opaque fallback needed.** Every WMS the app can add sends CORS
  headers — capabilities are fetched cross-origin by the page
  (`getCapabilities.ts:18-20`) — so its tiles can be fetched the same way.
- **Legends** are local already where a `legend_image` was stored:
  `wms_service_layers` syncs whole rows, and the drawer renders the image as
  a data URL (`Legends/WMS.tsx:16-25`). A layer with only a `legend_url`
  has none offline.
- **Popups need the server.** `GetFeatureInfo` has no offline form; the docs
  say so and point to the WFS of the same service.
- **Old idea.** `wms_layers.local_data_size`, `local_data_bounds`,
  `LocalMap.tsx` and `showLocalMapAtom` can go. They are columns, so that is a
  schema change of its own.

### WFS

- **Today.** One `GetFeature` per padded viewport into React state; nothing
  persists.
- **Offline copy.** A client-only PGlite table, `_ps_offline_wfs_features`,
  like `_ps_local_meta` — with a GiST index, so the viewport query is the one
  `uploadFeatures.ts` uses. `WFS.tsx` renders from it while the state is not
  `online`, from the service otherwise.
- **Download.** One `GetFeature` per sub-box of the area, split until each
  box is under `max_features` (1000 by default; today the column limits
  nothing on the wire — the server's cap rules). `resultType=hits` counts
  where the service supports it; a truncated box is reported, not hidden.
- **Click info.** `ClickListener`'s WFS branch queries the local table while
  offline.
- **First a half-day spike** against two services the projects use, for caps,
  `hits` support and volumes — then the estimate.

## Tests

- **Unit** (`tests/offlineMaps/`): the tile range of a rectangle (the numbers
  above), key normalization, the per-level counts of a view, the level
  defaults, the budget (the layers of a provider with a budget sum to at most
  it; providers without one are not capped; a project layer with an app key
  in its template gets the app's budget), the state machine of D4
  (sequences of probes and tile outcomes, hysteresis, recovery), the built-in
  policies (OpenStreetMap never, CARTO 30 days and 20,000, the store name
  against the filter), the catalog (a sample URL of every seeded provider
  matches its entry; OpenStreetMap stays locked), the expiry sweep, and the
  store against its in-memory implementation.
- **E2E on the dev stack** — no worker needed, since the page reads the
  store. `e2e/offline-maps.spec.ts` routes the tile hosts through
  `page.route` with a fixture PNG and counts what leaves the browser:
  download the current view to a low level → the store holds the tiles →
  `context.setOffline(true)` → reload the map route (opened before going
  offline, dev-documentation.md §13) → the tiles are `blob:` images and no
  request left → zoom in → a scaled parent → pan out → outline and pill →
  back online → the placeholders refill. A second spec delays and aborts tile
  responses and asserts `unstable` and the in-flight cap.
- **Rehearsal.** Chrome's throttling ("Slow 3G", offline) and one afternoon
  in a dead spot with a phone, before the release.

## Documentation

Part of the first milestone, not before it: a page in `/docs` for a feature
that does not exist would mislead users, and a section for code that does not
exist would mislead agents.

- **User docs.** A new page `docs/docsMd/offline-maps_{de,en,fr,it}.md`
  ("Karten offline nutzen" / "Offline maps"), an entry after `offline` in
  `docs/metadata.ts`, `npm run docs:build`, the generated HTML committed.
  Sections: what it does; download an area (the view, the levels, how to read
  the numbers); budgets (why providers that charge are limited and what the
  number means); in the field (poor connection, outside the area, zooming
  in); manage (refresh, remove); own providers (the fields and the
  responsibility that comes with them); own keys (adding a provider with an
  own key, what it costs, how to restrict the key); good to know — OpenStreetMap cannot be
  downloaded, some maps expire after 30 days, sign-out removes them, install
  the app, keep it open while downloading, WMS popups need the server. The
  `offline` page gets a "Karten" paragraph pointing there, and the README's
  "Field-Ready" a sentence.
- **For agents.** `dev-documentation.md` gets `# 20 Offline Maps`: What it
  is (linking here and the user docs), Where things live, The store and tile
  keys, Source policies, budgets and the seeded providers (with the terms
  links and the day they were read), Provider policy fields, Downloading,
  Serving, Connection states, Lifecycle, Rules for changes, Verified with,
  Not in v1. `CLAUDE.md` gets the standing rules: under **Offline-First &
  Sync** the store and its lifecycle, under **Geospatial Features** that
  raster layers render through the offline layer and where the policies live,
  under **Testing sync as an agent** that `e2e/offline-maps.spec.ts` is the
  test for offline maps, and the Esri row of the environment table ("no
  offline downloads") points to §20.
- **After implementation** the Status paragraph of this file points to §20.

## Caveats

- **Terms.** The two readings in D6 — CARTO and swisstopo — are confirmed
  by the owner (2026-12-01).
- **Budgets.** 20,000 tiles for CARTO and Esri is a starting value, to be
  set with the plans behind the keys.
- **A free provider can still be asked for too much.** Without a budget, the
  device's storage and the shown time are what stop a download of 79 GB.
- **iOS.** Storage of a site that is not installed is erased after 7 days
  without use (dev-documentation.md §13). Field users install the app first
  and download then.
- **Open and awake.** A download runs while the page is open; a phone that
  sleeps interrupts it, and it resumes.
- **Age.** Device-first means an online user sees the tiles as downloaded,
  until a refresh.
- **Blurred beyond the download.** Scaling stops three levels above the
  downloaded one.
- **Backgrounds by theme.** A device that switches to the dark theme changes
  its background; if only the other was downloaded, the pill offers it.

## Effort sketch

Estimates, not measurements.

1. Store, tile keys, tile range, built-in policies, unit tests — 2 days.
2. `OfflineTileLayer`: device-first, scheduler, timeouts, scaled parents,
   placeholders — 1.5 days.
3. Download view: live numbers, a level per layer, budget, progress, resume —
   3 days.
4. Provider policy fields: four columns on three tables, shapes, forms,
   catalog, tests — 1 day.
5. "Heruntergeladen", outlines, pill, lifecycle (expiry, refresh, lost
   access) — 1.5 days.
6. Connection states, switch, e2e — 1.5 days.
7. Docs in four languages, `dev-documentation.md` §20, `CLAUDE.md`, i18n —
   1 day.
8. `npm run verify`, e2e on the dev stack, the rehearsal — 0.5 day.

Roughly two and a half weeks including verification. WMS two to three days
after that; WFS two to three days after the spike.
