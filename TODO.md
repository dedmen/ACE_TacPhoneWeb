# TODO

All incomplete work and code placeholders. Line numbers come from the 2026-10-28
scan (`0536969` plus the uncommitted dev-app discovery refactor) and will drift.
Completed entries are removed (last pass 2026-11-21; 46 items on 2026-11-06).

Tags: **[bug]** breaks behaviour today, **[robustness]** failure path that hangs,
spams, or leaks instead of reporting, **[cleanup]** quality only, **[decision]**
needs a product decision before coding, **[wontfix]** deliberately left as is.

## Native extension (`WebServerExtension`, debug only)

This extension is the debug LAN/dev host. Release builds neither install it nor
start it; the production relay uses the native SQF `webRequest` WebSocket. The
items below are therefore debug-only cleanup unless stated otherwise.

### Protocol correctness

- [ ] **[bug]** WS JSON is spliced by character index: `messageJson.Insert(1,
  $"\"s\":...")` (`WebServer.cs:402`, TODO at `:396`). Empty frame throws, `{}`
  produces invalid JSON, arrays/BOM break. Parse with `JsonNode`, require an
  object, add `s` as a property, reserialize; reply with a protocol error frame
  on bad input instead of dropping the connection.

- [ ] **[bug]** One client's 2 s timeout cancels another's request.
  `WebServer.cs:189-221`: concurrent GETs share a `TaskCompletionSource`, and the
  first waiter calls `TrySetCanceled()` on it. Give each request its own timeout,
  never cancel the shared source, and pass `context.RequestAborted`.
- [ ] **[robustness]** 30 MB per-connection message limit with no auth or rate
  limit (`WebServer.cs:352`) is a LAN memory DoS. Lower the limit for control
  frames and reject early.
- [ ] **[robustness]** `app` is never disposed and `SendTo` does not check state
  (`WebServer.cs:341-344`, `:462`). `await app.DisposeAsync()`, null the field,
  guard access.
- [ ] **[robustness]** `WebApplication.CreateBuilder()` inherits
  `ASPNETCORE_ENVIRONMENT` and the game's working directory (`WebServer.cs:116`),
  so a global `Development` value exposes the developer exception page to LAN
  clients (`:138-141`) and picks up stray `appsettings.json`. Pin `Production`
  and an explicit content root (`WebApplicationOptions`).

### Stability

- [ ] **[bug]** The extension can die in-process without killing the game: after
  certain SQF eval probes (observed twice on 2026-11-08 — first a probe
  replying with the raw `[_code]` argument array, then the next probe closing
  the socket with 1006), port 8001 stops listening and stays dead for the rest
  of the mission while `Arma3` keeps running. Presumably a managed exception on
  a Kestrel/WS thread that the export-level try/catch in `DllEntry.cs` does not
  cover. Reproduce with a minimal probe payload, and add a top-level fault
  handler (and/or a server restart on fault) so the port recovers.

### Security and TLS (needs a decision)

- [ ] **[decision]** LAN clients can read any file the game VFS exposes and
  drive the WS API. `MapGet("/{**filePath}")` forwards every path to `loadFile`
  (`WebServer.cs:179-193`, `XEH_postInit.sqf:29-55`); `Origin` is not
  authentication, so a non-browser client just sends a matching header. Decide:
  pairing token, path-prefix allowlist, configurable bind address, and/or a
  README warning.
- [ ] **[decision]** HTTPS falls back to the machine dev cert (`CN=localhost`,
  loopback SANs only, expires 2027-04-13), so `https://192.168.x.x:8001` always
  shows a name mismatch. Generate/load a cert with LAN SANs or document a
  one-time trust step.
- [ ] **[bug]** `UseUrls("https://[::]:{port}")` fails silently when IPv6 is
  disabled. Bind explicitly or fall back to IPv4.
- [ ] **[cleanup]** Loopback CORS/origin check accepts any scheme and port on
  `localhost`/`127.0.0.1`/`::1` (`WebServer.cs:262-302`), wider than the "Vite
  dev server" comment claims. Consider pinning the dev port.

### Build and packaging

- [ ] **[cleanup]** Remove redundant package refs (`Microsoft.AspNetCore.Http`,
  `Microsoft.AspNetCore.WebSockets`, `Microsoft.Extensions.Hosting`); they are
  pruned by the shared framework (NU1510).
- [ ] **[cleanup]** `linker.xml` is unreferenced and names the wrong namespace
  (`arma_webhost.*` vs `ArmaServerSide`). Delete it; the csproj's
  `--export-dynamic-symbol` is what works.
- [ ] **[cleanup]** Delete `Properties/launchSettings.json` (a library has no
  entry point) and fix `FolderProfile.pubxml` (`Any CPU` vs x64, nested
  `publish\win-x64\win-x64`).
- [ ] **[cleanup]** `csproj:30` references `FeatureFlags.obj` but the checked-in
  file is `featureflags.obj`: breaks on case-sensitive agents and silently
  ignores edits to `FeatureFlags.c`. Compile the C file in the build instead.
- [ ] **[cleanup]** `IsTrimmable=false` is misleading under `PublishAot`; the two
  CS8625 nullable warnings (`WebServer.cs:112`, `DllEntry.cs:40`). The unused
  `using Microsoft.AspNetCore.Mvc` and dead `GetConnectionCount` were removed.
  `CountOpenConnections()` remains as the live connection counter.

## SQF <-> web protocol

- [ ] **[bug]** The dev console opens on every mission start:
  `fnc_loadPhoneBackground.sqf:56-60` (`//#TODO development, remove this`).
- [ ] **[decision]** Only `/` is remapped to the addon data folder
  (`XEH_postInit.sqf:33-36`); every other path resolves from the game root, so
  the catch-all is "read game files", not "serve app assets". Restrict or document.
- [ ] **[robustness]** The 2 s file timeout (`WebServer.cs:196`) races main-thread
  stalls (mission load), and `Networking.ts:339-346` has no retry. Allow a longer
  first-load budget or retry once.

## Map app (`ACE_TacPhone_Map`)

The 2026-11-15 marker/GPS fix pass was re-verified on 2026-11-16 (see `AUDIT_MAP.md`).

### Rendering correctness

- [ ] **[feature]** Render `RECTANGLE`/`ELLIPSE` markers. Designed in
  [`plans/PLAN_MAP_MARKER_SHAPES.md`](plans/PLAN_MAP_MARKER_SHAPES.md);
  phase 1 re-adds the removed `brush` payload (upsert tuple + `GetMarkerTypes`)
  and renders shapes with a solid tint before the brush texture.

### Terrain tile loading

- [ ] **[cleanup]** Major-GC pressure and the first-tile `drawImage`: Chromium
  spends ~560 ms on the first `drawImage` from the multi-megabyte `objects` SVG
  (the SVG layout pass; DevTools reports a forced reflow) and runs repeated major
  GCs while tile canvases are allocated. Page JS cannot suspend V8 GC.
  `transition: 0` on the terrain tile sources avoids rasterizing two zoom levels
  during every zoom, and heavy decode now waits until the base tiles have
  finished loading. Remaining: the first `drawImage` of the heavy SVG still costs
  ~560 ms on the first deep zoom; pre-warming would move it, a raster pyramid
  would remove it. Consider releasing layer SVG text once the GPS masks no longer
  need it.
- [ ] **[cleanup]** Tune `OBJECTS_LOD_MAX_RESOLUTION`,
  `COUNTLINES_LOD_MAX_RESOLUTION` and `MOUNTAINS_LOD_MAX_RESOLUTION`
  (`src/layers/TerrainLayerPriority.ts`) on several maps and screen sizes.
  Expose them as Map options only if users need control.
- [ ] **[feature]** Consider a layer-switcher hint ("zoom in to see this layer")
  for LOD-hidden layers, with localization keys.

### Lifecycle and feedback

- [ ] **[wontfix]** Marker creation failures stay invisible. `Map.tsx:311-316`
  closes the dialog immediately and only logs the error. This is deliberate: the
  dialog should not turn into an error UI. No action planned.
- [ ] **[robustness]** Marker names can collide when two markers are created in
  the same millisecond. `fnc_createMarker.sqf` builds
  `_USER_DEFINED #<player>/ACE_TP<floor (diag_tickTime * 1000)>/<channel>`, so a
  fast batch (or a script/test creating several in one tick) produces duplicate
  names and makes `GetAllMarkers` lookups ambiguous. Add a monotonic counter
  stored in `missionNamespace` (or a random suffix) to the generated name. The
  `marker-protocol` test spaces its creates 50 ms apart as a temporary
  workaround.
- [ ] **[robustness]** There is no way to cancel an outstanding
  `Networking.Request` from the app. Consider adding cancellation to the
  public API.
- [ ] **[cleanup]** `LayerSwitcher.tsx:27-62` only tracks add/remove; visibility
  and title changes made elsewhere leave the checkboxes stale.

### Polyline drawing (remaining)

- [ ] **[cleanup]** Measurement zoom thresholds are hardcoded
  (`PolylineMeasurementLayer.ts`); evaluate exposing them.
- [ ] **[cleanup]** Custom channel definitions and labels are refreshed only when
  a Map panel mounts; `radioChannelCreate`/`radioChannelSetLabel` later in the
  mission are not picked up until remount.
- [ ] **[cleanup]** No live rubber-band preview in click-per-point mode from the
  last vertex to the pointer or finger while placing vertices. Freehand mode
  draws the line under the pointer while dragging, so this applies to the
  checkbox-selected click-per-point input only.
- [ ] **[cleanup]** No way to move an existing vertex after it is placed; only
  `Undo` of the last vertex is available.
- [ ] **[cleanup]** Freehand sampling distance (5 m) and Ramer–Douglas–Peucker
  simplification tolerance (2 m) are hardcoded in the Map app; expose them
  through `window.TacPhone.options` (the Options panel infrastructure now exists)
  or extract them as named constants.
- [ ] **[decision]** Switching between freehand and click-per-point input
  mid-drawing keeps the existing vertices, so points drawn under both input
  rules can end up in one line. Decide whether a mode switch should reset or
  keep the current stroke.
- [ ] **[cleanup]** No touch/pen pan gesture while freehand drawing: map panning
  during drawing mode is bound to the right mouse button, so touch and pen users
  have no way to move the map without ending the mode.
- [ ] **[cleanup]** The angle arcs (fixed 24 px radius, vertex semicircles)
  still overlap when vertices are close or the line folds back; the text labels
  (distances, degree texts, `Total`, bearing, endpoint heights) now go through
  the `MeasurementLabelLayout` screen-space collision pass.
- [ ] **[decision]** The angle annotation is purely glyph-based: the arc radius
  (24 px) and the gap between the two semicircles are fixed in pixels regardless
  of zoom, and the arc does not visualise the angle magnitude, only the degrees
  text does. Decide whether the radius should follow the map resolution or the
  angle, and whether the arcs are worth drawing at all.
- [ ] **[decision]** Measurement units are fixed (meters, `km` with two decimals
  from 1000 m, and integer degrees) with no configurable unit or precision.
- [ ] **[decision]** The bearing label covers only the first segment: there are
  no per-segment bearings and no reciprocal/back azimuth, and the 6400 mil circle
  is hardcoded with no degree/mil toggle.
- [ ] **[cleanup]** Vertex heights are requested one request per newly placed
  vertex; only switching to click-per-point backfills existing vertices in a
  batch. A failed request leaves that vertex without a height label, the segment
  loses its `Δh`, and the failure is not retried.
- [ ] **[decision]** Heights are displayed in whole meters ASL only: there is no
  terrain profile or slope view, and the segment height difference is not fed into
  any ballistic solution.

## Radio app (TFAR)

- [ ] **[decision]** Per-radio user label (`displayName` rename) needs a
  storage home; options are per app, not per radio.
- [ ] **[robustness]** RX indicator: GT/intercom receive state has no verified
  TFAR getter, so v1 shows TX only.
- [ ] **[decision]** `allowRemoteTransmit` is a page-local option; a
  server-forced policy would need a CBA setting.
- [ ] **[robustness]** TFAR channel-base assumptions (`set*Channel`,
  `do*Transmit`) must be re-verified on every TFAR major version (see
  [`AGENTS/radio.md`](AGENTS/radio.md)).
- [ ] **[robustness]** In-game volume and speaker changes produce no push: the
  verified TFAR CBA event list (see `AGENTS/radio.md`) has no
  volume/speakers-changed event, so the panel only reflects them on the next
  state push. Re-check on every TFAR major version.
- [ ] **[robustness]** In-game verification pass not yet done: run
  `Radio.Debug.State` on a real SR and LR radio to record the actual channel
  bases for `set*Channel`/`do*Transmit` (plan §5.1), and work through the
  transmit-safety checklist (plan §11 phase 4).

## Vehicle app (`ACE_TacPhone_Vehicle`)

- [ ] **[tests]** In-game live verification after the vector-attitude rework:
  the vector-derived horizon (pitch/roll from `setVectorDirAndUp`), the 10 km
  baro altitude and the velocity-derived AOA (`setVelocityModelSpace`) are now
  automated in the UI suite (`vehicle-air-hud-attitude`,
  `vehicle-airplane-aoa` — debug-only `Debug.ApplyFlight` + the
  `window.__TACPHONE_VEHICLE_TEST__` frame probe); what remains is VS/G live
  values, auto-hover toggling, dismount showing the on-foot state and the HUD
  close button closing the popup (`test:vehicle-interactive` + a visual pass).
- [ ] **[tests]** Resolve the `Light` and `AutoHover` action names with a live
  A/B via the SQF eval tool (`tacphone-eval.mjs`, skill `tacphone-sqf-eval`):
  the current `LightOff` / `autoHoverCancel` dispatch actions are no-ops on the
  user's helicopter; enumerate the vehicle's actual config Actions.
- [ ] **[robustness]** 20 Hz relay push budget: measure relay bandwidth with
  the state stream held and document the cost.
- [ ] **[decision]** `vertSpeed` is a fallback animation source (VS and G are
  derived on the web); confirm its units/scale on a helicopter before trusting
  it. `horizonBank`/`horizonDive` are removed (2026-11-20): the visual vectors
  are the sole attitude source in both payloads. `altBaro`/`altRadar` are
  resolved: engine-provided at runtime (verified live against `posATL`), read
  unconditionally by both payload builders, no capability flags.

## SQF eval probe (test-only)

- [ ] **[verify]** The original SQF eval handler block triggered a
  load-time parser error in the RPT (`Error in expression ... Undefined
  variable in expression: _value`, `fnc_processBrowserRequest.sqf` line 157
  of the previous build, at `["result", _value]`) even though the function
  worked at runtime. The handler was rewritten without the
  `private _value = call compile _code;` chain (split into `compile` then
  `call`), and a canary `diag_log` was added where the handler map is
  built. After the next rebuild + mission start, confirm the RPT has no
  "Error in expression" entry for this file and the canary appears after
  the first browser request.
- [ ] **[known issue]** The debug-only .NET `WebServerExtension` doubles
  backslashes (and mangles quotes) in raw JSON string parameters. `Debug.Eval`
  is no longer affected: the code travels base64-encoded (`codeB64`, decoded
  in-game with `ctrlWebBrowserAction ["FromBase64", ...]`). Raw text
  parameters of other commands (e.g. `GetFile`'s path) are still affected, so
  keep them free of quotes/backslashes. A fix in the extension itself is
  still open.

## Notifications

### Remaining work

- [ ] notification history / notification center screen is not implemented (transient
  banners only);
- [ ] the Map backup handler cannot perfectly distinguish a moved existing marker from
  a new one before the first `GetAllMarkers` snapshot;
- [ ] the lightweight backup handler has no local player ID while the Map is closed,
  so it treats markers as non-player markers and can notify the local player's own
  marker; obtaining the ID without a MarkerLayerManager is deferred.
- [ ] **[feature]** In-game (non-phone) notification stretch (phase 5 of
  [`plans/PLAN_IN_GAME_NOTIFICATIONS.md`](plans/PLAN_IN_GAME_NOTIFICATIONS.md)):
  custom `CfgSounds`/per-style notification sounds and a 3D-anchored variant
  via `BIS_fnc_3Dcredits`.

## Host (`ACE_TacPhone_Main`)

- [ ] **[bug]** `NetworkingA3.Request` has no timeout (`Networking.ts:61-68`),
  so a promise the game never resolves hangs the in-game UI forever. Add the same
  timeout the WebSocket path uses.
- [ ] **[robustness]** A lost in-game terrain reply permanently breaks terrain for
  the page's lifetime: `A3API.RequestTerrainSVG` has no timeout and pushes into
  the fixed key `t:'k'`, so once the game stops replying, later same-config
  requests are treated as stale by `TerrainRequestCache` (the 3 s pending-stale
  check was meant to prevent exactly this) but their `_push('t:k')` is not a
  first insert — no new `SendAlert` is sent and they wait on the dead pending
  list. Give the `RequestTerrainSVG` pending entry a self-expiring timeout
  (reject + delete) so the next caller re-requests from the game.
- [ ] **[robustness]** Relay terrain generation keeps running after the
  requesting client disconnects: `RelayManager.handleTerrainRequest`'s chunk
  loop has no liveness check, so the in-game page keeps splitting, gzipping and
  stringifying every remaining layer for a dead peer.
- [ ] **[robustness]** `AppDirectory.fetchExternalModule` loads app files by the
  packaged path only; `AppDirectory.ts:188` has the `//#TODO` for a global
  module/app directory to look up the in-game path from the app classname.
- [ ] **[tests]** `Notifications`, `InterApp` and `InterestRegistry` cannot be
  unit-tested in the game-free tier: their import chains run `Networking`'s
  module-scope transport selection (`window.location`) and `Audio`'s gesture
  listeners, which the unit-tier rule forbids. Make those singletons lazy (or
  inject the transport) so the stores import browser-free.
- [ ] **[bug]** `IsLocalDev()` matches any `http://localhost` prefix
  (`Networking.ts:736`), so `npm run preview` uses dev app URLs while the
  `/devapps/` middleware is `apply: 'serve'` and 404s. Detect the dev server
  explicitly.
- [ ] **[tests]** Verify the host screen options (`Backend/ScreenMode.ts`,
  Options panel group "TacPhone") on a real phone browser (the
  external-browser path): the screen stays on while the page is visible and
  the wake lock survives app switching / screen locks, and the fullscreen
  option enters and exits without errors. The in-game path is a no-op by
  design (feature-detected, nothing to verify beyond "no errors").
- [ ] **[feature]** Notification-sound choice per sound type (`message`, `alert`,
  `success`) in the Options panel: the host already shows `audioVolume` (0-100,
  default 100) with a "play test sound" `action` row (`Backend/HostOptions.ts`,
  `action` option kind in the options contract); extend it with the preset
  selectors and expose them through the app-facing `AudioApi`, localise the
  labels, and persist the choices with the layout.
- [ ] **[decision]** Audio output device: `window.TacPhone.audio.setSinkId()` and
  `enumerateDevices()` already exist in `Backend/Audio.ts`, but the game cannot
  report Arma's selected output device, so the browser sink is not mapped to it.
  Wire Arma's device to `setSinkId` once the game can expose it; notification and
  Messenger sounds share the one `AudioContext`.

## Inter-app API (panels and `window.TacPhone.interApp`)

- [ ] **[cleanup]** `PanelDirectory.largest()` ignores floating popups
  (`PanelDirectory.ts`, `isFloating`/`isPoppedOut` are filtered out) because areas
  from separate layouts are not comparable. Rank floats too, or expose a
  per-layout comparison, so a large popup can win routing.
- [ ] **[cleanup]** `interApp.waitFor(service, predicate)` lifecycle helper, so
  consumers can await a registration instead of choosing a `waitMs` budget.

## Tooling and dependencies

- [ ] **[tests]** Re-run the live suites once the Radio `SetFrequency`, Map
  `gps-protocol` and Vehicle sling-load work land: `test:host`, `test:host-ui`,
  `test:map`, `test:messaging`, `test:messaging-ui`, `test:radio`,
  `test:vehicle`, `test:vehicle-ui`, `test:logistics`, `test:logistics-ui`
  were green on 2026-11-20 except those three (the military-UI redesign's
  verification record is in `plans/PLAN_MILITARY_UI.md`).
- [ ] **[cleanup]** rerun `npm audit`, both builds, and `check:importmap`.
- [ ] **[enhancement]** Brotli app bundles. The container header already carries
  the codec (`TACPHONE-BUNDLE:<version>:<codec>:<base64>`), so the build only has
  to emit `brotli` (`zlib.brotliCompressSync`), add the codec to the Node half,
  and teach the host loader to decode it with `DecompressionStream` once the
  in-game Chromium exposes brotli. Until then the loader reports the codec
  instead of failing to parse it.

## Messenger app (`MessagingApp`)

Web UI (Tasks 4-5), the game half (Task 3) and the Map integration (Task 6) are
implemented; Task 8 verified the workspace build, the copied bundles and the
in-game registration. Behaviour references: `MessagingApp/README.md` and
`../apps/messaging/README.md`.

Remaining work:

- [ ] **[decision]** Enable `missionProfileNamespace` persistence and choose the
  save triggers (round end, mission end, periodic), schema migration, size
  limits, and whether state survives mission switches.
  `fnc_serverExportState`/`fnc_serverImportState` exist and are versioned, but
  `GVAR(serverPersistenceEnabled) = false` and only the debug commands call them.
- [ ] **[decision]** Participant colours: `groupColor` is sent empty until the
  future group member colour system exists; use it for participants and the
  sender group accent in `fnc_assembleParticipant.sqf` when it lands.
- [ ] **[decision]** Invite UX: `InviteToRoom` takes recipient UIDs plus the
  room to invite them into, so the shared target selector shows a destination
  room list (current room preselected) together with the player/group picker,
  instead of only a room list. Revisit if a simpler "invite to this room" flow
  is preferred.
- [ ] **[decision]** The Messenger panel does not remember the last open room
  across remounts; the store's `activeRoomId` resets when the app re-syncs.
- [ ] **[bug]** The same `pending` reply still leaves `JoinRoom` and forwarding
  into a new room without a correlated server result; a rejected join only
  surfaces later through `Error`/room pushes. Add a correlated result push
  (request id) or wait for the room/error push in those flows.
- [ ] **[bug]** A participant added directly to a group room (not via the
  group invite) is kicked from it when they later leave the tracked in-game
  group: `fnc_serverGroupChanged.sqf` (`UnitLeft`) removes the uid without
  checking the stored `groupId`, unlike `fnc_serverGroupDeleted.sqf`.
- [ ] **[bug]** A tracked group that changes side leaks its tracking: the
  stored id no longer resolves in the `allGroups` scan, so
  `fnc_serverUntrackGroup` cannot remove the handlers/map entries and
  re-tracking under the new id stacks another handler triple.
- [ ] **[decision]** Cross-device presence: the in-game client is `"local"` and
  its presence is derived from the TacPhone display mode by the game, so
  `setClientPresence` from the page is informational only for that client.
- [ ] **[decision]** Messenger presence/`SetClientPresence` cannot distinguish
  relay clients; SQF sees all requests as `"local"`. Do not attempt per-client
  presence for relay clients until a sender identity is reintroduced.
- [ ] **[decision]** Scoped Messenger pushes (`_client`) are also broadcast to
  every web client because the sender identity is gone. Clients cannot filter
  them; revisit together with the presence identity work.
- [ ] **[decision]** Leaving a room whose whole group is invited is currently
  blocked. Figure out a later flow: leave the in-game group, convert the group
  invite into individual participants, or let the member leave and mark the
  group as partially invited.
- [ ] Fake-player testing limitations: the debug commands and fake players only
  exist in an `__A3_DEBUG__` build. The guarded `fnc_debug*.sqf` files are still
  shipped in release PBOs (bodies compiled out), and the page's debug toolbar
  requires a debug web build, so neither can be exercised in a release client.
- [ ] No unit tests for the store. The reusable Node WebSocket suite lives in
  `MessagingApp/test/` (Task 7; see its README) and needs a running `__A3_DEBUG__`
  game with the host on port 8001, so it is not part of `npm run check`.

## Remote access (public relay)

- [ ] **[cleanup]** `Networking.ts` decides "relay page" vs "direct LAN page" by
  hostname (loopback/LAN IP/mDNS = direct, anything else = relay). A LAN host
  reachable through a public DNS name would be misdetected. Consider an explicit
  marker/header from the relay server instead.
- [ ] **[decision]** Device labels come from `User-Agent`. Add a rename UI and
  persist the label server-side.
- [ ] **[decision]** Relay cache for on-demand `Localization.Get` results. The
  relay's `FileCache` only covers `GetFile` responses, so base-game keys reused
  by the web UI (chat channels, `str_disp_*`, ...) are never in the preloaded
  `stringtable.xml` and every browser asks the game for them again.
  Intercept `{"a":"main","c":"Localization.Get"}` request/reply pairs and cache
  the returned `key -> text` strings in the relay.
  - No content hash or pin verification is needed: assume every player whose
    game language is the same sees the same base-game/mod translations.
  - The relay only sees the `localize` result, which is one language. It must
    learn the connected host's language first, for example from the host's
    `Localization.Info` reply (cache `language` per host session) or by adding
    the language to the relay attach/handshake metadata.
  - Key the cache by `(language, key)` and answer hits for any host/browser
    with that language, so a German host does not serve cache entries to an
    English one. Consider capping it like `TextureCache` and clearing entries
    when a host with a new language connects.
  - This is safe only while translations are add-on-independent; if per-player
    mods can change a `STR_*` value, include the host's stringtable hash in the
    key instead of relying on the language alone.
- [ ] **[cleanup]** Measure the largest individual terrain layer/part on the
  biggest maps and record the margin under the future 10 MB SQF message limit.
- [ ] **[robustness]** The in-game hub reconnects with 1–30 s backoff. Verify a
  long offline period does not produce unbounded tasks and that `Stop` cancels
  the timer.
- [ ] **[cleanup]** The relay server is a separate deployable
  (`RemoteServer/`); it is not built or packaged by the add-on. Copy
  `ACE_TacPhone_Main/dist/index.html` into its `wwwroot/` before publishing.
- [ ] **[robustness]** The relay sends `{"t":"ping"}` every 30 s and drops peers
  idle for `IdleTimeoutSeconds` (120 s). The hub and the host page answer with
  `pong`; keep that intact when changing either transport.
- [ ] **[cleanup]** The server stores only the share key hash, so a reconnecting
  game cannot recover the share URL. The hub keeps its own key across reconnects
  until the expiry/Stop; do not clear it on disconnect.
- [ ] **[decision]** Attach rate limiting is per IP (10/min) and counts
  successful attaches, so several devices behind one NAT share the budget.
  Revisit if a household hits it.
- [ ] **[deploy]** `RemoteServer/wwwroot/index.html` is generated: copy
  `ACE_TacPhone_Main/dist/index.html` there after every host change.
- [ ] **[tests]** Native relay verification: connect and `auth` succeed from a
  release build without the DLL; forced drop reconnects with backoff and
  re-sends `auth`/`files`; a save/load leaves `localNamespace` handle null, the
  next `Forward` reports lost and the hub clears/reconnects (or returns to idle
  after `Stop`).
- [ ] **[tests]** `OPTIONS /ws` with `Origin: arma://ACE_TacPhone` echoes the
  origin and returns `GET, OPTIONS, UPGRADE, CONNECT`, `*` headers, max-age 600.
- [ ] **[tests]** Every game→web message is broadcast to all relay and LAN
  clients, and no `targets` field is read or written in SQF.
- [ ] **[tests]** Debug LAN: `WEBHOST_DISCONNECT:LOCAL_…` removes the client, drops
  its interests and its pending requests.
- [ ] **[tests]** Messenger presence/`SetClientPresence` and scoped `_client`
  pushes cannot distinguish relay clients (see the Messenger [decision] items
  above); do not add per-client identity until a sender identity exists.
- [ ] **[cleanup]** `RelayManager.ts` `status()` and C# `RemoteAccessService.cs`
  `BuildStatusJsonLocked` assemble the same status fields on both sides. Keep the
  two in sync, or codegen both from one shared schema.
- [ ] **[cleanup]** `TerrainCache.cs` `TryGetPin` logs `LogInformation` on every
  cache hit and miss (the hottest cache path). Consider demoting to Debug/Trace.

## React-free host base (spike)

Explore splitting the host bootstrap so it does not import React:

- a no-React `main` that only builds `window.TacPhone` and the module map,
- React/ReactDOM loaded as host runtime dependencies instead of bundled imports,
- the React UI bundle inlined as a JS string in `index.html` and imported through
  `importShim` from a blob URL,
- `Host.ts` no longer importing React for the version check or
  `PanelContext`/`usePanel`,
- the host dependency manifest including the React files.

Goal: let the phone shell and app loading start before (or without) the React
UI bundle.

## Localization

- [ ] **[cleanup]** All non-English strings are AI translations (each language
  tag carries `ai-translated="true"`). Have native speakers review them before a
  release and drop the attribute per language when a human rewrites it.
- [ ] **[decision]** Runtime stringtable XML loading is disabled
  (`LOAD_STRINGTABLE_FILE = false` in `Backend/Localization.ts`): HEMTT compiles
  `stringtable.xml` to `stringtable.bin` and does not ship the source, so the
  whole table is bundled into `index.html` at build time and the game language
  from `Localization.Info` selects the language block. Re-enable the file loader
  (and the per-app stringtable loader) when the XML is available in the game
  files again.
- [ ] **[robustness]** The bundled default table only ships the languages present
  in `stringtable.xml` at build time. When translations are added, verify the
  browser-language mapping in `Backend/Stringtable.ts` and the `index.html` size.
- [ ] **[decision]** `Localization.Get` (on-demand fallback) was not exercised
  against a deliberately broken stringtable path; do a manual failure drill when
  changing the file loader.


## GPS / route planning

- [ ] **[feature]** Voice guidance is a test implementation: hardcoded English
  cues once at 500 m and once at 100 m for each road junction, plus one cue per
  road/off-road transition, all using the real distance. Add stringtable
  keys/localization and tune the cue thresholds and cooldown against real
  driving before shipping.
- [ ] **[decision]** Research how production GPS devices and navigation apps
  decide when to speak: speed-dependent announcement distances, junction vs.
  road-curve detection, the number of cues per maneuver, the minimum gap
  between utterances, how they handle several maneuvers close together, and
  when they deliberately stay silent. Use the findings to tune
  `GpsModule.speakGuidance` (currently one advance cue at 500 m and one final cue
  at 100 m per junction, one cue per transition, 3 s global gap) and document
  the resulting rule before this goes beyond the test implementation.
- [ ] **[robustness]** Verify the slope model against real vehicles/maps: a
  heavy, low-power vehicle should be slower on a steep asphalt pass than a
  light, high-power one, and a longer flatter road should win over a short
  steep one. The 32x32 search grid, 1 m validation spacing and peak
  prominence are tuning constants.
- [ ] **[robustness]** Tune the route planner's grid size, water/road/forest costs and line-of-sight simplification against real maps; the first implementation is deliberately coarse. The road graph now uses a 0.5 m node grid, width-aware snapping capped at 60 m to the closest point along a segment, crossing splits, dangling-node bridges and a flipped SVG Y; ground routing snaps up to 8000 m to the road graph, prefers main/road segments first and uses road-class search factors, then compares the unbiased graph route when it uses more road for a comparable ETA; the route panel `Fastest route` toggle compares the road and grid ETAs. Forest speed and the 3 m/s² entry-speed acceleration limit are first-pass constants; validate them on several maps.
- [ ] **[robustness]** Tune waterResistanceCoef / waterSpeedCoef water speed for amphibious vehicles and the transport-mode advisor's follow delay, cooldown and 60 s / 20% saving threshold.
- [ ] **[decision]** The transport-mode advisor runs only for shared routes. Explore enabling it for locally planned routes too.
- [ ] **[cleanup]** Polyline edit currently moves existing vertices only; adding/removing points and sharing the full polyline geometry are follow-ups.
- [ ] **[cleanup]** The shared-route stored preview uses the sender's language when the GPS/Map app is not mounted; the renderer rebuilds it when mounted.
- [ ] **[cleanup]** Messenger object compression has no codec-version migration path beyond reading the `v` field; document/implement the next version when needed.
- [ ] **[robustness]** Message retention is still unbounded in the game-side Messenger server; compression reduces but does not cap memory.
- [ ] **[tests]** Residual GPS test gaps:
  1. `gps-route` now searches for water within 4 km and asserts both the boat
     route and an amphibious ground vehicle's water leg. The opt-in
     `gps-water-interactive` scenario uses `Debug.PrepareBoat` /
     `Debug.PrepareWaterVehicle` to spawn the actual boat/vehicle and teleports
     the player beside it. A map with no water within 4 km still logs and skips
     the geometry (the boat speed maths stay covered by the unit tier).
  2. Road preference is asserted as "roads are faster per metre than offroad",
     "no water leg for a non-amphibious vehicle" and "the road graph finds a
     connected path between the two waypoints", not as one exact path; exact
     paths depend on the terrain art.
  3. Engine damage is now modelled (`engineHealth` from `getHitPointDamage
     "hitEngine"`) and tested in `gps-speed`; cargo weight is already reflected
     by `getMass`, which the force balance uses. Rain/fog are intentionally not
     modelled (they do not change route choice or ground speed in the GPS), so
     no test is planned for them.
  4. `GetInMan`/`GetOutMan` respawn re-arming is still a decision: first test
     whether the engine transfers unit handlers to the new player automatically
     on respawn; only add a re-arm path if it does not.
  5. `gps-route` now has a synthetic off-route auto-repath case: it enables
     `gpsAutoRepath`, waits the 4 s delay, reapplies an off-route fix and waits
     for `repathCount > 0`. The opt-in interactive tier remains the real-drive
     check.
  6. `gps-protocol` now calls `Debug.GetInterests` around `Interest.Set` when
     the PBO provides it, and asserts the GPS interest appears and then returns
     to its pre-acquire state. The check is defensive so an older PBO logs and
     skips instead of failing.
  7. `gps-route` now asserts the debug viewport scan produces a grid and a
     cost layer. The 1 m fine-validation reroute still has no synthetic
     steep-corridor browser test; it is covered by the implementation and the
     height/cache unit tests.
  8. `gps-route` plans the same foot route twice and asserts the second plan
     adds no new coarse height requests (`heights.coarseRequests`), proving the
     LRU/peak cache reuse. The peak/ring storage itself is also unit-tested.
- [ ] **[decision]** `GetInMan`/`GetOutMan` are installed on the player object when the GPS interest activates. Before adding a `EntityRespawned`/player-change re-arm path, test whether the engine transfers unit event handlers to the new player automatically on respawn. Only add re-arming if that test shows the handlers are lost; otherwise the extra path is unnecessary.
- [ ] **[robustness]** Verify the GPS with Arma running: travel-mode detection, vehicle changes, route calculation with slope/fine validation, the debug viewport scan, shared-route start/join, auto-repath, polyline edit save/cancel and the first-click audio unlock. (`gps-panel`, `gps-route`, `gps-shared`, `gps-protocol` and the opt-in `gps-interactive` now cover most of this automatically; the audio unlock, the viewport scan and a real drive still need a manual pass.)

## Planned work (design docs, not started)

Nothing in this section exists in code. Behavior, file maps, phases and open
questions belong to the plan files; [`AGENTS/plans.md`](AGENTS/plans.md) holds the
rules and the fixed panel ids, addon names and interests. This list exists so a
plan cannot be forgotten, not as a second copy of its checklist.

- [ ] **[feature]** ACE explosives remote detonation —
  [`plans/PLAN_EXPLOSIVES.md`](plans/PLAN_EXPLOSIVES.md). `ACE_TacPhone_Explosives` plus
  `addons/tacphone/apps/explosives` (`ace_tacphone_explosives`), interest
  `ACE_TacPhone_Explosives.charges`. The game side must store each charge's
  position (ATL/ASL/AGL/dir/class/trigger/detector) and refresh it at 1 Hz;
  detonation validates ids server-side and calls
  `ace_explosives_fnc_detonateExplosive`. TacControl's
  `ACE_explosives_fnc_detonateExplosiveAll` does not exist and must not be called.
  - Resolve first: clacker entries carry no world position, so the registry has
    to be built from `ace_explosives_fnc_getPlacedExplosives` plus the
    `ace_explosives_place`/`_defuse`/`_explodeOnDefuse` events; verify on a real
    ACE version that a defused or moved charge cannot be detonated by a stale id.
- [ ] **[feature]** Messenger personal notes room —
  [`plans/PLAN_MESSENGER_NOTES.md`](plans/PLAN_MESSENGER_NOTES.md). No new app or addon: a
  pinned one-participant `Messaging` room whose blob lives in `profileNamespace`
  under `ace_tacphone_notes_<uid>`, plus `PersonalNotes.Load`/`Save`/`Clear`/
  `Flush` handled locally in
  `apps/messaging/functions/shared/fnc_processBrowserRequest.sqf` before
  `relayToServer`.
  - Resolve first: the `PersonalNotes.*` branches must never reach the relay (a
    branch placed after `relayToServer` would upload private notes); add the
    regression test before the first save path lands.
  - Also still open: server-side persistence and message retention stay in the
    Messenger section above.
- [ ] **[feature]** Logistics: allow claiming requests — a "claim" button
  where a worker marks themselves on a request (post-v1 follow-up of the
  implemented [`plans/PLAN_LOGISTICS.md`](plans/PLAN_LOGISTICS.md);
  claim/assignment was a non-goal of v1).
- [ ] **[decision]** Live GPS tracker entities — plan ready:
  [`plans/PLAN_GPS_TRACKERS.md`](plans/PLAN_GPS_TRACKERS.md) (open questions
  resolved: TK-108 model, 5-min lost expiry with fade-out). Resolve first:
  user review of the plan — phase 1 on hold until approved.
- [ ] **[decision]** Map completeness (RECTANGLE/ELLIPSE markers, per-channel
  solo, marker owner on hover) — scope only, do not design or implement yet:
  [`plans/PLAN_MAP_COMPLETENESS.md`](plans/PLAN_MAP_COMPLETENESS.md). Marker
  import/export with TacControl's exact schema is implemented (see
  `AGENTS/map.md`); the in-game paste/copy round trip (paste → create,
  Show JSON → copy out) still needs a live pass.
- [ ] **[feature]** Cursor grid readout + live-rendered grid —
  [`plans/PLAN_MAP_GRID.md`](plans/PLAN_MAP_GRID.md) (section 4 of
  `PLAN_MAP_COMPLETENESS.md`). First phase: the cursor readout with the
  existing SVG grid still in place.
