# Map app (`ACE_TacPhone_Map`)

Read this only for the Map app's web side: the panel, markers, polylines,
the inter-app services and the options. The game-side SQF handlers and the
request/push tables are in [`map-sqf.md`](map-sqf.md); the terrain pipeline
and tile options in [`map-terrain.md`](map-terrain.md); the GPS routing
internals, debug hooks and GPS test scenarios in
[`map-gps.md`](map-gps.md). The shared app contract/packaging is in
[`apps.md`](apps.md); the request protocol and interests in
[`sqf.md`](sqf.md). UI text uses `window.TacPhone.localization.t()` with the
`Map` container of the add-on stringtable; see
[`localization.md`](localization.md). The full reference is
[`ACE_TacPhone_Map/README.md`](../ACE_TacPhone_Map/README.md).
The Map's GPS vehicle performance/speed model is separate from the Vehicle app
(`ACE_TacPhone_Vehicle`); the two do not share state.

## File map

| Area | Files |
| --- | --- |
| Entry and panels | `src/main.tsx` (`ACE_TacPhone_Map`, `ACE_TacPhone_Map_Placeholder`) |
| Map view/OpenLayers, panel lifecycle, `map` service | `src/Map.tsx` |
| Pick-mode state machine (`pickPosition`, pure, unit-tested) | `src/MapPick.ts` |
| Map options schema and render settings | `src/MapOptions.ts` |
| Terrain layer priority, LOD constants and planning | `src/layers/TerrainLayerPriority.ts` |
| Layer-prioritized OpenLayers map | `src/layers/PriorityMap.ts` |
| Terrain image decode and tile source/layer construction | `src/layers/TerrainLayerSource.ts` |
| Progressive terrain layer loader (phases, stats, restart) | `src/layers/TerrainLayerPipeline.ts` |
| Marker map module (layers, interactions, polyline drawing) | `src/MapMarkers/MarkerModule.ts` |
| Marker UI (dialog, context menu, polyline controls) | `src/MapMarkers/MarkerOverlay.tsx` |
| Marker channel store shared with the layer switcher | `src/MapMarkers/MarkerChannelStore.ts` |
| Generic layer-switcher section registry | `src/MapMarkers/LayerSwitcherRegistry.ts` |
| Marker layer-switcher section | `src/MapMarkers/MarkerLayerSwitcherSection.tsx` |
| Marker requests | `src/MapMarkers/MarkerApi.ts` |
| Marker rendering, state, queue, icons, channel layers | `src/MapMarkers/MarkerLayers.ts` (`MarkerLayer.tsx` re-exports it for the historic import path) |
| Pure shape-marker geometry (rectangle/ellipse rings, size parsing; unit-tested) | `src/MapMarkers/ShapeGeometry.ts` |
| Marker channels and direction helpers | `src/MapMarkers/Channels.ts` |
| Create/edit dialog and context menu | `src/MapMarkers/MarkerCreateDialog.tsx`, `src/MapMarkers/MarkerContextMenu.tsx` |
| TacControl marker file schema (pure, unit-tested) | `src/MapMarkers/MarkerTacControlSchema.ts` |
| Import/export dialog | `src/MapMarkers/MarkerImportExportDialog.tsx` |
| Bottom-right "…" tools button and menu | `src/MapMarkers/MarkerToolsButton.tsx` |
| Shared color swatch picker | `src/MapMarkers/ColorSwatchPicker.tsx` |
| Pure marker color/text helpers (also the debug test hook) | `src/MapMarkers/MarkerColorUtils.ts`, `src/MapMarkers/MapTestHooks.ts` |
| Polyline drawing and measurement styles | `src/MapMarkers/PolylineDrawing.ts`, `src/MapMarkers/PolylineMeasurements.ts`, `src/MapMarkers/PolylineDrawControls.tsx` |
| Persisted polyline measurement overlay | `src/MapMarkers/PolylineMeasurementLayer.ts` |
| Screen-space measurement label declutter (pure, unit-tested) | `src/MapMarkers/MeasurementLabelLayout.ts` |
| Terrain heights | `src/MapMarkers/TerrainHeightApi.ts` |
| GPS module (layers, tracking, navigation, shared-route flow) | `src/MapGps/GpsModule.ts` |
| GPS React boundary, HUD and floating route editor | `src/MapGps/GpsOverlay.tsx` (renders the debug dialog through `GpsDebugOverlay.tsx` in debug builds), `src/MapGps/GpsHud.tsx`, `src/MapGps/GpsStyles.module.scss` |
| GPS types, debug overlay canvas painters and debug dialog UI | `src/MapGps/GpsTypes.ts`, `src/MapGps/GpsDebugOverlay.ts` (painters), `src/MapGps/GpsDebugOverlay.tsx` (debug dialog, mounted only when `gameInfo.isDebug()`) |
| GPS route orchestration and geometry | `src/MapGps/RoutePlanner.ts`, `src/MapGps/RouteSplice.ts`, `src/MapGps/SharedRoute.ts` |
| GPS update-rate game sync | `src/MapGps/GpsUpdateRateSync.ts` |
| GPS pure routing modules | `src/routing/*.ts` |
| GPS terrain masks and road graph | `src/terrain/TerrainMasks.ts`, `src/roads/RoadSvgParser.ts`, `src/roads/RoadNetwork.ts` |
| Marker notifications | `src/MapMarkers/MarkerNotifications.ts` |
| Layer switcher | `src/LayerSwitcher.tsx` |
| Game → app command routing | `src/CommandRegistry.ts` |
| Messenger sharing, `map.marker` renderer, GPS-panel-owned `map.gps_route` / `map.position` renderers | `src/MessagingBridge.ts` |
| Inter-app service types | `src/api.ts` (source of `dist/ace_tacphone_map.d.ts`) |
| Generated/copied output | `dist/ace_tacphone_map.js`, `dist/ace_tacphone_ol.js` (facade core), `dist/ace_tacphone_map.d.ts`, `../../apps/map/data/ace_tacphone_map.js`, `../../apps/map/data/ace_tacphone_ol.js` |

The map panel reads its live handle from `this.props.panel` and the host from
`window.TacPhone`. It creates the OpenLayers map, registers the `map` service,
and acquires the marker interest in its lifecycle; release the interest and
unregister the service on unmount, including when map creation failed
part-way. Terrain loading, the tile pipeline and the tile options:
[`map-terrain.md`](map-terrain.md).

`MarkerOverlay` is mounted by `Map.tsx` and creates the `MarkerModule`; the
module owns the marker layers, polyline drawing preview, measurement overlay
and all marker / polyline map pointer and keyboard interactions. The overlay
owns the React marker UI (create/edit dialog, context menu, polyline
controls) and publishes the active channel through `MarkerChannelStore`.
`Map.tsx` keeps no marker state.

`LayerSwitcher` is generic. Map add-ons inject sections through
`LayerSwitcherRegistry`; a section can claim map layers and render its own
rows. The marker overlay registers `MarkerLayerSwitcherSection`, which
renders the channel checkboxes/radio and hides itself when no marker module
is attached. A Map panel can omit the overlay to host a plain map with no
marker layers, interactions, UI, or layer-switcher channel section.

## Marker interaction

Only `_USER_DEFINED` markers are editable; everything else is read-only. The
touch context menu additionally offers “Share to Messenger” for icon markers
when the Messenger app is installed (see [Messenger integration](#messenger-integration)).

The map is always north-up: the view sets `enableRotation: false` and the
`DragRotate`/`PinchRotate` interactions are removed at map creation, so
two-finger touch cannot rotate it.

- Desktop: hover + `Delete` deletes point markers and polylines (the hover
  cursor is `grab` for points, `pointer` for lines, which have no whole-line
  drag); double-click edits label/type/color/channel/direction/scale, or opens
  the polyline vertex editor for a line; hold left mouse 100 ms then drag to
  move a point marker.
- Touch/pen: hold 100 ms to lift and drag a point marker; holding a marker or
  a polyline until the 600 ms long-press timeout (or releasing without
  dragging) opens the edit/delete menu. Moving the finger while holding a
  polyline pans the map instead.
- A long-press/double-click on an existing marker never opens the create dialog.
- Dragging sends a position-only `CreateMarker` request, throttled to one per
  100 ms plus a final update on release. During a drag the local pointer wins;
  other incoming property changes still apply.
- New markers send `CreateMarker` with `shape`, `position`, `color`, `channel`,
  and marker properties. The game generates the `_USER_DEFINED` name.
- The create/edit dialog shows direction and scale sliders (`-180..180`, `0..360`
  when sent; `0.5..2`). Dialog submits always send `label`, `type`, `color`,
  `dir` and `size` (plus `channel` in multiplayer), not just the changed fields.
- Shape markers (`RECTANGLE` / `ELLIPSE` from the game) are display-only: the
  pointer gate in `MarkerModule.getMarkerFeatureAtEvent` makes them behave like
  empty map for hover, drag, long-press, double-click and Delete, over the whole
  polygon interior.

### Pick mode (`pickPosition`)

While a `pickPosition()` pick is active, a banner over the map invites the
user to tap (the marker variant of the hint when `allowMarkers`), the viewport
cursor becomes a crosshair, and one tap/click settles the shared pick: an
empty-map tap resolves the tapped world position, a marker tap resolves the
marker's name/label/position (snapshotted at tap time) — each with the
temporary 48 px fly-to highlight. All other marker interactions are suspended
for the pick's duration: in `MarkerModule` the pick branches of
`handleMapPointerDown/Move/Up` run before the marker handlers (so no hold,
drag, long-press create or hover cursor starts), and the double-click,
context-menu, hover-`Delete` and vertex-drag guards also check
`isPickActive()`. A pick tap that double-taps is swallowed by a 500 ms
`lastPickTapAt` guard in `handleMapDoubleClick`, so the second click of the
pair does not open the create dialog. Esc (with no marker dialog open) and
the banner's cancel button resolve `null`; a forgotten pick is cancelled after
120 s (`MAP_PICK_TIMEOUT_MS`, clock-based so backgrounded tabs still expire);
unmounting the panel resolves `null` for every pending caller. The state
machine is `src/MapPick.ts` (one active pick, joining callers share it,
joiners never reset the timeout clock), driven from `Map.tsx` through the
`pickActive`/`onPickTap` props on `MarkerOverlay`.

## Shape markers (RECTANGLE / ELLIPSE)

Shape markers arrive from the game (e.g. a TacControl import); the web UI
cannot create or edit them (display-only, above). The marker tuple's 12th
element `brush` names the `CfgMarkerBrushes` class; `GetMarkerTypes` returns
the `brushes` table as `[className, name, texture, drawBorder]` rows.

- Geometry: `ShapeGeometry.ts` builds the vertex ring from the size's
  **half-extents in metres** around the position (4 corners for a rectangle,
  96 segments for an ellipse); `dir` follows Arma's `setMarkerDir`
  (degrees clockwise from north). Invalid sizes fall back to `[100, 100]`,
  not the icon's `[1, 1]`.
- Style: OpenLayers has **no per-feature style opacity** and its pattern tint
  multiplies the color but keeps the tile opaque, so marker alpha, channel
  dim and the custom color's alpha are **baked into the fill and stroke
  colors** (`applyAlphaToColor`). `dynamicIconStyleFunction` re-bakes them
  only when that product changes, which also keeps the label-offset code out
  of the shape path. The fill starts as the solid tint with the alpha baked
  in and swaps to the brush pattern once a **pre-tinted tile** (color and
  alpha baked into a copy of the tile, `bakeBrushTile`) is built by
  `loadBrushTile()`; tiles are cached per (texture, color, alpha) in
  `sharedShapeTiles`, the base tile itself is fetched once per brush by
  `loadBrushTexture()` (mirroring `loadMarkerIcon`, shared texture map). A
  failed fetch keeps the solid tint. A brush with `drawBorder` gets a 2 px
  stroke in the same alpha-baked color.
- Debug hook: `getMapState()` markers for shapes report `geometry:
  "Polygon"` (position from the extent center), `brush`, `size` (the stored
  half-extents) and `fill: "pattern" | "solid"` — solid until the texture
  lands, or permanently when the brush is unknown or its fetch fails.

## Marker creation dialog

- A small, **headerless** semi-transparent panel (`rgba(255,255,255,0.72)` with
  `backdrop-filter`) placed **bottom-right** of the marker, with a fallback order
  of bottom-left → top-right → top-left → clamped centre. The gap clears the
  icon at its current scale; placement depends on the anchor, the container, the
  scale and layout-affecting field counts, never on the label text, so typing
  does not move it and the label stays visible above the dialog.
- It shows a live preview on its own layer at the target position; label, type,
  color, direction and scale update it immediately. Preview is create-only.
- Marker type (searchable) and channel use the host `SelectMenu`
  (`window.TacPhone.components.SelectMenu`); its menu is portaled to
  `document.body` with `position: fixed`, so opening it does not resize the
  dialog or add a scrollbar. Type rows keep the lazy marker-icon preview.
- Color is a compact `ColorSwatchPicker` (shared with the polyline controls). The
  first swatch is the virtual `Default` = the selected marker type's own
  `color[]` (white for `flag_NATO`); the real `CfgMarkerColors.Default` class is
  black and is hidden. When the selected type's own color is black, the virtual
  default is hidden too, so it cannot duplicate the real black swatch.
  Submitting sends `color: "Default"`. `fnc_createMarker.sqf` always applies the
  supplied color with `setMarkerColorLocal`; the Web UI resolves `Default` to the
  selected type's color for the swatch, type previews and label text.
- The color picker also has a **Custom** swatch. It opens a portaled popover
  containing the native color input and the alpha slider, and stores the Arma
  2.20+ RGBA format `#(r,g,b)` / `#(r,g,b,a)`. Alpha is clamped to at least
  `MIN_MARKER_COLOR_ALPHA` (20%) by `rgbToMarkerColor`, so the UI can never create
  an invisible marker. Custom colors received from `markerColor` are parsed by
  `MarkerColorUtils` for rendering.
- The live preview defers a new marker style until its tinted icon finished
  decoding, so dragging the custom color picker keeps the previous icon visible
  instead of blinking. The dialog keeps only a per-color tint cache (capped at
  64 entries in `MarkerCreateDialog.tsx`); the base icon texture is loaded once
  per page through `MarkerLayerManager.loadMarkerIcon` and shared by the map
  layers and the dialog. The shared OpenLayers icon cache is capped at 256
  entries in `MarkerLayer.tsx`.
- Marker text is optional. It is capped at 256 characters in the input
  (`maxLength`), in `MarkerApi.createMarker`/`updateMarker` and again in
  `fnc_createMarker.sqf` (`_text select [0, 256]`); an empty name stores an
  icon-only marker.
- The label text color comes from the resolved marker color stored on the
  feature (`resolvedColor`), not from `Icon.getColor()` (which may return an OL
  `Color` object and used to force white). A custom color's alpha is stored as
  `colorAlpha` and applied through `Icon.setOpacity` (`alpha * colorAlpha * dim`);
  the icon tint itself is opaque, so lowering alpha makes the icon and its
  cloned shadow transparent instead of washing them out toward white.
- In multiplayer the channel dropdown defaults to the active channel and changing
  it makes that channel active. It is available in both create and edit mode;
  singleplayer has no channel control.
- Direction (`-180..180`, default `0`) and scale (`0.5..2`, default `1`) sliders
  are sent as `dir` and `size: [scale, scale]`.
- Create mode remembers the last selected type/color in module scope (per page
  session). Edit mode uses the marker's values and does not overwrite them.
- Test hooks: `data-testid="marker-create-dialog"`, `marker-type-select`,
  `marker-channel-select`, `marker-color-picker`, `marker-color-swatch`,
  `marker-color-custom`, `marker-color-custom-popover`,
  `marker-color-custom-input`, `marker-color-custom-alpha`, `marker-submit`,
  `marker-cancel`. The pure color/text helpers and the live
  marker/channel/polyline/preview state (`getMapState()`) are exposed as
  `window.__TACPHONE_MAP_TEST__` in dev/debug builds only.

## Marker import / export (TacControl file format)

- Entry point: a fixed 40×40 **"…"** button bottom-right of the map
  (`MarkerToolsButton.tsx`, same chrome as the layer switcher and polyline
  controls; rendered only when `interactive`, so the GPS panel never shows it).
  Its menu — the MarkerContextMenu pattern (pointerdown/up guard, Escape,
  outside-pointerdown close, `role="menu"`) — offers **New marker** (create
  dialog at the current view center) and **Import / Export** (the dialog
  below). The corner is the only place free: top-right has the layer
  switcher and the polyline button, and GPS mode parks its cards bottom-right.
- The dialog (`MarkerImportExportDialog.tsx`, centered, same surface language
  as the create dialog) has two sections. The in-game sandbox has **no file
  system at all** (the page loads in a `blob:` iframe), so the dialog
  feature-detects `SUPPORTS_FILES` (same check as the host's `IsArma()`) and
  only offers file controls off that path:
  - **Export**: `MarkerLayerManager.getAllMarkers()` (every registered point
    and polyline marker) → `serializeTacControlMarkers()`. Two ways out: a
    **Download markers** button (`Blob` + `URL.createObjectURL` + anchor
    `download` as `tacphone-markers.json`, desktop only) and **Show JSON** —
    a read-only textarea with the JSON (pre-selected on open) plus a **Copy**
    button (`navigator.clipboard.writeText` with a select-all + localized
    "copy manually" fallback). The JSON box is the in-game way out.
  - **Import**: a **Choose file…** button
    (`<input type="file" accept=".json,.txt">` + `File.text()`, desktop
    only) and a **paste textarea** (the in-game path) feed the same
    `parseTacControlMarkers()` → per-marker checkbox list (markers whose name
    already exists are unchecked and locked, like TacControl). The newest
    input source wins: choosing a file supersedes stale paste-box text, and
    the box re-parses only after the user edits it. The Import button
    therefore parses on the first press and imports the checked markers on
    the second, and is disabled while nothing is checked (e.g. every name
    already exists). Each marker goes through the normal create path
    (`MarkerModule.createMarker` → `MarkerApi.createMarker`), so game-side
    defaults, dir/channel normalization and text clamping all apply.
- File format: one JSON object keyed by marker id, each value
  `{id, type, color, dir, pos:[x,y,z], text, shape, alpha, brush, size,
  channel, polyline:[[x,y],…]}` — TacControl's exact schema (see
  `plans/PLAN_MAP_COMPLETENESS.md` §2 for the origin and
  `H:\TacControlDev\MarkerExportInsurgencyTakistan.txt` for a sample).
  `size` is a **string** (`"1,1"`), not a number or tuple.
- Field mapping (`MarkerTacControlSchema.ts`, pure and unit-tested in
  `test/unit/marker-import-export.unit.mjs`): `id`→`name` (importing the same
  file twice updates the same markers), `text`→`label`, `pos`→`position` (z
  dropped), `size` parsed to a tuple, `channel` `-1`→`0` (TacControl's default
  → Global), empty or TacControl's `Empty` `type` omitted so the game
  applies its default icon, `dir`/
  `alpha`/`color`/`brush` pass through, polyline pairs flattened.
- Unknown-type guard: a type not in the loaded `GetMarkerTypes` list would
  make the game's `setMarkerType` raise a config error, which in a debug
  client pops an error dialog and freezes the game. The app therefore
  refuses such values before sending: `MarkerModule.createMarker` rejects
  them (the create dialog already holds submit via `canSubmit`; this
  catches imports of files from other mod setups), and
  `MarkerLayerManager.updateMarkerProperties` keeps the marker's own type
  when known, falls back to `mil_dot`, and drops the field from the update
  payload otherwise. `MarkerLayerManager.isKnownMarkerType()` is the check
  (empty value or not-yet-loaded list passes).
  `POLYLINE` (with points), `RECTANGLE` and `ELLIPSE` are sent as `shape`
  (all valid `setMarkerShape` values); a bare `ICON` is omitted so the game
  applies its default. Export writes the TacControl default brush `Solid`;
  the game push tuple's 12th element carries the stored brush, which is
  what the web UI uses for the shape fill pattern.
- Open path: `openMarkerImportExport()` on the `MarkerOverlayHandle`
  imperative handle (`markerUiRef` in `Map.tsx`), kept for future triggers
  beyond the corner menu. Not on `MapApi` on purpose (like the create dialog).
- In-game: the file picker and the download button are hidden entirely
  (`SUPPORTS_FILES`, above); the paste box and the Show-JSON/copy box are
  the in-game paths. On desktop both file controls stay available, and a
  failed download shows a localized "not supported in this browser" line.
  Live in-game verification (paste → create, show → copy round trip) is
  still open (see `TODO.md`).
- Test hooks: `data-testid="marker-tools-button"`, `marker-tools-menu`,
  `marker-tools-new`, `marker-tools-import-export`,
  `marker-import-export-dialog`, `marker-import-export-close`,
  `marker-import-export-button`, `marker-import-export-show-json`,
  `marker-import-export-json-view`, `marker-import-copy`,
  `marker-import-choose-file`, `marker-import-file-input`,
  `marker-import-paste`, `marker-import-submit`.

## Marker channels

- In multiplayer the marker layer is split into one OpenLayers layer per
  channel. Channels 0, 1, 3 and 5 (Global, Side, Group, Direct) always get a
  layer; 2, 4 and custom channels appear only while they contain markers.
- Custom channel IDs/names come from `GetMarkerChannels`: engine channel
  numbers `6..15` and `26..65`, only when `radioChannelInfo` reports them as
  in use. The game side converts the engine number to a radio channel ID
  (`1..50`, via `BIS_fnc_channelNumToRadioChannelID`) before that lookup;
  `radioChannelInfo` does not accept engine channel numbers.
- The layer switcher itself is generic. The marker overlay registers a section
  through `LayerSwitcherRegistry`; that section renders the channel checkboxes,
  active-channel radio and active label. With no marker module attached, no
  section exists and the switcher has no channel UI.
- One channel is active. Markers on other channels use
  `INACTIVE_CHANNEL_ALPHA` (0.45); measurement labels dim with them.
- New markers, the create-dialog default and polyline drawing use the active
  channel. Changing the channel in the create dialog makes it active. The edit
  dialog can move a marker to another channel: the Web UI creates a new marker
  on the target channel and deletes the old one. The new marker gets a fresh
  local-player `_USER_DEFINED` name (never another player's id).
- In singleplayer only channel 3 (Group) exists, all markers are bucketed into
  it, and there is no channel selector or radio. The Web UI resolves the
  outgoing channel to 3 before sending; SQF does not re-check `isMultiplayer` or
  the channel type.
- The initial load falls back to the singleplayer shape when
  `gameInfo.whenReady()` takes longer than the marker request timeout (markers
  must render either way). The manager keeps listening for the real game info:
  a late arrival flips the multiplayer flag, reconfigures the channel layers and
  reroutes markers to the channel their game data names (kept on the feature as
  `rawChannel`, because the singleplayer fallback buckets everything into
  channel 3). The apply is idempotent, so the normal load cannot double-
  configure; if the channel list is still loading when the info lands, it is
  deferred until `GetMarkerChannels` settles.

## Polyline drawing

A pencil button below the layers button enables drawing mode. Default input is
freehand; `Click per point` switches to click/tap vertices. The mode is shared
for mouse, touch, and pen.

- Freehand samples only after 5 m of movement, previews raw points, and
  simplifies with Ramer–Douglas–Peucker (2 m) before sending.
- The color grid is the shared `ColorSwatchPicker`. It hides the real
  `CfgMarkerColors.Default` class (identical to `Black`) and falls back to the
  first real color (Black) when the remembered color is `Default`/empty. The
  marker dialog uses the same picker with a virtual `Default` first instead
  (hidden when the type color is black). The Custom popover owns both the color
  input and the alpha slider; the drawn preview halo is white at the line's
  alpha, so lowering alpha fades the whole line instead of leaving a white line.
- Right-drag pans while drawing; a second right-button-only `DragPan` is added
  for the mode. Marker long-press/double-click/drag gestures are suppressed.
- Freehand sets `touch-action: none` on the OL viewport (`setFreehandTouchCapture`)
  so the browser cannot claim a touch drag and fire `pointercancel` mid-stroke;
  click-per-point restores it for drag-to-pan. Toggle it wherever the mode changes
  (`togglePolylineDrawing`, `handlePolylineClickPerPointChange`,
  `stopPolylineDrawing`). A non-passive `touchmove` listener on the viewport calls
  `preventDefault()` while freehand is armed as a fallback for ancestors that
  re-enable panning. The app root also clips with `overflow: hidden` so canvas
  rounding cannot make the tab scroll container scrollable.
- The measurement overlay is click-per-point only: per-segment distances, total,
  per-vertex terrain-height labels, segment `Δh`, interior angles (degree text
  plus fixed 24 px arcs), and a first-segment bearing (`° / mil`).
- `Done` (at least two vertices) sends `CreateMarker` with
  `{ shape: 'POLYLINE', position: [x1, y1], polyline: [x1, y1, x2, y2, ...],
  color, channel }`. The game generates the name; `Done` leaves the mode active
  with an empty canvas so several lines can be drawn.
- In click-per-point mode the marker text is set to
  `POLYLINE_MEASUREMENTS_TAG` (`ace_tacphone:polyline-measurements:1`). Polyline
  text is data-only: Arma does not display it, and the Map never renders it.
- Every client, including the creator, rebuilds the measurement overlay for a
  tagged polyline from its geometry and terrain heights. Heights are fetched
  lazily once the polyline is visible, through `resolveTerrainHeights`
  (`TerrainHeightApi.ts`): a per-session whole-meter cache, duplicate
  positions requested once, in-flight dedupe, and missing points split into
  `GetTerrainHeight` sub-requests of 256. Direct `getTerrainHeights` callers
  are capped at 1024 positions (the game rejects above that with
  `too-many-positions`) and reject a non-array/non-finite reply.
- A polyline height backfill applies all resolved heights through
  `PolylineDrawing.setPointHeights`, one `pointsRevision` bump and one layer
  change per batch instead of one per vertex.
- `PolylineMeasurementLayer` only draws when the polyline's screen-space
  bounding box is large enough (`60_000 px²` area or a `320 px` span fallback).
  Height requests are skipped while zoomed out.
- Persisted measurement labels of several visible polylines are decluttered
  once per view change (and on feature/channel changes, including height
  backfills): `MeasurementLabelLayout.layoutMeasurementLabels` runs a greedy
  screen-space pass over the label descriptors of every visible polyline
  (`createPolylineMeasurementLabels`), in marker-name order, nudging a colliding
  label through a fixed vertical ladder (0, ±20, ±40 px) before dropping it.
  The result is deterministic for a view, baked into the per-feature style
  cache through a layout generation in the cache key, and re-resolved on
  `moveend`. The drawing preview (a single line) is not decluttered.
- The preview layer sits above markers and is not in the layer switcher; the
  persisted measurement overlay is also untitled and excluded from hit-testing.
- Polyline markers are editable and deletable in the web UI: the context menu
  (right-click, or a touch hold) offers **Edit polyline**
  (`STR_ACE_Tacphone_Map_ContextMenu_EditPolyline`) and **Delete** for
  `_USER_DEFINED` polylines, and a mouse double-click on the line opens the
  editor as well. **Edit polyline** and the double-click both call
  `MarkerModule.beginPolylineEdit(name)`; the menu **Delete** and the hover
  `Delete` key both go through the name-based `DeleteMarker` request.
  The panel then shows `Editing polyline` / `Drag a point to move it` with `Save`
  and `Cancel` only; the color picker and click-per-point toggle are hidden.
  Only existing vertices can be moved (no adding/removing), a press within
  12 px of a vertex (capture-phase listener) drags that one point and keeps the
  map drag-pan from starting, and `Escape` cancels. `Save` sends
  `CreateMarker` with `{ name, polyline }` and keeps the marker's measurement tag;
  `Cancel` clears the preview. `MarkerLayerManager.editingPolylineName` bars
  incoming `Marker.Upsert` geometry from overwriting the local points until the
  save or cancel, and a failed save restores the original points and notifies
  with `STR_ACE_Tacphone_Map_PolylineEdit_SaveFailed`.
- They can be **shared**; the context menu also offers Share to Messenger and
  `focusMarker` fits their whole geometry bounding box.
- A read-only presentation (`MarkerOverlay interactive={false}`, used by the GPS
  view) draws markers but renders no polyline controls, dialog or menu and runs
  no marker interaction.

## Notifications

`Marker.Upsert` raises a "New map marker" toast, once per marker name. A mounted
`MarkerLayerManager` owns the marker state and local-player filtering; when no
Map panel is mounted, a module-scope backup handler raises the notification
without creating features. Tapping uses `interApp.resolveAsync({ service: 'map',
policy: 'ask' })` and calls `MapApi.flyTo({ x, y })`. The backup handler cannot
identify the local player before the first snapshot, so it may notify for the
local player's own marker (known limitation).

## Map service (inter-app)

Each mounted Map panel registers service `map`, version `1`, from `src/Map.tsx`:

The Map panel also publishes the inter-app event **`markers.changed`** whenever
its web marker state settles — game pushes (`Marker.Upsert`/`Marker.Delete`),
queued operations, the initial snapshot, and the game's echoes of local UI
edits (create, edit, drag, delete, channel change) all settle through
`applyUpsert`/`removeMarkerFeature` in `MarkerLayers.ts`, which call the one
`publishMarkersChanged()` helper. The payload is a ping: `{}`. Subscribers who
need marker details re-query the `map` service's existing methods (for example
`hasMarker`) — the marker list is never embedded in the payload.

| Method | Meaning |
| --- | --- |
| `flyTo({ x, y, bbox?, resolution?, animate?, highlight? })` | Move the view. `bbox` is `[minX, minY, maxX, maxY]`; it overrides the center and fits the box to the viewport. Omit `resolution` to keep/fit the zoom; `animate: false` jumps. `highlight: true` draws the temporary glowing box/circle. Calls before the terrain layers are ready are queued. |
| `getView()` | `{ x, y, resolution }` or `undefined` while the view is not ready. |
| `isReady()` | True when the map and terrain view exist. |
| `hasMarker(name)` | True while a marker with that internal name is on the marker layer. |
| `focusMarker(name, options?)` | Flies to the marker and fits a default 800 m box for icon markers (or `options.bbox`); `options.highlight` shows a 48 px glow around an icon, or the geometry box for a polyline. If the marker is gone and `options.fallbackPosition` is set, it opens that position, shows the same highlight and a "Marker no longer exists" notification. Resolves `false` when there is neither a marker nor a fallback; it waits for the initial marker snapshot before deciding. |
| `pickPosition(options?)` | Enters pick mode and resolves `{ kind: 'marker', marker, name, position }` when the user clicks an existing marker (only with `options.allowMarkers`), `{ kind: 'position', position }` for the tapped world position, or `null` on Esc, the banner cancel button, the 120 s safety timeout or panel unmount. `options.initial` jumps the view center there (no animation) before the user taps. One pick per panel; concurrent callers share the pending promise and the first caller's timeout clock. |

A **GPS panel** additionally registers service `gps`, version `1`. Its API
inherits every `MapApi` method and adds:

| Method | Meaning |
| --- | --- |
| `openSharedRoute(route)` | Opens a validated `map.gps_route` payload as a preview in that GPS panel. |
| `startRouteTo(position, options?)` | Plans a route to `[x, y]` for the player's current detected mode and, by default, starts following it. `options.replace` defaults true; `options.start` defaults true. This is the "Show me how to get there" entry point for other apps. |
| `subscribeRouteEvents(listener)` | Subscribes to `GpsRoutingEvent`s from the panel and returns an idempotent unsubscribe function. No events are produced while the GPS panel is not registered. |
| `getRouteRevision()` | Revision of the active route, or `0` while no route is active. |

`GpsRoutingEvent` is a discriminated union on `kind`; every event carries
`revision` (the route it belongs to) and `at` (Unix ms). The events are:

| `kind` | Payload |
| --- | --- |
| `waypointReached` | `waypointIndex`, `remainingWaypoints`, full route `distance`/`eta`, remaining `remainingDistance`/`remainingEta`. |
| `routeCompleted` | Full `distance`/`eta` and the completion `at`. |
| `routeReplanned` | `reason` (`offRoute`, `vehicleChange`, `manual`), `previousRevision` and `previous: { distance, eta }`, plus the new `distance`/`eta`. |
| `junctionTaken` | The passed `junction` position and `legIndex`, the `turn` taken, and `next` (kind `left`/`right`/`straight`/`enter-road`/`leave-road`, `distance`, `eta`, optional `position`). Only real road junctions (three or more branches) are published. |

Consumers compare `event.revision` with `getRouteRevision()` (or keep the latest
seen revision) to ignore events from a route that was replaced.

A regular Map panel **never** registers `gps`, so a GPS command can never be
routed to a plain Map panel. `gps` is the GPS-as-a-superset-of-Map relation:
resolve `gps` for route commands (and map commands on the same panel), or
`map` for map-only commands. The spread is literal in
`buildAndRegisterMapApi()` (`{ ...api, openSharedRoute, startRouteTo }`), so
a new `MapApi` method such as `pickPosition` reaches GPS panels automatically.
Picking works on the read-only GPS view too: the pick branches in
`MarkerModule` run before the `isInteractive()` (GPS) gate, so empty-map and
marker taps still resolve the pick while marker editing stays suspended.

Coordinates are world/map units, not latitude/longitude. Consumers should
`resolveAsync({ service: 'map', ... })` or `resolveAsync({ service: 'gps', ... })`
so the panel is opened if needed and brought to the front; a background tab is
live but hidden. The generated
`dist/ace_tacphone_map.d.ts` exports `MapApi`, `GpsApi`, `MapViewState`,
`MapFlyToOptions`, `MapBoundingBox`, `MapFocusMarkerOptions`,
`MapPickPositionOptions`, `MapPickPositionResult`, `GpsStartRouteOptions`,
`GpsReplanReason`, `GpsManeuverKind`, `GpsNextManeuver`, `GpsRoutingEvent`,
`GpsRoutingEventListener`, the four event interfaces, `MAP_SERVICE`,
`MAP_SERVICE_VERSION`, `GPS_SERVICE`, and `GPS_SERVICE_VERSION`.

`MarkerLayerManager` backs those methods: `hasMarker()`, `whenMarkersLoaded()`
(resolves after the initial snapshot, also on failure or destroy),
`getMarkerChatData()` (icon markers only; null for polylines) and
`focusMarker(name, flyTo)`.

## Messenger integration

`src/MessagingBridge.ts` keeps the Messenger contract local as structural
types (`MessengerApi`, `ChatObject`, `MessengerObjectRenderer`); it never imports
`MessagingApp` source. The service is `messenger`, the app and panel id are
`Messaging`.

- **Share**: the marker context menu shows “Share to Messenger” only for an
  icon marker (`shape === "ICON"`, i.e. a `Point` feature) while
  `window.TacPhone.apps.knownApps` contains `Messaging`. The handler builds
  `{ kind: 'map.marker', version: 1, data: { name, type, color, text, label,
  position }, preview: { title, subtitle: 'Map marker', icon, color },
  action: { service: 'map', panelId: 'ACE_TacPhone_Map', method: 'focusMarker',
  args: [name, { highlight: true, fallbackPosition: position }] } }` and calls
  `resolveAsync({ service: 'messenger', panelId: 'Messaging', openIfMissing: true })`
  then `MessengerApi.shareObject()`. Messenger owns its target selector and its
  dialogs; the Map only shows a notification when sharing really fails (not on a
  user cancel).
- **Renderer**: while any Map panel is mounted, a `map.marker` renderer is
  registered with a mounted Messenger panel. `describe` reuses the stored
  preview for icon/color. Its `activate()` owns the click: it resolves the `map`
  service and calls `focusMarker(name, { highlight: true, fallbackPosition })`,
  so a deleted marker still opens its last known position and notifies the user.
  The registration follows `interApp.onDidChange`, so it attaches when Messenger
  mounts later, and is released on unmount; several Map panels share one
  registration.
- **Serialized action / fallback**: the chat object also carries the
  `focusMarker` action with `{highlight: true, fallbackPosition}`. Messenger uses
  it only when no renderer is registered (for example the Map app is closed),
  opening the Map through `resolveAsync()`. Messenger has no map-specific code.

- **Position messages**: the Messenger composer attaches a `map.position`
  chat object (`{ position: [x, y] }`, version 1; the pure contract is
  `src/MapGps/PositionChatObject.ts`, unit-tested). The object carries no
  serialized action. While a GPS panel is mounted the bridge registers a
  `map.position` renderer (refcounted together with the `map.gps_route` one):
  its `describe()` returns the stored preview plus an `actionLabel` ("Show me
  how to get there"), and its `activate()` resolves the `gps` service with
  `openIfMissing` and calls `startRouteTo(position)`, planning and starting
  the route with the panel's default Replace/Start behaviour. Without a GPS
  panel the card is a plain, non-interactive position display.

## Options (`src/MapOptions.ts`)

The Map registers its schema from `init()` and reads it through
`src/MapOptions.ts`. Defaults reproduce the old hard-coded values.

| Key | Type | Default | Effect |
| --- | --- | --- | --- |
| `terrainQuality` | select `low`/`balanced`/`high` | `balanced` | maxZoom/minResolution: 4/0.5, 5/0.2, 6/0.1 |
| `tileSize` | select 256/512/1024 | 256 mobile, 512 desktop | terrain tile edge and tile-grid size |
| `tileCacheSize` | select 16/48/128 | 48 | per-layer tile cache |
| `pixelRatio` | select `device`/`1.5`/`1` | `device` | `Map.setPixelRatio()` cap |
| `tilePreload` | select 0/1/2 | 0 | `TileLayer.preload` |
| `smoothScaling` | boolean | true | canvas smoothing + `ImageTileSource.interpolate` |
| `gpsRotateWithPlayer` | boolean | true | GPS camera follows the player heading |
| `gpsAutoRepath` | boolean | false | recalculate the route after deviating |
| `gpsSpeech` | boolean | true (final default undecided) | speak the voice guidance cues; off silences `speakGuidance()` entirely, visual turn indicator and route guidance unchanged |
| `gpsUpdateRate` | select 10/30 | derived from the pushed `interval` (10 Hz fallback) | game-side `GPS.Update` push rate in Hz |

Presets `weak`, `balanced` and `desktop` are stateless shortcuts rendered as
buttons; they call `options.apply()` and write the individual values.

`gpsUpdateRate` is game-side: `src/MapGps/GpsUpdateRateSync.ts` (started from
`init()`) sends it to the game as a `SetGpsUpdateRate` request and marks the
rate sent only when the request succeeds. The value is re-sent after `init()`
because the saved layout (and its stored options) can arrive late, and a failed
send is re-sent on the next Map option change (any option, not just a rate
change); an already-sent value is not re-sent unless it changes.

The option's default is derived, not fixed: every `GPS.Update` push carries the
game's current `interval` (seconds), `GpsModule` notes it
(`noteGpsIntervalFromGame`), and `defaultGpsUpdateRate()` snaps it to the
offered rates — falling back to 10 Hz before the first push arrives. Stored
values are kept; only the schema default and the read fallback derive from it.

The terrain/tile options in depth (defaults by device, cache scaling,
`getViewState()`, why 1024 is never auto-selected):
[`map-terrain.md`](map-terrain.md#tile-size-cache-and-pixel-ratio).

## Data interests

- `ACE_TacPhone_Map.markers` — the panel acquires it before requesting
  `GetAllMarkers` and releases it on unmount (including partial
  map-creation failure), so the game is already pushing updates when the
  snapshot arrives. The host reference-counts it per page; several Map panels
  share one interest, and reconnect re-announces it.
- `ACE_TacPhone_Map.gps` — the GPS panel holds it while mounted; the game
  pushes `GPS.Update` at the `gpsUpdateRate` option's rate and
  `GPS.VehicleChanged` on board/dismount. Per-frame data is never pushed
  without the interest.

The game-side handler behaviour (no marker work while unheld, the respawn
re-arm, the idempotency guards) is in
[`map-sqf.md`](map-sqf.md#data-interests).

## Tests

`test/` has game-free unit modules (`test/unit/`) and live scenarios. The unit
runner needs no game: `gps-speed` pins the `legSpeed` speed model (maxSpeed caps,
climb, slope/crawl, water and surface costs), `gps-splice` the route
geometry/splice helpers and the shared-route codec, `gps-advisor` the
transport-mode advisor state machine (injected clock, no timers), `gps-routing`
the route metrics, turn instructions, deviation tracker, vehicle-change parsing
and the road graph's 0.5 m node merge, `gps-payload` the `map.gps_route`
contract plus the "do not import browser-only modules" guard, and
`terrain-layer-priority` the layer rank/LOD table (exact/alias matching, unknown
size classification, sort stability and the input array not being mutated),
`gps-water-corridor` the foot coast split/water-run/corridor/detour helpers,
`gps-leg-info` the hovered leg speed/time and next-waypoint span,
`gps-update-rate-sync` the `gpsUpdateRate` option validation and the
`SetGpsUpdateRate` game sync (marks the rate sent only on request success,
re-sends a failed value on the next option change, dedupes identical values), and
`map-pick` the `pickPosition()` state machine (shared pick, marker gate,
cancel, 120 s clock-based timeout, unmount, joiners never reset the timeout
clock; injected clock and timers, no real waiting), and
`measurement-labels` the screen-space declutter of persisted measurement
labels (greedy placement in id order, the fixed nudge ladder, dropping the
label that does not fit, stable under reversed entry order, empty result
without a usable view), and
`marker-import-export` the TacControl marker file schema (parse of a
TacControl-shaped file, per-entry skips, the size-string parser, the
`id`/`text`/`pos`/`channel` field mapping, the RECTANGLE/ELLIPSE shape
pass-through, the serializer's key order and z padding, and a
serialize→parse→map round trip), and
`shape-geometry` the shape-marker size parsing (array/number/string inputs,
the `[100, 100]` invalid fallback) and the rectangle/ellipse vertex rings
with the Arma `dir` convention (cardinal and 45-degree extents, the
96-point ellipse, the `w == h` circle, unknown-shape fallback). Run them
with `npm run test:unit -- --verbose`.

The live Node scenario is `marker-protocol` (it also creates a `RECTANGLE`
and an `ELLIPSE` and round-trips `dir`/`alpha`/`size` plus the 12th tuple
element `brush`); Playwright runs `marker-channels`,
`marker-ui`, `polyline-draw`, `polyline-edit`, `map-view`, `map-tiles` and the
GPS scenarios — the GPS scenario details, the debug hooks and the GPS testing
rules live in [`map-gps.md`](map-gps.md#scenarios-and-testing-rules). Set
`TACPHONE_TEST_BROWSER=firefox` (after `npx playwright install firefox`) to run
the same browser scenarios against Firefox; terrain-mask/rasterization changes
must pass both engines. Browser scenarios create a new flexlayout tab, open the
Map or GPS through the app chooser and wait for a quiet terrain-tile period
before asserting. `map-tiles` checks the priority order through
`getViewState().tiles` (`priority`, `activatedAfterMs`), that heavy layers are
LOD-hidden at coarse zoom and still load after zooming in, and that every
terrain row appears once in the layer switcher; it skips heavy-layer checks when
the test map does not export them. `marker-channels`
checks the singleplayer Group layer and custom colors in any session, and logs
that the multiplayer-only checks (second channel, active-channel radio and
inactive-channel dimming) were skipped when Arma reports singleplayer. In
multiplayer it also covers layer visibility, active-channel dimming and custom
RGBA colors. `polyline-draw` covers mouse clicks, touch taps and freehand
strokes. `polyline-edit` opens the context menu on a created polyline, drags one
vertex, saves, checks `GetAllMarkers`, then drags again and cancels; it uses
`getMarkerPixels(name)` and `polyline.points` from the debug hook and compares
menu/button text through `t('STR_...')` values, not English literals.
`getMarkerPixels` is a pure coordinate transform: a freshly created icon
marker is not hit-testable until its icon has loaded and the layer has drawn
it (the declutter layers hit-test the last rendered frame), so a scenario that
right-clicks a just-created marker waits on `hitTestMarker(name, pixel)` (the
context menu's own hit test) before clicking. All are
deterministic and headless-capable and use DOM, attribute,
geometry and `getComputedStyle()` assertions; canvas state is checked through
`window.__TACPHONE_MAP_TEST__` (`getMapState()` plus the pure color helpers),
not pixels. Local OCR/image analysis is allowed on the machine without a cloud
service; AI image analysis only through `@LocalAgentHigh` on the maintainer's
machine after asking the user.
See [`../ACE_TacPhone_Map/test/README.md`](../ACE_TacPhone_Map/test/README.md).

## Build

```powershell
npm run build          # from this folder, or npm run build -w ace-tacphone-map
Copy-Item dist\ace_tacphone_map.js ..\..\apps\map\data\ace_tacphone_map.js
Copy-Item dist\ace_tacphone_ol.js ..\..\apps\map\data\ace_tacphone_ol.js
```

The build runs `tsc -b`, Vite, `tacphone-build facade build`,
`tacphone-build check-shared-imports`, and `bundle-api-types`, producing
`dist/ace_tacphone_map.js`, `dist/ace_tacphone_ol.js`, and
`dist/ace_tacphone_map.d.ts`. The `.d.ts` is generated from `src/api.ts`; never
hand-edit it or a synced copy. The copied JS files are git-ignored.

The Map app externalizes OpenLayers behind the `tacphone-ol` facade
(`tacphoneFacade({ packageName: 'ol', prefix: 'tacphone-ol' })` in
`ACE_TacPhone_Map/vite.config.ts`), so `src` keeps ordinary `ol/...` imports and
the plugin rewrites them to `tacphone-ol/...` at build time. The built
`ace_tacphone_ol.js` ships as the `tacphone-ol-core` dependency declared in
`../../apps/map/ace_tacphone_apps.hpp`; `ol/ol.css` stays a normal CSS import
that the single-file plugin inlines. See
[`apps.md`](apps.md#runtime-dependencies).

## Traps

- The placeholder panel `ACE_TacPhone_Map_Placeholder` still ships; panel ids are
  persisted in layouts, so remove it deliberately (see `TODO.md`).
- Do not add bundle-relative imports or CSS side files; the production bundle is
  loaded from a blob URL.
- StrictMode double-mounts panels (root rule in [`AGENTS.md`](../AGENTS.md)).
  Marker layers, interests, services, and request queues must tolerate
  mount → unmount → mount.
- A background Map panel stays mounted, so its marker state stays live; routing
  still goes through `interApp.resolveAsync()` to bring it to the front.
- Never `layer.dispose()` a layer that was just removed from a live map. It nulls
  the layer in the shared layer state, but `Map.frameState_` still references that
  state until the next render, so a pointer event crashes
  `forEachFeatureAtPixel()` on `null.hasRenderer()`. Clear the renderer and dispose
  the source instead (see `TerrainLayerPipeline.disposeLayers()`).
- Register a terrain tile source's rank **before** `map.addLayer(layer)`. The
  canvas tile renderer snapshots the source uid when it enqueues tiles.
- Keep terrain `zIndex` fractional (`documentIndex * 0.01`). Using the raw
  document index would put terrain above marker channel layers at `zIndex: 1`.

## Styling

- Chrome uses `--tp-*` tokens only (`styles.module.scss` and the marker/GPS
  modules). Do not reintroduce the old light slate palette.
- OpenLayers styles, canvas art and inline SVG resolve colours through
  `window.TacPhone.theme.palette()` and `withAlpha()` from
  [`MapTheme.ts`](../ACE_TacPhone_Map/src/MapTheme.ts). `GpsHud` reads the
  palette once per render (it is frozen per variant).
- Marker colours, user swatches and terrain art are game data, not chrome; they
  stay app-authored and are allowlisted by `scripts/check-styles.mjs`. GPS route
  leg colours follow the palette (`palette.ok/warn/text/accent/textMuted`), and
  the shared preview uses `palette.text`/`palette.accent` through `withAlpha()`.
- Keep the `gps-hud`, `gps-heading`, `gps-turn`, `gps-compass`,
  `gps-route-summary` and `gps-route-panel` test hooks and the Map debug hooks
  unchanged when restyling.
