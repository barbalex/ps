# Proposal: swisstopo covers the backgrounds inside Switzerland

Status: **in progress, handed off** (2026-12-02). The first build is on
`feat/swisstopo-backgrounds`. It type-checks and lints, it has **never run in
a browser**, and its unit tests are red where "Red tests" says so. This file
is the handoff.

## The owner's decisions (2026-12-02)

1. No tile server of our own — [own-tiles-proposal.md](own-tiles-proposal.md)
   is shelved. Inside Switzerland the backgrounds show swisstopo's maps.
2. Outside Switzerland everything stays as it is: OpenStreetMap, CARTO, Esri,
   with the budgets and the project's own keys.
3. **Cover, not nudge:** inside a rectangle around Switzerland the
   third-party source is neither shown nor requested.
4. New maps: Landeskarte Winter, TLM-Karte farb and grau, Leichte Basiskarte
   Relief, and a dark map (the grey national map, inverted).

## What is built

- **The rectangle:** `SWITZERLAND_BOUNDS` in `tileMath.ts` — Switzerland plus
  10 km: 5.82–10.63 east, 45.72–47.90 north.
- **The split of a layer's tiles:** `TileArea` in `types.ts`, optional `area`
  on a tile source (stored layers and queue items). `tileMath.ts`:
  `tileRangeOverlapping`, `tileRangeInside`, `tileInArea`, `tilesOfArea`.
  `plan.ts` queues only a layer's share; `coverage.ts` entries carry it.
- **Estimates:** `estimate.ts` has `CoverPlan`, `LayerPlan.cover`,
  `partTilesUpTo`, `tilesUpToOf`, `levelCountsOf`. A budget counts the
  source's part only; `highestLevelOf` includes the cover.
- **Download:** `actions.ts` `layersOf` stores the cover and the source as
  two layers (a part with no tile, or not allowed, is not stored); a refresh
  renews both.
- **The map:** `OfflineTileLayer` has an option `outside`; `Background.tsx`
  draws the source first, the cover above it with Leaflet's `bounds`;
  `.ps-offline-tiles-inverted` inverts a cover.
- **The backgrounds** (`backgroundLayers.ts`): eight pairs —
  Landeskarte farb, grau, dunkel, Winter, TLM-Karte farb, TLM-Karte grau,
  Relief, Luftbild — under the ids of OpenStreetMap, Positron, Dark Matter and
  Esri plus four new ones (`1111…`, `2222…`, `3333…`, `4444…`). The old
  swisstopo ids (`eeee…`, `ffff…`, `7777…`) lead to their pairs.
  `availableBackgroundId` is gone: Luftbild is offered without Esri's key too
  (Swiss imagery needs none; without the key OpenStreetMap is the source
  outside).
- **Catalog:** four swisstopo entries in `sourcePolicies.ts` (so projects can
  add the maps as tile layers too).
- **The download view:** a pair's row names both parts, probes both servers,
  counts only what downloads; OpenStreetMap's part outside reads "nicht
  herunterladbar" instead of dropping the row. The picker's rows got a
  tooltip with the source outside.
- **Tests:** `tests/offlineMaps/tileAreas.test.ts` and `pairs.test.ts`.

## Measured on swisstopo's WMTS (2026-12-02)

- **Landeskarte farb, grau, Winter, SWISSIMAGE:** JPEG, opaque, levels 0–19
  (SWISSIMAGE to 20). At level 15 the national map serves **blank tiles**
  (668 bytes) in the rectangle's corners and west of Geneva; at level 12 it
  has content there. The corners lie in France, Germany, Austria and Italy.
- **TLM-Karte farb and grau, Leichte Basiskarte Relief:** PNG with
  transparency. They have content only from about **level 9** (the share of
  an opaque Bern tile: 0.02 % at level 0, 26 % at 6, 95 % at 8, 100 % from
  9). **Outside Switzerland their tiles are empty** (334 bytes, transparent)
  at every level — inside the rectangle's corners too.

## Open: the rule for the source under a cover

Built is: cover = tiles overlapping the rectangle; source = tiles the
rectangle does not contain. The measurements show three problems.

1. **Below level 9 the TLM and Relief covers are empty.** The source has to
   show there: a cover needs a first level, below which the source takes
   every tile.
2. **Transparent covers leave holes.** Under TLM and Relief the source's
   tiles must be loaded beneath, or the map is empty outside Switzerland.
3. **The opaque maps are blank in the rectangle's corners at high levels**
   — with either rule, the blank cover tile hides the source.

Ways out, for the owner to choose:

- **A (smallest):** ship the pairs with the five opaque maps only (farb, grau,
  dunkel, Winter, Luftbild); TLM and Relief stay catalog entries for
  projects. Accept the blank corners from about level 14, or clip the cover
  to Switzerland's outline later (a CSS `clip-path` on the cover layer).
- **B (complete):** covers get `firstLevel` and `transparent`. A transparent
  cover draws from its first level only, and the source loads every tile
  beneath it (so CARTO's budget applies inside Switzerland for those two).
  For the blank corners of the opaque maps a polygon clip is needed.

Either way switch the source's rule to the **exact complement** of the
cover's — a tile the cover draws hides the source's tile of the same square,
so loading it is wasted. That was the rule the red tests were written for;
it is wrong only for transparent covers.

## To finish

1. **Decide A or B**, then align `tileInArea`, `tilesOfArea`,
   `OfflineTileLayer`'s `outside` option, `partTilesUpTo` and `layersOf` with
   it.
2. **Red tests:** four estimate tests in `pairs.test.ts` (they expect the
   complement rule); `tests/swisstopoBackgrounds.test.ts` and
   `tests/esriBackground.test.ts` pin the old ids, labels, counts (6, 7) and
   `availableBackgroundId` — rewrite them for the pairs (aliases not listed,
   eight listed, Luftbild always).
3. **i18n** (`src/i18n/{en,fr,it}.json`; German is the default message): new
   labels `mapBackgroundLayerSwisstopoWinter`, `…TlmColour`, `…TlmGrey`,
   `…Relief`; new texts for `mapBackgroundLayerOsm` (Landeskarte farb),
   `…Positron` (grau), `…DarkMatter` (dunkel), `…EsriImagery` (Luftbild);
   messages `mapBackgroundOutsideSource`, `offlineMapsInsideSwitzerland`,
   `offlineMapsOutsideSwitzerland`, `offlineMapsNotDownloadable`,
   `offlineMapsOutsideNotReadable`, `offlineMapsOutsideNotDownloadable`,
   `offlineMapsCoverNotReadable`, `offlineMapsOutsideLayer`; catalog labels
   `offlineMapsCatalogSwisstopoWinter`, `…TlmFarbe`, `…TlmGrau`, `…Relief`.
4. **E2E:** `e2e/background-layers.spec.ts` and the first spec of
   `e2e/offline-maps.spec.ts` assert the old labels and OpenStreetMap tiles
   in Bern. Inside Switzerland the tiles are swisstopo's now
   (`data-tile-url*="wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe"`),
   none of `tile.openstreetmap.org`. `offline-maps.spec.ts` line ~139 must
   route `wmts.geo.admin.ch` too. Run: `npx playwright test
   e2e/background-layers.spec.ts e2e/offline-maps.spec.ts` (dev stack up).
5. **Look at it in a browser:** the cover over OSM at the rectangle's edge,
   the inverted dark map, the pairs in the download view and offline.
6. **Docs:** this file's status; dev-documentation.md §20; CLAUDE.md (the
   Esri bullet "With no key, the picker omits Esri" is outdated); the four
   `offline-maps_*.md` ("OpenStreetMap can never be downloaded" now holds
   outside Switzerland only); then `npm run docs:build` if the docs changed.

## Worth knowing

- An area downloaded before with Positron or Dark Matter alone reads "Ebene
  geändert – aktualisieren": the plan's `configHash` changed. Refreshing
  downloads it with the split; the CARTO tiles inside Switzerland are freed.
- The dark map is the grey map's own tiles with a CSS filter: one download
  serves both, the tile key stays the same.
- The TLM and Relief tiles weigh 54–170 KB against 22 KB for the national
  map; the estimate assumes 25 KB.
