# Map app: GPS routing

Read this only for the GPS routing internals (planner, road graph, water
corridors), the GPS debug hooks and the GPS test scenarios. The Map panel,
services and marker UI are in [`map.md`](map.md); the game-side GPS handlers
in [`map-sqf.md`](map-sqf.md).

## Routing architecture

| Path | Purpose |
| --- | --- |
| `src/routing/RouteTypes.ts` | Pure travel-mode, vehicle-performance, route-leg, plan-request and debug-grid types. |
| `src/routing/AStar.ts` | Dependency-free weighted A* and binary min-heap shared by the road graph and grid search. |
| `src/routing/SpeedModel.ts` | Every speed/ETA formula: maxSpeed cap, force-balance climb, slope, surface, forest width/turning, boat water coefficients. |
| `src/routing/TerrainGrid.ts` | 8-neighbor grid A*, line-of-sight simplification, the debug planning grid and the optional land-only/water-buffer search. |
| `src/routing/WaterCorridor.ts` | Foot path coast splitting, water-run detection, corridor bounds and detour guard for the fine water-corridor re-plan. |
| `src/routing/RouteLegInfo.ts` | Hover leg speed/time and the span from the previous waypoint or player to the next waypoint. |
| `src/routing/RouteMetrics.ts` | Projection, remaining distance/ETA, bearing and the correct leg index for a flattened segment. |
| `src/routing/FollowZoom.ts` | Follow zoom radius/resolution: 20 s of travel ahead, at least a 200 m radius while stationary. |
| `src/routing/TurnInstructions.ts` | Turn classification, next maneuver, point-at-distance, leg index, next waypoint. |
| `src/routing/JunctionTracker.ts` | Real road-junction lookahead and once-per-junction `junctionTaken` tracking. |
| `src/routing/DeviationTracker.ts` | Off-route timer, waypoint progress, arrival and auto-repath trigger. |
| `src/routing/VehicleChange.ts` | `GPS.VehicleChanged` parsing and the 350 ms debouncer. |
| `src/terrain/TerrainMasks.ts` | Lazy SVG parsing, raster masks, passability, water queries and planning bbox. |
| `src/roads/RoadSvgParser.ts` | Parses the `roads` SVG layer into stroked polylines, skips `*Fill` paths and computes `width = strokeWidth - 2`. |
| `src/roads/RoadNetwork.ts` | Width-aware graph: 0.5 m node merge, endpoint/endpoint and endpoint/segment snapping (capped at 60 m), crossing splits, nearby-node bridges, nearest-node queries and A*. |
| `src/MapGps/RoutePlanner.ts` | Orchestration only: air/boat/foot/ground strategy, road route + off-road connectors, grid fallback (ground/foot only — a boat with no connected water path reports `no-path` rather than an overland leg), leg splitting and cancellation. |

Ground routing first tries the road graph (waypoints snap up to 8 km from the
road, with off-road connectors to/from it) and falls back to the terrain
grid. Forest and water masks are rasterized from the terrain layers; the
roads mask uses the `lines` variant, not the filled surface. Masks are
rasterized with a 2x supersampled canvas and the maximum alpha in each 2x2
block (alpha cutoff 8), so a faint beach does not become water in Firefox
while it stays land in Chrome. Road edges still use the vehicle force-balance
model; they only skip `terrainCoef` and the forest penalty. Default
(road-following) ground routing divides road-edge search speeds by a
road-class factor — main `0.65`, road `0.70`, track `1.25`, rail `1.40`,
trail `1.70` (lower is faster, so the search follows main roads) — and keeps
the unbiased graph route when it uses more real road for a comparable ETA;
the route panel's `Fastest route` toggle instead plans the unbiased road
graph and the grid and keeps the lower real ETA. Forest off-road speed is
strongly penalised, and short ground legs are acceleration-limited from the
previous leg's average speed (`a ≈ 3 m/s²`), so a road entered from a track
speeds up a little instead of becoming artificially slow. A non-amphibious
ground route keeps water legs as `passable: false` (red/dashed, hover label
`Not passable`) and prices them at the on-foot swim speed so the ETA remains
showable. `TerrainHeights` builds a bounded 32x32 coarse height grid per plan
(10 m minimum spacing, chunked requests, LRU + long-lived peak/ring cache)
and both the road graph and the grid A* price the slope. `RoadSvgParser`
flips the SVG top-down Y to world bottom-up Y; without that flip the road
graph is mirrored vertically and routes draw over water. Foot paths are
validated at 1 m after the path exists and re-planned with a 25 m penalty
around a failed section; fine samples are not cached. The debug overlay is
only shown when `window.TacPhone.gameInfo.isDebug()`; it uses OpenLayers
image layers at about 35% alpha and can scan the current viewport even
without a route. It is not part of the normal HUD.

Foot routes get a second, bounded water-corridor pass: the path is split at
the coast, each avoidable water run is re-planned on a local fine raster with
`avoidWater` and a 3 m water buffer, and the swim is kept only when the land
replacement is slower or an absurd detour. If water remains, the pair is
searched again with water priced at 10× so it prefers the faster land route
or the shortest swim; the displayed ETA still uses the real swim speed.
While the route editor is open, hovering the planned/active route line shows
the actual leg type (`Road`, `Track`, `Trail`, `Rail`, `Off-road`, `Forest`,
`Swim`/`Land`), its average speed and ETA, and the span from the previous
waypoint or the player (whichever is closer) to the next waypoint. Route
hover uses the OpenLayers `map.on('pointermove')` event and projects the
pointer onto the route geometry; a 20 px distance threshold replaces vector
line hit-testing, which is unreliable for lines in Firefox at low zoom. The
HUD target bearing uses a 20 m forward lookahead. Road-turn cues/voice
announcements are limited to road-graph legs **and** to real junctions (three
or more road branches); a bend in one road or two road ends meeting
head-to-head is silent. A junction gets one advance cue when it first comes
within 500 m and one final cue within 100 m; each cue is spoken at most once
per junction, and the spoken distance is the real distance in 10 m steps
(not a fixed 500 m bucket). Each surface transition is announced once within
500 m, and a transition at the same junction suppresses the duplicate turn
cue.

The Map option `gpsSpeech` (default `true`, the final default is still an
open decision) gates all of it: when it is off, `speakGuidance()` returns
before the cooldown check, so neither junction nor transition cues are
spoken and the cue bookkeeping (`spokenGuidance`, `lastSpeechAt`) is left
untouched. The visual turn indicator, metrics and route guidance are
unaffected, and a live option change takes effect on the next fix without
re-mounting the GPS session.

Starting a shared-route preview joins the nearest point and confirms in the
card before it replaces a running route; the in-game browser does not
reliably show a native `confirm()` dialog, so the Map never uses one.

The route summary's ETA always shows the route's own expected estimate
(`remainingEta`), so it stays meaningful while the player is standing still;
it only falls back to `--` when there is no route or no remaining ETA.

## Line styling

GPS lines take their colours from the active `theme.palette()`, but the terrain
underneath is game art and stays light in most missions, so every route leg and
the traveled-path trail draw a semi-transparent dark casing (`palette.black` at
0.45) under the coloured stroke: the leg colours (`ok`/`warn`/`text`/`accent`/
`textMuted` per leg kind, `danger` when blocked) stay readable on light terrain
while the pale core stays readable on dark terrain. The trail behind the player
is the same casing under a `palette.text` core at 0.8 alpha; before the field
palette it was a single faint slate stroke that vanished on light terrain.
The leg-style cache is keyed by theme variant and the trail style is cached per
palette object, so switching the display variant repaints both without
remounting the GPS session.

## Debug hooks

`window.__TACPHONE_MAP_TEST__` (dev builds or `gameInfo.debug`) exposes the
GPS module as well:

- `getGpsDebugState()` returns a plain snapshot of the module fields (not
  the throttled `state`): fix/heading/position/speed, mode and
  `detectedMode`, `waterCapable`, planning/navigating/calculating/rotating/
  mapRotation, offRoute/arrived, the waypoint list, the active route
  (source, distance, ETA, remaining, per-leg mode/kind/distance/ETA/
  pointCount/source), the shared preview, the advisor prompt, the status,
  the debug counters (`fixCount`, `vehicleChangesApplied`, `repathCount`)
  and per-layer feature/dash/colour state plus the player icon.
  `repathCount` only counts auto-repairs that actually replaced the route.
- `getRouteDebugSnapshot()` returns the full planner result for live
  inspection: every leg point, the flattened geometry and leg starts, turn
  and deviation state, and the debug-grid metadata. Use it through the
  host's debug-only `window.__TACPHONE_DEBUG_EVAL__` when a route looks
  wrong.
- `test/tools/find-town.mjs --name Neochori` reads the terrain `townNames`
  layer and prints the matching world coordinates; use it to describe
  routing fixtures around named places. It is not part of `test:map`.
- `test/tools/replan-room.mjs --room <name>` replays a shared route from a
  Messenger room through the real `messenger` service and prints the
  replanned legs. It is the reusable diagnostic for user-reported routing
  cases (for example `--room testRoom`); it is not part of `test:map`.
- The debug dialog's JSX, state and listeners live in
  `src/MapGps/GpsDebugOverlay.tsx`; `GpsOverlay` renders it only when
  `window.TacPhone.gameInfo.isDebug()` is true, so the production path
  carries no debug dialog code beyond that flag check (the canvas painters
  stay in `GpsDebugOverlay.ts`). The dialog's cost/height overlays have an
  alpha slider and a hover readout. The readout samples the same grid
  (`Height`, `Cost`, `Surface`, `Passable`, `Slope`) under the pointer.
- `gps.*` forwards `setWaypoints`, `addWaypoint`, `clearWaypoints`,
  `calculateRoute()` (resolves after planning), `startNavigation`,
  `stopNavigation`, `setMode`, `setPlanning`, `openSharedRoute`,
  `startSharedRoute`, `discardSharedRoute`, `acceptAdvisor`,
  `dismissAdvisor`, `setLiveUpdates`, `applyFix`, `applyVehicle`,
  `getTerrainBounds`, `getPixel` and `queryWater`. Every forwarder no-ops
  while no GPS panel is mounted.

## Scenarios and testing rules

The browser helpers live in `test/lib/gps-page.mjs` (`openGpsPage`,
`getGpsDebug`, `waitForGpsDebug`, `gpsCall`, `gpsT`, `gpsPixel`, `pointAt`,
`distance`). `gps-panel` covers the HUD, the travel-mode reply, the options
and the interest; `gps-route` covers waypoint clicks, per-mode planning,
route-leg hover, start/stop and follow; `gps-shared` drives the shared-route
preview/discard/bad payload/start-join/replace-confirmation path through the
`map` service; `gps-shared-messenger` walks the real `Share route` →
Messenger card → preview → Start path (needs a `__A3_DEBUG__` game and skips
otherwise). `gps-protocol` (Node) checks `GetPlayerTravelMode`,
`Interest.Set` starting and stopping the 10 Hz `GPS.Update` push, and a
pre-encoded `map.gps_route` envelope stored byte-identically by the
Messenger server. The release silence check needs the test client to be the
sole holder of `ACE_TacPhone_Map.gps`: when the in-game phone's GPS panel
holds the interest, the test closes the panel in the page through the debug
bridge (`Debug.Eval` → `ctrlWebBrowserAction ["ExecJS", ...]` →
`window.__TACPHONE_DEBUG_EVAL__`; `closeGamePhonePanels` in
`ACE_TacPhone_Main/test/lib/game-phone.mjs`, built on `evalInGameBrowser`,
which evaluates arbitrary JS in the in-game page and returns its result).
Without a debug bridge, or with another holder remaining, the silence check is
skipped with a log note. Closing the panel persists through the host's normal
layout auto-save, so the GPS panel stays out of the phone's saved layout until
it is opened again in the phone; the test does not restore it (accepted).

**Testing rule for GPS:** assert terrain-relative invariants, never a
specific terrain feature. Coordinates come from
`pointAt(state.position, …)` and are clamped by `getTerrainBounds()`, so a
route assertion must not depend on where the map designer put roads or
water. Pause live pushes (`setLiveUpdates(false)`) and feed synthetic fixes
when the test needs a deterministic position/speed. Every scenario clears
waypoints, stops navigation and restores option values in `finally`.

`npm run test:gps-interactive` is the opt-in interactive tier (a human in a
vehicle). It is not in `test:map`, `test:all` or any default listing, and
refuses to run without `$env:TACPHONE_GPS_INTERACTIVE = '1'` or `--opt-in`.
`gps-water-interactive` uses the debug-only `Debug.PrepareBoat` and
`Debug.PrepareWaterVehicle` helpers to spawn the boat/vehicle and teleport
the player beside it, then plans the Web UI's road/water/road waypoints.
