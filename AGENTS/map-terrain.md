# Map app: terrain pipeline

Read this only for how the Map loads and renders the game terrain and for
the terrain/tile options. The panel, markers and services are in
[`map.md`](map.md); the game-side `GetTerrainHeight` request in
[`map-sqf.md`](map-sqf.md).

## Loading

Terrain is loaded with `window.TacPhone.networking.LoadGameTerrain(config,
onLayer?)`. The optional callback delivers each layer as soon as the host has
decoded it; the promise still resolves to the complete `TerrainData`
(`{ width, height, layers: [{ name, svg }] }`). `Map.startTerrainLoad()`
builds the view and a `TerrainLayerPipeline` from the first layer (which
carries `width`/`height`) and pushes every following layer into that
pipeline; the final resolution calls `pipeline.finish(terrain.layers)`, which
adds any layer a coalesced request missed. The Map never parses or splits the
raw terrain SVG itself (the host producer does that before sending).

## Tile loading pipeline

The view is built and fitted (`view.fit(extent)` with no `duration`, so the
state applies immediately) as soon as the first layer arrives, before any
layer image decodes. `TerrainLayerPipeline` then decodes and adds layers
strictly in priority order:

1. light layers, two decodes in flight:
   `terrain`, `roads`, `townNames`, `airports`, `forests`, `rocks`,
   `mountains`;
2. heavy layers, one at a time, after the reply is complete, every light
   layer is on the map and every visible light layer's first tiles have
   finished loading: `objects`, `countlines`. They are LOD-hidden at that
   view, so the initial render never waits for their parse, but they are
   normally decoded before the user zooms in.

A layer that fails to decode is skipped; only an all-layer failure shows
`STR_ACE_Tacphone_Map_TerrainError`. Waiting for the base tiles (rather than
starting on an idle callback) keeps the multi-megabyte parse off the critical
frame while still preparing the heavy layers early.

`PriorityMap extends ol/Map` and adds the layer rank to
`getTilePriority()`, so the single OpenLayers tile queue drains all tiles of
a higher-ranked layer first. A source rank must be registered with
`map.registerSource(source, rank)` **before** `map.addLayer(layer)`; the
renderer keys queue entries by the source uid.

`objects`, `countlines` and `mountains` use level-of-detail through
`TileLayer.maxResolution` (hidden at `resolution >= maxResolution`, so they
request no tiles). `mountains` is cheap to decode but its small labels are
unreadable at a whole-map view. Tunable constants live in
`src/layers/TerrainLayerPriority.ts`: `OBJECTS_LOD_MAX_RESOLUTION`,
`COUNTLINES_LOD_MAX_RESOLUTION`, `MOUNTAINS_LOD_MAX_RESOLUTION`,
`HEAVY_LAYER_SVG_CHARS` and `HEAVY_UNKNOWN_LOD_MAX_RESOLUTION`. An unknown
layer at or above the SVG size threshold is treated as heavy; known light
layers are never reclassified by size.

Terrain layers use a fractional `zIndex` (`documentIndex * 0.01`): they keep
their relative document order but stay below marker channel layers (1+), GPS
layers (28-70) and the fly-to highlight (100).

## View state

`Map.tsx` keeps only the terrain metadata in `terrainSource`;
`TerrainLayerPipeline` owns the decoded images, tile layers and per-layer
statistics, and `rebuildTerrainLayers()` restarts it with a new tile grid
while reusing cached images. `getViewState()` reports `ready`,
`resolution`, `pendingLayers`, `terrainDataReady`, `terrainError`, the
aggregate tile counters, `quietForMs`, `settled` (which now also requires
`pendingLayers === 0` and the complete terrain data) and, per layer,
`name`, `priority`, `pending`, `lodVisible`, `maxResolution`,
`activatedAfterMs`, `firstTileStartMs`, `error` and the tile counters.

## Tile size, cache and pixel ratio

The terrain tile size is the `tileSize` Map option: 256, 512 or 1024 px. The
default is 256 on a mobile device and 512 otherwise; `isMobileDevice()` uses
a coarse pointer, or a small screen with touch. 1024 is never selected
automatically: there is no reliable "performant computer" signal in the
browser. A larger tile reduces the per-tile SVG replays but delays the first
visible terrain and multiplies canvas memory; `test/benchmark/tile-size.mjs`
measures the tradeoff (a 1280x900 viewport: ~98 ms at 128 px, ~35 ms at
256 px, ~16 ms at 512 px, with the first tile crop within 1.3-2.2 ms for all
three). On a real 10-layer map, `map-terrain-live.mjs` measured 256 px ahead
of 128 px (open 6.2 s vs 6.5-8.0 s, deep zoom 0.93-0.99 s vs 1.29-1.41 s)
while a 512 px run stalled without completing. With the in-game terrain
cache active, a repeated load opened in 3.47 s and the heavy layers were
decoded at ~2.2 s, after the base tiles had finished.
`effectiveTileCacheSize()` scales the `tileCacheSize` option by
`(128 / tileSize)²` so changing the tile size keeps the memory footprint
roughly flat; the floor is the larger of 8 and the number of tiles of the
chosen size that fit the viewport, so a pan never evicts a tile that is still
on screen. Terrain tile sources use `transition: 0`: a cross-fade
would keep and rasterize both zoom levels during every zoom, doubling the
tile canvases and the allocation/GC pressure. GPS mode forces `preload >= 2`
even when the user option is 0, because rotating in place otherwise exposes
unloaded corner tiles as black squares. Changing a tiling option disposes
and rebuilds only the tile layers; the terrain SVG is not requested from the
game again, and hidden layers stay hidden.
`pixelRatio` is applied live with `Map.setPixelRatio()`. The view's zoom-out
limit uses a fixed 256 px reference, so it stays independent of the tile
size.
