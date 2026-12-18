# Map app, game side (SQF handlers)

Read this only for the Map app's game side: the request handlers in
`apps/map`, the marker and GPS pushes, and the interests' SQF behaviour. The
web side (panel, markers, GPS UI) is in [`map.md`](map.md); the terrain
pipeline in [`map-terrain.md`](map-terrain.md); the GPS routing internals in
[`map-gps.md`](map-gps.md); the shared request/response protocol and interest
mechanics in [`sqf.md`](sqf.md).

## Requests and pushes

Web → game (all through `window.TacPhone.networking.Request`, `a:
"ACE_TacPhone_Map"`):

| `c` | Purpose |
| --- | --- |
| `GetAllMarkers` | Initial snapshot; also seeds known names for notifications. |
| `GetMarkerTypes` | Marker types, colors, icons and brushes (`CfgMarkerBrushes`). Shared across all map instances (module-scope cache in `MarkerLayers.ts`); requested once. |
| `GetMarkerChannels` | Standard plus in-use custom channels, labels and marker-placement flags. |
| `GetTerrainHeight` | Heights ASL for a batch of 2D positions, same order. Capped at `TERRAIN_HEIGHT_MAX_POINTS` (1024, in `apps/map/script_component.hpp`, mirrored by the web's `MAX_TERRAIN_HEIGHT_POINTS`); above it the reply is `{ ok: false, error: "too-many-positions" }` (backstop only — the web chunks its own requests). |
| `CreateMarker` | Create a marker, or update one when `marker.name` exists. |
| `DeleteMarker` | Delete a marker by name. |

The local player id and multiplayer flag come from the host's one-time
`window.TacPhone.gameInfo` snapshot, not from a Map request. The Map awaits
`gameInfo.whenReady()` before applying the marker snapshot.

Game → web: `Marker.Upsert` (new or changed marker) and `Marker.Delete`. Both
are routed through `mapCommandRegistry` in `src/CommandRegistry.ts`.

The `Marker.Upsert` / `GetAllMarkers` snapshot marker array is 12 elements:
`[name, type, color, dir, pos, text, shape, alpha, size, channel, polyline,
brush]` — `polyline` is a `;`-joined vertex string and `brush` (last) is the
`CfgMarkerBrushes` class name, empty string when none. `GetMarkerTypes`
returns `brushes` as `[className, name, texture, drawBorder]` rows alongside
`types` and `colors`.

`getTerrainHeights(positions)` in `TerrainHeightApi.ts` validates input/reply,
batches, and shares a whole-meter coordinate cache with the persisted
measurement overlay. Only click-per-point drawing requests heights
immediately; freehand strokes request none.

## Data interests

The markers interest is `ACE_TacPhone_Map.markers` (`MAP_MARKERS_INTEREST` in
`src/Map.tsx`, `INTEREST_MARKERS` in `../../apps/map/script_component.hpp`):
while nobody holds it, the game installs no marker event handlers and does no
marker work; the Map still shows its last snapshot.

The GPS panel uses a second interest, `ACE_TacPhone_Map.gps`
(`INTEREST_GPS` in `../../apps/map/script_component.hpp`). While it is held,
the game runs a per-frame handler at the `gpsUpdateRate` option's rate
(default 10 Hz; `GPS_UPDATE_INTERVAL`, 0.1 s, is only the compile-time
fallback) that pushes `GPS.Update` with the player position, camera view
direction, heading, speed and velocity plus the current push `interval`
(seconds — the web derives the `gpsUpdateRate` option default from it), and
installs `GetInMan`/`GetOutMan`
on the player to push `GPS.VehicleChanged`. Per-frame data is never pushed
without the interest. The per-frame handler and the vehicle handlers have
separate idempotency guards, and `fnc_onGpsUpdate` re-arms the vehicle
handlers whenever `player` no longer matches the armed unit: a mid-mission
respawn replaces `player` while the interest stays held, and the handlers
left on the old unit (the corpse) would otherwise never fire again. A
`player` that is still null at activation is armed on the first tick after it
exists.

## Game-side handlers (`../../apps/map/functions`)

| File | Role |
| --- | --- |
| `fnc_processBrowserRequest.sqf` | Handles the `GetAllMarkers`, `GetMarkerChannels`, `GetTerrainHeight`, `GetPlayerTravelMode`, `SetGpsUpdateRate`, `CreateMarker`, `DeleteMarker`, and `GetMarkerTypes` requests. |
| `fnc_createMarker.sqf` | Creates or updates a marker from request data. |
| `fnc_assembleMarkerInfo.sqf` | Builds the marker array sent as `Marker.Upsert` / snapshot entries. |
| `fnc_onMarkerCreated.sqf`, `fnc_onMarkerPosChanged.sqf`, `fnc_onMarkerDeleted.sqf` | Mission/CBA marker event handlers; push to interested clients. |
| `fnc_onMarkerPlaced.sqf` | ACE marker-placed handler; forwards new markers to `onMarkerCreated`. |
| `fnc_onInterestChanged.sqf` | Single interest transition handler (`[interest, active]`), one branch per interest: installs/removes exactly the marker event handlers or the GPS per-frame updater (idempotent). The GPS updater starts with the interval stored by `SetGpsUpdateRate`, falling back to `GPS_UPDATE_INTERVAL`. |
| `fnc_onGpsUpdate.sqf` | Per-frame `GPS.Update` push (position, view, direction, speed, velocity, current `interval`) while a client holds `INTEREST_GPS`; re-arms the vehicle-change handlers on a respawned player. |
| `fnc_setGpsUpdateRate.sqf` | Validates and stores the `gpsUpdateRate` value (1-60 Hz, clamped to the offered 10/30); restarts the running GPS per-frame handler with `1 / hz` so a rate change applies while the interest is held. |
| `fnc_onGpsVehicleChanged.sqf` | Player `GetInMan`/`GetOutMan` handler; pushes `GPS.VehicleChanged` on the next frame. |
| `fnc_getPlayerTravelMode.sqf` | Detects the local player's travel mode (`foot`/`ground`/`boat`/`air`), vehicle class, water capability and performance; also returned by the `GetPlayerTravelMode` request. |
| `fnc_getVehiclePerformance.sqf` | Builds the vehicle config/PhysX snapshot (`maxSpeedKmh`, `enginePowerKw`, `massKg`, turning, water, bounding box) for the web speed model. |

`XEH_postInit.sqf` registers the two CBA interest events. The app is
registered in `../../apps/map/ace_tacphone_apps.hpp`; see
[`sqf.md`](sqf.md#app-registration) for the config fields.
