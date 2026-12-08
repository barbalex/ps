# Proposal: swisstopo covers the backgrounds inside Switzerland

Status (2026-12-02): **Option B implemented** on `feat/swisstopo-backgrounds`.
The original rectangle prototype is recorded below for context; the accepted
outline rule is what the app uses.

## The owner's decisions (2026-12-02)

1. No tile server of our own — [own-tiles-proposal.md](own-tiles-proposal.md)
   is shelved. Inside Switzerland the backgrounds show swisstopo's maps.
2. Outside Switzerland everything stays as it is: OpenStreetMap, CARTO, Esri,
   with the budgets and the project's own keys.
3. **Cover to the Swiss outline**, not the surrounding rectangle. Whether
   the outside source is needed underneath depends on the cover and zoom.
4. New maps: Landeskarte Winter, TLM-Karte farb and grau, Leichte Basiskarte
   Relief, and a dark map (the grey national map, inverted).

## First implementation (before the outline decision)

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

## Accepted rule: option B

Clip all eight Swiss covers to the national outline. For the five opaque
covers, tiles wholly inside need only swisstopo; tiles crossing the border
need both sources so the outside part is visible. Wholly foreign tiles use
only the outside source. For TLM colour, TLM grey and Relief, use only the
outside source below zoom 9. From zoom 9 use the clipped transparent cover
and keep that source underneath, even on wholly Swiss tiles. Downloads and
estimates follow the same split, subject to each source’s policy and native
zoom ceiling (CARTO to 20 outside). Coarse border-crossing tiles can require
an underlay even for a download area wholly inside Switzerland.

## Verification

The unit tests in `tests/offlineMaps/` cover inland, foreign, border and
enclave tiles, as well as native zoom limits, budgets and queue membership.
`e2e/background-layers.spec.ts` exercises the eight pairs and the painted
border; `e2e/offline-maps.spec.ts` exercises the download and offline display
in Chromium. Run both against the dev stack. The operational notes and
outline source are in [dev-documentation.md §20](../dev-documentation.md).

## Worth knowing

- An area downloaded before with Positron or Dark Matter alone reads "Ebene
  geändert – aktualisieren": the plan's `configHash` changed. Refreshing
  downloads it with the split; opaque covers no longer need CARTO tiles
  wholly inside Switzerland.
- The dark map is the grey map's own tiles with a CSS filter: one download
  serves both, the tile key stays the same.
- The TLM and Relief tiles weigh 54–170 KB against 22 KB for the national
  map; the estimate assumes 25 KB.
