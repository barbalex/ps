# Proposal: our own tiles under the OpenStreetMap backgrounds

Status: **shelved** (2026-12-02), nothing built. The owner decided the same
day for swisstopo's layers inside Switzerland, which exist and download
without limit, instead of a tile server of our own. Kept for its findings:
the terms of self-rendered tiles, the tools, and the rectangle that splits a
background into a part inside Switzerland and one outside — that part carries
over.

Was: **proposal** (2026-12-02). Grows out of
[offline-maps-proposal.md](offline-maps-proposal.md) D6: OpenStreetMap's own
servers stay never, and inside a rectangle around Switzerland the three
OpenStreetMap-based backgrounds draw tiles this app renders itself, which
download without limit.

## Goal

The three OpenStreetMap-based backgrounds — OpenStreetMap, Positron and Dark
Matter — keep their place in the app and show, inside a rectangle around
Switzerland, the tiles of a tile server of our own:

- **Offline without limits.** Inside the rectangle they download with no
  cache duration and no tile budget. This is the area the app will initially be used most.
- **Three looks**, as today: coloured, light and dark, from one set of data.
- **Outside the rectangle nothing changes.** OSM's own tiles under the
  coloured look, CARTO's under Positron and Dark Matter, under today's
  policies.
- **Links keep working.** The backgrounds keep their ids: a shared `?layers=`
  link, a saved selection and the default background lead to the same layer.

**Not in scope:** vector tiles rendered in the browser (step two, on the same
server — D1), imagery (swisstopo's and Esri's exist), tiles beyond the
rectangle, and any relaying of OSM's or CARTO's tiles through our server
(D7).

## What exists today

- **The backgrounds** are pseudo layers with reserved ids
  (`backgroundLayers.ts`), rendered through `Background.tsx`: one
  `OfflineTileLayer` per background. OpenStreetMap is the keyless default,
  Positron and Dark Matter run on the app's CARTO key.
- **The policies** are decided in `sourcePolicies.ts`: OpenStreetMap's own
  servers are locked, CARTO keeps tiles 30 days on a device and the app's key
  has a budget of 20,000 tiles per area.
- **Leaflet 2.0.0-beta.5 limits a tile layer to a rectangle.** `GridLayer` has
  a `bounds` option and loads a tile only when its bounds overlap it
  (`LatLngBounds.overlaps`, strict: a tile whose edge lies on the rectangle's
  edge is outside). `OfflineTileLayer._isValidTile` calls it first, so the
  option holds for the offline tile layer too.
- **Planning counts every tile of an area per layer.** `plan.ts` queues
  `orderedTiles(region.bounds, level)` for each of a region's layers,
  `estimate.ts` counts and budgets with `tilesUpTo(bounds, …)`, and
  `coverage.ts` answers from an area's bounds whether a tile is downloaded. A
  stored layer (`OfflineMapLayer`) names one source: tiles, a WMS or a WFS.
- **The server** is one dedicated Linode Instance with 2 CPU Cores, 4 GB RAM and 80 GB Storage with docker compose (`backend/docker-compose.yml`)
  behind Caddy, one site block per subdomain; `deploy-backend.sh` rsyncs
  `backend/` to it.
- **The terms, read on 2026-12-01 and 2026-12-02.**
  - OSMF's [tile usage policy](https://operations.osmfoundation.org/policies/tiles/)
    applies to `tile.openstreetmap.org` alone, says "Offline use is not
    permitted on tile.openstreetmap.org", and names the way out: "If you
    require offline maps, use self-hosted tiles or a provider that explicitly
    allows offline/prefetching." It also says "We generally do not recommend
    putting your own caching proxy in front of tile.openstreetmap.org."
  - CARTO's [basemap terms](https://carto.com/legal/basemap-terms) §9.c(3)
    forbid server-side caching.
  - What we render ourselves falls under the ODbL. OSMF's [attribution
    guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines)
    ask for the credit "OpenStreetMap", linked to openstreetmap.org/copyright,
    in a corner of the map, and allow "Map data from OpenStreetMap" for maps
    rendered to one's own design. Raster tiles are a Produced Work: credit and
    licence notice, no share-alike. None of it reaches the app's own data.

## Decisions

### D1 — the server renders; the browser keeps showing raster tiles (recommended)

One data file, three styles, three XYZ endpoints. The browser's rendering path
does not change: a composite background is two `OfflineTileLayer`s.

**Option B (deferred): vector tiles rendered in the browser.** One download
would serve every look, and the downloads would shrink to a few hundred tiles,
since vector tiles end at level 14. It costs MapLibre inside Leaflet
(`maplibre-gl-leaflet`), a vector kind in the offline store, the styles' fonts
and sprites on the device, and WebGL on field devices. It uses the same data
and server, so it can follow without undoing D1.

### D2 — the OpenMapTiles schema, built with Planetiler, with three open styles (recommended)

The three looks exist as open styles for this schema, and two of them are the
ones CARTO renders for the app today:

| Look     | Style                  | Under it, outside the rectangle |
| -------- | ---------------------- | ------------------------------- |
| coloured | `osm-bright-gl-style`  | OSM's own tiles                 |
| light    | `positron-gl-style`    | CARTO Positron                  |
| dark     | `dark-matter-gl-style` | CARTO Dark Matter               |

Their code is BSD-3-Clause; the designs of Positron and Dark Matter are CC BY
3.0 (Stamen and Paul Norman for CartoDB) and are credited. Planetiler
(Apache-2.0) builds the vector tiles from OSM extracts, to the schema's
deepest level, 14 (the spike confirms the tool's default); the server renders
every level from them.

**Option B (rejected): the Protomaps planet build.** No build step, but
written for another schema: the three styles would have to be converted.

### D3 — in place: the three backgrounds keep their ids and gain a second source (recommended; the look of the coloured one wants the owner's eye)

Every user gets our tiles inside Switzerland without doing anything, and the
views of Switzerland stop loading OSM's and CARTO's servers. What changes
visibly: the coloured look is osm-bright's rendering there, not OSM's own
style — close, not identical. The spike puts both side by side (D8).

**Option B (rejected): three additional backgrounds.** Six OpenStreetMap-based
entries in the chooser, and users would have to switch to get the downloadable
ones.

### D4 — a rectangle with a margin; a tile is ours when it overlaps it (recommended)

Switzerland's extent — 5.956 to 10.494 east, 45.818 to 47.808 north — plus
10 km: **5.82 to 10.63 east, 45.72 to 47.90 north**, in one constant,
`OWN_TILES_BOUNDS`. It encloses Liechtenstein. The rule is Leaflet's own: a
tile whose bounds overlap the rectangle is ours, at every level. One function
in `tileMath.ts` repeats the test for the planner, and a unit test pins it to
Leaflet's.

**Option B (rejected): the country's border as the cut.** It would put two
sources inside one tile, which needs a server that composes.

### D5 — the world to level 7 from our server too (recommended)

A tile of level 4 that touches Switzerland spans Paris to Budapest. From a
Swiss file alone it would paint the country onto a blank tile, and offline the
map would go empty as soon as the user zooms out. Levels 0–7 of the whole
world are 21,845 tiles; the build adds them (D2's tool over the planet file).

**Option B (rejected): our tiles from level 8 only, the previous source
below.** Offline, the coloured look could not zoom out inside Switzerland:
OSM's tiles are never downloadable.

### D6 — a composite downloads both parts, each under its own policy (recommended)

A region's layers then hold two for a composite background:

- **inside the rectangle:** our tiles that overlap it — allowed, no cache
  duration, no budget;
- **outside it:** the previous source's tiles that do not — none for the
  coloured look (OSM is never downloadable), CARTO's under the app key's
  policy for the other two.

So the store, the expiry, the budgets and the refresh work per source as they
do today, and a field trip across the border keeps the CARTO download it has
today. The CARTO budget is no longer spent on Swiss tiles.

**Option B (rejected): our part only.** Positron and Dark Matter would stop
downloading outside Switzerland.

### D7 — the switch is in the browser; our server relays nothing (recommended)

OSMF discourages a proxy in front of its tile server and CARTO forbids
server-side caching; relaying would not make OSM's tiles downloadable either.
Our server serves our renders only.

### D8 — a spike comes first (recommended)

Half a day to a day, before any client work: build the file, run the server on
the VM, and find out what the documentation does not say:

- the latency of a rendered tile per level, cold and warm, and the memory the
  renderer pool takes;
- whether rendered tiles are cached, where and for how long — and if the low
  levels are slow, which to pre-render;
- how deep to render: level 19 as OSM does, or less and Leaflet scales;
- the cost of retina tiles (`@2x`);
- both renderings of the coloured look side by side (D3), and the seam against
  CARTO's Positron at the rectangle's edge;
- the RAM and disk the VM has to spare.

## Design (for the recommended options)

### The server

- **`backend/tiles/`** holds `config.json`, the three style files (copied from
  the style repositories; their `sources` point at our file, their `glyphs`
  and `sprite` at local copies), the fonts the styles name, and the data file
  — which is not committed.
- **The service:** `tiles` in `backend/docker-compose.yml`, the image
  `maptiler/tileserver-gl` (BSD-2-Clause; the full one, `-light` cannot
  render), `./tiles` mounted at `/data`, reached by Caddy as `ps_tiles:8080`.
- **The site block** `tiles.promote-species.app`, like `features.`: CORS for
  `https://promote-species.app` and `http://localhost:5176`; a request with
  another referer gets a 403, so the VM's bandwidth stays the app's; `encode
gzip`. The page must read the tiles to download them, so CORS is not
  optional.
- **The templates:**
  `https://tiles.promote-species.app/styles/{osm-bright|positron|dark-matter}/{z}/{x}/{y}{r}.png`
  — tileserver-gl's pattern, which the spike pins.
- **DNS:** a record for `tiles.promote-species.app`, at the hoster.

### The build

`scripts/build-tiles.mjs`, one command, run on a machine with room (not the
VM):

1. The extracts: Geofabrik's Switzerland and Liechtenstein, and a strip of the
   neighbouring countries around the rectangle — the edge tiles show their
   side too. Planetiler builds `switzerland.mbtiles` from them, levels 0–14.
2. The world to level 7 from the planet file: `world.mbtiles`. The low levels
   change little; this step runs monthly.
3. One statement merges the world's levels 0–7 into the Swiss file (an MBTiles
   file is SQLite), replacing the partial tiles the extracts give there.
4. The file is copied to the VM and the service restarted.

Step 1 weekly, as long as the build stays under an hour.

### The backgrounds

```ts
export type BackgroundLayer = {
  url: string
  attribution: string
  subdomains?: string
  maxNativeZoom?: number
  maxZoom?: number
  // our own tiles cover a rectangle; `url` is the source under them
  own?: { template: string; maxNativeZoom: number }
}
```

The three composites keep `url` and `attribution` as they are and gain `own`.
`Background.tsx` renders the layer under first, without an attribution of its
own (the background's is shown once), then ours with
`bounds: OWN_TILES_BOUNDS`. In dev the host is the production one, as
swisstopo's is; `VITE_OWN_TILES_URL` points the three templates at a local
server.

### The source policy

`sourcePolicies.ts` gets the provider `ps` — the pattern
`/^tiles\.promote-species\.app\//`, no key, allowed with no cache duration and
no budget for `app` and `own` alike. Rule 3 of the first proposal stays as it
reads: `tile.openstreetmap.org` is never downloadable.

### The area of a tile source

```ts
// which of an area's tiles a layer takes: all, or — under a composite
// background — those overlapping a rectangle, or the rest
export type TileArea = { within: OfflineBounds } | { outside: OfflineBounds }
```

A tile source (`TileSource`, so a stored layer and a queue item) gets an
optional `area`. Entries stored before have none and take every tile, so the
store needs no new version.

- **`plan.ts`** filters `orderedTiles(region.bounds, level)` by it.
- **`coverage.ts`** keeps the area on an entry: a tile it excludes has no
  covering entry, so offline the layer under draws nothing there instead of a
  placeholder.
- **`estimate.ts`** counts with the same filter: `tilesAtLevel`,
  `levelCounts`, `tilesUpTo`.

### Plans and stored layers

A `LayerPlan` lists its **parts**, each with its source and its resolved
policy: one for an ordinary layer, two for a composite — ours within the
rectangle, the previous source outside it. The functions that count and budget
take a part; `configHash` covers the rectangle and both templates;
`startDownload` stores one layer per part (`layerOf`), ours under the
background's label, the other under "{label} (ausserhalb der Schweiz)". Both
carry the background's id, so `changedLayersOf` finds them.

### The download view

One row per background, as today. Its tiles, size and time are the sum of both
parts. The budget lines count only the part outside: an area inside the
rectangle uses no CARTO tiles, one that crosses it uses CARTO's for its
outside tiles only. The row's second line names both: "arten-fördern · in der
Schweiz ohne Begrenzung, ausserhalb CARTO · 30 Tage".

### Dev and e2e

The specs route the host through `page.route` with a fixture PNG, as they do
the other tile hosts; no server is needed.

## Rollout

The server first, then the frontend:

1. The build, the file on the VM, the DNS record.
2. `npm run deploy-backend` — ships the compose service and the site block.
3. The frontend: `npm run deploy`.

## Values the owner may set

The margin (10 km), the provider's label (`promote-species`), the labels of the
two parts, the deepest rendered level (19) and the build's schedule are
starting values.

## Tests

- **Unit:** the policy of `ps` (allowed, no limits) and OpenStreetMap's locked
  as before; the overlap test against Leaflet's for sample tiles (inside,
  outside, on the edge, the level-0 tile that contains the rectangle); the
  partition — inside and outside together are the area's tiles at every level,
  and share none; a composite's stored layers and refresh queue; the coverage
  of a tile outside a layer's area; the budget of an area inside, across and
  outside the rectangle; the three backgrounds keep their ids and carry the
  rectangle.
- **E2E on the dev stack:** inside the rectangle the page asks our host only,
  outside only the previous one; download an area inside → the store holds
  exactly the planned tiles and the part outside is empty; an area across the
  edge → both parts, the outside one under CARTO's budget; offline, the tiles
  come from the device.

## Documentation

- **User docs:** "OpenStreetMap kann nie heruntergeladen werden" becomes two
  sentences: inside Switzerland the three OpenStreetMap backgrounds come from
  the provider's own server and download without limits; outside, the coloured
  one never, the other two for 30 days. The four `offline-maps_*.md`.
- **For agents:** dev-documentation.md §20 gets the provider, the rectangle,
  the area of a source and the server with its build; CLAUDE.md a line under
  Geospatial Features and the env var.
- **The first proposal:** D6's table gets the row; rule 3 keeps its wording.

## Files this touches

`src/components/Map/layers/backgroundLayers.ts` and `Background.tsx`,
`src/modules/offlineMaps/{types,sourcePolicies,tileMath,plan,estimate,coverage,actions}.ts`,
`LeftMenuDrawer/OfflineMaps/{useLayerPlans.ts,DownloadTab.tsx,LevelTable.tsx}`,
`tests/offlineMaps/*`, `e2e/offline-maps.spec.ts`,
`backend/docker-compose.yml`, `backend/caddy/Caddyfile`, the new
`backend/tiles/` and `scripts/build-tiles.mjs`, the four user docs,
`dev-documentation.md`, `CLAUDE.md`, `offline-maps-proposal.md`. No SQL
changes.

## Caveats

- **The coloured look changes in Switzerland.** osm-bright is close to OSM's
  style, not the same.
- **The cut is a rectangle along tile edges.** With CARTO under it the seam is
  faint — the same styles; with OSM under the coloured look it is visible.
- **Less detail at high levels than OSM's own tiles.** Levels 15–19 are
  rendered from level-14 data: what the vector services show, a little under
  OSM's raster.
- **As fresh as the last build.** Edits in OSM show after the next one.
- **The VM renders on demand.** Its cost for cold tiles is what the spike
  measures; it already carries sign-in and sync.
- **Our server down, the three backgrounds are empty in Switzerland**, as
  swisstopo's are when theirs is down.

## Effort sketch

Estimates, not measurements.

1. The spike — 0.5 to 1 day.
2. The build script, the server (service, site block, styles, config) — 1 day.
3. The composites: backgrounds, provider, rectangle, labels, attribution —
   0.5 day.
4. Offline: the area of a source, the parts of a plan, planner, counts,
   coverage, budgets, the view — 1.5 days.
5. Unit and e2e tests — 1 day.
6. Docs, i18n, `npm run verify` — 0.5 day.

Roughly five days including verification.
